/**
 * Shared execution tracking helper.
 *
 * Wraps any engine execution call with task lifecycle management:
 * creates a task in 'submitted' state, transitions to 'working',
 * runs the executor, then sets terminal state (completed/failed).
 *
 * Used by CLI, Slack, TUI, and Scheduler frontends when task_tracking is enabled.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { logger } from '../logger';
import { trace } from '../telemetry/lazy-otel';
import { getInstanceId } from '../utils/instance-id';
import type { TaskLiveUpdatesConfig } from '../types/config';
import type { TaskStore } from './task-store';
import type { AgentMessage, AgentTask } from './types';
import {
  resolveTaskLiveUpdatesConfig,
  TaskLiveUpdateManager,
  type TaskLiveUpdateSink,
} from './task-live-updates';
import { resolveTaskTraceReference } from './task-trace-resolution';
import {
  executionFailureMessage,
  workflowFailureMessage,
  summarizeUserFacingIssues,
} from '../utils/user-facing-error';

/**
 * If `text` looks like a JSON object with a `.text` field, extract it.
 * Handles the edge case where the AI double-wraps its response as
 * `{"text":"actual content"}` instead of returning the string directly.
 */
function unwrapJsonText(text: string): string {
  if (text.startsWith('{') && text.includes('"text"')) {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed?.text === 'string' && parsed.text.trim().length > 0) {
        return parsed.text.trim();
      }
    } catch {
      // JSON.parse fails when the string contains unescaped control characters
      // (newlines, tabs) inside JSON string values — common with markdown content.
      // Escape them and retry.
      try {
        const sanitized = text.replace(
          /[\x00-\x1F\x7F]/g,
          ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')
        );
        const parsed = JSON.parse(sanitized);
        if (typeof parsed?.text === 'string' && parsed.text.trim().length > 0) {
          return parsed.text.trim();
        }
      } catch {
        // genuine malformed JSON — give up
      }
    }
  }
  return text;
}

/**
 * Detect text that is ProbeAgent tool/task management output rather than
 * the AI's actual response. This output leaks into .text when answer()
 * concatenates tool output with the response.
 */
function isToolOutput(text: string): boolean {
  // ProbeAgent task tool tree output (├─┬, │, └─)
  if (/^[├│└─┬┘┤┼]{1,3}/.test(text)) return true;
  // Task tool markers
  if (text.startsWith('[task:')) return true;
  return false;
}

/**
 * Extract the last .text from a set of history entries (array of output arrays).
 * Returns undefined if no text found.
 */
function extractTextFromEntries(entries: unknown[][]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const outputs = entries[i];
    if (!Array.isArray(outputs)) continue;
    for (let j = outputs.length - 1; j >= 0; j--) {
      const text = (outputs[j] as any)?.text;
      if (typeof text === 'string' && text.trim().length > 0) {
        return unwrapJsonText(text.trim());
      }
    }
  }
  return undefined;
}

/**
 * Multi-pass extraction: prefer top-level entries, but fall back to
 * generate-response entries if the top-level text is tool output.
 */
function extractBestResponseText(history: Record<string, unknown[]>, allKeys: string[]): string {
  // Pass 1: top-level entries (no dots) — the workflow's computed output
  const topLevelEntries = Object.entries(history)
    .filter(([key]) => !key.includes('.'))
    .map(([, v]) => v);
  const topLevelText = extractTextFromEntries(topLevelEntries);

  if (topLevelText && !isToolOutput(topLevelText)) {
    logger.info(
      `[TaskTracking] Extracted responseText (${topLevelText.length} chars): "${topLevelText.substring(0, 100)}..."`
    );
    return topLevelText;
  }

  // Pass 2: look for generate-response entries specifically — the AI step
  // that produces the final user-facing response in assistant workflows.
  const genResponseKeys = allKeys.filter(
    k => k.endsWith('.generate-response') || k === 'generate-response'
  );
  if (genResponseKeys.length > 0) {
    const genEntries = genResponseKeys.map(k => history[k]);
    const genText = extractTextFromEntries(genEntries);
    if (genText && !isToolOutput(genText)) {
      logger.info(
        `[TaskTracking] Fallback to generate-response entry (${genText.length} chars): "${genText.substring(0, 100)}..."`
      );
      return genText;
    }
  }

  // Pass 3: if top-level text exists but was tool output, use it anyway
  // as a last resort — better than "Execution completed"
  if (topLevelText) {
    logger.warn(
      `[TaskTracking] Using tool output as responseText (${topLevelText.length} chars) — no better candidate found`
    );
    return topLevelText;
  }

  return 'Execution completed';
}

