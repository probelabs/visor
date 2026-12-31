import { withRequestHints } from './request-hints';
import { InteractionRun, currentInteraction } from './interactions/run';
import type { CheckExecutionOptions, ExecutionResult } from './types/execution';
import { AnalysisResult } from './output-formatters';
import type { VisorConfig } from './types/config';
import type { PRInfo } from './pr-analyzer';
import { StateMachineRunner } from './state-machine/runner';
import type { EngineContext, RunState, GeneratedDispatchGate } from './types/engine';
import { ExecutionJournal } from './snapshot-store';
import type { GraphJournalCheckpointV1 } from './snapshot-store';
import type {
  InstanceProjection,
  GeneratedAttemptRetrySideEffects,
} from './state-machine/graph/instance-kernel';
import { compileClaimPlan } from './state-machine/graph/claim-plan';
import { logger } from './logger';
import type { DebugVisualizerServer } from './debug-visualizer/ws-server';
import { SandboxManager } from './sandbox/sandbox-manager';
import * as path from 'path';
import * as fs from 'fs';
import type {
  BuiltGraphCheckpointContext,
  GraphCheckpointResumeBootstrap,
  ProofCurrentCatalogCheckpointBootstrap,
  CheckpointBootstrap,
} from './state-machine/context/build-engine-context';
import { projectGovernedGraphTerminalReceipt, type GovernedGraphAnyTerminalReceiptDraft } from './governed-graph-terminal-receipt';

export interface GraphCheckpointContinuationInput {
  checkpoint: unknown;
  expansionOwnerCheck: string;
  config: VisorConfig;
  prInfo: PRInfo;
  debug?: boolean;
  maxParallelism?: number;
  failFast?: boolean;
}

export interface GraphCheckpointContinuationResult {
  requestId: string;
  result: ExecutionResult;
  checkpoint: GraphJournalCheckpointV1;
}

export interface GraphCheckpointResumeInput {
  checkpoint: unknown;
  config: VisorConfig;
  prInfo: PRInfo;
  generatedDispatchGate?: GeneratedDispatchGate;
  debug?: boolean;
  maxParallelism?: number;
  failFast?: boolean;
  /** Explicit CLI/runtime timeout override; omitted preserves authored/default behavior. */
  timeout?: number;
}

export type GraphCheckpointResumeResult = Omit<GraphCheckpointContinuationResult, 'requestId'>;

export interface GraphCheckpointRetryInput extends GraphCheckpointResumeInput {
  /** Exact failed generated node-generation IDs selected by the operator. */
  retryGenerationIds: readonly string[];
  /** External side effects were checked before reopening the generation. */
  externalSideEffects: GeneratedAttemptRetrySideEffects;
  /** Persist the retry prefix before resumed dispatch is allowed to start. */
  onRetryCheckpoint: (checkpoint: GraphJournalCheckpointV1) => void | Promise<void>;
}

export interface GraphCheckpointRetryResult extends GraphCheckpointResumeResult {
  /** The immutable old checkpoint prefix plus retry transition events, before dispatch. */
  retryCheckpoint: GraphJournalCheckpointV1;
}

export interface ProofCurrentCatalogCheckpointInput {
  checkpoint: unknown;
  projectSubgraphInstanceId: string;
  /** Exact Proof CanonicalJSON bytes returned by Proof revalidation. */
  revalidationBytes: string | Uint8Array;
  /** Exact Proof CanonicalJSON bytes returned by Proof work-items materialization. */
  workItemsBytes: string | Uint8Array;
  config: VisorConfig;
  prInfo: PRInfo;
  debug?: boolean;
  maxParallelism?: number;
  failFast?: boolean;
}

export interface ProofCurrentCatalogCheckpointResult {
  authorityId: string;
  mutationEventCount: number;
  result: ExecutionResult;
  checkpoint: GraphJournalCheckpointV1;
}

type PreparedEngineRun =
  | {
      readonly kind: 'normal';
      readonly context: EngineContext;
      readonly result: ExecutionResult;
    }
  | {
      readonly kind: 'graph';
      readonly context: EngineContext;
      readonly result: ExecutionResult;
      readonly requestId: string;
    }
  | {
      readonly kind: 'proof-current-catalog';
      readonly context: EngineContext;
      readonly result: ExecutionResult;
      readonly authorityId: string;
      readonly mutationEventCount: number;
    }
  | {
      readonly kind: 'graph-resume';
      readonly context: EngineContext;
      readonly result: ExecutionResult;
      readonly retryCheckpoint?: GraphJournalCheckpointV1;
    };

/**
 * State machine-based execution engine
 *
 * Production-ready state machine implementation with full observability support.
 * M4: Includes OTEL telemetry and debug visualizer event streaming.
 */
export class StateMachineExecutionEngine {
  private workingDirectory: string;
  private executionContext?: import('./providers/check-provider.interface').ExecutionContext;
  private debugServer?: DebugVisualizerServer;
  private _lastContext?: EngineContext;
  private _lastRunner?: StateMachineRunner;

  constructor(
    workingDirectory?: string,
    octokit?: import('@octokit/rest').Octokit,
    debugServer?: DebugVisualizerServer
  ) {
    this.workingDirectory = workingDirectory || process.cwd();
    this.debugServer = debugServer;
  }

