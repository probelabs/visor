import { assistantCompletionCheck, completionConfig } from '../decisions/completion-check';
import { runIntentRouter } from '../decisions/run-intent-router';
import { remoteSandbox } from '../sandbox/remote-context';
import { validateRemoteAI } from '../sandbox/remote-ai-tools';
import { CheckProvider, CheckProviderConfig } from './check-provider.interface';
import { PRInfo } from '../pr-analyzer';
import { responseRecoveryOptions } from '../response-recovery';
import { ReviewSummary } from '../reviewer';
import { resolveSkillGrant, applySkillCeiling, narrowSkillTools } from '../policy/skill-policy';
import { AIReviewService, AIReviewConfig } from '../ai-review-service';
import { EnvironmentResolver } from '../utils/env-resolver';
import { IssueFilter } from '../issue-filter';
import { createExtendedLiquid } from '../liquid-extensions';
import fs from 'fs/promises';
import fsSync from 'fs';
import { execFileSync } from 'child_process';
import path from 'path';
import { trace, context as otContext } from '../telemetry/lazy-otel';
import {
  captureCheckInputContext,
  captureCheckOutput,
  captureProviderCall,
  sanitizeContextForTelemetry,
} from '../telemetry/state-capture';
import { CustomToolsSSEServer } from './mcp-custom-sse-server';
import { CustomToolDefinition } from '../types/config';
import { logger } from '../logger';
import {
  isWorkflowToolReference,
  WorkflowToolReference,
  WorkflowToolContext,
} from './workflow-tool-executor';
import { resolveTools } from '../utils/tool-resolver';
import { createSecureSandbox, compileAndRun } from '../utils/sandbox';
import type Sandbox from '@nyariv/sandboxjs';
import { getScheduleToolDefinition } from '../scheduler/schedule-tool';
import { getTaskProgressToolDefinition } from '../agent-protocol/task-progress-tool';
// Legacy Slack context extraction for backwards compatibility
import { extractSlackContext } from '../slack/schedule-tool-handler';
import { formatUserFacingExecutionError } from '../utils/user-facing-error';

const LUNA_READONLY_PROFILE = 'luna-xhigh-readonly-v1' as const;
const LUNA_READONLY_TOOLS = ['search', 'extract', 'listFiles'] as const;
const LUNA_ISOLATED_WRITER_PROFILE = 'luna-xhigh-isolated-writer-v1' as const;
const LUNA_WRITER_TOOLS = ['search', 'extract', 'listFiles'] as const;

// Keep AI settings and prompt templates on the same dependency view.
function dependencyOutputs(results?: Map<string, ReviewSummary>) {
  return Object.fromEntries(
    Array.from(results ?? [], ([name, result]) => {
      const { output } = result as ReviewSummary & { output?: unknown };
      return [name, output === undefined ? result : output];
    })
  );
}

function gitOutput(worktreePath: string, args: string[]): string {
  return execFileSync('git', ['-C', worktreePath, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function resolveIsolatedWriterWorktree(
  selector: string,
  dependencyResults: Map<string, ReviewSummary> | undefined,
  sessionInfo: {
    parentSessionId?: string;
    reuseSession?: boolean;
  } & import('./check-provider.interface').ExecutionContext,
  aiConfig: AIReviewConfig
): string {
  if (
    selector.length === 0 ||
    selector !== selector.trim() ||
    selector.includes('{{') ||
    selector.includes('}}')
  ) {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} requires a literal dependency check id in codex_working_directory_from`
    );
  }
  if (!dependencyResults) {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} requires dependency results for ${selector}`
    );
  }
  const dependency = dependencyResults.get(selector) as
    | (ReviewSummary & { output?: unknown })
    | undefined;
  const output = dependency?.output;
  if (
    !dependency ||
    (Array.isArray(dependency.issues) && dependency.issues.length > 0) ||
    !output ||
    typeof output !== 'object' ||
    Array.isArray(output)
  ) {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects missing or failed checkout dependency ${selector}`
    );
  }
  const checkout = output as Record<string, unknown>;
  if (
    checkout.success !== true ||
    checkout.is_worktree !== true ||
    typeof checkout.path !== 'string' ||
    !path.isAbsolute(checkout.path) ||
    typeof checkout.commit !== 'string' ||
    checkout.commit.length === 0 ||
    typeof checkout.worktree_id !== 'string' ||
    checkout.worktree_id.length === 0
  ) {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects incomplete checkout dependency ${selector}`
    );
  }

  const parentContext = (sessionInfo as any)?._parentContext;
  const canonicalCandidate = parentContext?.workingDirectory;
  if (typeof canonicalCandidate !== 'string' || canonicalCandidate.length === 0) {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} requires the canonical integration root in execution context`
    );
  }

  let canonicalRoot: string;
  let selectedRoot: string;
  try {
    canonicalRoot = fsSync.realpathSync(canonicalCandidate);
    selectedRoot = fsSync.realpathSync(checkout.path);
    if (!fsSync.statSync(selectedRoot).isDirectory()) throw new Error('not a directory');
  } catch {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects an unresolved checkout worktree ${checkout.path}`
    );
  }
  if (selectedRoot === canonicalRoot) {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects a checkout worktree equal to the canonical integration root`
    );
  }

  try {
    if (gitOutput(selectedRoot, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
      throw new Error('not a git worktree');
    }
    const gitRoot = fsSync.realpathSync(gitOutput(selectedRoot, ['rev-parse', '--show-toplevel']));
    if (gitRoot !== selectedRoot) throw new Error('git root mismatch');
    const head = gitOutput(selectedRoot, ['rev-parse', 'HEAD']);
    if (head !== checkout.commit) throw new Error('checkout commit mismatch');
    const worktreePaths = gitOutput(selectedRoot, ['worktree', 'list', '--porcelain'])
      .split('\n')
      .filter(line => line.startsWith('worktree '))
      .map(line => line.slice('worktree '.length))
      .map(candidate => {
        try {
          return fsSync.realpathSync(candidate);
        } catch {
          return candidate;
        }
      });
    if (!worktreePaths.includes(selectedRoot)) throw new Error('git worktree listing mismatch');
  } catch (error) {
    throw new Error(
      `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects checkout dependency ${selector}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  // These values are internal, selector-derived bindings. They are copied to
  // AIReviewService only after the dependency and Git checks above succeed.
  (aiConfig as any).path = selectedRoot;
  (aiConfig as any).cwd = selectedRoot;
  (aiConfig as any).workspacePath = selectedRoot;
  (aiConfig as any).allowedFolders = [selectedRoot];
  aiConfig.codexWorkingDirectoryFrom = selector;
  return selectedRoot;
}

/**
 * AI-powered check provider using probe agent
 */
export class AICheckProvider extends CheckProvider {
  private aiReviewService: AIReviewService;
  private liquidEngine: ReturnType<typeof createExtendedLiquid>;
  private sandbox: Sandbox | null = null;

  constructor() {
    super();
    this.aiReviewService = new AIReviewService();
    this.liquidEngine = createExtendedLiquid();
  }

  getName(): string {
    return 'ai';
  }

  getDescription(): string {
    return 'AI-powered code review using Google Gemini, Anthropic Claude, OpenAI GPT, or AWS Bedrock models';
  }

  /** Lightweight debug helper to avoid importing logger here */
  private logDebug(msg: string): void {
    try {
      if (process.env.VISOR_DEBUG === 'true') {
        // eslint-disable-next-line no-console
        console.debug(msg);
      }
    } catch {
      // Best-effort only
    }
  }

  /** Detect Slack webhook payload and build a lightweight slack context for templates */
  private buildSlackEventContext(
    context?: import('./check-provider.interface').ExecutionContext,
    config?: CheckProviderConfig,
    prInfo?: PRInfo
  ): Record<string, unknown> {
    try {
      const aiCfg: any = config?.ai || {};
      if (aiCfg.skip_slack_context === true) return {};
      const webhook = context?.webhookContext;
      const map = webhook?.webhookData;
      if (!map || !(map instanceof Map)) return {};
      // In Slack socket mode we store the payload under the configured endpoint key.
      // For template purposes, it is sufficient to inspect the first payload.
      const first = Array.from(map.values())[0] as any;
      if (!first || typeof first !== 'object') return {};
      const ev = first.event;
      const slackConv = first.slack_conversation;
      const telegramConv = first.telegram_conversation;
      const conv = slackConv || telegramConv;
      if (!ev && !conv) return {};
      // Attach conversation to prInfo so downstream helpers (XML context) can use it
      if (conv && prInfo) {
        try {
          (prInfo as any).slackConversation = conv;
        } catch {
          // best-effort only
        }
      }
      // Attach active tasks for AI awareness of in-progress work
      if (first.active_tasks && prInfo) {
        try {
          (prInfo as any).activeTasks = first.active_tasks;
        } catch {}
      }
      // Build transport-specific context
      const transportCtx = slackConv
        ? { slack: { event: ev, conversation: slackConv } }
        : { telegram: { event: ev, conversation: telegramConv } };
      return { ...transportCtx, conversation: conv };
    } catch {
      return {};
    }
  }