function getPackageVersion(): string {
  try {
    return require('../../package.json')?.version || 'dev';
  } catch {
    return 'dev';
  }
}

function activeTaskTraceId(): string | undefined {
  const id = trace.getActiveSpan()?.spanContext().traceId;
  return id && id !== '00000000000000000000000000000000' ? id : undefined;
}

async function readTraceIdFromFallbackFile(traceFile?: string): Promise<string | undefined> {
  if (!traceFile || !fs.existsSync(traceFile)) return undefined;

  try {
    const { readTraceIdFromFile } = await import('./trace-serializer');
    return (await readTraceIdFromFile(traceFile)) || undefined;
  } catch {
    return undefined;
  }
}

export type TaskSource =
  | 'cli'
  | 'slack'
  | 'telegram'
  | 'email'
  | 'whatsapp'
  | 'teams'
  | 'a2a'
  | 'mcp'
  | 'tui'
  | 'scheduler'
  | 'webhook'
  | 'test';

export interface TrackExecutionOptions {
  resumeTaskId?: string;
  onInputRequired?: () => Promise<boolean>;
  taskStore: TaskStore;
  source: TaskSource;
  workflowId?: string;
  /** Config file path — used to prefix workflowId as "config.yaml#workflow" */
  configPath?: string;
  metadata?: Record<string, unknown>;
  /** Human-readable description of what's being executed */
  messageText: string;
  /** Run LLM evaluation after task completion (non-blocking). */
  autoEvaluate?: boolean;
  /** Optional live progress updates for supported interactive frontends. */
  liveUpdates?: {
    config?: boolean | TaskLiveUpdatesConfig;
    sink?: TaskLiveUpdateSink;
    includeTraceId?: boolean;
  };
}

/**
 * Wrap an engine execution call with task lifecycle tracking.
 *
 * Creates a task, transitions to 'working', runs the executor,
 * then sets terminal state. Returns both the task and the original result.
 * Re-throws any executor error after marking the task as failed.
 */
