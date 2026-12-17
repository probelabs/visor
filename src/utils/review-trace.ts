import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';

// Separate from debug artifacts, which can contain complete prompts and source.
// Each line is independently readable if the review hits the step timeout.
export function createReviewTrace(env: NodeJS.ProcessEnv) {
  if (env['INPUT_REVIEW-TRACE'] !== 'true' || !env.RUNNER_TEMP) return;
  try {
    const dir = mkdtempSync(join(env.RUNNER_TEMP, 'visor-review-'));
    const path = join(dir, 'review.jsonl');
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
    const salt = randomBytes(32);
    let failed = false;
    let sequence = 0;
    function record(event: string, fields: Record<string, unknown>) {
      if (failed) return;
      try {
        appendFileSync(
          path,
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
