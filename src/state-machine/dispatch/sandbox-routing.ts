import { currentInteraction } from '../../interactions/run';
/**
 * Sandbox routing utility for check execution.
 *
 * Selects local, sandboxed child or remote provider-tool execution.
 */

import type { EngineContext } from '../../types/engine';
import type { CheckConfig } from '../../types/config';
import type { ReviewSummary } from '../../reviewer';
import type { PRInfo } from '../../pr-analyzer';
import { logger } from '../../logger';
import { remoteSandbox } from '../../sandbox/remote-context';
import { requiredSandboxName } from '../../sandbox/required-sandbox';
import { emitImmediateSpan } from '../../telemetry/trace-helpers';

/**
 * Optional project metadata for service startup and env injection.
 */
export interface ProjectMeta {
  projectId: string;
  services?: Record<string, import('../../sandbox/types').ProjectServiceConfig>;
  /** Workspace path where the project was checked out */
  workspacePath?: string;
}

/**
 * Extract ProjectMeta from dependency results.
 *
 * Scans dependency outputs for project arrays (from merge-projects, checkout_projects,
 * or similar steps) that contain objects with { project_id, services, path }.
 * Returns an array of ProjectMeta for all projects that have services defined.
 *
 * This bridges the gap between workflow-level project config and engine-level
 * sandbox execution: workflows define services in project definitions, and
 * this function extracts them so executeWithSandboxRouting() can start services.
 */
export function extractProjectMeta(dependencyResults: Map<string, ReviewSummary>): ProjectMeta[] {
  const result: ProjectMeta[] = [];
  const seen = new Set<string>();

  for (const [, depResult] of dependencyResults) {
    const output = (depResult as any)?.output;
    // Look for arrays of project objects (merge-projects, checkout_projects, etc.)
    const candidates = Array.isArray(output)
      ? output
      : Array.isArray(output?.checkout_projects)
        ? output.checkout_projects
        : null;

    if (!candidates) continue;

    for (const item of candidates) {
      if (!item || typeof item !== 'object') continue;
      const projectId = item.project_id;
      if (!projectId || typeof projectId !== 'string' || seen.has(projectId)) continue;
      seen.add(projectId);

      // Only create ProjectMeta if there are services to start
      if (
        item.services &&
        typeof item.services === 'object' &&
        Object.keys(item.services).length > 0
      ) {
        result.push({
          projectId,
          services: item.services,
          workspacePath: item.path || undefined,
        });
      }
    }
  }

  return result;
}

/**
 * Execute a check either in a sandbox container or on the host.
 *
 * Local engines run a child Visor through CheckRunner. SSH keeps orchestration
 * here and binds the selected execution capability for the duration of the call.
 *
 * If projectMeta is provided and includes services, those services are started
 * and their endpoints injected as environment variables ({SERVICE}_HOST, {SERVICE}_PORT).
 *
 * Only optional checks can fall back to the host provider.
 */