export async function trackExecution<T>(
  opts: TrackExecutionOptions,
  executor: () => Promise<T>
): Promise<{ task: AgentTask; result: T }> {
  const { taskStore, source, configPath, metadata, messageText } = opts;
  const configName = configPath ? path.basename(configPath, path.extname(configPath)) : undefined;
  const workflowId =
    configName && opts.workflowId ? `${configName}#${opts.workflowId}` : opts.workflowId;

  const requestMessage: AgentMessage = {
    message_id: crypto.randomUUID(),
    role: 'user',
    parts: [{ text: messageText }],
  };

  // Capture trace file path if telemetry is writing to a file
  // The process-wide fallback may contain a previous or concurrent request.
  // A scheduled task owns a fresh run and can only use its active trace.
  const traceFile =
    source === 'scheduler' ? undefined : process.env.VISOR_FALLBACK_TRACE_FILE || undefined;

  const task = opts.resumeTaskId
    ? taskStore.getTask(opts.resumeTaskId)
    : taskStore.createTask({
        contextId: crypto.randomUUID(),
        requestMessage,
        workflowId,
        requestMetadata: {
          source,
          instance_id: getInstanceId(),
          visor_version: process.env.VISOR_VERSION || getPackageVersion(),
          ...(process.env.VISOR_COMMIT_SHORT
            ? { visor_commit: process.env.VISOR_COMMIT_SHORT }
            : {}),
          trace_id: activeTaskTraceId(),
          ...(traceFile ? { trace_file: traceFile } : {}),
          ...metadata,
        },
      });

  if (!task || (opts.resumeTaskId && task.status.state !== 'input_required'))
    throw Error('Task is not waiting for input');
  const instanceId = getInstanceId();
  return await logger.withTaskContext(task.id, async () => {
    taskStore.updateTaskState(task.id, 'working');
    taskStore.claimTask(task.id, instanceId);
    logger.info(
      `[TaskTracking] Task ${task.id} started (source=${source}, workflow=${workflowId || '-'}, instance=${instanceId})`
    );

    const liveUpdateConfig = resolveTaskLiveUpdatesConfig(opts.liveUpdates?.config);
    const initialTraceId = activeTaskTraceId() || (task.metadata?.trace_id as string | undefined);
    if (initialTraceId && !task.metadata?.trace_id) {
      try {
        taskStore.updateMetadata(task.id, { trace_id: initialTraceId });
      } catch {
        // best-effort only
      }
    }
    const initialResolvedTrace = await resolveTaskTraceReference({
      trace_id: initialTraceId || (task.metadata?.trace_id as string | undefined),
      trace_file: task.metadata?.trace_file as string | undefined,
    });
    const liveUpdateManager =
      liveUpdateConfig && opts.liveUpdates?.sink
        ? new TaskLiveUpdateManager({
            taskId: task.id,
            requestText: messageText,
            traceRef: initialResolvedTrace.primaryRef,
            traceId: initialResolvedTrace.traceId,
            includeTraceId: opts.liveUpdates?.includeTraceId === true,
            sink: opts.liveUpdates.sink,
            config: liveUpdateConfig,
            resolveTraceState: () => {
              let current;
              try {
                current = taskStore.getTask(task.id);
              } catch {
                return {
                  traceRef: initialResolvedTrace.primaryRef,
                  traceId: initialResolvedTrace.traceId,
                };
              }
              return {
                traceRef:
                  (current?.metadata?.trace_file as string | undefined) ||
                  (current?.metadata?.trace_id as string | undefined) ||
                  initialResolvedTrace.primaryRef,
                traceId: current?.metadata?.trace_id as string | undefined,
              };
            },
            onPostedRef: ref => {
              try {
                taskStore.updateMetadata(task.id, ref);
              } catch {
                // best-effort only
              }
            },
            appendHistory: (text, stage) => {
              try {
                taskStore.appendHistory(task.id, {
                  message_id: crypto.randomUUID(),
                  role: 'agent',
                  parts: [{ text }],
                  metadata: { kind: 'task_live_update', stage, source },
                });
              } catch {
                // best-effort only
              }
            },
          })
        : null;
    if (liveUpdateConfig && !opts.liveUpdates?.sink) {
      logger.debug(
        `[TaskTracking] Live updates requested for task ${task.id} but no sink is available for source=${source}`
      );
    } else if (liveUpdateManager) {
      logger.info(`[TaskTracking] Live updates enabled for task ${task.id} (source=${source})`);
    }

    // Heartbeat: periodically touch updated_at so stale-task detection
    // can distinguish live tasks from orphans (works across nodes).
    const HEARTBEAT_INTERVAL = 60_000; // 1 minute
    const heartbeatTimer = setInterval(() => {
      try {
        taskStore.heartbeat(task.id);
      } catch {
        // best-effort — don't crash the task over a heartbeat failure
      }
    }, HEARTBEAT_INTERVAL);

    try {
      if (liveUpdateManager) {
        await liveUpdateManager.start();
      }
      const result = await executor();

      // Now that execution is done, capture the trace ID from the active span.
      // At task creation time the span may not have been active yet, so we
      // update metadata post-execution to ensure trace_id is stored.
      try {
        const persistedTraceId =
          activeTaskTraceId() || (await readTraceIdFromFallbackFile(traceFile));
        if (persistedTraceId && !task.metadata?.trace_id) {
          taskStore.updateMetadata(task.id, { trace_id: persistedTraceId });
        }
      } catch {
        // best-effort — don't fail the task over metadata
      }

      const summary = (result as any)?.reviewSummary;
      const failure =
        executionFailureMessage(summary?.issues) ??
        (metadata?.trigger_id ? workflowFailureMessage(summary?.history, opts.workflowId) : null);
      if (failure) {
        // Preserve the engine result for callers. Throwing here can cause a
        // second notification or a replay of an already executed workflow.
        try {
          taskStore.updateTaskState(task.id, 'failed', {
            message_id: crypto.randomUUID(),
            role: 'agent',
            parts: [{ text: failure }],
          });
        } catch (err) {
          logger.warn(`[TaskTracking] Could not mark task ${task.id} failed: ${err}`);
        }
        logger.info(`[TaskTracking] Task ${task.id} failed`);
        await liveUpdateManager?.fail(`:warning: ${failure}`);
        return { task, result };
      }

      if (await opts.onInputRequired?.()) {
        await liveUpdateManager?.pause('Waiting for your response in this thread.');
        return { task, result };
      }
      if ((result as any)?.needs_input?.form && summary) {
        taskStore.updateTaskState(task.id, 'input_required');
        await liveUpdateManager?.pause('Workflow paused for input.');
        return { task, result };
      }
      // Extract response text via multi-pass extraction.
      let responseText = 'Execution completed';
      try {
        const history = (result as any)?.reviewSummary?.history as
          | Record<string, unknown[]>
          | undefined;
        if (history) {
          const allKeys = Object.keys(history);
          responseText = extractBestResponseText(history, allKeys);
        }
        if (responseText === 'Execution completed') {
          const issueSummary = summarizeUserFacingIssues((result as any)?.reviewSummary?.issues);
          if (issueSummary) {
            responseText = issueSummary;
          }
        }
      } catch {
        // ignore extraction errors
      }

      const completedMsg: AgentMessage = {
        message_id: crypto.randomUUID(),
        role: 'agent',
        parts: [{ text: responseText }],
      };
      try {
        taskStore.updateTaskState(task.id, 'completed', completedMsg);
        logger.info(`[TaskTracking] Task ${task.id} completed`);
      } catch (stateErr) {
        // Another process (e.g. stale sweep) may have already marked this task as failed.
        // Log a warning but do NOT re-throw — the execution itself succeeded.
        logger.warn(
          `[TaskTracking] Task ${task.id} completed but state transition failed: ${stateErr instanceof Error ? stateErr.message : stateErr}`
        );
      }

      // Fire-and-forget LLM evaluation (non-blocking)
      // Enabled via opts.autoEvaluate (from config.task_evaluate) or VISOR_TASK_EVALUATE env var
      if (opts.autoEvaluate || process.env.VISOR_TASK_EVALUATE === 'true') {
        scheduleEvaluation(task.id, taskStore);
      }

      if (liveUpdateManager) {
        await liveUpdateManager.complete(responseText);
      }

      return { task, result };
    } catch (err) {
      const errorText = err instanceof Error ? err.message : String(err);
      const failMessage: AgentMessage = {
        message_id: crypto.randomUUID(),
        role: 'agent',
        parts: [{ text: errorText }],
      };
      try {
        taskStore.updateTaskState(task.id, 'failed', failMessage);
        logger.info(`[TaskTracking] Task ${task.id} failed: ${errorText}`);
      } catch {
        // ignore double-failure
      }
      if (liveUpdateManager) {
        await liveUpdateManager.fail(`:warning: ${errorText}`);
      }
      throw err; // re-throw to preserve original behavior
    } finally {
      clearInterval(heartbeatTimer);
      liveUpdateManager?.stop();
    }
  });
}

// ---------------------------------------------------------------------------
// Non-blocking auto-evaluation
// ---------------------------------------------------------------------------

function scheduleEvaluation(taskId: string, taskStore: TaskStore): void {
  // Delay slightly to let OTEL spans flush before we try to read the trace
  setTimeout(async () => {
    await logger.withTaskContext(taskId, async () => {
      try {
        const { evaluateAndStore } = await import('./task-evaluator');
        await evaluateAndStore(taskId, taskStore as any);
        logger.info(`[TaskEvaluator] Auto-evaluation completed for task ${taskId}`);
      } catch (err) {
        logger.warn(
          `[TaskEvaluator] Auto-evaluation failed for task ${taskId}: ${err instanceof Error ? err.message : err}`
        );
      }
    });
  }, 5000);
}
