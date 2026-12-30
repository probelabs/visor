import { createReviewTrace, toolFields } from './review-trace';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCipheriv, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';

type Exchange = { name: string; input: unknown; output: string; success: boolean };
type Capture = (check: string, event: Exchange) => void;
type Limiter = {
  acquire: (...args: any[]) => Promise<boolean>;
  release: (...args: any[]) => void;
  [key: string]: any;
};

let enabled = false;
let trace: ReturnType<typeof createReviewTrace>;
let capture: Capture | undefined;

// Use only the runner environment saved before loading repository configuration.
// Encrypt each record independently so interrupted runs remain readable.
export function configureDiagnostics(env: NodeJS.ProcessEnv): string | undefined {
  trace = createReviewTrace(env);
  configureCapture(env);
  return trace?.path;
}

function configureCapture(env: NodeJS.ProcessEnv): void {
  enabled = env.VISOR_REVIEW_METRICS === 'true' || !!trace;
  capture = undefined;
  if (!enabled || !env.VISOR_TRACE_PUBLIC_KEY) return;
  if (!env.RUNNER_TEMP) throw Error('Encrypted traces require RUNNER_TEMP');
  const output = join(env.RUNNER_TEMP, 'visor-tool-trace.enc');
  const recipient = createPublicKey({
    key: Buffer.from(env.VISOR_TRACE_PUBLIC_KEY, 'base64'),
    format: 'der',
    type: 'spki',
  });
  if (
    recipient.asymmetricKeyType !== 'rsa' ||
    (recipient.asymmetricKeyDetails?.modulusLength ?? 0) < 3072
  )
    throw Error('Trace capture requires an RSA public key of at least 3072 bits');
  capture = (check, event) => {
    const key = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify({ check, at: Date.now(), event })),
      cipher.final(),
    ]);
    const wrapped = publicEncrypt({ key: recipient, oaepHash: 'sha256' }, key);
    const row = [wrapped, iv, cipher.getAuthTag(), ciphertext].map(b => b.toString('base64'));
    appendFileSync(output, JSON.stringify(row) + '\n', { mode: 0o600 });
  };
}

export function reviewConcurrency(value: string | undefined): number | undefined {
  if (!value) return undefined;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error('review-concurrency must be a positive integer');
  return Number(value);
}

// Busy time is summed across calls. Queue time measures the runner's local limiter.
// Both can overlap wall time. Tokens count completed SDK steps exactly once.
export function startReviewMetrics(name: string, limiter?: Limiter) {
  if (!enabled) return;
  const check = name.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80);
  const started = performance.now();
  const sink = trace;
  const id = randomBytes(6).toString('hex');
  const emit = (event: string, data: Record<string, unknown> = {}) =>
    sink?.record(event, {
      check,
      id,
      elapsed_ms: Math.round(performance.now() - started),
      ...data,
    });
  emit('check_start');
  const totals = {
    calls: 0,
    steps: 0,
    probe_retries: 0,
    tools: 0,
    tool_errors: 0,
    tool_ms: 0,
    input: 0,
    cached_input: 0,
    output: 0,
    usage_missing: 0,
    length_stops: 0,
    reasoning_reported: 0,
    reasoning_steps: 0,
    captured: 0,
    capture_errors: 0,
  };
  let queue = 0,
    busy = 0,
    waiting = 0,
    active = 0,
    last = started;
  function account() {
    const now = performance.now();
    queue += waiting * (now - last);
    busy += active * (now - last);
    last = now;
  }
  function report(phase: string) {
    account();
    emit(phase, {
      queue_ms: Math.round(queue),
      model_ms: Math.round(busy),
      waiting,
      active,
      ...totals,
    });
    console.log(
      '[ReviewMetrics] ' +
        JSON.stringify({
          check,
          phase,
          elapsed_ms: Math.round(last - started),
          queue_ms: Math.round(queue),
          model_ms: Math.round(busy),
          waiting,
          active,
          ...totals,
        })
    );
  }
  const timer = setInterval(() => report('progress'), 30000);
  timer.unref?.();
  const write = capture;
  const diagnostics = {
    onPass(e: { purpose: string }) {
      emit('pass', {
        purpose: ['answer', 'schema-repair', 'completion', 'length-retry'].includes(e.purpose)
          ? e.purpose
          : 'other',
      });
    },
    onFirstChunk(e: { type?: string }) {
      emit('first_chunk', {
        call: totals.calls,
        kind: [
          'text-delta',
          'reasoning-delta',
          'tool-call',
          'tool-input-start',
          'tool-input-delta',
        ].includes(e.type ?? '')
          ? e.type
          : 'other',
      });
    },
    onRetry() {
      emit('probe_retry');
      totals.probe_retries++;
    },
    onStep(u: {
      input?: number;
      output?: number;
      cached?: number;
      finish?: string;
      reasoning?: number;
      textBytes?: number;
      reasoningBytes?: number;
      toolCalls?: number;
    }) {
      totals.steps++;
      if (u.input == null || u.output == null) totals.usage_missing++;
      totals.input += u.input ?? 0;
      totals.cached_input += u.cached ?? 0;
      totals.output += u.output ?? 0;
      if (u.reasoning != null) {
        totals.reasoning_reported += u.reasoning;
        totals.reasoning_steps++;
      }
      if (u.finish === 'length') totals.length_stops++;
      const finish = ['stop', 'length', 'content-filter', 'tool-calls', 'error', 'other'].includes(
        u.finish ?? ''
      )
        ? u.finish
        : 'unknown';
      emit('step', {
        step: totals.steps,
        finish,
        input: u.input,
        output: u.output,
        cached: u.cached,
        reasoning: u.reasoning,
        text_bytes: u.textBytes,
        reasoning_bytes: u.reasoningBytes,
        tool_calls: u.toolCalls,
      });
      console.log(
        '[ReviewStep] ' +
          JSON.stringify({
            check,
            step: totals.steps,
            finish,
            input: u.input,
            output: u.output,
            cached: u.cached,
            reasoning: u.reasoning,
          })
      );
    },
    onToolTiming(e: { durationMs: number; success: boolean }) {
      totals.tools++;
      totals.tool_ms += e.durationMs;
      if (!e.success) totals.tool_errors++;
    },
    onToolExchange:
      write || sink
        ? (event: Exchange) => {
            if (sink) emit('tool', toolFields(event, sink.tag));
            if (!write) return;
            try {
              write(check, event);
              totals.captured++;
            } catch {
              totals.capture_errors++;
            }
          }
        : undefined,
  };
  const measured = limiter && {
    ...limiter,
    async acquire(...args: any[]) {
      account();
      waiting++;
      emit('queue_start');
      const queued = performance.now();
      try {
        const acquired = await limiter.acquire(...args);
        account();
        if (acquired !== false) {
          active++;
          totals.calls++;
          emit('model_start', {
            call: totals.calls,
            wait_ms: Math.round(performance.now() - queued),
          });
        }
        return acquired;
      } finally {
        account();
        waiting--;
      }
    },
    release(...args: any[]) {
      account();
      active = Math.max(0, active - 1);
      emit('model_end', { call: totals.calls });
      return limiter.release(...args);
    },
  };
  return {
    diagnostics,
    limiter: measured,
    finish() {
      clearInterval(timer);
      report('end');
    },
  };
}