export async function executeWithSandboxRouting(
  checkId: string,
  checkConfig: CheckConfig,
  context: EngineContext,
  prInfo: PRInfo | any,
  dependencyResults: Map<string, ReviewSummary>,
  timeout: number | undefined,
  executeProvider: () => Promise<ReviewSummary>,
  projectMeta?: ProjectMeta | ProjectMeta[]
): Promise<ReviewSummary> {
  const sandboxManager = context.sandboxManager;
  const engineerCheck = checkId === 'engineer-task';
  const required = requiredSandboxName(checkId, checkConfig, context.config);
  if (!sandboxManager) {
    if (required) throw new Error(`Check '${checkId}' requires a sandbox manager`);
    return executeProvider();
  }

  // Resolve which sandbox this check should use
  // Check step-level sandbox, then workflow input sandbox, then config-level default
  const sandboxName = sandboxManager.resolveSandbox(
    required || checkConfig.sandbox || (checkConfig as any).workflowInputs?.sandbox || undefined,
    context.config.sandbox as string | undefined
  );

  if (required && sandboxName !== required) {
    throw new Error(`Check '${checkId}' could not resolve required sandbox '${required}'`);
  }
  if (!sandboxName) {
    emitImmediateSpan('visor.sandbox.routing.host', {
      'visor.check.id': checkId,
      'visor.sandbox.selected': '',
    });
    if (engineerCheck) {
      emitImmediateSpan('visor.engineer.sandbox_resolved', {
        'visor.check.id': checkId,
        'visor.sandbox.selected': '',
        'visor.sandbox.mode': 'host',
      });
    }
    return executeProvider();
  }
  emitImmediateSpan('visor.sandbox.routing.selected', {
    'visor.check.id': checkId,
    'visor.sandbox.selected': sandboxName,
  });
  if (engineerCheck) {
    emitImmediateSpan('visor.engineer.sandbox_resolved', {
      'visor.check.id': checkId,
      'visor.sandbox.selected': sandboxName,
      'visor.sandbox.mode': 'sandbox',
    });
  }

  // Get sandbox configuration
  const sandboxConfig = context.config.sandboxes?.[sandboxName];
  if (!sandboxConfig) {
    throw new Error(`Sandbox '${sandboxName}' not found in sandboxes configuration`);
  }

  // Normalize to array of ProjectMeta
  const projectMetas: ProjectMeta[] = projectMeta
    ? Array.isArray(projectMeta)
      ? projectMeta
      : [projectMeta]
    : extractProjectMeta(dependencyResults);

  // Keep the provider in Visor. SSH carries only commands and their results,
  // never the child Visor payload, credentials or unrelated dependency data.
  if (sandboxConfig.transport !== undefined) {
    if (required !== sandboxName) {
      throw new Error(
        `Check '${checkId}' must select SSH sandbox '${sandboxName}' in trusted config`
      );
    }
    if (projectMetas.some(meta => meta.services && Object.keys(meta.services).length > 0)) {
      throw new Error('SSH sandbox does not support project services');
    }
    const source = checkConfig.sandbox_checkout;
    if (source !== undefined) {
      await sandboxManager.checkouts.transfer(
        source,
        dependencyResults.get(source),
        await sandboxManager.getOrStart(sandboxName)
      );
    }
    const target = {
      exec: (options: import('../../sandbox/types').SandboxExecOptions) =>
        sandboxManager.exec(sandboxName, options),
    };
    const invoke = () => remoteSandbox.run(target, executeProvider);
    const policy = checkConfig.sandbox_checkpoint;
    const drafts = currentInteraction()?.drafts;
    if (!policy || !drafts) return invoke();
    const checkout = dependencyResults.get(policy.source);
    const meta = checkout?.output as import('../../types/git-checkout').GitCheckoutOutput;
    if (!meta?.success || !meta.repository || !meta.commit || checkout?.issues?.length)
      throw Error('Cannot restore without verified checkout');
    return drafts.store.use(
      drafts.owner,
      policy,
      { repository: meta.repository, commit: meta.commit, config: drafts.config },
      target,
      invoke
    );
  }

  // Start project services for all projects that define them, collect env vars
  // Services require Docker networking — warn if sandbox engine is not Docker
  let serviceEnvVars: Record<string, string> | undefined;
  for (const meta of projectMetas) {
    if (!meta.services || Object.keys(meta.services).length === 0) continue;
    if (sandboxConfig.engine && sandboxConfig.engine !== 'docker') {
      logger.warn(
        `[SandboxRouting] Project '${meta.projectId}' defines services (${Object.keys(meta.services).join(', ')}), ` +
          `but sandbox '${sandboxName}' uses engine '${sandboxConfig.engine}'. ` +
          `Services require Docker networking and will not be available in '${sandboxConfig.engine}' sandboxes.`
      );
      continue;
    }
    try {
      const { SandboxManager: SM } = require('../../sandbox/sandbox-manager');
      const projectEnv = await sandboxManager.startProjectServices(
        meta.projectId,
        meta.services,
        sandboxName,
        context.sessionId,
        meta.workspacePath || sandboxManager.getRepoPath()
      );
      const envVars = SM.generateServiceEnvVars(projectEnv);
      serviceEnvVars = { ...(serviceEnvVars || {}), ...envVars };
      logger.info(
        `[SandboxRouting] Started services for project '${meta.projectId}': ${Object.keys(envVars || {}).join(', ')}`
      );
    } catch (err) {
      logger.warn(
        `[SandboxRouting] Failed to start project services for '${meta.projectId}': ${err}`
      );
      // Non-fatal: continue without service env vars for this project
    }
  }

  // Execute in sandbox via CheckRunner
  logger.info(`[SandboxRouting] Routing check '${checkId}' to sandbox '${sandboxName}'`);
  const { CheckRunner } = require('../../sandbox/check-runner');
  return CheckRunner.runCheck(
    sandboxManager,
    sandboxName,
    sandboxConfig,
    checkConfig,
    prInfo,
    dependencyResults.size > 0 ? dependencyResults : undefined,
    timeout,
    context.config.sandbox_defaults,
    serviceEnvVars
  );
}
