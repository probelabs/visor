import { appendFileSync, mkdirSync, mkdtempSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';

// Separate from debug artifacts, which can contain complete prompts and source.
// Each line is independently readable if the review hits the step timeout.
export function createReviewTrace(env: NodeJS.ProcessEnv) {
  if (env['INPUT_REVIEW-TRACE'] !== 'true' || !env.RUNNER_TEMP) return;
  try {
    // Actions uploads a literal path built from runner-owned fields. Refuse
    // pre-existing paths so another file or symlink cannot be adopted.
    let dir: string;
    if (env.GITHUB_ACTIONS === 'true') {
      if (!/^\d+$/.test(env.GITHUB_RUN_ID ?? '') || !/^\d+$/.test(env.GITHUB_RUN_ATTEMPT ?? ''))
        return;
      dir = join(
        env.RUNNER_TEMP,
        'visor-review-' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT
      );
      mkdirSync(dir, { mode: 0o700 });
    } else {
      dir = mkdtempSync(join(env.RUNNER_TEMP, 'visor-review-'));
    }
    const path = join(dir, 'review.jsonl');
    // Hold the file for the lifetime of this one-shot action, even if renamed.
    const fd = openSync(path, 'wx', 0o600);
    const salt = randomBytes(32);
    let failed = false;
    let sequence = 0;
    function record(event: string, fields: Record<string, unknown>) {
      if (failed) return;
      try {
        appendFileSync(
          fd,
          JSON.stringify({ seq: ++sequence, at: new Date().toISOString(), event, ...fields }) + '\n'
        );
      } catch {
        failed = true;
        console.warn('Could not append review trace. Continuing review.');
      }
    }
    record('start', { version: 1 });
    return {
      path,
      record,
      // Match repeated inputs/results within this run only. Never export
      // plain hashes of potentially guessable tool inputs or the random key.
      tag(value: string) {
        return createHmac('sha256', salt).update(value).digest('hex').slice(0, 24);
      },
    };
  } catch {
    console.warn('Could not initialize review trace. Continuing review.');
  }
}

export function toolFields(
  e: { name: string; input: unknown; output: string; success: boolean; durationMs?: number },
  tag: (value: string) => string
) {
  const name = [
    'extract',
    'search',
    'listFiles',
    'query',
    'bash',
    'delegate',
    'read',
    'symbols',
    'listProjects',
    'searchCode',
    'analyze',
    'findFiles',
  ].includes(e.name)
    ? e.name
    : 'other';
  const input =
    typeof e.input === 'object' && e.input !== null
      ? Object.fromEntries(
          Object.entries(e.input)
            .filter(([key]) => key !== 'sessionId')
            .sort(([a], [b]) => a.localeCompare(b))
        )
      : e.input;
  return {
    tool: name,
    duration_ms: e.durationMs,
    success: e.success,
    input_tag: tag(JSON.stringify([e.name, input])),
    output_tag: tag(e.output),
    bytes: Buffer.byteLength(e.output),
    truncated: e.output.startsWith('Output exceeded maximum size'),
    no_match: e.name === 'search' && e.output.includes('No results found.'),
  };
}