  async validateConfig(config: unknown): Promise<boolean> {
    if (!config || typeof config !== 'object') {
      return false;
    }

    const cfg = config as CheckProviderConfig;

    // Type must be 'ai'
    if (cfg.type !== 'ai') {
      return false;
    }

    // Check for prompt or focus
    const prompt = cfg.prompt || cfg.focus;
    if (typeof prompt !== 'string') {
      return false;
    }

    // Focus is now config-driven - any string value is acceptable
    // No validation needed here as focus is just a hint to the AI

    // Validate AI provider config if present
    if (cfg.ai) {
      if (
        cfg.ai.codex_execution_profile !== undefined &&
        cfg.ai.codex_execution_profile !== LUNA_READONLY_PROFILE &&
        cfg.ai.codex_execution_profile !== LUNA_ISOLATED_WRITER_PROFILE
      ) {
        return false;
      }
      if (cfg.ai.codex_execution_profile === LUNA_READONLY_PROFILE) {
        const profileAi = cfg.ai as any;
        if (
          profileAi.provider !== undefined ||
          (profileAi.model !== undefined && profileAi.model !== 'gpt-5.6-luna') ||
          profileAi.retry !== undefined ||
          profileAi.fallback !== undefined ||
          profileAi.allowEdit === true ||
          profileAi.allowBash === true ||
          profileAi.bashConfig !== undefined ||
          profileAi.enableDelegate === true ||
          profileAi.enableTasks === true ||
          profileAi.enableExecutePlan === true ||
          profileAi.disableTools === true ||
          (profileAi.allowedTools !== undefined &&
            (!Array.isArray(profileAi.allowedTools) ||
              profileAi.allowedTools.length !== LUNA_READONLY_TOOLS.length ||
              profileAi.allowedTools.some(
                (tool: unknown, index: number) => tool !== LUNA_READONLY_TOOLS[index]
              ))) ||
          (Array.isArray(profileAi.extra_allowed_folders) &&
            profileAi.extra_allowed_folders.length > 0) ||
          (profileAi.mcpServers && Object.keys(profileAi.mcpServers).length > 0) ||
          ((cfg as any).ai_mcp_servers && Object.keys((cfg as any).ai_mcp_servers).length > 0) ||
          (cfg as any).ai_mcp_servers_js ||
          (cfg as any).ai_custom_tools ||
          (cfg as any).ai_custom_tools_js ||
          (cfg as any).ai_bash_config_js ||
          (cfg as any).ai_extra_allowed_folders_js
        ) {
          return false;
        }
      }
      if (cfg.ai.codex_execution_profile === LUNA_ISOLATED_WRITER_PROFILE) {
        const profileAi = cfg.ai as any;
        const selector = profileAi.codex_working_directory_from;
        if (
          typeof selector !== 'string' ||
          selector.length === 0 ||
          selector !== selector.trim() ||
          selector.includes('{{') ||
          selector.includes('}}') ||
          (profileAi.provider !== undefined && profileAi.provider !== 'codex') ||
          (profileAi.model !== undefined && profileAi.model !== 'gpt-5.6-luna') ||
          profileAi.allowEdit === false ||
          profileAi.allowBash === true ||
          profileAi.bashConfig !== undefined ||
          profileAi.retry !== undefined ||
          profileAi.fallback !== undefined ||
          profileAi.enableDelegate === true ||
          profileAi.enableTasks === true ||
          profileAi.enableExecutePlan === true ||
          profileAi.disableTools === true ||
          (profileAi.allowedTools !== undefined &&
            (!Array.isArray(profileAi.allowedTools) ||
              profileAi.allowedTools.length !== LUNA_WRITER_TOOLS.length ||
              profileAi.allowedTools.some(
                (tool: unknown, index: number) => tool !== LUNA_WRITER_TOOLS[index]
              ))) ||
          (profileAi.mcpServers && Object.keys(profileAi.mcpServers).length > 0) ||
          profileAi.path !== undefined ||
          profileAi.cwd !== undefined ||
          profileAi.workspacePath !== undefined ||
          profileAi.allowedFolders !== undefined ||
          (cfg as any).workingDirectory !== undefined ||
          ((cfg as any).ai_provider !== undefined && (cfg as any).ai_provider !== 'codex') ||
          ((cfg as any).ai_model !== undefined && (cfg as any).ai_model !== 'gpt-5.6-luna') ||
          (cfg as any).reuse_ai_session === true ||
          typeof (cfg as any).reuse_ai_session === 'string' ||
          (cfg as any).ai_mcp_servers ||
          (cfg as any).ai_mcp_servers_js ||
          (cfg as any).ai_custom_tools ||
          (cfg as any).ai_custom_tools_js ||
          (cfg as any).ai_bash_config_js ||
          (cfg as any).ai_extra_allowed_folders_js
        ) {
          return false;
        }
      }
      if (
        cfg.ai.provider &&
        !['google', 'anthropic', 'openai', 'bedrock', 'mock', 'codex'].includes(
          cfg.ai.provider as string
        )
      ) {
        return false;
      }

      // Validate mcpServers if present
      if (cfg.ai.mcpServers) {
        if (!this.validateMcpServers(cfg.ai.mcpServers)) {
          return false;
        }
      }
    }

    if (
      (cfg.ai?.codex_execution_profile === LUNA_READONLY_PROFILE ||
        cfg.ai?.codex_execution_profile === LUNA_ISOLATED_WRITER_PROFILE) &&
      (((cfg as any).ai_provider !== undefined && (cfg as any).ai_provider !== 'codex') ||
        ((cfg as any).ai_model !== undefined && (cfg as any).ai_model !== 'gpt-5.6-luna') ||
        (cfg as any).reuse_ai_session === true ||
        typeof (cfg as any).reuse_ai_session === 'string')
    ) {
      // Top-level provider/model/session reuse settings are resolved during
      // execution, but a profile-selected check can reject them early.
      if (
        cfg.ai?.codex_execution_profile === LUNA_READONLY_PROFILE ||
        cfg.ai?.codex_execution_profile === LUNA_ISOLATED_WRITER_PROFILE
      )
        return false;
    }

    // Validate check-level MCP servers if present
    const checkLevelMcpServers = (cfg as CheckProviderConfig & { ai_mcp_servers?: unknown })
      .ai_mcp_servers;
    if (checkLevelMcpServers) {
      if (!this.validateMcpServers(checkLevelMcpServers)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Validate MCP servers configuration
   */
  private validateMcpServers(mcpServers: unknown): boolean {
    if (typeof mcpServers !== 'object' || mcpServers === null) {
      return false;
    }

    for (const serverConfig of Object.values(mcpServers)) {
      if (!serverConfig || typeof serverConfig !== 'object') {
        return false;
      }
      const config = serverConfig as { command?: unknown; args?: unknown };
      if (typeof config.command !== 'string') {
        return false;
      }
      if (config.args !== undefined && !Array.isArray(config.args)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Group files by their file extension for template context
   */
  private groupFilesByExtension(
    files: import('../pr-analyzer').PRFile[]
  ): Record<string, import('../pr-analyzer').PRFile[]> {
    const grouped: Record<string, import('../pr-analyzer').PRFile[]> = {};

    files.forEach(file => {
      const parts = file.filename.split('.');
      const ext = parts.length > 1 ? parts.pop()?.toLowerCase() || 'noext' : 'noext';
      if (!grouped[ext]) {
        grouped[ext] = [];
      }
      grouped[ext].push(file);
    });

    return grouped;
  }

  /**
   * Process prompt configuration to resolve final prompt string
   */
  private async processPrompt(
    promptConfig: string,
    prInfo: PRInfo,
    eventContext?: Record<string, unknown>,
    dependencyResults?: Map<string, ReviewSummary>,
    outputHistory?: Map<string, unknown[]>,
    args?: Record<string, unknown>,
    workflowInputs?: Record<string, unknown>
  ): Promise<string> {
    let promptContent: string;

    // Auto-detect if it's a file path or inline content
    if (await this.isFilePath(promptConfig)) {
      promptContent = await this.loadPromptFromFile(promptConfig);
    } else {
      promptContent = promptConfig;
    }

    // Process Liquid templates in the prompt
    return await this.renderPromptTemplate(
      promptContent,
      prInfo,
      eventContext,
      dependencyResults,
      outputHistory,
      args,
      workflowInputs
    );
  }

  /**
   * Detect if a string is likely a file path and if the file exists
   */
  private async isFilePath(str: string): Promise<boolean> {
    // Quick checks to exclude obvious non-file-path content
    if (!str || str.trim() !== str || str.length > 512) {
      return false;
    }

    // Exclude strings that are clearly content (contain common content indicators)
    // But be more careful with paths that might contain common words as directory names
    if (
      /\s{2,}/.test(str) || // Multiple consecutive spaces
      /\n/.test(str) || // Contains newlines
      /^(please|analyze|review|check|find|identify|look|search)/i.test(str.trim()) || // Starts with command words
      str.split(' ').length > 8 // Too many words for a typical file path
    ) {
      return false;
    }

    // For strings with path separators, be more lenient about common words
    // as they might be legitimate directory names
    if (!/[\/\\]/.test(str)) {
      // Only apply strict English word filter to non-path strings
      if (/\b(the|and|or|but|for|with|by|from|in|on|at|as)\b/i.test(str)) {
        return false;
      }
    }

    // Positive indicators for file paths
    const hasFileExtension = /\.[a-zA-Z0-9]{1,10}$/i.test(str);
    const hasPathSeparators = /[\/\\]/.test(str);
    const isRelativePath = /^\.{1,2}\//.test(str);
    const isAbsolutePath = path.isAbsolute(str);
    const hasTypicalFileChars = /^[a-zA-Z0-9._\-\/\\:~]+$/.test(str);

    // Must have at least one strong indicator
    if (!(hasFileExtension || isRelativePath || isAbsolutePath || hasPathSeparators)) {
      return false;
    }

    // Must contain only typical file path characters
    if (!hasTypicalFileChars) {
      return false;
    }

    // Additional validation for suspected file paths
    try {
      // Try to resolve and check if file exists
      let resolvedPath: string;

      if (path.isAbsolute(str)) {
        resolvedPath = path.normalize(str);
      } else {
        // Resolve relative to current working directory
        resolvedPath = path.resolve(process.cwd(), str);
      }

      // Check if file exists
      const fs = require('fs').promises;
      try {
        const stat = await fs.stat(resolvedPath);
        return stat.isFile();
      } catch {
        // File doesn't exist, but might still be a valid file path format
        // Return true if it has strong file path indicators
        return hasFileExtension && (isRelativePath || isAbsolutePath || hasPathSeparators);
      }
    } catch {
      return false;
    }
  }

  /**
   * Load prompt content from file with security validation
   */
  private async loadPromptFromFile(promptPath: string): Promise<string> {
    // Enforce .liquid file extension for all prompt files
    if (!promptPath.endsWith('.liquid')) {
      throw new Error('Prompt file must have .liquid extension');
    }

    let resolvedPath: string;

    if (path.isAbsolute(promptPath)) {
      // Absolute path - use as-is
      resolvedPath = promptPath;
    } else {
      // Relative path - resolve relative to current working directory
      resolvedPath = path.resolve(process.cwd(), promptPath);
    }

    // Security: For relative paths, ensure they don't escape the current directory
    if (!path.isAbsolute(promptPath)) {
      const normalizedPath = path.normalize(resolvedPath);
      const currentDir = path.resolve(process.cwd());
      if (!normalizedPath.startsWith(currentDir)) {
        throw new Error('Invalid prompt file path: path traversal detected');
      }
    }

    // Security: Check for obvious path traversal patterns
    if (promptPath.includes('../..')) {
      throw new Error('Invalid prompt file path: path traversal detected');
    }

    try {
      const promptContent = await fs.readFile(resolvedPath, 'utf-8');
      return promptContent;
    } catch (error) {
      throw new Error(
        `Failed to load prompt from ${resolvedPath}: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`
      );
    }
  }

  /**
   * Render Liquid template in prompt with comprehensive event context
   */
  private async renderPromptTemplate(
    promptContent: string,
    prInfo: PRInfo,
    eventContext?: Record<string, unknown>,
    dependencyResults?: Map<string, ReviewSummary>,
    outputHistory?: Map<string, unknown[]>,
    args?: Record<string, unknown>,
    workflowInputs?: Record<string, unknown>
  ): Promise<string> {
    // Build outputs_raw from -raw keys (aggregate parent values)
    const outputsRaw: Record<string, unknown> = {};
    if (dependencyResults) {
      for (const [k, v] of dependencyResults.entries()) {
        if (typeof k !== 'string') continue;
        if (k.endsWith('-raw')) {
          const name = k.slice(0, -4);
          const summary = v as ReviewSummary & { output?: unknown };
          outputsRaw[name] = summary.output !== undefined ? summary.output : summary;
        }
      }
    }

    // Note: We intentionally do NOT expose any special `fact_validation` object
    // in the template context. Templates should derive everything from
    // outputs / outputs_history / memory helpers to avoid hidden magic.

    // Create comprehensive template context with PR and event information
    const templateContext = {
      hints: eventContext?.__requestHints ?? {},
      // PR Information
      pr: {
        number: prInfo.number,
        title: prInfo.title,
        body: prInfo.body,
        author: prInfo.author,
        baseBranch: prInfo.base,
        headBranch: prInfo.head,
        isIncremental: prInfo.isIncremental,
        filesChanged: prInfo.files?.map(f => f.filename) || [],
        totalAdditions: prInfo.files?.reduce((sum, f) => sum + f.additions, 0) || 0,
        totalDeletions: prInfo.files?.reduce((sum, f) => sum + f.deletions, 0) || 0,
        totalChanges: prInfo.files?.reduce((sum, f) => sum + f.changes, 0) || 0,
        base: prInfo.base,
        head: prInfo.head,
      },

      // File Details
      files: prInfo.files || [],
      description: prInfo.body || '',

      // GitHub / webhook Event Context
      event: eventContext
        ? {
            name: eventContext.event_name || 'unknown',
            action: eventContext.action,
            isPullRequest: !prInfo.isIssue, // Set based on whether this is a PR or an issue

            // Repository Info
            repository: eventContext.repository
              ? {
                  owner: (eventContext.repository as { owner?: { login?: string } })?.owner?.login,
                  name: (eventContext.repository as { name?: string })?.name,
                  fullName: eventContext.repository
                    ? `${(eventContext.repository as { owner?: { login?: string } })?.owner?.login}/${(eventContext.repository as { name?: string })?.name}`
                    : undefined,
                }
              : undefined,

            // Comment Data (for comment events)
            comment: eventContext.comment
              ? {
                  body: (eventContext.comment as { body?: string })?.body,
                  author: (eventContext.comment as { user?: { login?: string } })?.user?.login,
                }
              : undefined,

            // Issue Data (for issue events)
            issue: eventContext.issue
              ? {
                  number: (eventContext.issue as { number?: number })?.number,
                  title: (eventContext.issue as { title?: string })?.title,
                  body: (eventContext.issue as { body?: string })?.body,
                  state: (eventContext.issue as { state?: string })?.state,
                  author: (eventContext.issue as { user?: { login?: string } })?.user?.login,
                  labels: (eventContext.issue as { labels?: unknown[] })?.labels || [],
                  assignees:
                    (
                      eventContext as { issue?: { assignees?: Array<{ login: string }> } }
                    )?.issue?.assignees?.map(a => a.login) || [],
                  createdAt: (eventContext.issue as { created_at?: string })?.created_at,
                  updatedAt: (eventContext.issue as { updated_at?: string })?.updated_at,
                  isPullRequest: !!(eventContext.issue as { pull_request?: unknown })?.pull_request,
                }
              : undefined,

            // Pull Request Event Data
            pullRequest: eventContext.pull_request
              ? {
                  number: (eventContext.pull_request as { number?: number })?.number,
                  state: (eventContext.pull_request as { state?: string })?.state,
                  draft: (eventContext.pull_request as { draft?: boolean })?.draft,
                  headSha: (eventContext.pull_request as { head?: { sha?: string } })?.head?.sha,
                  headRef: (eventContext.pull_request as { head?: { ref?: string } })?.head?.ref,
                  baseSha: (eventContext.pull_request as { base?: { sha?: string } })?.base?.sha,
                  baseRef: (eventContext.pull_request as { base?: { ref?: string } })?.base?.ref,
                }
              : undefined,

            // Raw event payload for advanced use cases
            payload: eventContext,
          }
        : undefined,

      // Slack conversation context (if provided via eventContext.slack)
      slack: (() => {
        try {
          const anyCtx = eventContext as any;
          const slack = anyCtx?.slack;
          if (slack && typeof slack === 'object') return slack;
        } catch {
          // ignore
        }
        return undefined;
      })(),

      // Unified conversation context across transports (Slack & GitHub)
      conversation: (() => {
        try {
          const anyCtx = eventContext as any;
          if (anyCtx?.slack?.conversation) return anyCtx.slack.conversation;
          if (anyCtx?.github?.conversation) return anyCtx.github.conversation;
          if (anyCtx?.conversation) return anyCtx.conversation;
        } catch {
          // ignore
        }
        return undefined;
      })(),

      // Utility data for templates
      utils: {
        // Date/time helpers
        now: new Date().toISOString(),
        today: new Date().toISOString().split('T')[0],

        // Dynamic file grouping by extension
        filesByExtension: this.groupFilesByExtension(prInfo.files || []),

        // File status categorizations
        addedFiles: (prInfo.files || []).filter(f => f.status === 'added'),
        modifiedFiles: (prInfo.files || []).filter(f => f.status === 'modified'),
        removedFiles: (prInfo.files || []).filter(f => f.status === 'removed'),
        renamedFiles: (prInfo.files || []).filter(f => f.status === 'renamed'),

        // Change analysis
        hasLargeChanges: (prInfo.files || []).some(f => f.changes > 50),
        totalFiles: (prInfo.files || []).length,
      },

      // Checks metadata for helpers like chat_history
      checks_meta: (() => {
        try {
          return (eventContext as any)?.__checksMeta || undefined;
        } catch {
          return undefined;
        }
      })(),

      // Previous check outputs (dependency results)
      // Expose raw output directly if available, otherwise expose the result as-is
      outputs: dependencyOutputs(dependencyResults),
      // Alias for consistency with other providers
      outputs_history: (() => {
        const hist: Record<string, unknown[]> = {};
        if (outputHistory) {
          for (const [k, v] of outputHistory.entries()) hist[k] = v;
        }
        return hist;
      })(),
      // Stage-scoped history slice calculated from baseline captured by the flow runner.
      outputs_history_stage: (() => {
        const stage: Record<string, unknown[]> = {};
        try {
          const base = (eventContext as any)?.__stageHistoryBase as
            | Record<string, number>
            | undefined;
          if (!outputHistory || !base) return stage;
          for (const [k, v] of outputHistory.entries()) {
            const start = base[k] || 0;
            const arr = Array.isArray(v) ? (v as unknown[]) : [];
            stage[k] = arr.slice(start);
          }
        } catch {}
        return stage;
      })(),
      // New: outputs_raw exposes aggregate values (e.g., full arrays for forEach parents)
      outputs_raw: outputsRaw,
      // Custom arguments from on_init 'with' directive
      args: args || {},
      // Workflow inputs (for nested workflow steps to access parent inputs like {{ inputs.context }})
      inputs: workflowInputs || {},
    };

    try {
      if (process.env.VISOR_DEBUG === 'true') {
        const outKeys = Object.keys((templateContext as any).outputs || {}).join(', ');
        const histKeys = Object.keys((templateContext as any).outputs_history || {}).join(', ');
        const inputsKeys = Object.keys((templateContext as any).inputs || {}).join(', ');
        console.error(
          `[prompt-ctx] outputs.keys=${outKeys} hist.keys=${histKeys} inputs.keys=${inputsKeys}`
        );
        // Log projects specifically if present
        const projects = (templateContext as any).inputs?.projects;
        if (projects) {
          console.error(
            `[prompt-ctx] inputs.projects has ${Array.isArray(projects) ? projects.length : 'N/A'} items`
          );
        }
      }
    } catch {}

    try {
      return await this.liquidEngine.parseAndRender(promptContent, templateContext);
    } catch (error) {
      // Always show a helpful snippet with a caret, similar to YAML errors
      const err: any = error || {};
      const lines = String(promptContent || '').split(/\r?\n/);
      const lineNum: number = Number(err.line || err?.token?.line || err?.location?.line || 0);
      const colNum: number = Number(err.col || err?.token?.col || err?.location?.col || 0);
      let snippet = '';
      if (lineNum > 0) {
        const start = Math.max(1, lineNum - 3);
        const end = Math.max(lineNum + 2, lineNum);
        const width = String(end).length;
        for (let i = start; i <= Math.min(end, lines.length); i++) {
          const ln = `${String(i).padStart(width, ' ')} | ${lines[i - 1] ?? ''}`;
          snippet += ln + '\n';
          if (i === lineNum) {
            const caretPad = ' '.repeat(Math.max(0, colNum > 1 ? colNum - 1 : 0) + width + 3);
            snippet += caretPad + '^\n';
          }
        }
      } else {
        // Fallback preview of the first 20 lines
        const preview = lines
          .slice(0, 20)
          .map((l, i) => `${(i + 1).toString().padStart(3, ' ')} | ${l}`)
          .join('\n');
        snippet = preview + '\n';
      }
      const msg = `Failed to render prompt template: ${
        error instanceof Error ? error.message : 'Unknown error'
      }`;
      // Print a clear, user-friendly error with context
      try {
        console.error('\n[prompt-error] ' + msg + '\n' + snippet);
      } catch {}
      throw new Error(msg);
    }
  }

  /**
   * Render Liquid templates in schema definitions
   * Supports dynamic enum values and other template-driven schema properties
   */
  private async renderSchema(
    schema: string | Record<string, unknown> | undefined,
    prInfo: PRInfo,
    _eventContext?: Record<string, unknown>,
    dependencyResults?: Map<string, ReviewSummary>,
    outputHistory?: Map<string, unknown[]>,
    args?: Record<string, unknown>,
    workflowInputs?: Record<string, unknown>
  ): Promise<string | Record<string, unknown> | undefined> {
    if (!schema) return schema;

    let schemaStr: string;

    if (typeof schema === 'string') {
      // Check if string schema contains Liquid templates
      if (!schema.includes('{{') && !schema.includes('{%')) {
        // No Liquid templates, return as-is (could be a schema reference like 'code-review')
        return schema;
      }
      // String schema with Liquid templates (e.g., JSON string in YAML)
      schemaStr = schema;
    } else {
      // For object schemas, check if they contain Liquid templates
      schemaStr = JSON.stringify(schema);
      if (!schemaStr.includes('{{') && !schemaStr.includes('{%')) {
        // No Liquid templates, return as-is
        return schema;
      }
    }

    // Build the same template context as renderPromptTemplate
    const outputsRaw: Record<string, unknown> = {};
    if (dependencyResults) {
      for (const [k, v] of dependencyResults.entries()) {
        if (typeof k !== 'string') continue;
        if (k.endsWith('-raw')) {
          const name = k.slice(0, -4);
          const summary = v as ReviewSummary & { output?: unknown };
          outputsRaw[name] = summary.output !== undefined ? summary.output : summary;
        }
      }
    }

    const templateContext = {
      pr: {
        number: prInfo.number,
        title: prInfo.title,
        body: prInfo.body,
        author: prInfo.author,
        baseBranch: prInfo.base,
        headBranch: prInfo.head,
        isIncremental: prInfo.isIncremental,
        filesChanged: prInfo.files?.map(f => f.filename) || [],
        totalAdditions: prInfo.files?.reduce((sum, f) => sum + f.additions, 0) || 0,
        totalDeletions: prInfo.files?.reduce((sum, f) => sum + f.deletions, 0) || 0,
        totalChanges: prInfo.files?.reduce((sum, f) => sum + f.changes, 0) || 0,
        base: prInfo.base,
        head: prInfo.head,
      },
      files: prInfo.files || [],
      description: prInfo.body || '',
      outputs: dependencyOutputs(dependencyResults),
      outputs_history: (() => {
        const hist: Record<string, unknown[]> = {};
        if (outputHistory) {
          for (const [k, v] of outputHistory.entries()) hist[k] = v;
        }
        return hist;
      })(),
      outputs_raw: outputsRaw,
      args: args || {},
      inputs: workflowInputs || {},
    };

    try {
      if (process.env.VISOR_DEBUG === 'true') {
        logger.debug(`[schema-render] Rendering schema with Liquid templates`);
        logger.debug(
          `[schema-render] inputs.projects count: ${Array.isArray((templateContext as any).inputs?.projects) ? (templateContext as any).inputs.projects.length : 'N/A'}`
        );
      }

      const renderedStr = await this.liquidEngine.parseAndRender(schemaStr, templateContext);

      // Parse the rendered JSON back to an object
      try {
        const parsed = JSON.parse(renderedStr);
        if (process.env.VISOR_DEBUG === 'true') {
          logger.debug(`[schema-render] Successfully rendered schema`);
        }
        return parsed;
      } catch (parseError) {
        const errorMsg = parseError instanceof Error ? parseError.message : String(parseError);
        // Log full rendered string for debugging (up to 2000 chars to avoid log flooding)
        const preview =
          renderedStr.length > 2000
            ? renderedStr.substring(0, 2000) + '...[truncated]'
            : renderedStr;
        logger.error(`[schema-render] JSON_PARSE_ERROR: Failed to parse rendered schema as JSON`);
        logger.error(`[schema-render] Parse error: ${errorMsg}`);
        logger.error(`[schema-render] Original schema type: ${typeof schema}`);
        logger.error(`[schema-render] Rendered output (${renderedStr.length} chars):\n${preview}`);
        // Throw error to make configuration issues visible rather than silently falling back
        throw new Error(
          `Schema template rendered invalid JSON: ${errorMsg}. ` +
            `Check Liquid template syntax. Rendered output starts with: "${renderedStr.substring(0, 100)}..."`
        );
      }
    } catch (error) {
      // Re-throw JSON parse errors (already formatted above)
      if (
        error instanceof Error &&
        error.message.includes('Schema template rendered invalid JSON')
      ) {
        throw error;
      }
      // Handle Liquid rendering errors
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      logger.error(`[schema-render] LIQUID_RENDER_ERROR: Failed to render schema template`);
      logger.error(`[schema-render] Error: ${errorMsg}`);
      logger.error(
        `[schema-render] Original schema: ${schemaStr.substring(0, 500)}${schemaStr.length > 500 ? '...[truncated]' : ''}`
      );
      // Throw error to make template syntax issues visible
      throw new Error(
        `Schema Liquid template error: ${errorMsg}. ` +
          `Check template syntax in schema definition.`
      );
    }
  }

  async execute(
    prInfo: PRInfo,
    config: CheckProviderConfig,
    _dependencyResults?: Map<string, ReviewSummary>,
    sessionInfo?: {
      parentSessionId?: string;
      reuseSession?: boolean;
      /** Journal-owned identity used only to disambiguate generated diagnostics. */
      nodeGenerationId?: string;
    }
  ): Promise<ReviewSummary> {
    // Apply environment configuration if present
    if (config.env) {
      const result = EnvironmentResolver.withTemporaryEnv(config.env, () => {
        // This will be executed with the temporary environment
        return this.executeWithConfig(prInfo, config, _dependencyResults, sessionInfo);
      });

      if (result instanceof Promise) {
        return result;
      }
      return result;
    }

    return this.executeWithConfig(prInfo, config, _dependencyResults, sessionInfo);
  }

  private async executeWithConfig(
    prInfo: PRInfo,
    config: CheckProviderConfig,
    _dependencyResults?: Map<string, ReviewSummary>,
    sessionInfo?: {
      parentSessionId?: string;
      reuseSession?: boolean;
    } & import('./check-provider.interface').ExecutionContext
  ): Promise<ReviewSummary> {
    // Native graph tests may provide an exact-step result for this check. Read
    // it once, before resolving an isolated writer dependency, so a fixture can
    // exercise the provider boundary without requiring a host Git worktree.
    // A missing result keeps the production filesystem/Git path unchanged.
    const exactStepName = String((config as any).checkName || 'unknown');
    let exactStepMock: unknown;
    try {
      exactStepMock = sessionInfo?.hooks?.mockForStep?.(exactStepName);
    } catch {
      // Preserve the existing hook behavior: a hook failure does not short-circuit
      // the real provider execution.
    }
    const hasExactStepMock = exactStepMock !== undefined;
    const generate = () =>
      this.executeGenerative(prInfo, config, _dependencyResults, sessionInfo, exactStepMock);
    const inputs = config.workflowInputs as Record<string, unknown> | undefined;
    // In partial-mock mode a classify fixture may stand in for the generative
    // router, while the explicitly enabled decision provider still runs.
    if (
      !config.ai?.intent_router ||
      !inputs?.router ||
      (hasExactStepMock && !sessionInfo?.hooks?.allowLiveDecisions)
    )
      return generate();
    const mode = (inputs.router as { mode?: string }).mode;
    if (
      (mode === 'shadow' || mode === 'decision') &&
      (sessionInfo?.governedCodexTransport ||
        config.ai.codex_execution_profile ||
        remoteSandbox.getStore())
    ) {
      throw new Error('The intent router requires an ordinary local classifier step');
    }
    const conversation = config.eventContext?.conversation as
      | import('../types/bot').ConversationContext
      | undefined;
    return runIntentRouter(
      inputs,
      conversation ? { ...sessionInfo, conversation } : sessionInfo,
      generate
    );
  }

  private async executeGenerative(
    prInfo: PRInfo,
    config: CheckProviderConfig,
    _dependencyResults?: Map<string, ReviewSummary>,
    sessionInfo?: {
      parentSessionId?: string;
      reuseSession?: boolean;
    } & import('./check-provider.interface').ExecutionContext,
    exactStepMock?: unknown
  ): Promise<ReviewSummary> {
    try {
      if (process.env.VISOR_DEBUG === 'true') {
        console.error(`[ai-exec] step=${String((config as any).checkName || 'unknown')}`);
      }
    } catch {}
    // Extract AI configuration - only set properties that are explicitly provided.
    // Workspace / allowedFolders will be derived below from the execution context.
    const aiConfig: AIReviewConfig = {};
    const remote = remoteSandbox.getStore();
    if (
      remote &&
      (sessionInfo?.reuseSession ||
        sessionInfo?.parentSessionId ||
        sessionInfo?.governedCodexTransport ||
        config.ai?.enable_scheduler ||
        config.ai?.mcpServers ||
        config.ai?.skill ||
        config.ai?.skills ||
        config.ai?.plugins ||
        config.ai?.codex_execution_profile ||
        [
          'ai_custom_tools',
          'ai_mcp_servers',
          'ai_mcp_servers_js',
          'ai_custom_tools_js',
          'ai_allowed_tools_js',
          'ai_bash_config_js',
          'ai_extra_allowed_folders_js',
          'reuse_ai_session',
          'codex_execution_profile',
        ].some(k => (config as any)[k]))
    )
      throw new Error(
        'SSH AI checks cannot reuse sessions, local tools or dynamic tool configuration'
      );

    let customToolsServer: CustomToolsSSEServer | null = null;
    const exactStepName = String(config.checkName || 'unknown');
    const hasExactStepMock = exactStepMock !== undefined;
    const governedCodexTransport = sessionInfo?.governedCodexTransport;
    const codexBin = sessionInfo?.codexBin;
    const codexSha256 = sessionInfo?.codexSha256;
    if (governedCodexTransport !== undefined) {
      if (
        governedCodexTransport !== 'exec-jsonl-default-auth-v1' ||
        typeof codexBin !== 'string' ||
        !path.isAbsolute(codexBin) ||
        typeof codexSha256 !== 'string' ||
        !/^(?:[0-9a-f]{64}|sha256:[0-9a-f]{64})$/.test(codexSha256)
      ) {
        throw new Error('governed Codex transport identity is invalid');
      }
      aiConfig.governedCodexTransport = governedCodexTransport;
      aiConfig.codexBin = codexBin;
      aiConfig.codexSha256 = codexSha256;
    } else if (codexBin !== undefined || codexSha256 !== undefined) {
      throw new Error('governed Codex executable requires an explicit transport');
    }

    // Check-level AI configuration (ai object)
    if (config.ai) {
      const aiAny: any = config.ai;
      // Helper to resolve Liquid templates in ai config values (e.g., "{{ inputs.max_iterations }}")
      const resolveLiquid = async (
        val: unknown,
        responseSetting = false
      ): Promise<string | undefined> => {
        if (
          typeof val !== 'string' ||
          !(val.includes('{{') || (responseSetting && val.includes('{%')))
        )
          return undefined;
        try {
          return (
            await this.liquidEngine.parseAndRender(val, {
              inputs: config.workflowInputs || {},
              hints: sessionInfo?.hints ?? {},
              caller: { model: sessionInfo?.callerModel },
              ...(responseSetting && { outputs: dependencyOutputs(_dependencyResults) }),
              env: process.env,
            })
          ).trim();
        } catch (error) {
          // A broken model selector or completion check must not run as literal text.
          if (responseSetting) throw error;
          return undefined;
        }
      };
      // Helper to resolve a boolean that may be a Liquid template string
      const resolveBool = async (val: unknown): Promise<boolean> => {
        const resolved = (await resolveLiquid(val)) ?? val;
        if (typeof resolved === 'boolean') return resolved;
        if (typeof resolved === 'string') return resolved === 'true';
        return !!resolved;
      };
      const skipTransport: boolean = aiAny.skip_transport_context === true;
      // Only set properties that are actually defined to avoid overriding env vars
      if (aiAny.apiKey !== undefined) {
        aiConfig.apiKey = aiAny.apiKey as string;
      }
      if (aiAny.model !== undefined) {
        const model = (await resolveLiquid(aiAny.model, true)) ?? String(aiAny.model);
        if (model) aiConfig.model = model;
      }
      if (aiAny.codex_execution_profile !== undefined) {
        const profile =
          (await resolveLiquid(aiAny.codex_execution_profile)) ??
          String(aiAny.codex_execution_profile);
        aiConfig.codexExecutionProfile = profile as
          | 'luna-xhigh-readonly-v1'
          | 'luna-xhigh-isolated-writer-v1';
      }
      if (aiAny.codex_working_directory_from !== undefined) {
        const selector = aiAny.codex_working_directory_from;
        if (typeof selector !== 'string') {
          throw new Error(
            `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} requires codex_working_directory_from to be a literal check id`
          );
        }
        aiConfig.codexWorkingDirectoryFrom = selector;
      }
      if (aiAny.timeout !== undefined) {
        const resolvedTimeout = (await resolveLiquid(aiAny.timeout)) ?? aiAny.timeout;
        aiConfig.timeout = Number(resolvedTimeout);
      }
      if (aiAny.remoteToolTimeoutMs !== undefined) {
        aiConfig.remoteToolTimeoutMs = aiAny.remoteToolTimeoutMs;
      }
      if (aiAny.ai_timeout !== undefined) {
        const resolvedAiTimeout = (await resolveLiquid(aiAny.ai_timeout)) ?? aiAny.ai_timeout;
        aiConfig.aiTimeout = Number(resolvedAiTimeout);
      }
      if (aiAny.timeout_behavior !== undefined) {
        aiConfig.timeoutBehavior = aiAny.timeout_behavior;
      }
      if (aiAny.negotiated_timeout_budget !== undefined) {
        aiConfig.negotiatedTimeoutBudget = Number(aiAny.negotiated_timeout_budget);
      }
      if (aiAny.negotiated_timeout_max_requests !== undefined) {
        aiConfig.negotiatedTimeoutMaxRequests = Number(aiAny.negotiated_timeout_max_requests);
      }
      if (aiAny.negotiated_timeout_max_per_request !== undefined) {
        aiConfig.negotiatedTimeoutMaxPerRequest = Number(aiAny.negotiated_timeout_max_per_request);
      }
      if (aiAny.graceful_stop_deadline !== undefined) {
        aiConfig.gracefulStopDeadline = Number(aiAny.graceful_stop_deadline);
      }
      if (aiAny.max_response_tokens !== undefined) {
        const raw = aiAny.max_response_tokens;
        const resolved = (await resolveLiquid(raw, true)) ?? raw;
        const budget =
          typeof resolved === 'string' && /^\d+$/.test(resolved) ? Number(resolved) : resolved;
        if (!Number.isSafeInteger(budget) || budget <= 0) {
          throw new Error('ai.max_response_tokens must resolve to a positive integer');
        }
        aiConfig.maxResponseTokens = budget;
      }
      if (aiAny.max_iterations !== undefined || aiAny.maxIterations !== undefined) {
        const raw = aiAny.max_iterations ?? aiAny.maxIterations;
        const resolved = (await resolveLiquid(raw)) ?? raw;
        aiConfig.maxIterations = Number(resolved);
      }
      if (aiAny.provider !== undefined) {
        const providerVal = (await resolveLiquid(aiAny.provider)) ?? String(aiAny.provider);
        if (providerVal) {
          aiConfig.provider = providerVal as
            | 'google'
            | 'anthropic'
            | 'openai'
            | 'bedrock'
            | 'mock'
            | 'codex';
        }
      }
      if (aiAny.debug !== undefined) {
        aiConfig.debug = aiAny.debug as boolean;
      }
      if (aiAny.enableDelegate !== undefined) {
        aiConfig.enableDelegate = await resolveBool(aiAny.enableDelegate);
      }
      if (aiAny.enableTasks !== undefined) {
        aiConfig.enableTasks = await resolveBool(aiAny.enableTasks);
      }
      if (aiAny.enableExecutePlan !== undefined) {
        aiConfig.enableExecutePlan = await resolveBool(aiAny.enableExecutePlan);
      }
      if (aiAny.allowEdit !== undefined) {
        aiConfig.allowEdit = await resolveBool(aiAny.allowEdit);
      }
      if (aiAny.allowedTools !== undefined) {
        aiConfig.allowedTools = aiAny.allowedTools as string[];
        this.logDebug(
          `[AI Provider] Read allowedTools from YAML: ${JSON.stringify(aiAny.allowedTools)}`
        );
      }
      if (aiAny.disableTools !== undefined) {
        aiConfig.disableTools = await resolveBool(aiAny.disableTools);
        this.logDebug(`[AI Provider] Read disableTools from YAML: ${aiAny.disableTools}`);
      }
      if (aiAny.allowBash !== undefined) {
        aiConfig.allowBash = await resolveBool(aiAny.allowBash);
      }
      if (aiAny.bashConfig !== undefined) {
        const staticBashConfig = aiAny.bashConfig as import('../types/config').BashConfig;
        // Configs produced by the native graph may be deeply frozen. Keep the
        // service-owned policy mutable without changing the source config.
        aiConfig.bashConfig = {
          ...staticBashConfig,
          ...(Array.isArray(staticBashConfig.allow) ? { allow: [...staticBashConfig.allow] } : {}),
          ...(Array.isArray(staticBashConfig.deny) ? { deny: [...staticBashConfig.deny] } : {}),
        };
      }
      if (aiAny.search_delegate_provider !== undefined) {
        aiConfig.search_delegate_provider =
          (await resolveLiquid(aiAny.search_delegate_provider)) ??
          (aiAny.search_delegate_provider as string);
      }
      if (aiAny.search_delegate_model !== undefined) {
        const delegateModel =
          (await resolveLiquid(aiAny.search_delegate_model, true)) ??
          String(aiAny.search_delegate_model);
        if (delegateModel) aiConfig.search_delegate_model = delegateModel;
      }
      if (aiAny.response_recovery !== undefined) {
        const raw = aiAny.response_recovery;
        const rendered = typeof raw === 'string' ? await resolveLiquid(raw) : undefined;
        const contract = typeof raw === 'string' ? JSON.parse(rendered || 'null') : raw;
        aiConfig.responseRecovery = responseRecoveryOptions(
          contract,
          () => !customToolsServer?.hasScheduleWrites
        );
      }
      if (aiAny.completion_prompt !== undefined) {
        const prompt =
          (await resolveLiquid(aiAny.completion_prompt, true)) ?? aiAny.completion_prompt;
        if (prompt) aiConfig.completionPrompt = prompt;
      }
      const inputs = (config.workflowInputs ?? {}) as Record<string, unknown>;
      if (config.ai.assistant_completion_check && inputs.completion_check !== undefined) {
        const conversation = config.eventContext?.conversation as
          | import('../types/bot').ConversationContext
          | undefined;
        const event = sessionInfo?.webhookContext?.webhookData?.values().next().value as
          | { slack_conversation?: import('../types/bot').ConversationContext }
          | undefined;
        const { check, intent } = assistantCompletionCheck(
          inputs,
          dependencyOutputs(_dependencyResults),
          event?.slack_conversation ?? conversation ?? sessionInfo?.conversation
        );
        aiConfig.completionCheck = check;
        aiConfig.completionIntent = intent;
      } else if (config.ai.completion_check !== undefined) {
        const check = completionConfig(config.ai.completion_check);
        aiConfig.completionCheck =
          check.mode === 'always'
            ? check
            : {
                ...check,
                request: (await resolveLiquid(check.request, true)) ?? check.request,
                evidence: (await resolveLiquid(check.evidence, true)) ?? check.evidence,
              };
      }
      if (aiConfig.completionCheck && aiConfig.completionCheck.mode !== 'always') {
        if (remote || governedCodexTransport || aiConfig.codexExecutionProfile) {
          throw new Error('Completion decisions require an ordinary local AI check');
        }
        // In partial mock runs the answer model can be live while decision
        // providers are still mocked. Preserve the existing review in that case.
        if (sessionInfo?.hooks?.mockForStep && !sessionInfo.hooks.allowLiveDecisions) {
          delete aiConfig.completionCheck;
        }
      }
      if (aiAny.headers !== undefined && typeof aiAny.headers === 'object') {
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(aiAny.headers)) {
          if (typeof value === 'string') {
            headers[key] = String(EnvironmentResolver.resolveValue(value));
          }
        }
        if (Object.keys(headers).length > 0) {
          aiConfig.headers = headers;
        }
      }
      if (aiAny.skip_code_context !== undefined) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (aiConfig as any).skip_code_context = aiAny.skip_code_context as boolean;
      } else if (skipTransport) {
        (aiConfig as any).skip_code_context = true;
      }
      // Optional: allow disabling Slack context separately from PR/code context
      if (aiAny.skip_slack_context !== undefined) {
        (aiConfig as any).skip_slack_context = aiAny.skip_slack_context as boolean;
      } else if (skipTransport) {
        (aiConfig as any).skip_slack_context = true;
      }
      if (aiAny.retry !== undefined) {
        aiConfig.retry = aiAny.retry as import('../types/config').AIRetryConfig;
      }
      if (aiAny.fallback !== undefined) {
        aiConfig.fallback = aiAny.fallback as import('../types/config').AIFallbackConfig;
      }
    }

    const writerSelector = (config.ai as any)?.codex_working_directory_from;
    const mockedIsolatedWriter =
      hasExactStepMock && aiConfig.codexExecutionProfile === LUNA_ISOLATED_WRITER_PROFILE;
    if (writerSelector !== undefined) {
      if (aiConfig.codexExecutionProfile !== LUNA_ISOLATED_WRITER_PROFILE) {
        throw new Error(
          `codex_working_directory_from requires codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE}`
        );
      }
      if (config.workingDirectory !== undefined) {
        throw new Error(
          `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects a configured check workingDirectory`
        );
      }
      for (const key of ['path', 'cwd', 'workspacePath', 'allowedFolders']) {
        if ((config.ai as any)?.[key] !== undefined) {
          throw new Error(
            `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects caller-provided ${key}`
          );
        }
      }
      if (mockedIsolatedWriter) {
        // AIReviewService normally performs these static profile checks in its
        // constructor. Exact mocks return before that constructor, so retain
        // the same configuration gate without touching the synthetic worktree.
        if (!(await this.validateConfig(config))) {
          throw new Error(`Invalid AI check configuration for exact-step mock '${exactStepName}'`);
        }
        if (aiConfig.allowEdit === false) {
          throw new Error(
            `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects disabled edit capability`
          );
        }
      } else {
        resolveIsolatedWriterWorktree(
          writerSelector,
          _dependencyResults,
          sessionInfo as {
            parentSessionId?: string;
            reuseSession?: boolean;
          } & import('./check-provider.interface').ExecutionContext,
          aiConfig
        );
        if (aiConfig.allowEdit === false) {
          throw new Error(
            `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} rejects disabled edit capability`
          );
        }
      }
      aiConfig.allowEdit = true;
    } else if (aiConfig.codexExecutionProfile === LUNA_ISOLATED_WRITER_PROFILE) {
      throw new Error(
        `codex_execution_profile ${LUNA_ISOLATED_WRITER_PROFILE} requires codex_working_directory_from`
      );
    }

    // Derive workspace-aware allowedFolders for ProbeAgent when workspace
    // isolation is enabled. This ensures tools like search/query operate
    // inside the isolated workspace (and its project symlinks) instead of
    // the Visor repository root.
    // Folder names are human-readable (tyk-docs, visor2) thanks to WorkspaceManager.
    try {
      const ctxAny: any = sessionInfo as any;
      const parentCtx = ctxAny?._parentContext;
      const workspace = parentCtx?.workspace;

      // Enhanced debug logging for workspace propagation diagnosis
      logger.debug(
        `[AI Provider] Workspace detection for check '${(config as any).checkName || 'unknown'}':`
      );
      logger.debug(`[AI Provider]   sessionInfo exists: ${!!sessionInfo}`);
      logger.debug(`[AI Provider]   _parentContext exists: ${!!parentCtx}`);
      logger.debug(`[AI Provider]   workspace exists: ${!!workspace}`);
      if (workspace) {
        logger.debug(
          `[AI Provider]   workspace.isEnabled exists: ${typeof workspace.isEnabled === 'function'}`
        );
        logger.debug(
          `[AI Provider]   workspace.isEnabled(): ${typeof workspace.isEnabled === 'function' ? workspace.isEnabled() : 'N/A'}`
        );
        const projectCount =
          typeof workspace.listProjects === 'function' ? workspace.listProjects()?.length : 'N/A';
        logger.debug(`[AI Provider]   workspace.listProjects() count: ${projectCount}`);
      }

      // The isolated writer has already been bound to the exact dependency
      // worktree above.  Workspace projects may include sibling checkouts, so
      // applying the generic workspace folders here would widen that closed
      // boundary and overwrite its selected cwd.
      const writerWorktreeIsBound = aiConfig.codexExecutionProfile === LUNA_ISOLATED_WRITER_PROFILE;

      if (
        !writerWorktreeIsBound &&
        workspace &&
        typeof workspace.isEnabled === 'function' &&
        workspace.isEnabled()
      ) {
        const folders: string[] = [];
        let workspaceRoot: string | undefined;
        let mainProjectPath: string | undefined;
        try {
          const info = workspace.getWorkspaceInfo?.();
          if (info && typeof info.workspacePath === 'string') {
            workspaceRoot = info.workspacePath;
            mainProjectPath = info.mainProjectPath;
            // Add workspace root first so allowedFolders[0] is the workspace root.
            // This keeps compatibility with ProbeAgent's legacy default cwd behavior,
            // while we also set explicit path/cwd below.
            folders.push(info.workspacePath);
            // NOTE: We intentionally do NOT add mainProjectPath here.
            // Inclusion of the main project is controlled below via
            // workspace.include_main_project / VISOR_WORKSPACE_INCLUDE_MAIN_PROJECT.
          }
        } catch {
          // ignore workspace info errors
        }
        // Collect checked-out projects (these are the user's actual projects)
        const projectPaths: string[] = [];
        try {
          const projects = workspace.listProjects?.() || [];
          for (const proj of projects as any[]) {
            if (proj && typeof proj.path === 'string') {
              // Project paths have human-readable names (tyk-docs, not checkout-tyk-docs)
              folders.push(proj.path);
              projectPaths.push(proj.path);
            }
          }
        } catch {
          // ignore project listing errors
        }
        // Only include the main project when explicitly enabled.
        const workspaceCfg = parentCtx?.config?.workspace as
          | { include_main_project?: boolean }
          | undefined;
        const includeMainProject =
          workspaceCfg?.include_main_project === true ||
          process.env.VISOR_WORKSPACE_INCLUDE_MAIN_PROJECT === 'true';
        if (includeMainProject && mainProjectPath) {
          folders.push(mainProjectPath);
          logger.debug(`[AI Provider] Including main project (enabled): ${mainProjectPath}`);
        } else if (mainProjectPath) {
          logger.debug(`[AI Provider] Excluding main project (disabled): ${mainProjectPath}`);
        }
        // Append extra_allowed_folders from AI config (e.g. /tmp for screenshot tools)
        const extraFolders = (config.ai as any)?.extra_allowed_folders;
        if (Array.isArray(extraFolders)) {
          for (const f of extraFolders) {
            if (typeof f === 'string' && f) folders.push(f);
          }
        }
        const unique = Array.from(new Set(folders.filter(p => typeof p === 'string' && p)));
        if (unique.length > 0 && workspaceRoot) {
          if (unique[0] !== workspaceRoot) {
            logger.warn(
              `[AI Provider] allowedFolders[0] is not workspaceRoot; tooling defaults may be mis-scoped`
            );
          }
          (aiConfig as any).allowedFolders = unique;
          // Use workspace root as cwd so tools default to the workspace root.
          // Both are set for compatibility: path for older probe versions, cwd for rc175+.
          const aiCwd = workspaceRoot;
          (aiConfig as any).path = aiCwd;
          (aiConfig as any).cwd = aiCwd;
          (aiConfig as any).workspacePath = aiCwd;
          logger.debug(`[AI Provider] Workspace isolation enabled:`);
          logger.debug(`[AI Provider]   cwd (workspaceRoot): ${aiCwd}`);
          logger.debug(`[AI Provider]   workspaceRoot: ${workspaceRoot}`);
          logger.debug(`[AI Provider]   allowedFolders: ${JSON.stringify(unique)}`);
        }
      } else if (
        !writerWorktreeIsBound &&
        parentCtx &&
        typeof parentCtx.workingDirectory === 'string'
      ) {
        // Fallback: when workspace is not available (or disabled), still
        // constrain tools to the engine's working directory so ProbeAgent
        // operates inside the same logical root as the state machine. This
        // also ensures nested workflows (e.g. code-question-helper) use the
        // workspace main project path once initializeWorkspace has updated
        // the parent context.
        if (!(aiConfig as any).allowedFolders) {
          const fallbackFolders = [parentCtx.workingDirectory];
          const extraFolders = (config.ai as any)?.extra_allowed_folders;
          if (Array.isArray(extraFolders)) {
            for (const f of extraFolders) {
              if (typeof f === 'string' && f) fallbackFolders.push(f);
            }
          }
          (aiConfig as any).allowedFolders = fallbackFolders;
        }
        if (!(aiConfig as any).path) {
          (aiConfig as any).path = parentCtx.workingDirectory;
          (aiConfig as any).cwd = parentCtx.workingDirectory;
        }
      }
    } catch {
      // Best-effort only; fall back to defaults on error.
    }

    // The closed Luna profile is scoped to the actual run working directory
    // (the checked-out project), never the multi-project workspace root or
    // any additional folder supplied by an ordinary AI check.
    if (aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE) {
      const aiAny = (config.ai || {}) as any;
      const extraFolders = aiAny.extra_allowed_folders;
      if (Array.isArray(extraFolders) && extraFolders.length > 0) {
        throw new Error(
          `codex_execution_profile ${LUNA_READONLY_PROFILE} rejects extra allowed folders`
        );
      }
      const parentCtx: any = (sessionInfo as any)?._parentContext;
      const runDirectory =
        typeof parentCtx?.workingDirectory === 'string'
          ? parentCtx.workingDirectory
          : (aiConfig as any).path || process.cwd();
      (aiConfig as any).path = runDirectory;
      (aiConfig as any).cwd = runDirectory;
      (aiConfig as any).workspacePath = runDirectory;
      (aiConfig as any).allowedFolders = [runDirectory];
    }

    // Check-level AI model and provider (top-level properties)
    if (config.ai_model !== undefined) {
      aiConfig.model = config.ai_model as string;
    }
    if (config.ai_provider !== undefined) {
      aiConfig.provider = config.ai_provider as
        | 'google'
        | 'anthropic'
        | 'openai'
        | 'bedrock'
        | 'mock';
    }
    if (config.ai_max_iterations !== undefined && aiConfig.maxIterations === undefined) {
      aiConfig.maxIterations = config.ai_max_iterations as number;
    }
    // Default to 100 iterations if not configured (ProbeAgent's own default is 30)
    // Guard against NaN from template rendering (e.g., Number("{{ ... }}") = NaN)
    if (aiConfig.maxIterations === undefined || Number.isNaN(aiConfig.maxIterations)) {
      aiConfig.maxIterations = 100;
    }

    if (aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE) {
      const aiAny = (config.ai || {}) as any;
      const reject = (message: string): never => {
        throw new Error(`codex_execution_profile ${LUNA_READONLY_PROFILE} ${message}`);
      };
      if (aiConfig.provider !== undefined && aiConfig.provider !== 'codex') {
        reject(`conflicts with provider ${String(aiConfig.provider)}`);
      }
      if (aiConfig.model !== undefined && aiConfig.model !== 'gpt-5.6-luna') {
        reject(`conflicts with model ${String(aiConfig.model)}`);
      }
      if (config.ai_provider !== undefined && config.ai_provider !== 'codex') {
        reject(`conflicts with provider ${String(config.ai_provider)}`);
      }
      if (config.ai_model !== undefined && config.ai_model !== 'gpt-5.6-luna') {
        reject(`conflicts with model ${String(config.ai_model)}`);
      }
      if (aiAny.retry !== undefined || aiAny.fallback !== undefined) {
        reject('requires fallback=false and retries=0');
      }
      if (
        aiConfig.allowEdit === true ||
        aiConfig.allowBash === true ||
        aiAny.bashConfig !== undefined
      ) {
        reject('rejects edit/create/bash capabilities');
      }
      if (
        aiConfig.enableDelegate === true ||
        aiConfig.enableTasks === true ||
        aiConfig.enableExecutePlan === true
      ) {
        reject('rejects delegation/tasks/execute_plan');
      }
      if (aiConfig.disableTools === true) {
        reject('requires allowedTools exactly [search,extract,listFiles]');
      }
      if (
        aiConfig.allowedTools !== undefined &&
        (!Array.isArray(aiConfig.allowedTools) ||
          aiConfig.allowedTools.length !== LUNA_READONLY_TOOLS.length ||
          aiConfig.allowedTools.some((tool, index) => tool !== LUNA_READONLY_TOOLS[index]))
      ) {
        reject('requires allowedTools exactly [search,extract,listFiles]');
      }
      if (
        (config as any).reuse_ai_session === true ||
        typeof (config as any).reuse_ai_session === 'string'
      ) {
        reject('rejects session reuse');
      }
      if (sessionInfo?.reuseSession || sessionInfo?.parentSessionId) {
        reject('rejects session reuse');
      }
      const allowedFolders = (aiConfig as any).allowedFolders;
      if (!Array.isArray(allowedFolders) || allowedFolders.length !== 1) {
        reject('rejects extra allowed folders');
      }
      if ((config as any).ai_custom_tools_js) {
        reject('requires only Probe tools [search,extract,listFiles]');
      }
      if ((config as any).ai_mcp_servers_js && !_dependencyResults) {
        reject('requires only Probe tools [search,extract,listFiles]');
      }
      if ((config as any).ai_allowed_tools_js && !_dependencyResults) {
        reject('requires allowedTools exactly [search,extract,listFiles]');
      }
      if ((config as any).ai_extra_allowed_folders_js && !_dependencyResults) {
        reject('rejects extra allowed folders');
      }
    }

    // Pass shared concurrency limiter for global AI call gating
    const sharedLimiter = (sessionInfo as any)?._parentContext?.sharedConcurrencyLimiter;
    if (sharedLimiter) {
      aiConfig.concurrencyLimiter = sharedLimiter;
    }

    const { skill, skills, plugins } = config.ai ?? {};
    const skillGrant =
      skill === undefined && skills === undefined && plugins === undefined
        ? undefined
        : await resolveSkillGrant(exactStepName, skill, undefined, { skills, plugins });
    let skillTools: string[] = [];
    if (skillGrant) {
      if (
        aiConfig.codexExecutionProfile ||
        governedCodexTransport ||
        aiConfig.provider === 'codex' ||
        aiConfig.provider === 'claude-code' ||
        sessionInfo?.reuseSession ||
        sessionInfo?.parentSessionId ||
        (config as any).reuse_ai_session ||
        (config as any).ai_extra_allowed_folders_js ||
        (config as any).ai_mcp_servers_js ||
        (config as any).ai_custom_tools_js ||
        (config as any).ai_bash_config_js
      ) {
        throw new Error(
          'A skill requires a fresh native Probe session, fixed workspace and static tool definitions'
        );
      }
      aiConfig.skillBundle = skillGrant.bundle;
      aiConfig.requireSkillToolSuccess = skillGrant.requireToolSuccess;
      skillTools = narrowSkillTools(skillGrant.tools, aiConfig.allowedTools);
      aiConfig.allowedTools = skillTools;
    }

    // Policy engine: capability enforcement
    const policyEngine = (sessionInfo as any)?._parentContext?.policyEngine;
    if (policyEngine) {
      try {
        const checkName = (config as any).checkName || 'unknown';
        const decision = await policyEngine.evaluateCapabilities(checkName, {
          ...(skillGrant
            ? {
                skill: {
                  name: skillGrant.name,
                  catalogue: !skillGrant.bundle.activate,
                  digest: skillGrant.bundle.sha256,
                  dependencies: skillGrant.bundle.allow.filter(
                    n => n !== skillGrant.bundle.activate
                  ),
                },
              }
            : {}),
          allowEdit: aiConfig.allowEdit,
          allowBash: aiConfig.allowBash,
          allowedTools: aiConfig.allowedTools,
        });
        if ((skillGrant || remote) && decision.allowed !== true) {
          throw new Error(
            remote
              ? 'SSH AI check denied by capability policy'
              : 'Skill denied by capability policy'
          );
        }
        if (decision.capabilities) {
          if (decision.capabilities.allowEdit === false) aiConfig.allowEdit = false;
          if (decision.capabilities.allowBash === false) {
            aiConfig.allowBash = false;
            if (skillGrant) skillTools = skillTools.filter(name => name !== 'bash');
          }
          if (decision.capabilities.allowedTools) {
            aiConfig.allowedTools = skillGrant
              ? narrowSkillTools(skillTools, decision.capabilities.allowedTools)
              : AICheckProvider.intersectAllowedTools(
                  aiConfig.allowedTools,
                  decision.capabilities.allowedTools
                );
          }
        }
      } catch (err) {
        if (skillGrant || remote) throw err;
        // Policy evaluation failed — continue without filtering
        try {
          const { logger } = require('../logger');
          logger.warn(
            `[PolicyEngine] Capability evaluation failed: ${err instanceof Error ? err.message : err}`
          );
        } catch {}
      }
    }

    if (
      aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE &&
      aiConfig.allowedTools !== undefined &&
      (!Array.isArray(aiConfig.allowedTools) ||
        aiConfig.allowedTools.length !== LUNA_READONLY_TOOLS.length ||
        aiConfig.allowedTools.some((tool, index) => tool !== LUNA_READONLY_TOOLS[index]))
    ) {
      throw new Error(
        `codex_execution_profile ${LUNA_READONLY_PROFILE} requires allowedTools exactly [search,extract,listFiles]`
      );
    }

    if (remote) validateRemoteAI(aiConfig);

    // Get custom prompt from config - REQUIRED, no fallbacks
    const customPrompt = config.prompt;

    if (!customPrompt) {
      throw new Error(
        `No prompt defined for check. All checks must have prompts defined in .visor.yaml configuration.`
      );
    }

    // Resolve the ceiling once, before any dynamic selection.
    const skillCeiling = skillGrant ? narrowSkillTools(skillTools, aiConfig.allowedTools) : [];
    // Setup MCP tools from multiple configuration levels
    const mcpServers: Record<string, import('../types/config').McpServerConfig> = {};

    // 1. Start with global MCP servers (from visor config root)
    const globalConfig = config as CheckProviderConfig & {
      ai_mcp_servers?: Record<string, import('../types/config').McpServerConfig>;
    };
    if (globalConfig.ai_mcp_servers) {
      Object.assign(mcpServers, globalConfig.ai_mcp_servers);
    }

    // 2. Add check-level MCP servers (overrides global)
    if (config.ai_mcp_servers) {
      Object.assign(mcpServers, config.ai_mcp_servers);
    }

    // 3. Add ai.mcpServers (overrides everything)
    if (config.ai?.mcpServers) {
      Object.assign(mcpServers, config.ai.mcpServers);
    }

    if (skillGrant && !skillCeiling.some(tool => tool.startsWith('mcp__'))) {
      for (const server of Object.keys(mcpServers)) delete mcpServers[server];
    }

    // 4. Evaluate ai_mcp_servers_js for dynamic MCP server selection (overrides all static configs)
    const mcpServersJsExpr = (config as any).ai_mcp_servers_js as string | undefined;
    logger.info(
      `[AICheckProvider] ai_mcp_servers_js check: hasExpr=${!!mcpServersJsExpr}, hasDeps=${!!_dependencyResults}, depsSize=${_dependencyResults?.size ?? 0}`
    );
    if (mcpServersJsExpr && _dependencyResults) {
      try {
        const dynamicServers = this.evaluateMcpServersJs(
          mcpServersJsExpr,
          prInfo,
          _dependencyResults,
          config
        );
        if (Object.keys(dynamicServers).length > 0) {
          Object.assign(mcpServers, dynamicServers);
        }
        // Emit telemetry for tool setup diagnostics
        try {
          const span = trace.getSpan(otContext.active());
          if (span) {
            span.addEvent('tool_setup.mcp_servers_js', {
              'tool_setup.server_count': Object.keys(dynamicServers).length,
              'tool_setup.server_names': Object.keys(dynamicServers).join(','),
              'tool_setup.workflow_entries': Object.entries(dynamicServers)
                .filter(([, cfg]) => (cfg as any)?.workflow)
                .map(([name, cfg]) => `${name}→${(cfg as any).workflow}`)
                .join(','),
            });
          }
        } catch {}
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        logger.error(`[AICheckProvider] Failed to evaluate ai_mcp_servers_js: ${errMsg}`);
        // Emit telemetry for the failure
        try {
          const span = trace.getSpan(otContext.active());
          if (span) {
            span.addEvent('tool_setup.mcp_servers_js_error', {
              'tool_setup.error': errMsg,
            });
          }
        } catch {}
        // Continue without dynamic servers
      }
    } else if (mcpServersJsExpr && !_dependencyResults) {
      // Expression exists but no dependency results — this means the check has no dependencies
      // or the dependency results map was empty/undefined
      try {
        const span = trace.getSpan(otContext.active());
        if (span) {
          span.addEvent('tool_setup.mcp_servers_js_skipped', {
            'tool_setup.reason': 'no_dependency_results',
            'tool_setup.has_expr': true,
            'tool_setup.has_deps': false,
          });
        }
      } catch {}
    }

    if (
      aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE &&
      Object.keys(mcpServers).length > 0
    ) {
      throw new Error(
        `codex_execution_profile ${LUNA_READONLY_PROFILE} requires only Probe tools [search,extract,listFiles]`
      );
    }

    // 5. Resolve environment variable placeholders in MCP server env configs and headers
    // Supports ${VAR} and ${{ env.VAR }} syntax
    for (const serverConfig of Object.values(mcpServers)) {
      if (serverConfig.env) {
        const resolvedEnv: Record<string, string> = {};
        for (const [key, value] of Object.entries(serverConfig.env)) {
          if (typeof value === 'string') {
            resolvedEnv[key] = String(EnvironmentResolver.resolveValue(value));
          } else {
            resolvedEnv[key] = String(value);
          }
        }
        serverConfig.env = resolvedEnv;
      }
      // Resolve env vars in headers (e.g. Authorization: "Bearer ${TOKEN}")
      const headers = (serverConfig as any).headers;
      if (headers && typeof headers === 'object') {
        for (const [key, value] of Object.entries(headers)) {
          if (typeof value === 'string') {
            headers[key] = String(EnvironmentResolver.resolveValue(value));
          }
        }
      }
    }

    // 6. Setup custom tools SSE server if MCP servers reference custom tools
    // Check for ai_custom_tools_js (dynamic), ai_custom_tools (static), and tools: in MCP servers
    let customToolsToLoad: Array<string | WorkflowToolReference> = [];
    let customToolsServerName: string | null = null;

    // Option 1: Check for ai_custom_tools_js (dynamic JavaScript expression)
    const customToolsJsExpr = (config as any).ai_custom_tools_js as string | undefined;
    if (customToolsJsExpr && _dependencyResults) {
      try {
        const dynamicTools = this.evaluateCustomToolsJs(
          customToolsJsExpr,
          prInfo,
          _dependencyResults,
          config
        );
        if (dynamicTools.length > 0) {
          customToolsToLoad = dynamicTools;
          customToolsServerName = '__custom_tools__';
          logger.debug(
            `[AICheckProvider] ai_custom_tools_js evaluated to ${dynamicTools.length} tools`
          );
        }
      } catch (error) {
        logger.error(
          `[AICheckProvider] Failed to evaluate ai_custom_tools_js: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
        // Continue without dynamic tools, fallback to static
      }
    }

    // Option 2: Check for ai_custom_tools (static - backward compatible)
    // Merge with dynamic tools if both are specified
    const staticCustomTools = this.getCustomToolsForAI(config);
    if (staticCustomTools.length > 0) {
      if (customToolsToLoad.length > 0) {
        // Merge dynamic and static tools (avoid duplicates by name)
        const existingNames = new Set(
          customToolsToLoad.map(item => (typeof item === 'string' ? item : item.workflow))
        );
        for (const tool of staticCustomTools) {
          const name = typeof tool === 'string' ? tool : tool.workflow;
          if (!existingNames.has(name)) {
            customToolsToLoad.push(tool);
          }
        }
      } else {
        customToolsToLoad = staticCustomTools;
        customToolsServerName = '__custom_tools__';
      }
    }

    // Option 3: Check if any MCP server uses "tools:" format (preferred - reuses ai_mcp_servers)
    // Note: This format only supports string tool names, not workflow references
    for (const [serverName, serverConfig] of Object.entries(mcpServers)) {
      if ((serverConfig as any).tools && Array.isArray((serverConfig as any).tools)) {
        customToolsToLoad = (serverConfig as any).tools as string[];
        customToolsServerName = serverName;
        break; // Only support one custom tools server per check
      }
    }

    // Option 4: Extract workflow, tool, http_client, and utcp entries from ai_mcp_servers/ai_mcp_servers_js
    // Unified format:
    //   { workflow: 'name', inputs: {...} } → workflow tool
    //   { tool: 'name' } → custom tool from tools: section or built-in (e.g., 'schedule')
    //   { type: 'http_client', base_url: '...', ... } → HTTP client tool (REST API proxy)
    //   { type: 'utcp', manual: '...', ... } → UTCP tools (discovered from manual)
    const workflowEntriesFromMcp: WorkflowToolReference[] = [];
    const toolEntriesFromMcp: string[] = [];
    const httpClientEntriesFromMcp: Array<{ name: string; config: Record<string, unknown> }> = [];
    const utcpEntriesFromMcp: Array<{ name: string; config: Record<string, unknown> }> = [];
    const mcpEntriesToRemove: string[] = [];

    for (const [serverName, serverConfig] of Object.entries(mcpServers)) {
      const cfg = serverConfig as unknown as Record<string, unknown>;

      if (cfg.workflow && typeof cfg.workflow === 'string') {
        // Workflow tool entry — use serverName as the tool name override so that
        // allowedTools (which uses server entry names) matches the registered tool.
        workflowEntriesFromMcp.push({
          workflow: cfg.workflow as string,
          args: cfg.inputs as Record<string, unknown> | undefined,
          name: serverName,
        });
        mcpEntriesToRemove.push(serverName);
        logger.debug(
          `[AICheckProvider] Extracted workflow tool '${serverName}' (workflow=${cfg.workflow}) from ai_mcp_servers`
        );
      } else if (cfg.type === 'http_client' && (cfg.base_url || cfg.url)) {
        // HTTP client tool entry — REST API proxy exposed as an MCP tool
        httpClientEntriesFromMcp.push({ name: serverName, config: cfg });
        mcpEntriesToRemove.push(serverName);
        logger.debug(
          `[AICheckProvider] Extracted http_client tool '${serverName}' (base_url=${cfg.base_url || cfg.url}) from ai_mcp_servers`
        );
      } else if (cfg.type === 'utcp' && cfg.manual) {
        // UTCP tool entry — tools discovered from manual and exposed via SSE server
        utcpEntriesFromMcp.push({ name: serverName, config: cfg });
        mcpEntriesToRemove.push(serverName);
        logger.debug(
          `[AICheckProvider] Extracted utcp entry '${serverName}' (manual=${typeof cfg.manual === 'string' ? cfg.manual : 'inline'}) from ai_mcp_servers`
        );
      } else if (cfg.tool && typeof cfg.tool === 'string') {
        // Custom tool or built-in tool entry
        toolEntriesFromMcp.push(cfg.tool as string);
        mcpEntriesToRemove.push(serverName);
        logger.debug(`[AICheckProvider] Extracted tool '${cfg.tool}' from ai_mcp_servers`);
      }
    }

    // Remove extracted entries from mcpServers (they'll be exposed via SSE server)
    for (const name of mcpEntriesToRemove) {
      delete mcpServers[name];
    }

    // Merge workflow entries with custom tools
    if (workflowEntriesFromMcp.length > 0) {
      const existingNames = new Set(
        customToolsToLoad.map(item => (typeof item === 'string' ? item : item.workflow))
      );
      for (const wf of workflowEntriesFromMcp) {
        if (!existingNames.has(wf.workflow)) {
          customToolsToLoad.push(wf);
        }
      }
      if (!customToolsServerName) {
        customToolsServerName = '__tools__';
      }
    }

    // Merge tool entries with custom tools
    if (toolEntriesFromMcp.length > 0) {
      const existingNames = new Set(
        customToolsToLoad.map(item => (typeof item === 'string' ? item : item.workflow))
      );
      for (const toolName of toolEntriesFromMcp) {
        if (!existingNames.has(toolName)) {
          customToolsToLoad.push(toolName);
        }
      }
      if (!customToolsServerName) {
        customToolsServerName = '__tools__';
      }
    }

    if (aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE && customToolsToLoad.length > 0) {
      throw new Error(
        `codex_execution_profile ${LUNA_READONLY_PROFILE} requires only Probe tools [search,extract,listFiles]`
      );
    }

    // Option 5: Handle built-in tools (currently just 'schedule')
    const sessionAny = sessionInfo as any;
    const webhookData =
      sessionAny?.webhookContext?.webhookData ||
      sessionAny?._parentContext?.webhookContext?.webhookData;
    const slackContext = webhookData
      ? extractSlackContext(webhookData as Map<string, unknown>)
      : null;

    // Check if "schedule" is requested in custom tools (from ai_custom_tools, ai_custom_tools_js, or ai_mcp_servers)
    const scheduleToolRequested =
      !config.ai?.disableTools &&
      customToolsToLoad.some(
        tool => tool === 'schedule' || (typeof tool === 'object' && tool.workflow === 'schedule')
      );

    if (scheduleToolRequested) {
      // Remove "schedule" from customToolsToLoad - we'll add the real built-in tool later
      customToolsToLoad = customToolsToLoad.filter(
        tool => tool !== 'schedule' && !(typeof tool === 'object' && tool.workflow === 'schedule')
      );
      if (!customToolsServerName) {
        customToolsServerName = '__tools__';
      }
      const contextInfo = slackContext
        ? `user=${slackContext.userId}, channelType=${slackContext.channelType}`
        : 'cli';
      logger.debug(`[AICheckProvider] Schedule tool requested (${contextInfo})`);
    }

    // Check if "task_progress" is requested in custom tools
    const taskProgressToolRequested =
      !config.ai?.disableTools &&
      customToolsToLoad.some(
        tool =>
          tool === 'task_progress' ||
          (typeof tool === 'object' && (tool as any).tool === 'task_progress')
      );

    if (taskProgressToolRequested) {
      customToolsToLoad = customToolsToLoad.filter(
        tool =>
          tool !== 'task_progress' &&
          !(typeof tool === 'object' && (tool as any).tool === 'task_progress')
      );
      if (!customToolsServerName) {
        customToolsServerName = '__tools__';
      }
      logger.debug(`[AICheckProvider] Task progress tool requested`);
    }

    // Legacy support: enable_scheduler: true also enables the schedule tool
    const scheduleToolEnabled =
      scheduleToolRequested || (config.ai?.enable_scheduler === true && !config.ai?.disableTools);

    if (
      (customToolsToLoad.length > 0 ||
        scheduleToolEnabled ||
        taskProgressToolRequested ||
        httpClientEntriesFromMcp.length > 0) &&
      (customToolsServerName ||
        scheduleToolEnabled ||
        taskProgressToolRequested ||
        httpClientEntriesFromMcp.length > 0) &&
      !config.ai?.disableTools
    ) {
      if (!customToolsServerName) {
        customToolsServerName = '__tools__';
      }
      try {
        // Load custom tools from global config (supports workflows and custom tools)
        const customTools = this.loadCustomTools(customToolsToLoad, config);

        // Emit telemetry for tool resolution results
        try {
          const span = trace.getSpan(otContext.active());
          if (span) {
            const requestedNames = customToolsToLoad.map(item =>
              typeof item === 'string'
                ? item
                : `${(item as any).name || (item as any).workflow}(wf:${(item as any).workflow})`
            );
            span.addEvent('tool_setup.resolution', {
              'tool_setup.requested_count': customToolsToLoad.length,
              'tool_setup.requested_names': requestedNames.join(','),
              'tool_setup.resolved_count': customTools.size,
              'tool_setup.resolved_names': Array.from(customTools.keys()).join(','),
              'tool_setup.missing_count': customToolsToLoad.length - customTools.size,
            });
          }
        } catch {}

        if (customToolsToLoad.length > 0 && customTools.size === 0) {
          logger.warn(
            `[AICheckProvider] All ${customToolsToLoad.length} custom tools failed to resolve! ` +
              `Requested: ${customToolsToLoad.map(item => (typeof item === 'string' ? item : (item as any).workflow)).join(', ')}. ` +
              `AI will have no workflow tools available.`
          );
        }

        // Add schedule tool if enabled (via ai_mcp_servers { tool: 'schedule' } or enable_scheduler)
        if (scheduleToolEnabled) {
          const scheduleTool = getScheduleToolDefinition();
          customTools.set(scheduleTool.name, scheduleTool);
          logger.debug(`[AICheckProvider] Added built-in schedule tool`);
        }

        // Add task_progress tool if enabled (via ai_mcp_servers { tool: 'task_progress' })
        if (taskProgressToolRequested) {
          const taskProgressTool = getTaskProgressToolDefinition();
          customTools.set(taskProgressTool.name, taskProgressTool);
          logger.debug(`[AICheckProvider] Added built-in task_progress tool`);
        }

        // Add http_client tools extracted from ai_mcp_servers
        for (const entry of httpClientEntriesFromMcp) {
          const httpTool: CustomToolDefinition = {
            name: entry.name,
            type: 'http_client',
            description:
              (entry.config.description as string) ||
              `Call ${entry.name} HTTP API (base: ${entry.config.base_url || entry.config.url})`,
            base_url: (entry.config.base_url || entry.config.url) as string,
            auth: entry.config.auth as CustomToolDefinition['auth'],
            headers: entry.config.headers as Record<string, string>,
            timeout: (entry.config.timeout as number) || 30000,
            // Preserve transform_js and rate_limit from the original tool config
            ...(entry.config.transform_js
              ? { transform_js: entry.config.transform_js as string }
              : {}),
            ...(entry.config.rate_limit
              ? { rate_limit: entry.config.rate_limit as CustomToolDefinition['rate_limit'] }
              : {}),
            inputSchema: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'API path (e.g. /jobs, /candidates/{id})',
                },
                method: {
                  type: 'string',
                  description: 'HTTP method (default: GET)',
                  enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
                },
                query: {
                  type: 'object',
                  description: 'Query string parameters',
                  additionalProperties: { type: 'string' },
                },
                body: {
                  type: 'object',
                  description: 'Request body for POST/PUT/PATCH',
                },
              },
              required: ['path'],
            },
          };
          customTools.set(entry.name, httpTool);
          logger.debug(
            `[AICheckProvider] Added http_client tool '${entry.name}' (base_url=${httpTool.base_url})`
          );
        }

        // Ensure SSE server is created when http_client tools are present
        if (httpClientEntriesFromMcp.length > 0 && !customToolsServerName) {
          customToolsServerName = '__tools__';
        }

        // Add UTCP tools discovered from ai_mcp_servers entries
        if (utcpEntriesFromMcp.length > 0) {
          for (const entry of utcpEntriesFromMcp) {
            try {
              const { UtcpCheckProvider } = await import('./utcp-check-provider');
              const manual = entry.config.manual as string | Record<string, unknown>;
              const variables = entry.config.variables as Record<string, string> | undefined;
              const plugins = (entry.config.plugins as string[]) || ['http'];

              // Resolve environment variable placeholders in variables
              const resolvedVariables: Record<string, string> = {};
              if (variables) {
                for (const [key, value] of Object.entries(variables)) {
                  resolvedVariables[key] = String(EnvironmentResolver.resolveValue(value));
                }
              }

              // Resolve manual to call template
              const callTemplate = await UtcpCheckProvider.resolveManualCallTemplate(manual);

              // Load UTCP SDK and plugins
              const { UtcpClient } = await import('@utcp/sdk');
              for (const plugin of plugins) {
                try {
                  await import(`@utcp/${plugin}`);
                } catch {
                  logger.debug(`[AICheckProvider] UTCP plugin @utcp/${plugin} not available`);
                }
              }

              // Create client and discover tools
              const client = await UtcpClient.create(process.cwd(), {
                manual_call_templates: [callTemplate],
                variables: resolvedVariables,
              } as any);

              try {
                const tools = await client.getTools();
                logger.debug(
                  `[AICheckProvider] UTCP entry '${entry.name}' discovered ${tools.length} tools: ${tools.map((t: any) => t.name).join(', ')}`
                );

                for (const tool of tools) {
                  const toolName = (tool as any).name as string;
                  const toolDesc = (tool as any).description as string | undefined;
                  const toolInputs = (tool as any).inputs || (tool as any).inputSchema;

                  // Convert UTCP input schema to MCP-compatible inputSchema
                  let inputSchema: CustomToolDefinition['inputSchema'] = {
                    type: 'object',
                    properties: {},
                    required: [],
                  };
                  if (toolInputs && typeof toolInputs === 'object') {
                    // UTCP inputs may be a JSON Schema object directly
                    if (toolInputs.type === 'object') {
                      inputSchema = toolInputs;
                    } else if (toolInputs.properties) {
                      inputSchema = {
                        type: 'object',
                        properties: toolInputs.properties,
                        required: toolInputs.required || [],
                      };
                    }
                  }

                  const utcpTool: CustomToolDefinition = {
                    name: toolName,
                    type: 'utcp',
                    description: toolDesc || `UTCP tool ${toolName} from ${entry.name}`,
                    inputSchema,
                    __utcpManual: manual,
                    __utcpToolName: toolName,
                    __utcpVariables: resolvedVariables,
                    __utcpPlugins: plugins,
                  };
                  customTools.set(toolName, utcpTool);
                  logger.debug(
                    `[AICheckProvider] Added UTCP tool '${toolName}' from entry '${entry.name}'`
                  );
                }
              } finally {
                try {
                  if (typeof (client as any).close === 'function') {
                    await (client as any).close();
                  }
                } catch {}
              }
            } catch (error) {
              const errMsg = error instanceof Error ? error.message : 'Unknown error';
              logger.error(
                `[AICheckProvider] Failed to discover UTCP tools from entry '${entry.name}': ${errMsg}`
              );
            }
          }
          if (!customToolsServerName) {
            customToolsServerName = '__tools__';
          }
        }

        if (customTools.size > 0) {
          const sessionId = (config as any).checkName || `ai-check-${Date.now()}`;
          const debug = aiConfig.debug || process.env.VISOR_DEBUG === 'true';

          // Build workflow context for workflow tools
          // Include workspace for reference counting during async MCP tool calls
          const parentCtxForTools = (sessionInfo as any)?._parentContext;
          const workflowContext: WorkflowToolContext & { taskStore?: unknown } = {
            prInfo,
            outputs: _dependencyResults,
            executionContext: { ...sessionInfo, callerModel: aiConfig.model },
            workspace: parentCtxForTools?.workspace,
          };

          // Propagate task store for built-in tools (task_progress)
          if (taskProgressToolRequested) {
            const taskStoreRef = parentCtxForTools?.taskStore || (sessionInfo as any)?.taskStore;
            if (taskStoreRef) {
              (workflowContext as any).taskStore = taskStoreRef;
            }
          }

          customToolsServer = new CustomToolsSSEServer(
            customTools,
            sessionId,
            debug,
            workflowContext
          );
          const port = await customToolsServer.start();

          if (debug) {
            logger.debug(
              `[AICheckProvider] Started custom tools SSE server '${customToolsServerName}' on port ${port} for ${customTools.size} tools`
            );
          }

          // Update the server config to use the ephemeral SSE endpoint
          // Use ai.timeout from config if set, otherwise default to 30 minutes for workflow tools
          // (code checkouts + AI exploration can legitimately take 15-20 minutes)
          const workflowToolTimeout = (config.ai as any)?.timeout || 1800000;
          mcpServers[customToolsServerName] = {
            command: '',
            args: [],
            url: `http://localhost:${port}/sse`,
            transport: 'sse',
            timeout: workflowToolTimeout,
          } as any;
        }
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        logger.error(
          `[AICheckProvider] Failed to start custom tools SSE server '${customToolsServerName}': ${errMsg}`
        );
        // Emit telemetry for SSE server failure
        try {
          const span = trace.getSpan(otContext.active());
          if (span) {
            span.addEvent('tool_setup.sse_server_error', {
              'tool_setup.error': errMsg,
              'tool_setup.server_name': customToolsServerName || '',
            });
          }
        } catch {}
        // Continue without custom tools
      }
    }

    // Emit final tool setup summary telemetry
    try {
      const span = trace.getSpan(otContext.active());
      if (span) {
        const finalServerNames = Object.keys(mcpServers);
        span.addEvent('tool_setup.final', {
          'tool_setup.final_server_count': finalServerNames.length,
          'tool_setup.final_server_names': finalServerNames.join(','),
          'tool_setup.has_custom_tools_server': !!customToolsServer,
          'tool_setup.tools_disabled': !!config.ai?.disableTools,
        });
      }
    } catch {}

    // Pass MCP server config directly to AI service (unless tools are disabled)
    if (Object.keys(mcpServers).length > 0 && !config.ai?.disableTools) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (aiConfig as any).mcpServers = mcpServers;
      // no noisy diagnostics here
    } else if (config.ai?.disableTools) {
      // silently skip MCP when tools disabled
    }

    // Evaluate ai_bash_config_js for dynamic bash command permissions
    const bashConfigJsExpr = (config as any).ai_bash_config_js as string | undefined;
    if (aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE && bashConfigJsExpr) {
      throw new Error(
        `codex_execution_profile ${LUNA_READONLY_PROFILE} rejects edit/create/bash capabilities`
      );
    }
    if (bashConfigJsExpr && _dependencyResults) {
      const dynamicBashConfig = this.evaluateBashConfigJs(
        bashConfigJsExpr,
        prInfo,
        _dependencyResults,
        config
      );
      // Merge into a service-owned copy. Dynamic arrays extend static ones in
      // declaration order, and no frozen source config is ever mutated.
      const baseBashConfig = aiConfig.bashConfig
        ? {
            ...aiConfig.bashConfig,
            ...(Array.isArray(aiConfig.bashConfig.allow)
              ? { allow: [...aiConfig.bashConfig.allow] }
              : {}),
            ...(Array.isArray(aiConfig.bashConfig.deny)
              ? { deny: [...aiConfig.bashConfig.deny] }
              : {}),
          }
        : {};
      if (dynamicBashConfig.allow?.length) {
        baseBashConfig.allow = [...(baseBashConfig.allow || []), ...dynamicBashConfig.allow];
      }
      if (dynamicBashConfig.deny?.length) {
        baseBashConfig.deny = [...(baseBashConfig.deny || []), ...dynamicBashConfig.deny];
      }
      aiConfig.bashConfig = baseBashConfig;
      // Also enable bash if dynamic config provides commands
      if (dynamicBashConfig.allow?.length || dynamicBashConfig.deny?.length) {
        aiConfig.allowBash = true;
      }
    }

    // Evaluate ai_allowed_tools_js for dynamic tool filtering
    const allowedToolsJsExpr = (config as any).ai_allowed_tools_js as string | undefined;
    if (allowedToolsJsExpr && _dependencyResults) {
      try {
        const dynamicAllowedTools = this.evaluateAllowedToolsJs(
          allowedToolsJsExpr,
          prInfo,
          _dependencyResults,
          config
        );
        if (dynamicAllowedTools !== null) {
          if (
            aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE &&
            (dynamicAllowedTools.length !== LUNA_READONLY_TOOLS.length ||
              dynamicAllowedTools.some((tool, index) => tool !== LUNA_READONLY_TOOLS[index]))
          ) {
            throw new Error(
              `codex_execution_profile ${LUNA_READONLY_PROFILE} requires allowedTools exactly [search,extract,listFiles]`
            );
          }
          aiConfig.allowedTools = dynamicAllowedTools;
          this.logDebug(
            `[AI Provider] ai_allowed_tools_js evaluated to: ${JSON.stringify(dynamicAllowedTools)}`
          );
        }
      } catch (error) {
        if (skillGrant) throw error;
        logger.error(
          `[AICheckProvider] Failed to evaluate ai_allowed_tools_js: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    }

    // Evaluate ai_extra_allowed_folders_js for dynamic folder access (e.g. /tmp for screenshot tools)
    const extraFoldersJsExpr = (config as any).ai_extra_allowed_folders_js as string | undefined;
    if (extraFoldersJsExpr && _dependencyResults) {
      try {
        const result = this.evaluateAllowedToolsJs(
          extraFoldersJsExpr,
          prInfo,
          _dependencyResults,
          config
        );
        if (Array.isArray(result) && result.length > 0) {
          if (aiConfig.codexExecutionProfile === LUNA_READONLY_PROFILE) {
            throw new Error(
              `codex_execution_profile ${LUNA_READONLY_PROFILE} rejects extra allowed folders`
            );
          }
          const existing = (aiConfig as any).allowedFolders || [];
          (aiConfig as any).allowedFolders = [
            ...existing,
            ...result.filter((f: unknown) => typeof f === 'string' && f),
          ];
          logger.debug(
            `[AI Provider] ai_extra_allowed_folders_js added: ${JSON.stringify(result)}`
          );
        }
      } catch (error) {
        logger.error(
          `[AICheckProvider] Failed to evaluate ai_extra_allowed_folders_js: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    }

    if (skillGrant) applySkillCeiling(aiConfig, skillCeiling);
    // Build template context for state capture
    const templateContext = {
      pr: {
        number: prInfo.number,
        title: prInfo.title,
        author: prInfo.author,
        branch: prInfo.head,
        base: prInfo.base,
      },
      files: prInfo.files,
      outputs: _dependencyResults
        ? Object.fromEntries(
            Array.from(_dependencyResults.entries()).map(([checkName, result]) => [
              checkName,
              (result as any).output !== undefined ? (result as any).output : result,
            ])
          )
        : {},
      args: (sessionInfo as any)?.args || {},
    };

    // Capture input context in active OTEL span and attach trace ID to prInfo for AI context
    try {
      const span = trace.getSpan(otContext.active());
      if (span) {
        captureCheckInputContext(span, templateContext);
        const spanTraceId = span.spanContext()?.traceId;
        if (spanTraceId) {
          (prInfo as any).otelTraceId = spanTraceId;
        }
      }
    } catch {
      // Ignore telemetry errors
    }
    // Fallback NDJSON for input context (non-OTEL environments)
    try {
      const checkId = (config as any).checkName || (config as any).id || 'unknown';
      // Sanitize context to avoid leaking API keys in traces
      const ctxJson = JSON.stringify(sanitizeContextForTelemetry(templateContext));
      const { emitNdjsonSpanWithEvents } = require('../telemetry/fallback-ndjson');
      emitNdjsonSpanWithEvents(
        'visor.check',
        { 'visor.check.id': checkId, 'visor.check.input.context': ctxJson },
        []
      );
    } catch {}

    // Process prompt with Liquid templates and file loading
    // Do NOT strip event context on skip_code_context — that flag only controls
    // whether we embed PR diffs/large code context later in AIReviewService.
    // Keep repository/comment metadata available for prompts and tests.
    const baseEventContext = (config.eventContext || {}) as Record<string, unknown>;
    const checksMeta = (config as any).checksMeta as
      | Record<string, { type?: string; group?: string }>
      | undefined;
    // Inject Slack context into eventContext when running under Slack (best-effort)
    const slackCtx = this.buildSlackEventContext(
      sessionInfo as
        | (typeof sessionInfo & import('./check-provider.interface').ExecutionContext)
        | undefined,
      config,
      prInfo
    );
    const baseWithSlack = { ...baseEventContext, ...slackCtx };
    const eventContext = checksMeta
      ? { ...baseWithSlack, __checksMeta: checksMeta }
      : baseWithSlack;
    // Thread stageHistoryBase via eventContext for prompt rendering so
    // Liquid templates can get outputs_history_stage (computed from baseline).
    const ctxWithStage = {
      ...(eventContext || {}),
      __requestHints: sessionInfo?.hints ?? {},
      __stageHistoryBase: (sessionInfo as any)?.stageHistoryBase as
        | Record<string, number>
        | undefined,
    } as Record<string, unknown>;

    const processedPrompt = await this.processPrompt(
      customPrompt,
      prInfo,
      ctxWithStage,
      _dependencyResults,
      (config as any).__outputHistory as Map<string, unknown[]> | undefined,
      (sessionInfo as any)?.args,
      (config as any).workflowInputs as Record<string, unknown> | undefined
    );

    // Process schema with Liquid templates (supports dynamic enum values)
    const processedSchema = await this.renderSchema(
      config.schema as string | Record<string, unknown> | undefined,
      prInfo,
      ctxWithStage,
      _dependencyResults,
      (config as any).__outputHistory as Map<string, unknown[]> | undefined,
      (sessionInfo as any)?.args,
      (config as any).workflowInputs as Record<string, unknown> | undefined
    );

    // Optional persona (vendor extension): ai.ai_persona or ai_persona.
    // This is a light-weight preamble, not a rewriting of the user's prompt.
    const aiAny = (config.ai || {}) as any;
    // Persona (underscore only)
    const persona = (aiAny?.ai_persona || (config as any).ai_persona || '').toString().trim();
    const finalPrompt = persona ? `Persona: ${persona}\n\n${processedPrompt}` : processedPrompt;
    const promptTypeOverride = (
      (aiAny?.prompt_type ||
        (config.ai as any)?.promptType ||
        (config as any).ai_prompt_type ||
        '') as string
    )
      .toString()
      .trim();

    // Test hook: capture the FINAL prompt (with PR context) before provider invocation
    try {
      const stepName = (config as any).checkName || 'unknown';
      // An exact mock must not construct an isolated-profile service: its
      // constructor validates the synthetic checkout path. The provider's
      // already-created default service is sufficient to render/capture the
      // complete prompt, while real executions retain the configured service.
      const serviceForCapture = mockedIsolatedWriter
        ? this.aiReviewService
        : new AIReviewService(aiConfig);
      const finalPromptCapture = await (serviceForCapture as any).buildCustomPrompt(
        prInfo,
        finalPrompt,
        processedSchema,
        {
          checkName: (config as any).checkName,
          skipPRContext: (config.ai as any)?.skip_code_context === true,
        }
      );
      sessionInfo?.hooks?.onPromptCaptured?.({
        step: String(stepName),
        provider: 'ai',
        prompt: finalPromptCapture,
      });
      // capture hook retained; no extra console diagnostics
    } catch {}

    // Test hook: mock output for this step (short-circuit provider)
    try {
      if (hasExactStepMock) {
        const ms = exactStepMock as any;
        const issuesArr = Array.isArray(ms?.issues) ? (ms.issues as any[]) : [];
        // Prefer explicit output if provided; otherwise treat the mock itself as output
        const out = ms && typeof ms === 'object' && 'output' in ms ? ms.output : ms;
        const summary: ReviewSummary & { output?: unknown; content?: string } = {
          issues: issuesArr,
          output: out,
          ...(typeof ms?.content === 'string' ? { content: String(ms.content) } : {}),
        } as any;
        return summary;
      }
    } catch {}

    // Create AI service with config - environment variables will be used if aiConfig is empty
    try {
      if (promptTypeOverride) (aiConfig as any).promptType = promptTypeOverride;
      // Prefer new system_prompt; fall back to legacy custom_prompt for backward compatibility
      const sys = (aiAny?.system_prompt || (config as any).ai_system_prompt || '')
        .toString()
        .trim();
      const legacy = (aiAny?.custom_prompt || (config as any).ai_custom_prompt || '')
        .toString()
        .trim();
      if (sys) (aiConfig as any).systemPrompt = sys;
      else if (legacy) (aiConfig as any).systemPrompt = legacy;
    } catch {}
    const service = new AIReviewService(aiConfig);
    let failure: unknown;

    // Generated graph executions already carry an immutable journal identity.
    // Pass it to the service only for diagnostic filenames; ordinary calls keep
    // the existing argument shape and artifact names unchanged.
    const diagnosticNodeGenerationId =
      typeof sessionInfo?.nodeGenerationId === 'string' && sessionInfo.nodeGenerationId.length > 0
        ? sessionInfo.nodeGenerationId
        : undefined;

    // Use the processed schema (with Liquid templates rendered)
    const schema = processedSchema;

    // Removed verbose AICheckProvider console diagnostics; rely on logger.debug when needed

    try {
      // No extra console diagnostics here

      let result: ReviewSummary;
      const prevPromptTypeEnv = process.env.VISOR_PROMPT_TYPE;
      const shouldIgnoreEnvPromptType = aiAny?.disableTools === true;
      let didAdjustPromptTypeEnv = false;
      if (promptTypeOverride) {
        process.env.VISOR_PROMPT_TYPE = promptTypeOverride;
        didAdjustPromptTypeEnv = true;
      } else if (shouldIgnoreEnvPromptType && prevPromptTypeEnv !== undefined) {
        delete process.env.VISOR_PROMPT_TYPE;
        didAdjustPromptTypeEnv = true;
      }
      try {
        // Check if we should use session reuse (only if explicitly enabled on this check)
        // No extra reuse_ai_session console diagnostics
        const reuseEnabled =
          (config as any).reuse_ai_session === true ||
          typeof (config as any).reuse_ai_session === 'string';
        let promptUsed = finalPrompt;
        if (sessionInfo?.reuseSession && sessionInfo.parentSessionId && reuseEnabled) {
          // Safety: only reuse if the parent session actually exists
          try {
            const { SessionRegistry } = require('../session-registry');
            const reg = SessionRegistry.getInstance();
            if (!reg.hasSession(sessionInfo.parentSessionId)) {
              if (aiConfig.debug || process.env.VISOR_DEBUG === 'true') {
                console.warn(
                  `⚠️  Parent session ${sessionInfo.parentSessionId} not found; creating a new session for ${config.checkName}`
                );
              }
              // Fall back to new session
              promptUsed = processedPrompt;
              const fresh =
                diagnosticNodeGenerationId === undefined
                  ? await service.executeReview(
                      prInfo,
                      processedPrompt,
                      schema,
                      config.checkName,
                      config.sessionId
                    )
                  : await service.executeReview(
                      prInfo,
                      processedPrompt,
                      schema,
                      config.checkName,
                      config.sessionId,
                      diagnosticNodeGenerationId
                    );
              return {
                ...fresh,
                issues: new IssueFilter(config.suppressionEnabled !== false).filterIssues(
                  fresh.issues || [],
                  process.cwd()
                ),
              };
            }
          } catch (error) {
            // The fallback may already have made a change. Do not replay it.
            if (customToolsServer?.hasScheduleWrites) throw error;
          }
          // Get session_mode from config, default to 'clone'
          const sessionMode = (config.session_mode as 'clone' | 'append') || 'clone';

          if (aiConfig.debug) {
            console.error(
              `🔄 Debug: Using session reuse with parent session: ${sessionInfo.parentSessionId} (mode: ${sessionMode})`
            );
          }
          promptUsed = processedPrompt;
          result = await service.executeReviewWithSessionReuse(
            prInfo,
            processedPrompt,
            sessionInfo.parentSessionId,
            schema,
            config.checkName,
            sessionMode
          );
        } else {
          if (aiConfig.debug) {
            console.error(`🆕 Debug: Creating new AI session for check: ${config.checkName}`);
          }
          promptUsed = finalPrompt;
          result =
            diagnosticNodeGenerationId === undefined
              ? await service.executeReview(
                  prInfo,
                  finalPrompt,
                  schema,
                  config.checkName,
                  config.sessionId
                )
              : await service.executeReview(
                  prInfo,
                  finalPrompt,
                  schema,
                  config.checkName,
                  config.sessionId,
                  diagnosticNodeGenerationId
                );
        }

        // Apply issue suppression filtering
        const suppressionEnabled = config.suppressionEnabled !== false;
        const issueFilter = new IssueFilter(suppressionEnabled);
        const filteredIssues = issueFilter.filterIssues(result.issues || [], process.cwd());

        const finalResult = {
          ...result,
          issues: filteredIssues,
        };

        // Capture AI provider call and output in active OTEL span
        try {
          const span = trace.getSpan(otContext.active());
          if (span) {
            captureProviderCall(
              span,
              'ai',
              {
                prompt: promptUsed,
                model: aiConfig.model,
              },
              {
                content: JSON.stringify(finalResult),
                tokens: (result as any).usage?.totalTokens,
              }
            );
            const outputForSpan = (finalResult as { output?: unknown }).output ?? finalResult;
            captureCheckOutput(span, outputForSpan);
          }
        } catch {
          // Ignore telemetry errors
        }
        // Fallback NDJSON for output (non-OTEL environments)
        try {
          const checkId = (config as any).checkName || (config as any).id || 'unknown';
          const outJson = JSON.stringify((finalResult as any).output ?? finalResult);
          const { emitNdjsonSpanWithEvents } = require('../telemetry/fallback-ndjson');
          emitNdjsonSpanWithEvents(
            'visor.check',
            { 'visor.check.id': checkId, 'visor.check.output': outJson },
            []
          );
        } catch {}

        return finalResult;
      } finally {
        if (didAdjustPromptTypeEnv) {
          if (prevPromptTypeEnv === undefined) {
            delete process.env.VISOR_PROMPT_TYPE;
          } else {
            process.env.VISOR_PROMPT_TYPE = prevPromptTypeEnv;
          }
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ AI Check Provider Error for check: ${errorMessage}`);
      failure = error;
    } finally {
      // Cleanup custom tools server
      // When AI check is complete (success or error), stop immediately without grace period.
      // Grace period is only useful during active tool iteration, not at check completion.
      if (customToolsServer) {
        try {
          const drainTimeoutRaw = process.env.VISOR_CUSTOM_TOOLS_DRAIN_TIMEOUT_MS;
          const drainTimeoutMs = drainTimeoutRaw ? parseInt(drainTimeoutRaw, 10) : undefined;

          await customToolsServer.stop({
            graceMs: 0, // No grace period at check completion - we're done
            drainTimeoutMs: Number.isFinite(drainTimeoutMs as number) ? drainTimeoutMs : undefined,
          });
          if (aiConfig.debug || process.env.VISOR_DEBUG === 'true') {
            logger.debug('[AICheckProvider] Custom tools SSE server stopped');
          }
        } catch (error) {
          logger.error(
            `[AICheckProvider] Error stopping custom tools SSE server: ${error instanceof Error ? error.message : 'Unknown error'}`
          );
        }
      }
    }

    // Wait for in-flight calls to drain before reporting which writes completed.
    throw new Error(
      customToolsServer?.scheduleFailureMessage ?? formatUserFacingExecutionError(failure)
    );
  }

  /**
   * Get custom tool items from check configuration
   * Returns an array of tool items (string names or workflow references)
   */
  private getCustomToolsForAI(config: CheckProviderConfig): Array<string | WorkflowToolReference> {
    const aiCustomTools = (config as any).ai_custom_tools;

    if (!aiCustomTools) {
      return [];
    }

    if (Array.isArray(aiCustomTools)) {
      // Filter to only string names and workflow references
      return aiCustomTools.filter(
        item => typeof item === 'string' || isWorkflowToolReference(item)
      );
    }

    if (typeof aiCustomTools === 'string') {
      return [aiCustomTools];
    }

    // Support single workflow reference object
    if (isWorkflowToolReference(aiCustomTools)) {
      return [aiCustomTools];
    }

    return [];
  }

  /**
   * Evaluate ai_custom_tools_js expression to dynamically compute custom tools.
   * Returns an array of tool names or workflow references.
   */
  private evaluateCustomToolsJs(
    expression: string,
    prInfo: PRInfo,
    dependencyResults: Map<string, ReviewSummary>,
    config: CheckProviderConfig
  ): Array<string | WorkflowToolReference> {
    if (!this.sandbox) {
      this.sandbox = createSecureSandbox();
    }

    // Build outputs object from dependency results (same pattern as template rendering)
    const outputs: Record<string, unknown> = {};
    for (const [checkId, result] of dependencyResults.entries()) {
      // Extract structured output if available, otherwise use result as-is
      const summary = result as ReviewSummary & { output?: unknown };
      outputs[checkId] = summary.output !== undefined ? summary.output : summary;
    }

    // Build context for the expression
    const jsContext: Record<string, unknown> = {
      outputs,
      inputs: (config as any).inputs || {},
      pr: {
        number: prInfo.number,
        title: prInfo.title,
        description: prInfo.body,
        author: prInfo.author,
        branch: prInfo.head,
        base: prInfo.base,
        authorAssociation: prInfo.authorAssociation,
      },
      files:
        prInfo.files?.map(f => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
        })) || [],
      env: this.buildSafeEnv(),
      memory: (config as any).__memoryAccessor || {},
    };

    try {
      const result = compileAndRun<unknown>(this.sandbox, expression, jsContext, {
        injectLog: true,
        wrapFunction: true,
        logPrefix: '[ai_custom_tools_js]',
      });

      // Validate result is an array
      if (!Array.isArray(result)) {
        logger.warn(
          `[AICheckProvider] ai_custom_tools_js must return an array, got ${typeof result}`
        );
        return [];
      }

      // Filter to valid items (strings or workflow references)
      return result.filter(
        (item: unknown) => typeof item === 'string' || isWorkflowToolReference(item as any)
      ) as Array<string | WorkflowToolReference>;
    } catch (error) {
      logger.error(
        `[AICheckProvider] Failed to evaluate ai_custom_tools_js: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
      return [];
    }
  }

  /**
   * Evaluate ai_mcp_servers_js expression to dynamically compute MCP servers.
   * Returns a record mapping server names to McpServerConfig objects.
   */
  private evaluateMcpServersJs(
    expression: string,
    prInfo: PRInfo,
    dependencyResults: Map<string, ReviewSummary>,
    config: CheckProviderConfig
  ): Record<string, import('../types/config').McpServerConfig> {
    if (!this.sandbox) {
      this.sandbox = createSecureSandbox();
    }

    // Build outputs object from dependency results (same pattern as template rendering)
    const outputs: Record<string, unknown> = {};
    for (const [checkId, result] of dependencyResults.entries()) {
      const summary = result as ReviewSummary & { output?: unknown };
      outputs[checkId] = summary.output !== undefined ? summary.output : summary;
    }

    // Build context for the expression
    const jsContext: Record<string, unknown> = {
      outputs,
      inputs: (config as any).inputs || {},
      pr: {
        number: prInfo.number,
        title: prInfo.title,
        description: prInfo.body,
        author: prInfo.author,
        branch: prInfo.head,
        base: prInfo.base,
        authorAssociation: prInfo.authorAssociation,
      },
      files:
        prInfo.files?.map(f => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
        })) || [],
      env: this.buildSafeEnv(),
      memory: (config as any).__memoryAccessor || {},
    };

    try {
      // Debug: log what's in build-config output
      const buildConfigOutput = (jsContext.outputs as any)?.['build-config'];
      logger.info(
        `[AICheckProvider] ai_mcp_servers_js context: build-config output keys=${buildConfigOutput ? Object.keys(buildConfigOutput).join(',') : 'N/A'}, mcp_servers keys=${buildConfigOutput?.mcp_servers ? Object.keys(buildConfigOutput.mcp_servers).join(',') : 'N/A'}`
      );

      const result = compileAndRun<unknown>(this.sandbox, expression, jsContext, {
        injectLog: true,
        wrapFunction: true,
        logPrefix: '[ai_mcp_servers_js]',
      });

      // Validate result is an object (not array, not null)
      if (typeof result !== 'object' || result === null || Array.isArray(result)) {
        logger.warn(
          `[AICheckProvider] ai_mcp_servers_js must return an object, got ${Array.isArray(result) ? 'array' : typeof result}`
        );
        return {};
      }

      // Validate each server config - accepts multiple entry types:
      // 1. External stdio MCP server: has 'command'
      // 2. External SSE/HTTP MCP server: has 'url'
      // 3. Workflow tool reference: has 'workflow'
      // 4. Custom/built-in tool reference: has 'tool'
      // 5. Auto-detect from tools: section: empty object {}
      const validServers: Record<string, import('../types/config').McpServerConfig> = {};
      for (const [serverName, serverConfig] of Object.entries(result as Record<string, unknown>)) {
        if (typeof serverConfig !== 'object' || serverConfig === null) {
          logger.warn(
            `[AICheckProvider] ai_mcp_servers_js: server "${serverName}" config must be an object`
          );
          continue;
        }
        const cfg = serverConfig as Record<string, unknown>;
        // Accept: command (stdio), url (sse/http), workflow (workflow tool), tool (custom/built-in), type (provider e.g. http_client), or empty {} (auto-detect)
        const isValid =
          cfg.command ||
          cfg.url ||
          cfg.workflow ||
          cfg.tool ||
          cfg.type ||
          Object.keys(cfg).length === 0;
        if (!isValid) {
          logger.warn(
            `[AICheckProvider] ai_mcp_servers_js: server "${serverName}" must have command, url, workflow, or tool`
          );
          continue;
        }
        validServers[serverName] = cfg as unknown as import('../types/config').McpServerConfig;
      }

      logger.debug(
        `[AICheckProvider] ai_mcp_servers_js evaluated to ${Object.keys(validServers).length} servers: ${Object.keys(validServers).join(', ')}`
      );
      return validServers;
    } catch (error) {
      logger.error(
        `[AICheckProvider] Failed to evaluate ai_mcp_servers_js: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
      return {};
    }
  }

  /**
   * Evaluate ai_bash_config_js expression to dynamically compute bash configuration.
   * Returns a partial BashConfig object with optional allow/deny arrays.
   */
  private evaluateBashConfigJs(
    expression: string,
    prInfo: PRInfo,
    dependencyResults: Map<string, ReviewSummary>,
    config: CheckProviderConfig
  ): Partial<import('../types/config').BashConfig> {
    if (!this.sandbox) {
      this.sandbox = createSecureSandbox();
    }

    // Build outputs object from dependency results (same pattern as template rendering)
    const outputs: Record<string, unknown> = {};
    for (const [checkId, result] of dependencyResults.entries()) {
      const summary = result as ReviewSummary & { output?: unknown };
      outputs[checkId] = summary.output !== undefined ? summary.output : summary;
    }

    // Build context for the expression
    const jsContext: Record<string, unknown> = {
      outputs,
      inputs: (config as any).inputs || {},
      pr: {
        number: prInfo.number,
        title: prInfo.title,
        description: prInfo.body,
        author: prInfo.author,
        branch: prInfo.head,
        base: prInfo.base,
        authorAssociation: prInfo.authorAssociation,
      },
      files:
        prInfo.files?.map(f => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
        })) || [],
      env: this.buildSafeEnv(),
      memory: (config as any).__memoryAccessor || {},
    };

    try {
      const result = compileAndRun<unknown>(this.sandbox, expression, jsContext, {
        injectLog: true,
        wrapFunction: true,
        logPrefix: '[ai_bash_config_js]',
      });

      // Validate result is an object (not array, not null)
      if (typeof result !== 'object' || result === null || Array.isArray(result)) {
        throw new Error(
          `[AICheckProvider] ai_bash_config_js must return an object, got ${Array.isArray(result) ? 'array' : typeof result}`
        );
      }

      const cfg = result as Record<string, unknown>;

      // Validate allow/deny are string arrays if present
      const validConfig: Partial<import('../types/config').BashConfig> = {};
      if (cfg.allow !== undefined) {
        if (
          Array.isArray(cfg.allow) &&
          cfg.allow.every((item: unknown) => typeof item === 'string')
        ) {
          validConfig.allow = cfg.allow as string[];
        } else {
          throw new Error(`[AICheckProvider] ai_bash_config_js: 'allow' must be a string array`);
        }
      }
      if (cfg.deny !== undefined) {
        if (
          Array.isArray(cfg.deny) &&
          cfg.deny.every((item: unknown) => typeof item === 'string')
        ) {
          validConfig.deny = cfg.deny as string[];
        } else {
          throw new Error(`[AICheckProvider] ai_bash_config_js: 'deny' must be a string array`);
        }
      }

      logger.debug(
        `[AICheckProvider] ai_bash_config_js evaluated: allow=${validConfig.allow?.length ?? 0}, deny=${validConfig.deny?.length ?? 0}`
      );
      return validConfig;
    } catch (error) {
      throw new Error(
        `[AICheckProvider] Failed to evaluate ai_bash_config_js: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  /**
   * Evaluate ai_allowed_tools_js expression to dynamically compute allowed tools list.
   * Returns a string array of tool names, or null if the expression returns a non-array.
   */
  private evaluateAllowedToolsJs(
    expression: string,
    prInfo: PRInfo,
    dependencyResults: Map<string, ReviewSummary>,
    config: CheckProviderConfig
  ): string[] | null {
    if (!this.sandbox) {
      this.sandbox = createSecureSandbox();
    }

    const outputs: Record<string, unknown> = {};
    for (const [checkId, result] of dependencyResults.entries()) {
      const summary = result as ReviewSummary & { output?: unknown };
      outputs[checkId] = summary.output !== undefined ? summary.output : summary;
    }

    const jsContext: Record<string, unknown> = {
      outputs,
      inputs: (config as any).inputs || {},
      pr: {
        number: prInfo.number,
        title: prInfo.title,
        description: prInfo.body,
        author: prInfo.author,
        branch: prInfo.head,
        base: prInfo.base,
        authorAssociation: prInfo.authorAssociation,
      },
      files:
        prInfo.files?.map(f => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
        })) || [],
      env: this.buildSafeEnv(),
      memory: (config as any).__memoryAccessor || {},
    };

    try {
      const result = compileAndRun<unknown>(this.sandbox, expression, jsContext, {
        injectLog: true,
        wrapFunction: true,
        logPrefix: '[ai_allowed_tools_js]',
      });

      if (!Array.isArray(result)) {
        logger.warn(
          `[AICheckProvider] ai_allowed_tools_js must return an array, got ${typeof result}`
        );
        return null;
      }

      const tools = result.filter((item: unknown) => typeof item === 'string') as string[];
      logger.debug(
        `[AICheckProvider] ai_allowed_tools_js evaluated to ${tools.length} tools: ${tools.join(', ')}`
      );
      return tools;
    } catch (error) {
      logger.error(
        `[AICheckProvider] Failed to evaluate ai_allowed_tools_js: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
      return null;
    }
  }

  /**
   * Build a safe subset of environment variables for sandbox access.
   * Excludes sensitive keys like API keys, secrets, tokens.
   */
  private static _stableEnvForSafe: Record<string, string> | null = null;

  /**
   * Build a safe env for sandboxed expressions (no secrets).
   * Uses /proc/self/environ as the base to avoid copying transient vars
   * that concurrent withTemporaryEnv() calls may have injected.
   */
  private buildSafeEnv(): Record<string, string> {
    const sensitivePatterns = [
      /api.?key/i,
      /secret/i,
      /token/i,
      /password/i,
      /credential/i,
      /auth/i,
      /private/i,
    ];

    // Read from /proc/self/environ (static initial env) to avoid copying
    // transient env vars from concurrent tasks.
    if (!AICheckProvider._stableEnvForSafe) {
      AICheckProvider._stableEnvForSafe = {};
      try {
        const raw = require('fs').readFileSync('/proc/self/environ', 'utf8');
        for (const entry of raw.split('\0')) {
          const eq = entry.indexOf('=');
          if (eq > 0) {
            AICheckProvider._stableEnvForSafe[entry.substring(0, eq)] = entry.substring(eq + 1);
          }
        }
      } catch {
        for (const [k, v] of Object.entries(process.env)) {
          if (v !== undefined) AICheckProvider._stableEnvForSafe[k] = v;
        }
      }
    }

    const safeEnv: Record<string, string> = {};
    for (const [key, value] of Object.entries(AICheckProvider._stableEnvForSafe)) {
      const isSensitive = sensitivePatterns.some(pattern => pattern.test(key));
      if (!isSensitive) {
        safeEnv[key] = value;
      }
    }

    return safeEnv;
  }

  /**
   * Load custom tools from global configuration and workflow registry
   * Supports both traditional custom tools and workflow-as-tool references
   */
  private loadCustomTools(
    toolItems: Array<string | WorkflowToolReference>,
    config: CheckProviderConfig
  ): Map<string, CustomToolDefinition> {
    const globalTools = (config as any).__globalTools as
      | Record<string, CustomToolDefinition>
      | undefined;
    return resolveTools(toolItems, globalTools, '[AICheckProvider]');
  }

  /**
   * Intersect config-level allowedTools with policy-level allowedTools.
   * When the config list contains glob patterns ("*", "!" exclusions),
   * it is passed through unchanged — ProbeAgent resolves those patterns.
   * Literal tool name lists are intersected normally.
   */
  static intersectAllowedTools(configTools: string[] | undefined, policyTools: string[]): string[] {
    if (!configTools) {
      return policyTools;
    }
    const hasGlobs = configTools.some((t: string) => t === '*' || t.startsWith('!'));
    if (hasGlobs) {
      return configTools;
    }
    return configTools.filter((t: string) => policyTools.includes(t));
  }

  getSupportedConfigKeys(): string[] {
    return [
      'type',
      'prompt',
      'focus',
      'schema',
      'group',
      'ai.provider',
      'ai.model',
      'ai.apiKey',
      'ai.timeout',
      'ai.max_iterations',
      'ai.max_response_tokens',
      'ai.mcpServers',
      'ai.enableDelegate',
      'ai.enableTasks',
      'ai.enableExecutePlan',
      // legacy persona/prompt keys supported in config
      'ai_persona',
      'ai_prompt_type',
      'ai_custom_prompt',
      'ai_system_prompt',
      'ai_max_iterations',
      // new provider resilience and tools toggles
      'ai.retry',
      'ai.fallback',
      'ai.allowEdit',
      'ai.skill',
      'ai.skills',
      'ai.plugins',
      'ai.allowedTools',
      'ai.disableTools',
      'ai.allowBash',
      'ai.bashConfig',
      'ai.search_delegate_provider',
      'ai.search_delegate_model',
      'ai_model',
      'ai_provider',
      'ai_mcp_servers',
      'ai_mcp_servers_js',
      'ai_custom_tools',
      'ai_custom_tools_js',
      'ai_bash_config_js',
      'ai_allowed_tools_js',
      'env',
    ];
  }

  async isAvailable(): Promise<boolean> {
    // Check if any AI API key is available
    return !!(
      process.env.GOOGLE_API_KEY ||
      process.env.ANTHROPIC_API_KEY ||
      process.env.OPENAI_API_KEY ||
      // AWS Bedrock credentials check
      (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) ||
      process.env.AWS_BEDROCK_API_KEY ||
      process.env.AWS_BEARER_TOKEN_BEDROCK
    );
  }

  getRequirements(): string[] {
    return [
      'At least one of: GOOGLE_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, or AWS credentials (AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY)',
      'Optional: MODEL_NAME environment variable',
      'Optional: AWS_REGION for Bedrock provider',
      'Network access to AI provider APIs',
    ];
  }
}