  /**
   * Execute checks using the state machine engine
   *
   * Converts CheckExecutionOptions -> executeGroupedChecks() -> AnalysisResult
   */
  async executeChecks(options: CheckExecutionOptions): Promise<AnalysisResult> {
    // Only explicitly configured checks may yield without a frontend. A
    // nested workflow inherits its caller's interaction, never a new one.
    if (
      !currentInteraction() &&
      Object.values(options.config?.checks || options.config?.steps || {}).some(
        c => c.interaction?.enabled && c.interaction.unattended === 'return_needs_input'
      )
    ) {
      const run = new InteractionRun(undefined, true);
      const result = await run.run(() => this.executeChecks(options));
      if (
        run.waiting &&
        !result.reviewSummary.issues?.some(i => i.severity === 'error' || i.severity === 'critical')
      ) {
        result.needs_input = {
          step: run.waiting.step,
          form: run.waiting.decision.form,
          summary: run.waiting.context,
        };
      }
      return result;
    }
    const startTime = Date.now();
    const timestamp = new Date().toISOString();
    // Extract conversation from options if provided (TUI/CLI mode)
    const optConversation = (options as any)?.conversation;
    const requestContext = optConversation
      ? { ...this.getExecutionContext(), conversation: optConversation }
      : this.getExecutionContext();

    try {
      // Initialize memory store if configured
      if (options.config?.memory) {
        const { MemoryStore } = await import('./memory-store');
        const memoryStore = MemoryStore.getInstance(options.config.memory);
        await memoryStore.initialize();
        logger.debug('Memory store initialized');
      }

      // Analyze the repository
      const { GitRepositoryAnalyzer } = await import('./git-repository-analyzer');
      const gitAnalyzer = new GitRepositoryAnalyzer(options.workingDirectory);
      logger.info('Analyzing local git repository...');
      const repositoryInfo = await gitAnalyzer.analyzeRepository();

      // When a conversation context is present (TUI, SDK chat, Slack, MCP, etc.),
      // git is not required — these are chat/assistant workflows, not code reviews.
      const hasConversation =
        !!requestContext?.conversation ||
        this.webhookContextHasConversation((options as any)?.webhookContext);
      if (!repositoryInfo.isGitRepository && !hasConversation) {
        return this.createErrorResult(
          repositoryInfo,
          'Not a git repository or no changes found',
          startTime,
          timestamp,
          options.checks
        );
      }

      // Convert to PRInfo format for compatibility
      const prInfo = gitAnalyzer.toPRInfo(repositoryInfo);

      // Propagate event type if provided
      try {
        const evt = (options.webhookContext as any)?.eventType;
        if (evt) (prInfo as any).eventType = evt;
      } catch {}

      // Apply tag filtering if specified
      const filteredChecks = this.filterChecksByTags(
        options.checks,
        options.config,
        options.tagFilter || options.config?.tag_filter
      );

      if (filteredChecks.length === 0) {
        logger.warn('No checks match the tag filter criteria');
        return this.createErrorResult(
          repositoryInfo,
          'No checks match the tag filter criteria',
          startTime,
          timestamp,
          options.checks
        );
      }

      // A registry provider is shared even across separate scheduler engines.
      // Pass the payload with this run only, never through a provider setter.
      const runContext = options.webhookContext
        ? { ...requestContext, webhookContext: options.webhookContext }
        : requestContext;

      // Execute checks using state machine
      logger.info(`Executing checks: ${filteredChecks.join(', ')}`);
      const { result: executionResult, context: completedRun } = await this.executeGroupedChecksInternal(
        runContext,
        prInfo,
        filteredChecks,
        options.timeout,
        options.config,
        options.outputFormat,
        options.debug,
        options.maxParallelism,
        options.failFast,
        options.tagFilter
      );

      // Convert ExecutionResult to AnalysisResult format
      const executionTime = Date.now() - startTime;

      // Extract review summary from grouped results
      const reviewSummary = this.convertGroupedResultsToReviewSummary(
        executionResult.results,
        executionResult.statistics
      );

      // Collect debug information when debug mode is enabled
      let debugInfo: import('./output-formatters').DebugInfo | undefined;
      if (options.debug && reviewSummary.debug) {
        debugInfo = {
          provider: reviewSummary.debug.provider,
          model: reviewSummary.debug.model,
          processingTime: reviewSummary.debug.processingTime,
          parallelExecution: options.checks.length > 1,
          checksExecuted: options.checks,
          totalApiCalls: reviewSummary.debug.totalApiCalls || options.checks.length,
          apiCallDetails: reviewSummary.debug.apiCallDetails,
        };
      }

      // Expose output history snapshot
      try {
        const histSnap = this.outputHistoryFor(completedRun);
        (reviewSummary as any).history = histSnap;
      } catch {}

      return {
        repositoryInfo,
        reviewSummary,
        executionTime,
        timestamp,
        checksExecuted: filteredChecks,
        executionStatistics: executionResult.statistics,
        debug: debugInfo,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error occurred';
      logger.error('Error executing checks: ' + message);

      // In strict test modes, surface errors to callers
      const strictEnv = process.env.VISOR_STRICT_ERRORS === 'true';
      if (strictEnv) {
        throw error;
      }

      const fallbackRepositoryInfo: import('./git-repository-analyzer').GitRepositoryInfo = {
        title: 'Error during analysis',
        body: `Error: ${message || 'Unknown error'}`,
        author: 'system',
        base: 'main',
        head: 'HEAD',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        isGitRepository: false,
        workingDirectory: options.workingDirectory || process.cwd(),
      };

      return this.createErrorResult(
        fallbackRepositoryInfo,
        message || 'Unknown error occurred',
        startTime,
        timestamp,
        options.checks
      );
    }
  }

  /**
   * Get execution context (used by state machine to propagate hooks)
   */
  protected getExecutionContext():
    | import('./providers/check-provider.interface').ExecutionContext
    | undefined {
    return this.executionContext;
  }

  /**
   * Set execution context for external callers
   */
  public setExecutionContext(
    context: import('./providers/check-provider.interface').ExecutionContext | undefined
  ): void {
    this.executionContext = context;
  }

  /**
   * Reset per-run state (no-op for state machine engine)
   *
   * The state machine engine is stateless per-run by design.
   * Each execution creates a fresh journal and context.
   * This method exists only for backward compatibility with test framework.
   *
   * @deprecated This is a no-op. State machine engine doesn't maintain per-run state.
   */
  public resetPerRunState(): void {
    // No-op: State machine engine is stateless per-run
    // Each execution creates a fresh journal and context
  }

  /**
   * Execute grouped checks using the state machine engine
   *
   * M4: Production-ready with full telemetry and debug server support
   */
  async executeGroupedChecks(
    prInfo: PRInfo,
    checks: string[],
    timeout?: number,
    config?: VisorConfig,
    outputFormat?: string,
    debug?: boolean,
    maxParallelism?: number,
    failFast?: boolean,
    tagFilter?: import('./types/config').TagFilter,
    generatedDispatchGate?: GeneratedDispatchGate
  ): Promise<ExecutionResult> {
    const prepared = await this.executeGroupedChecksInternal(
      this.getExecutionContext(),
      prInfo,
      checks,
      timeout,
      config,
      outputFormat,
      debug,
      maxParallelism,
      failFast,
      tagFilter,
      undefined,
      generatedDispatchGate
    );
    return prepared.result;
  }

  private async executeGroupedChecksInternal(
    runContext: import('./providers/check-provider.interface').ExecutionContext | undefined,
    prInfo: PRInfo,
    checks: string[],
    timeout?: number,
    config?: VisorConfig,
    outputFormat?: string,
    debug?: boolean,
    maxParallelism?: number,
    failFast?: boolean,
    tagFilter?: import('./types/config').TagFilter,
    graphCheckpointBootstrap?: CheckpointBootstrap,
    generatedDispatchGate?: GeneratedDispatchGate,
    retryGenerationIds?: readonly string[],
    retryExternalSideEffects?: GeneratedAttemptRetrySideEffects,
    onRetryCheckpoint?: (checkpoint: GraphJournalCheckpointV1) => void | Promise<void>,
  ): Promise<PreparedEngineRun> {
    if (debug) {
      logger.info('[StateMachine] Using state machine engine');
    }

    // Create minimal default config if none provided (backward compatibility)
    if (!config) {
      const { ConfigManager } = await import('./config');
      const configManager = new ConfigManager();
      config = await configManager.getDefaultConfig();
      logger.debug('[StateMachine] Using default configuration (no config provided)');
    }

    runContext = withRequestHints(runContext, config.hints);

    // Merge tagFilter into config if provided (test runner passes it separately)
    const configWithTagFilter = tagFilter
      ? {
          ...config,
          tag_filter: tagFilter,
        }
      : config;

    // Build/restore the engine context before registering tools or initializing
    // any other service. Continuation restore and owner validation therefore
    // remain fail-fast and side-effect free.
    const builtContext = this.buildEngineContext(
      configWithTagFilter,
      prInfo,
      debug,
      maxParallelism,
      failFast,
      checks, // Pass the explicit checks list
      graphCheckpointBootstrap,
      generatedDispatchGate,
      timeout
    );
    const context = graphCheckpointBootstrap
      ? (builtContext as BuiltGraphCheckpointContext).context
      : (builtContext as EngineContext);

    // Reopen selected failed generations only after the checkpoint has passed
    // the normal restore/plan gates and before registries, providers, or the
    // runner become observable.  ExecutionJournal validates the complete
    // selection atomically and returns a fresh immutable prefix for audit.
    let retryCheckpoint: GraphJournalCheckpointV1 | undefined;
    if (retryGenerationIds !== undefined) {
      if (!graphCheckpointBootstrap || graphCheckpointBootstrap.kind !== 'graph-resume') {
        throw new Error('Failed-generation retry requires a restored Graph-v2 checkpoint');
      }
      if (retryExternalSideEffects === undefined || !onRetryCheckpoint) {
        throw new Error('Failed-generation retry requires side-effect confirmation and durable prefix persistence');
      }
      context.journal.retryFailedGeneratedAttempts({
        sessionId: context.sessionId,
        nodeGenerationIds: retryGenerationIds,
        externalSideEffects: retryExternalSideEffects,
      });
      retryCheckpoint = context.journal.exportGraphCheckpoint(context.sessionId);
      if (onRetryCheckpoint) await onRetryCheckpoint(retryCheckpoint);
    }

    // Register global custom tools once per run so MCP custom transport can resolve them.
    try {
      const { CheckProviderRegistry } = await import('./providers/check-provider-registry');
      const registry = CheckProviderRegistry.getInstance();
      registry.setCustomTools(configWithTagFilter.tools || {});
    } catch (error) {
      logger.warn(
        `[StateMachine] Failed to register custom tools: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    // Continuation skips Init, so initialize its fresh memory service here.
    if (graphCheckpointBootstrap) {
      await context.memory.initialize();
    }

    // Create SandboxManager if sandboxes are configured
    if (configWithTagFilter.sandboxes && Object.keys(configWithTagFilter.sandboxes).length > 0) {
      try {
        const { execSync } = require('child_process');
        const gitBranch = execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();
        context.sandboxManager = new SandboxManager(
          configWithTagFilter.sandboxes,
          this.workingDirectory,
          gitBranch
        );
      } catch {
        // If git branch detection fails, use 'unknown'
        context.sandboxManager = new SandboxManager(
          configWithTagFilter.sandboxes,
          this.workingDirectory,
          'unknown'
        );
      }
    }

    // Initialize workspace isolation (if enabled)
    const { initializeWorkspace } = require('./state-machine/context/build-engine-context');
    await initializeWorkspace(context);

    // Initialize policy engine (enterprise — dynamic import, no-op if unavailable)
    if (configWithTagFilter.policy?.engine && configWithTagFilter.policy.engine !== 'disabled') {
      try {
        logger.debug(
          `[PolicyEngine] Loading enterprise policy engine (engine=${configWithTagFilter.policy.engine})`
        );
        // @ts-ignore — enterprise/ may not exist in OSS builds (caught at runtime)
        const { loadEnterprisePolicyEngine } = await import('./enterprise/loader');
        context.policyEngine = await loadEnterprisePolicyEngine(configWithTagFilter.policy);
        logger.debug(
          `[PolicyEngine] Initialized: ${context.policyEngine?.constructor?.name || 'unknown'}`
        );
      } catch (err) {
        // Enterprise module not available — continue with no policy engine
        try {
          logger.warn(
            `[PolicyEngine] Enterprise policy engine init failed, using default: ${err instanceof Error ? err.message : err}`
          );
        } catch {}
      }
    }

    // Enrich policy engine with PR context once available
    if (context.policyEngine && 'setActorContext' in context.policyEngine) {
      const actor: any = {
        authorAssociation: prInfo?.authorAssociation || process.env.VISOR_AUTHOR_ASSOCIATION,
        login: prInfo?.author || process.env.GITHUB_ACTOR,
        isLocalMode: !process.env.GITHUB_ACTIONS,
      };

      // Extract Slack identity from webhookData (stashed by socket-runner)
      try {
        const webhookData = runContext?.webhookContext?.webhookData;
        if (webhookData instanceof Map) {
          const { extractSlackContext } = await import('./slack/schedule-tool-handler');
          const slackCtx = extractSlackContext(webhookData);
          if (slackCtx) {
            // Read pre-fetched user info (stashed by socket-runner)
            const payload = Array.from(webhookData.values())[0] as any;
            const userInfo = payload?.slack_user_info;
            actor.slack = {
              userId: slackCtx.userId,
              channelId: slackCtx.channel,
              channelType: slackCtx.channelType,
              email: userInfo?.email,
            };
          }
        }
      } catch {}

      const pullRequest = prInfo
        ? {
            number: prInfo.number,
            labels: prInfo.labels,
            draft: (prInfo as any).draft,
            changedFiles: prInfo.files?.length,
          }
        : undefined;
      (context.policyEngine as any).setActorContext(actor, undefined, pullRequest);
    }

    // Copy execution context (hooks, etc.) from legacy engine
    context.executionContext = runContext;

    // Preserve the normal-run visibility point for frontend callbacks. A
    // continuation keeps this unset until all setup has passed its gates.
    if (!graphCheckpointBootstrap) {
      this._lastContext = context;
    }

    // Optionally enable event-driven frontends if configured
    let frontendsHost: any | undefined;
    if (
      Array.isArray((configWithTagFilter as any).frontends) &&
      (configWithTagFilter as any).frontends.length > 0
    ) {
      try {
        const { EventBus } = await import('./event-bus/event-bus');
        const { FrontendsHost } = await import('./frontends/host');
        const bus = new EventBus();
        (context as any).eventBus = bus;
        frontendsHost = new FrontendsHost(bus, logger);
        if (process.env.VISOR_DEBUG === 'true') {
          try {
            const fns = ((configWithTagFilter as any).frontends || []).map((f: any) => ({
              name: f?.name,
              hasConfig: !!f?.config,
              cfg: f?.config || undefined,
            }));
            logger.info(`[Frontends] Loading specs: ${JSON.stringify(fns)}`);
          } catch {}
        }
        await frontendsHost.load((configWithTagFilter as any).frontends);
        // Derive repo/pr/headSha and octokit if available
        let owner: string | undefined;
        let name: string | undefined;
        let prNum: number | undefined;
        let headSha: string | undefined;
        try {
          const anyInfo: any = prInfo as any;
          owner =
            anyInfo?.eventContext?.repository?.owner?.login ||
            process.env.GITHUB_REPOSITORY?.split('/')?.[0];
          name =
            anyInfo?.eventContext?.repository?.name ||
            process.env.GITHUB_REPOSITORY?.split('/')?.[1];
          prNum = typeof anyInfo?.number === 'number' ? anyInfo.number : undefined;
          headSha = anyInfo?.eventContext?.pull_request?.head?.sha || process.env.GITHUB_SHA;
        } catch {}
        const repoObj = owner && name ? { owner, name } : undefined;
        const octokit = (this.executionContext as any)?.octokit;
        // Fallback: if headSha is missing but we have PR info and octokit, fetch it
        if (
          !headSha &&
          repoObj &&
          prNum &&
          octokit &&
          typeof octokit.rest?.pulls?.get === 'function'
        ) {
          try {
            const { data } = await octokit.rest.pulls.get({
              owner: repoObj.owner,
              repo: repoObj.name,
              pull_number: prNum,
            });
            headSha = (data && (data as any).head && (data as any).head.sha) || headSha;
          } catch {
            // ignore; headSha remains undefined
          }
        }
        // Make the event bus available to providers via executionContext
        try {
          const prev: any = this.getExecutionContext() || {};
          this.setExecutionContext({ ...prev, eventBus: bus });
          // Also reflect it into the active engine context so downstream providers see it
          try {
            context.executionContext = { ...runContext, eventBus: bus };
          } catch {}
        } catch {}

        // Capture trace info while the OTel span is active (before async event handlers lose context)
        let runTraceId: string | undefined;
        try {
          const { trace: lazyTrace, context: lazyCtx } = await import('./telemetry/lazy-otel');
          const activeSpan = lazyTrace.getSpan(lazyCtx.active());
          runTraceId = activeSpan?.spanContext()?.traceId;
        } catch {}

        await frontendsHost.startAll(() => ({
          eventBus: bus,
          logger,
          // Provide the active (possibly tag-filtered) config so frontends can read groups, etc.
          config: configWithTagFilter,
          // Explicit visorConfig for ActiveFrontend auto-wiring (engine NOT passed to prevent recursion)
          visorConfig: configWithTagFilter,
          run: {
            runId: (context as any).sessionId,
            repo: repoObj,
            pr: prNum,
            headSha,
            traceId: runTraceId,
            event: (context as any).event || (prInfo as any)?.eventType,
            actor:
              (prInfo as any)?.eventContext?.sender?.login ||
              (typeof process.env.GITHUB_ACTOR === 'string' ? process.env.GITHUB_ACTOR : undefined),
          },
          octokit,
          webhookContext: runContext?.webhookContext,
          responseCapture: runContext?.responseCapture,
          // Surface any injected test doubles for Slack as well
          slack:
            (this.executionContext as any)?.slack || (this.executionContext as any)?.slackClient,
        }));

        // Phase 1: Snapshot on HumanInputRequested (experimental pause support)
        try {
          bus.on('HumanInputRequested', async (envelope: any) => {
            try {
              const ev = (envelope && envelope.payload) || envelope;
              // Determine channel/thread from event or inbound payload
              let channel: string | undefined = ev?.channel;
              let threadTs: string | undefined = ev?.threadTs;
              if (!channel || !threadTs) {
                try {
                  const anyCfg: any = configWithTagFilter || {};
                  const slackCfg: any = anyCfg.slack || {};
                  const endpoint: string = slackCfg.endpoint || '/bots/slack/support';
                  const map = runContext?.webhookContext?.webhookData as
                    | Map<string, unknown>
                    | undefined;
                  const payload: any = map?.get(endpoint);
                  const e: any = payload?.event;
                  const derivedTs = String(e?.thread_ts || e?.ts || e?.event_ts || '');
                  const derivedCh = String(e?.channel || '');
                  if (derivedCh && derivedTs) {
                    channel = channel || derivedCh;
                    threadTs = threadTs || derivedTs;
                  }
                } catch {}
              }

              const checkId = String(ev?.checkId || 'unknown');
              const threadKey =
                ev?.threadKey || (channel && threadTs ? `${channel}:${threadTs}` : 'session');
              const baseDir =
                process.env.VISOR_SNAPSHOT_DIR ||
                path.resolve(process.cwd(), '.visor', 'snapshots');
              fs.mkdirSync(baseDir, { recursive: true });
              const filePath = path.join(baseDir, `${threadKey}-${checkId}.json`);
              await this.saveSnapshotToFile(filePath);
              logger.info(`[Snapshot] Saved run snapshot: ${filePath}`);
              try {
                await bus.emit({
                  type: 'SnapshotSaved',
                  checkId: ev?.checkId || 'unknown',
                  channel,
                  threadTs,
                  threadKey,
                  filePath,
                });
              } catch {}
            } catch (e) {
              logger.warn(
                `[Snapshot] Failed to save snapshot on HumanInputRequested: ${
                  e instanceof Error ? e.message : String(e)
                }`
              );
            }
          });
        } catch {}
      } catch (err) {
        logger.warn(
          `[Frontends] Failed to initialize frontends: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    // Create and run state machine with debug server support (M4)
    const runner = new StateMachineRunner(context, this.debugServer);
    if (graphCheckpointBootstrap) {
      const fresh = runner.getState();
      const continuationState: RunState = {
        currentState: 'LevelDispatch',
        wave: 1,
        levelQueue: [],
        eventQueue: [],
        activeDispatches: new Map(),
        completedChecks: new Set(),
        flags: {
          failFastTriggered: false,
          forwardRunRequested: false,
          maxWorkflowDepth: fresh.flags.maxWorkflowDepth,
          currentWorkflowDepth: 0,
        },
        stats: new Map(),
        historyLog: [],
        forwardRunGuards: new Set(),
        currentLevelChecks: new Set(),
        routingLoopCount: 0,
        pendingRunScopes: new Map(),
      };
      runner.setState(continuationState);
    }

    try {
      // Keep these references untouched through all validation/setup gates;
      // install the new run only at the point where execution starts.
      this._lastContext = context;
      this._lastRunner = runner;
      const result = await runner.run();

      // Stop frontends if started
      if (frontendsHost && typeof frontendsHost.stopAll === 'function') {
        try {
          await frontendsHost.stopAll();
        } catch {}
      }

      if (debug) {
        logger.info('[StateMachine] Execution complete');
      }

      // Post-grouped comments via legacy reviewer is removed; GitHub frontend handles comments

      // Cleanup AI sessions after execution
      try {
        const { SessionRegistry } = await import('./session-registry');
        const sessionRegistry = SessionRegistry.getInstance();
        await sessionRegistry.clearAllSessions();
      } catch (error) {
        logger.debug(`[StateMachine] Failed to cleanup sessions: ${error}`);
      }

      // Cleanup policy engine if enabled
      if (context.policyEngine) {
        try {
          await context.policyEngine.shutdown();
        } catch (error) {
          logger.debug(`[StateMachine] Failed to cleanup policy engine: ${error}`);
        }
      }

      // Cleanup workspace if enabled
      if (context.workspace) {
        try {
          await context.workspace.cleanup();
        } catch (error) {
          logger.debug(`[StateMachine] Failed to cleanup workspace: ${error}`);
        }
      }

      if (!graphCheckpointBootstrap) return { kind: 'normal', context, result };
      const continuation = builtContext as BuiltGraphCheckpointContext;
      if (continuation.kind === 'graph') {
        return { kind: 'graph', context, result, requestId: continuation.requestId };
      }
      if (continuation.kind === 'graph-resume') {
        return { kind: 'graph-resume', context, result, retryCheckpoint };
      }
      return {
        kind: 'proof-current-catalog',
        context,
        result,
        authorityId: continuation.authorityId,
        mutationEventCount: continuation.mutationEventCount,
      };
    } finally {
      // Cleanup sandbox containers
      if (context.sandboxManager) {
        await context.sandboxManager.stopAll().catch(err => {
          logger.warn(`Failed to stop sandboxes: ${err}`);
        });
        context.sandboxManager = undefined;
      }
    }
  }

  /**
   * Build the engine context for state machine execution
   */
  private buildEngineContext(
    config: VisorConfig,
    prInfo: PRInfo,
    debug?: boolean,
    maxParallelism?: number,
    failFast?: boolean,
    requestedChecks?: string[],
    graphCheckpointBootstrap?: CheckpointBootstrap,
    generatedDispatchGate?: GeneratedDispatchGate,
    runtimeTimeoutMs?: number
  ): EngineContext | BuiltGraphCheckpointContext {
    const { buildEngineContextForRun } = require('./state-machine/context/build-engine-context');
    return buildEngineContextForRun(
      this.workingDirectory,
      config,
      prInfo,
      debug,
      maxParallelism,
      failFast,
      requestedChecks,
      graphCheckpointBootstrap,
      generatedDispatchGate,
      runtimeTimeoutMs
    );
  }

  /**
   * Reconcile one compiled catalog owner from a quiescent Graph-v2 checkpoint.
   * This operation intentionally has no legacy snapshot or runner-state path.
   */
  public async continueGraphCheckpoint(
    input: GraphCheckpointContinuationInput
  ): Promise<GraphCheckpointContinuationResult> {
    const prepared = await this.executeGroupedChecksInternal(
      this.getExecutionContext(),
      input.prInfo,
      [],
      undefined,
      input.config,
      undefined,
      input.debug,
      input.maxParallelism,
      input.failFast,
      undefined,
      {
        kind: 'graph',
        checkpoint: input.checkpoint,
        expansionOwnerCheck: input.expansionOwnerCheck,
      },
    );

    if (prepared.kind !== 'graph') {
      throw new Error('Graph checkpoint continuation did not produce a reconciliation request');
    }
    const checkpoint = prepared.context.journal.exportGraphCheckpoint(prepared.context.sessionId);
    return {
      requestId: prepared.requestId,
      result: prepared.result,
      checkpoint,
    };
  }

  /** Restore and dispatch a ready-only checkpoint without appending a request
   * or Proof authority event. The journal owns all checkpoint validation. */
  public async resumeGraphCheckpoint(
    input: GraphCheckpointResumeInput
  ): Promise<GraphCheckpointResumeResult> {
    const prepared = await this.executeGroupedChecksInternal(
      this.getExecutionContext(),
      input.prInfo,
      [],
      input.timeout,
      input.config,
      undefined,
      input.debug,
      input.maxParallelism,
      input.failFast,
      undefined,
      { kind: 'graph-resume', checkpoint: input.checkpoint } satisfies GraphCheckpointResumeBootstrap,
      input.generatedDispatchGate,
    );
    if (prepared.kind !== 'graph-resume') {
      throw new Error('Graph checkpoint resume did not produce a resumed run');
    }
    return {
      result: prepared.result,
      checkpoint: prepared.context.journal.exportGraphCheckpoint(prepared.context.sessionId),
    };
  }

  /**
   * Explicitly reopen selected failed generated leaves, then use the normal
   * ready-frontier runner in a fresh engine process.  No failed author or
   * arbitrary generation is inferred; the journal validates the exact IDs and
   * side-effect confirmation before any provider dispatch.
   */
  public async retryGraphCheckpoint(
    input: GraphCheckpointRetryInput
  ): Promise<GraphCheckpointRetryResult> {
    const prepared = await this.executeGroupedChecksInternal(
      this.getExecutionContext(),
      input.prInfo,
      [],
      input.timeout,
      input.config,
      undefined,
      input.debug,
      input.maxParallelism,
      input.failFast,
      undefined,
      { kind: 'graph-resume', checkpoint: input.checkpoint } satisfies GraphCheckpointResumeBootstrap,
      input.generatedDispatchGate,
      input.retryGenerationIds,
      input.externalSideEffects,
      input.onRetryCheckpoint,
    );
    if (prepared.kind !== 'graph-resume' || !prepared.retryCheckpoint) {
      throw new Error('Graph checkpoint retry did not produce a retry prefix');
    }
    return {
      result: prepared.result,
      retryCheckpoint: prepared.retryCheckpoint,
      checkpoint: prepared.context.journal.exportGraphCheckpoint(prepared.context.sessionId),
    };
  }

  /**
   * Continue a quiescent Proof-backed graph checkpoint with exact Proof
   * outputs.  The private bootstrap restores and validates the checkpoint,
   * records the supplied bytes, and applies the journal-owned replacement
   * batch before the runner or any provider is visible.  Only the changed
   * component generations released by that batch are dispatched.
   */
  public async continueProofCurrentCatalogCheckpoint(
    input: ProofCurrentCatalogCheckpointInput
  ): Promise<ProofCurrentCatalogCheckpointResult> {
    const prepared = await this.executeGroupedChecksInternal(
      this.getExecutionContext(),
      input.prInfo,
      [],
      undefined,
      input.config,
      undefined,
      input.debug,
      input.maxParallelism,
      input.failFast,
      undefined,
      {
        kind: 'proof-current-catalog',
        checkpoint: input.checkpoint,
        projectSubgraphInstanceId: input.projectSubgraphInstanceId,
        revalidationBytes: input.revalidationBytes,
        workItemsBytes: input.workItemsBytes,
      } satisfies ProofCurrentCatalogCheckpointBootstrap
    );

    if (prepared.kind !== 'proof-current-catalog') {
      throw new Error('Proof checkpoint continuation did not produce an authority application');
    }
    const checkpoint = prepared.context.journal.exportGraphCheckpoint(prepared.context.sessionId);
    return {
      authorityId: prepared.authorityId,
      mutationEventCount: prepared.mutationEventCount,
      result: prepared.result,
      checkpoint,
    };
  }

  /**
   * Export the last Graph-v2 run through the public engine boundary.
   *
   * ExecutionJournal deliberately keeps its low-level export primitive
   * available to the state machine and tests.  The public engine contract is
   * stricter: it re-validates the exported prefix through the same restore
   * path, which enforces graph authority, replay, allocator, and quiescence
   * checks before callers are allowed to persist it.
   */
  public exportGraphCheckpoint(): GraphJournalCheckpointV1 {
    const context = this._lastContext;
    if (!context) {
      const error = new Error('Graph checkpoint export requires a prior or active run') as Error & { code: string };
      error.code = 'RUN_NOT_ACTIVE';
      throw error;
    }
    if (!context.claimPlan?.active) {
      throw new Error('Graph checkpoint export requires an active claim plan');
    }
    const checkpoint = context.journal.exportGraphCheckpoint(context.sessionId);
    // Restore is the canonical public quiescence gate. It performs complete
    // envelope/integrity/plan/replay validation without starting providers.
    ExecutionJournal.restoreGraphCheckpoint(context.claimPlan, checkpoint);
    return checkpoint;
  }

  /**
   * Validate and canonicalize an imported checkpoint before any provider or
   * run service is initialized. This is intentionally separate from
   * continueGraphCheckpoint so CLI/SDK callers can fail closed early.
   */
  public validateGraphCheckpoint(input: unknown, config: VisorConfig): GraphJournalCheckpointV1 {
    const plan = compileClaimPlan(JSON.parse(JSON.stringify(config)) as VisorConfig);
    const restored = ExecutionJournal.restoreGraphCheckpoint(plan, input);
    const checkpoint = restored.exportGraphCheckpoint((input as any)?.sessionId);
    return checkpoint;
  }

  /** Queue a compiled catalog owner on the currently active runner/journal. */
  public requestCatalogReconciliation(ownerCheck: string) {
    const runner = this._lastRunner;
    if (!runner) {
      const error = new Error('Catalog reconciliation requires an active run') as Error & {
        code: string;
      };
      error.code = 'RUN_NOT_ACTIVE';
      throw error;
    }
    return runner.requestCatalogReconciliation(ownerCheck);
  }

  public getInstanceProjection(): InstanceProjection {
    const journal = this._lastContext?.journal;
    if (!journal) {
      const error = new Error('Instance projection requires a prior or active run') as Error & {
        code: string;
      };
      error.code = 'RUN_NOT_ACTIVE';
      throw error;
    }
    return journal.getInstanceProjection();
  }

  public replayInstanceProjection(): InstanceProjection {
    const journal = this._lastContext?.journal;
    if (!journal) {
      const error = new Error('Instance projection requires a prior or active run') as Error & {
        code: string;
      };
      error.code = 'RUN_NOT_ACTIVE';
      throw error;
    }
    return journal.replayInstanceProjection();
  }

  /** Narrow, read-only terminal receipt projection; never exposes the journal. */
  public getGovernedGraphTerminalReceiptDraft(sourceConfigSha256: string): GovernedGraphAnyTerminalReceiptDraft {
    const context = this._lastContext;
    if (!context) {
      const error = new Error('Governed terminal receipt requires a prior or active run') as Error & { code: string };
      error.code = 'RUN_NOT_ACTIVE';
      throw error;
    }
    if (!context.claimPlan) throw new Error('Governed terminal receipt requires compiled claim plan');
    return projectGovernedGraphTerminalReceipt({ journal: context.journal, claimPlan: context.claimPlan, sourceConfigSha256 });
  }

  /** Read the deterministic request-bound expansion coverage projection. */
  public getExpansionCoverageProjection(requestId: string) {
    const journal = (this as any)._lastContext?.journal as ExecutionJournal | undefined;
    if (!journal) {
      const error = new Error('Expansion coverage requires a prior or active run') as Error & {
        code: string;
      };
      error.code = 'RUN_NOT_ACTIVE';
      throw error;
    }
    return journal.getExpansionCoverageProjection(requestId);
  }

  public getExpansionCoverageRequestIds(ownerCheck?: string) {
    const journal = (this as any)._lastContext?.journal as ExecutionJournal | undefined;
    if (!journal) return Object.freeze([] as string[]);
    return journal.getExpansionCoverageRequestIds(ownerCheck);
  }

  public replayExpansionCoverageProjection(requestId: string) {
    const journal = (this as any)._lastContext?.journal as ExecutionJournal | undefined;
    if (!journal) {
      const error = new Error('Expansion coverage requires a prior or active run') as Error & {
        code: string;
      };
      error.code = 'RUN_NOT_ACTIVE';
      throw error;
    }
    return journal.replayExpansionCoverageProjection(requestId);
  }

  /**
   * Get output history snapshot for test framework compatibility
   * Extracts output history from the journal
   */
  public getOutputHistorySnapshot(): Record<string, unknown[]> {
    return this.outputHistoryFor(this._lastContext);
  }

  private outputHistoryFor(run?: EngineContext): Record<string, unknown[]> {
    const journal = run?.journal;
    if (!journal) {
      logger.debug('[StateMachine][DEBUG] getOutputHistorySnapshot: No journal found');
      return {};
    }

    const sessionId = run.sessionId;
    if (!sessionId) {
      logger.debug('[StateMachine][DEBUG] getOutputHistorySnapshot: No sessionId found');
      return {};
    }

    // Read all journal entries for this session
    const snapshot = journal.beginSnapshot();
    const allEntries = journal.readVisible(sessionId, snapshot, undefined);

    logger.debug(
      `[StateMachine][DEBUG] getOutputHistorySnapshot: Found ${allEntries.length} journal entries`
    );

    // Group by checkId and extract outputs
    const outputHistory: Record<string, unknown[]> = {};
    for (const entry of allEntries) {
      const checkId = entry.checkId;

      if (!outputHistory[checkId]) {
        outputHistory[checkId] = [];
      }
      // Skip journal stubs for skipped checks
      try {
        if (entry && typeof entry.result === 'object' && (entry.result as any).__skipped) {
          continue;
        }
      } catch {}

      // Prefer explicit .output; fall back to the full result (issues/content)
      // so tests and templates can reference paths like issues[0].severity for
      // code-review schema steps which do not set a separate output object.
      const payload =
        entry.result.output !== undefined ? entry.result.output : (entry.result as unknown);

      // Filter out forEach aggregation metadata objects (which contain a
      // forEachItems array) to avoid double-counting per-item executions in
      // tests. The actual per-item outputs are committed as separate entries
      // and should be used for history-based assertions and routing.
      try {
        if (
          payload &&
          typeof payload === 'object' &&
          (payload as any).forEachItems &&
          Array.isArray((payload as any).forEachItems)
        ) {
          continue;
        }
      } catch {}

      if (payload !== undefined) outputHistory[checkId].push(payload);
    }

    logger.debug(
      `[StateMachine][DEBUG] getOutputHistorySnapshot result: ${JSON.stringify(Object.keys(outputHistory))}`
    );
    for (const [checkId, outputs] of Object.entries(outputHistory)) {
      logger.debug(`[StateMachine][DEBUG]   ${checkId}: ${outputs.length} outputs`);
    }

    return outputHistory;
  }

  /**
   * Save a JSON snapshot of the last run's state and journal to a file (experimental).
   * Does not include secrets. Intended for debugging and future resume support.
   */
  public async saveSnapshotToFile(filePath: string): Promise<void> {
    const fs = await import('fs/promises');
    const ctx = this._lastContext;
    const runner = this._lastRunner;
    if (!ctx || !runner) {
      throw new Error('No prior execution context to snapshot');
    }
    const journal = (ctx as any).journal as ExecutionJournal;
    const snapshotId = journal.beginSnapshot();
    const entries = journal.readVisible(ctx.sessionId, snapshotId, undefined);
    const state = runner.getState();
    const serializableState = serializeRunState(state);
    const payload = {
      version: 1,
      sessionId: ctx.sessionId,
      event: ctx.event,
      wave: state.wave,
      state: serializableState,
      journal: entries,
      requestedChecks: (ctx as any).requestedChecks || [],
    } as const;
    await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8');
  }

  /**
   * Load a snapshot JSON from file and return it. Resume support can build on this.
   */
  public async loadSnapshotFromFile<T = unknown>(filePath: string): Promise<T> {
    const fs = await import('fs/promises');
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  }

  /**
   * Filter checks by tag filter
   */
  private filterChecksByTags(
    checks: string[],
    config: VisorConfig | undefined,
    tagFilter: import('./types/config').TagFilter | undefined
  ): string[] {
    // When no tag filter is specified, include only untagged checks by default.
    // Tagged checks are opt-in unless tag_filter is provided.
    return checks.filter(checkName => {
      const checkConfig = config?.checks?.[checkName];
      if (!checkConfig) {
        // If no config for this check, include it by default
        return true;
      }

      const checkTags = checkConfig.tags || [];

      // If no tag filter is specified, include only untagged checks.
      if (!tagFilter || (!tagFilter.include && !tagFilter.exclude)) {
        return checkTags.length === 0;
      }

      // If check has no tags and a tag filter is specified, include it (untagged checks always run)
      if (checkTags.length === 0) {
        return true;
      }

      // Check exclude tags first (if any exclude tag matches, skip the check)
      if (tagFilter.exclude && tagFilter.exclude.length > 0) {
        const hasExcludedTag = tagFilter.exclude.some(tag => checkTags.includes(tag));
        if (hasExcludedTag) return false;
      }

      // Check include tags (if specified, at least one must match)
      if (tagFilter.include && tagFilter.include.length > 0) {
        const hasIncludedTag = tagFilter.include.some(tag => checkTags.includes(tag));
        if (!hasIncludedTag) return false;
      }

      return true;
    });
  }

  /**
   * Create an error result in AnalysisResult format
   */
  private createErrorResult(
    repositoryInfo: import('./git-repository-analyzer').GitRepositoryInfo,
    errorMessage: string,
    startTime: number,
    timestamp: string,
    checksExecuted: string[]
  ): AnalysisResult {
    const executionTime = Date.now() - startTime;

    return {
      repositoryInfo,
      reviewSummary: {
        issues: [
          {
            file: 'system',
            line: 0,
            endLine: undefined,
            ruleId: 'system/error',
            message: errorMessage,
            severity: 'error',
            category: 'logic',
            suggestion: undefined,
            replacement: undefined,
          },
        ],
      },
      executionTime,
      timestamp,
      checksExecuted,
    };
  }

  /**
   * Convert GroupedCheckResults to ReviewSummary
   * Aggregates all check results into a single ReviewSummary
   */
  private convertGroupedResultsToReviewSummary(
    groupedResults: import('./reviewer').GroupedCheckResults,
    statistics?: import('./types/execution').ExecutionStatistics
  ): import('./reviewer').ReviewSummary {
    const { convertToReviewSummary } = require('./state-machine/execution/summary');
    return (convertToReviewSummary as any)(groupedResults as any, statistics as any) as any;
  }

  private webhookContextHasConversation(webhookContext: unknown): boolean {
    try {
      const webhookData = (webhookContext as any)?.webhookData;
      if (!(webhookData instanceof Map)) return false;

      for (const payload of webhookData.values()) {
        const value = payload as Record<string, unknown>;
        if (
          value?.conversation ||
          value?.slack_conversation ||
          value?.mcp_conversation ||
          value?.telegram_conversation ||
          value?.teams_conversation ||
          value?.whatsapp_conversation ||
          value?.email_conversation
        ) {
          return true;
        }
      }
    } catch {
      // Conversation detection is best effort; fall back to the normal git gate.
    }
    return false;
  }

  /**
   * Evaluate failure conditions for a check result
   *
   * This method provides backward compatibility with the legacy engine by
   * delegating to the FailureConditionEvaluator.
   *
   * @param checkName - The name of the check being evaluated
   * @param reviewSummary - The review summary containing check results
   * @param config - The Visor configuration containing failure conditions
   * @param previousOutputs - Optional previous check outputs for cross-check conditions
   * @param authorAssociation - Optional GitHub author association for permission checks
   * @returns Array of failure condition evaluation results
   */
  async evaluateFailureConditions(
    checkName: string,
    reviewSummary: import('./reviewer').ReviewSummary,
    config: VisorConfig,
    previousOutputs?: Record<string, import('./reviewer').ReviewSummary>,
    authorAssociation?: string
  ): Promise<import('./types/config').FailureConditionResult[]> {
    const { FailureConditionEvaluator } = await import('./failure-condition-evaluator');
    const evaluator = new FailureConditionEvaluator();
    const { addEvent } = await import('./telemetry/trace-helpers');
    const { addFailIfTriggered } = await import('./telemetry/metrics');

    // Extract check configuration
    const checkConfig = config.checks?.[checkName];
    if (!checkConfig) {
      return [];
    }

    // Schema can be string or Record<string, unknown>, convert to string for evaluation
    const rawSchema = checkConfig.schema || 'code-review';
    const checkSchema = typeof rawSchema === 'string' ? rawSchema : 'code-review';
    const checkGroup = checkConfig.group || 'default';

    // Handle both fail_if (simple string) and failure_conditions (complex object)
    const results: import('./types/config').FailureConditionResult[] = [];

    // Evaluate global fail_if
    if (config.fail_if) {
      const failed = await evaluator.evaluateSimpleCondition(
        checkName,
        checkSchema,
        checkGroup,
        reviewSummary,
        config.fail_if,
        previousOutputs || {}
      );

      // Telemetry events + metric
      try {
        addEvent('fail_if.evaluated', {
          'visor.check.id': checkName,
          scope: 'global',
          expression: String(config.fail_if),
          result: failed ? 'triggered' : 'not_triggered',
        });
        if (failed) {
          addEvent('fail_if.triggered', {
            'visor.check.id': checkName,
            scope: 'global',
            expression: String(config.fail_if),
          });
          addFailIfTriggered(checkName, 'global');
        }
      } catch {}

      results.push({
        conditionName: 'global_fail_if',
        failed,
        expression: config.fail_if,
        message: failed ? `Global failure condition met: ${config.fail_if}` : undefined,
        severity: 'error',
        haltExecution: false,
      });
    }

    // Evaluate check-specific fail_if (overrides global if present)
    if (checkConfig.fail_if) {
      const failed = await evaluator.evaluateSimpleCondition(
        checkName,
        checkSchema,
        checkGroup,
        reviewSummary,
        checkConfig.fail_if,
        previousOutputs || {}
      );

      // Telemetry events + metric
      try {
        addEvent('fail_if.evaluated', {
          'visor.check.id': checkName,
          scope: 'check',
          expression: String(checkConfig.fail_if),
          result: failed ? 'triggered' : 'not_triggered',
        });
        if (failed) {
          addEvent('fail_if.triggered', {
            'visor.check.id': checkName,
            scope: 'check',
            expression: String(checkConfig.fail_if),
          });
          addFailIfTriggered(checkName, 'check');
        }
      } catch {}

      results.push({
        conditionName: `${checkName}_fail_if`,
        failed,
        expression: checkConfig.fail_if,
        message: failed ? `Check failure condition met: ${checkConfig.fail_if}` : undefined,
        severity: 'error',
        haltExecution: false,
      });
    }

    // Also evaluate legacy failure_conditions if present
    const globalConditions = config.failure_conditions;
    const checkConditions = checkConfig.failure_conditions;

    if (globalConditions || checkConditions) {
      const legacyResults = await evaluator.evaluateConditions(
        checkName,
        checkSchema,
        checkGroup,
        reviewSummary,
        globalConditions,
        checkConditions,
        previousOutputs,
        authorAssociation
      );
      results.push(...legacyResults);
    }

    return results;
  }

  /**
   * Get repository status
   * @returns Repository status information
   */
  async getRepositoryStatus(): Promise<{
    isGitRepository: boolean;
    branch?: string;
    hasChanges: boolean;
    filesChanged?: number;
  }> {
    try {
      const { GitRepositoryAnalyzer } = await import('./git-repository-analyzer');
      const analyzer = new GitRepositoryAnalyzer(this.workingDirectory);
      const info = await analyzer.analyzeRepository();

      return {
        isGitRepository: info.isGitRepository,
        branch: info.head, // Use head as branch name
        hasChanges: info.isGitRepository && (info.files?.length > 0 || false),
        filesChanged: info.isGitRepository ? info.files?.length || 0 : 0,
      };
    } catch {
      return {
        isGitRepository: false,
        hasChanges: false,
      };
    }
  }

  /**
   * Check if current directory is a git repository
   * @returns True if git repository, false otherwise
   */
  async isGitRepository(): Promise<boolean> {
    const status = await this.getRepositoryStatus();
    return status.isGitRepository;
  }

  /**
   * Get list of available check types
   * @returns Array of check type names
   */
  static getAvailableCheckTypes(): string[] {
    const { CheckProviderRegistry } = require('./providers/check-provider-registry');
    const registry = CheckProviderRegistry.getInstance();
    return registry.getAvailableProviders();
  }

  /**
   * Validate check types and return valid/invalid lists
   * @param checks - Array of check type names to validate
   * @returns Object with valid and invalid check types
   */
  static validateCheckTypes(checks: string[]): { valid: string[]; invalid: string[] } {
    const availableTypes = StateMachineExecutionEngine.getAvailableCheckTypes();
    const valid: string[] = [];
    const invalid: string[] = [];

    for (const check of checks) {
      if (availableTypes.includes(check)) {
        valid.push(check);
      } else {
        invalid.push(check);
      }
    }

    return { valid, invalid };
  }

  /**
   * Format the status column for execution statistics
   * Used by execution-statistics-formatting tests
   */
  private formatStatusColumn(stats: import('./types/execution').CheckExecutionStats): string {
    if (stats.skipped) {
      // Format skip reason
      if (stats.skipReason === 'if_condition') {
        return '⏭ if';
      } else if (stats.skipReason === 'fail_fast') {
        return '⏭ ff';
      } else if (stats.skipReason === 'dependency_failed') {
        return '⏭ dep';
      }
      return '⏭';
    }

    const totalRuns = stats.totalRuns;
    const successfulRuns = stats.successfulRuns;
    const failedRuns = stats.failedRuns;

    if (failedRuns > 0 && successfulRuns > 0) {
      // Mixed results
      return `✔/✖ ${successfulRuns}/${totalRuns}`;
    } else if (failedRuns > 0) {
      // All failed
      return totalRuns === 1 ? '✖' : `✖ ×${totalRuns}`;
    } else {
      // All successful
      return totalRuns === 1 ? '✔' : `✔ ×${totalRuns}`;
    }
  }

  /**
   * Format the details column for execution statistics
   * Used by execution-statistics-formatting tests
   */
  private formatDetailsColumn(stats: import('./types/execution').CheckExecutionStats): string {
    const parts: string[] = [];

    // Add outputs produced
    if (stats.outputsProduced !== undefined && stats.outputsProduced > 0) {
      parts.push(`→${stats.outputsProduced}`);
    }

    // Add critical issues
    if (stats.issuesBySeverity.critical > 0) {
      parts.push(`${stats.issuesBySeverity.critical}🔴`);
    }

    // Add error issues (only if no critical)
    if (stats.issuesBySeverity.error > 0 && stats.issuesBySeverity.critical === 0) {
      parts.push(`${stats.issuesBySeverity.error}❌`);
    }

    // Add warnings
    if (stats.issuesBySeverity.warning > 0) {
      parts.push(`${stats.issuesBySeverity.warning}⚠️`);
    }

    // Add info issues (only if no critical/error/warning)
    if (
      stats.issuesBySeverity.info > 0 &&
      stats.issuesBySeverity.critical === 0 &&
      stats.issuesBySeverity.error === 0 &&
      stats.issuesBySeverity.warning === 0
    ) {
      parts.push(`${stats.issuesBySeverity.info}💡`);
    }

    // Add error message if present
    if (stats.errorMessage) {
      parts.push(this.truncate(stats.errorMessage, 40));
    }

    // Add skip condition if present
    if (stats.skipCondition) {
      parts.push(this.truncate(stats.skipCondition, 40));
    }

    return parts.join(' ');
  }

  /**
   * Truncate a string to a maximum length
   * Used by formatDetailsColumn
   */
  private truncate(str: string, maxLength: number): string {
    if (str.length <= maxLength) {
      return str;
    }
    return str.substring(0, maxLength - 3) + '...';
  }
}

/** Convert RunState with Maps/Sets into a JSON-safe form */
function serializeRunState(state: import('./types/engine').RunState) {
  return {
    ...state,
    levelQueue: state.levelQueue,
    eventQueue: state.eventQueue,
    activeDispatches: Array.from(state.activeDispatches.entries()),
    completedChecks: Array.from(state.completedChecks.values()),
    stats: Array.from(state.stats.entries()),
    historyLog: state.historyLog,
    forwardRunGuards: Array.from(state.forwardRunGuards.values()),
    currentLevelChecks: Array.from(state.currentLevelChecks.values()),
    currentWaveCompletions: Array.from(
      ((state as any).currentWaveCompletions as Set<string> | undefined) || []
    ),
    // failedChecks is an internal Set added by stats/dispatch layers; keep it if present
    failedChecks: Array.from(((state as any).failedChecks as Set<string> | undefined) || []),
    pendingRunScopes: Array.from((state.pendingRunScopes || new Map()).entries()).map(([k, v]) => [
      k,
      v,
    ]),
  };
}

export type SnapshotJson = {
  version: number;
  sessionId: string;
  event?: import('./types/config').EventTrigger;
  wave?: number;
  state: any;
  journal: import('./snapshot-store').JournalEntry[];
  requestedChecks?: string[];
  meta?: Record<string, unknown>;
};

/**
 * Resume execution from a previously saved snapshot (experimental).
 * Frontends are started to mirror executeGroupedChecks behavior so integrations
 * like Slack can handle CheckCompleted/HumanInputRequested events during resume.
 */
export async function resumeFromSnapshot(
  engine: StateMachineExecutionEngine,
  snapshot: SnapshotJson,
  config: VisorConfig,
  opts?: { debug?: boolean; maxParallelism?: number; failFast?: boolean; webhookContext?: any }
): Promise<import('./types/execution').ExecutionResult> {
  // Recompute PRInfo from the current repository
  const { GitRepositoryAnalyzer } = await import('./git-repository-analyzer');
  const analyzer = new GitRepositoryAnalyzer(process.cwd());
  const repoInfo = await analyzer.analyzeRepository();
  const prInfo = analyzer.toPRInfo(repoInfo);

  const context = (engine as any).buildEngineContext(
    config,
    prInfo,
    opts?.debug,
    opts?.maxParallelism,
    opts?.failFast,
    snapshot.requestedChecks
  ) as import('./types/engine').EngineContext;

  // Initialize workspace isolation (if enabled) - same as executeGroupedChecks
  const { initializeWorkspace } = require('./state-machine/context/build-engine-context');
  await initializeWorkspace(context);

  // Propagate existing executionContext (hooks, octokit, webhookContext, slack, etc.)
  try {
    const prevExecCtx: any = (engine as any).getExecutionContext?.() || {};
    (context as any).executionContext = prevExecCtx;
  } catch {}

  // Restore journal entries
  try {
    const journal = (context as any).journal as ExecutionJournal;
    for (const e of snapshot.journal || []) {
      journal.commitEntry({
        // Re-hydrate all entries under the NEW sessionId for this resume run.
        // This ensures helpers like output history and chat_history see both
        // pre-snapshot and post-resume outputs as a single logical session.
        sessionId: (context as any).sessionId,
        scope: e.scope,
        checkId: e.checkId,
        result: e.result,
        event: e.event,
      });
    }
  } catch {}

  // Adopt webhookContext and other execution context patches if provided
  try {
    const prev: any = (engine as any).getExecutionContext?.() || {};
    (engine as any).setExecutionContext?.({ ...prev, webhookContext: opts?.webhookContext });
    // Reflect merged executionContext into active engine context
    try {
      (context as any).executionContext = (engine as any).getExecutionContext?.();
    } catch {}
  } catch {}

  // Optional frontends (Slack, GitHub, etc.) – mirror executeGroupedChecks
  let frontendsHost: any | undefined;
  if (Array.isArray((config as any).frontends) && (config as any).frontends.length > 0) {
    try {
      const { EventBus } = await import('./event-bus/event-bus');
      const { FrontendsHost } = await import('./frontends/host');
      const bus = new EventBus();
      (context as any).eventBus = bus;
      frontendsHost = new FrontendsHost(bus, logger);

      if (process.env.VISOR_DEBUG === 'true') {
        try {
          const fns = ((config as any).frontends || []).map((f: any) => ({
            name: f?.name,
            hasConfig: !!f?.config,
            cfg: f?.config || undefined,
          }));
          logger.info(`[Frontends] Loading specs: ${JSON.stringify(fns)}`);
        } catch {}
      }

      await frontendsHost.load((config as any).frontends);

      // Derive repo/pr/headSha and octokit if available
      let owner: string | undefined;
      let name: string | undefined;
      let prNum: number | undefined;
      let headSha: string | undefined;
      try {
        const anyInfo: any = prInfo as any;
        owner =
          anyInfo?.eventContext?.repository?.owner?.login ||
          process.env.GITHUB_REPOSITORY?.split('/')?.[0];
        name =
          anyInfo?.eventContext?.repository?.name || process.env.GITHUB_REPOSITORY?.split('/')?.[1];
        prNum = typeof anyInfo?.number === 'number' ? anyInfo.number : undefined;
        headSha = anyInfo?.eventContext?.pull_request?.head?.sha || process.env.GITHUB_SHA;
      } catch {}
      const repoObj = owner && name ? { owner, name } : undefined;
      const octokit = (engine as any).getExecutionContext?.()?.octokit;

      // Fallback: if headSha is missing but we have PR info and octokit, fetch it
      if (
        !headSha &&
        repoObj &&
        prNum &&
        octokit &&
        typeof octokit.rest?.pulls?.get === 'function'
      ) {
        try {
          const { data } = await octokit.rest.pulls.get({
            owner: repoObj.owner,
            repo: repoObj.name,
            pull_number: prNum,
          });
          headSha = (data && (data as any).head && (data as any).head.sha) || headSha;
        } catch {
          // ignore; headSha remains undefined
        }
      }

      // Make the event bus available to providers via executionContext
      try {
        const prevExec: any = (engine as any).getExecutionContext?.() || {};
        (engine as any).setExecutionContext?.({ ...prevExec, eventBus: bus });
        try {
          (context as any).executionContext = (engine as any).getExecutionContext?.();
        } catch {}
      } catch {}

      // Capture trace info while the OTel span is active
      let resumeTraceId: string | undefined;
      try {
        const { trace: lazyTrace, context: lazyCtx } = await import('./telemetry/lazy-otel');
        const activeSpan = lazyTrace.getSpan(lazyCtx.active());
        resumeTraceId = activeSpan?.spanContext()?.traceId;
      } catch {}

      await frontendsHost.startAll(() => ({
        eventBus: bus,
        logger,
        // Provide the active config so frontends can read groups, etc.
        config,
        // Explicit visorConfig for ActiveFrontend auto-wiring
        visorConfig: config,
        run: {
          runId: (context as any).sessionId,
          repo: repoObj,
          pr: prNum,
          headSha,
          traceId: resumeTraceId,
          event: (context as any).event || (prInfo as any)?.eventType,
          actor:
            (prInfo as any)?.eventContext?.sender?.login ||
            (typeof process.env.GITHUB_ACTOR === 'string' ? process.env.GITHUB_ACTOR : undefined),
        },
        octokit,
        webhookContext: (engine as any).getExecutionContext?.()?.webhookContext,
        // Surface any injected test doubles for Slack as well
        slack:
          (engine as any).getExecutionContext?.()?.slack ||
          (engine as any).getExecutionContext?.()?.slackClient,
      }));

      // Snapshot-on-human-input support for resumed runs
      try {
        bus.on('HumanInputRequested', async (envelope: any) => {
          try {
            const ev = (envelope && envelope.payload) || envelope;
            // Determine channel/thread from event or inbound payload
            let channel: string | undefined = ev?.channel;
            let threadTs: string | undefined = ev?.threadTs;
            if (!channel || !threadTs) {
              try {
                const anyCfg: any = config || {};
                const slackCfg: any = anyCfg.slack || {};
                const endpoint: string = slackCfg.endpoint || '/bots/slack/support';
                const map = (engine as any).getExecutionContext?.()?.webhookContext?.webhookData as
                  | Map<string, unknown>
                  | undefined;
                const payload: any = map?.get(endpoint);
                const e: any = payload?.event;
                const derivedTs = String(e?.thread_ts || e?.ts || e?.event_ts || '');
                const derivedCh = String(e?.channel || '');
                if (derivedCh && derivedTs) {
                  channel = channel || derivedCh;
                  threadTs = threadTs || derivedTs;
                }
              } catch {}
            }

            const checkId = String(ev?.checkId || 'unknown');
            const threadKey =
              ev?.threadKey || (channel && threadTs ? `${channel}:${threadTs}` : 'session');
            const baseDir =
              process.env.VISOR_SNAPSHOT_DIR || path.resolve(process.cwd(), '.visor', 'snapshots');
            fs.mkdirSync(baseDir, { recursive: true });
            const filePath = path.join(baseDir, `${threadKey}-${checkId}.json`);
            await engine.saveSnapshotToFile(filePath);
            logger.info(`[Snapshot] Saved run snapshot: ${filePath}`);
            try {
              await bus.emit({
                type: 'SnapshotSaved',
                checkId: ev?.checkId || 'unknown',
                channel,
                threadTs,
                threadKey,
                filePath,
              });
            } catch {}
          } catch (e) {
            logger.warn(
              `[Snapshot] Failed to save snapshot on HumanInputRequested: ${
                e instanceof Error ? e.message : String(e)
              }`
            );
          }
        });
      } catch {}
    } catch (err) {
      logger.warn(
        `[Frontends] Failed to initialize frontends (resumeFromSnapshot): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  // Create runner and hydrate state
  // For resume flows, we treat the snapshot's journal as prior history and
  // start a fresh run from the normal Init → PlanReady → WavePlanning cycle.
  // This avoids resuming mid-wave and accidentally re-running stale checks
  // (e.g., chat replies) before new input is incorporated.
  const runner = new (require('./state-machine/runner').StateMachineRunner)(
    context,
    (engine as any).debugServer
  );
  (engine as any)._lastContext = context;
  (engine as any)._lastRunner = runner;

  const result = await runner.run();

  // Stop frontends if started
  if (frontendsHost && typeof frontendsHost.stopAll === 'function') {
    try {
      await frontendsHost.stopAll();
    } catch {}
  }

  // Cleanup AI sessions after execution
  try {
    const { SessionRegistry } = await import('./session-registry');
    const sessionRegistry = SessionRegistry.getInstance();
    await sessionRegistry.clearAllSessions();
  } catch (error) {
    logger.debug(`[StateMachine] Failed to cleanup sessions: ${error}`);
  }

  return result;
}
