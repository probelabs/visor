import { generateKeyPairSync, createDecipheriv, privateDecrypt } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  configureDiagnostics,
  reviewConcurrency,
  startReviewMetrics,
} from '../../src/utils/review-diagnostics';

describe('managed review diagnostics', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-test-'));
  afterAll(() => rmSync(dir, { recursive: true }));
  afterEach(() => {
    configureDiagnostics({});
    jest.restoreAllMocks();
  });
  test('opt in and validate the model concurrency setting', () => {
    expect(startReviewMetrics('quality')).toBeUndefined();
    expect(reviewConcurrency('')).toBeUndefined();
    expect(reviewConcurrency('4')).toBe(4);
    for (const input of ['0', '1.5', '4x', '-3', 'NaN'])
      expect(() => reviewConcurrency(input)).toThrow();
  });
  test('aggregate only, preserve queue and release semantics and never log payloads', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const gate = {
      acquire: jest.fn().mockRejectedValueOnce(Error('queue')).mockResolvedValue(true),
      release: jest.fn(),
    };
    configureDiagnostics({ VISOR_REVIEW_METRICS: 'true', RUNNER_TEMP: dir });
    const one = startReviewMetrics('quality', gate)!;
    expect(one.diagnostics.onToolExchange).toBeUndefined();
    await expect(one.limiter!.acquire('first')).rejects.toThrow('queue');
    await expect(one.limiter!.acquire('second')).resolves.toBe(true);
    one.limiter!.release('second');
    expect(gate.release).toHaveBeenCalledWith('second');
    one.diagnostics.onRetry();
    one.diagnostics.onToolTiming({ durationMs: 15, success: true });
    one.diagnostics.onStep({ input: 20, cached: 10, output: 5, finish: 'length', reasoning: 2 });
    one.finish();
    expect(JSON.parse(log.mock.calls[0][0].replace('[ReviewStep] ', ''))).toMatchObject({
      finish: 'length',
      reasoning: 2,
    });
    expect(JSON.parse(log.mock.calls[1][0].replace('[ReviewMetrics] ', ''))).toMatchObject({
      check: 'quality',
      active: 0,
      waiting: 0,
      calls: 1,
      steps: 1,
      probe_retries: 1,
      tools: 1,
      tool_ms: 15,
      input: 20,
      cached_input: 10,
      output: 5,
      length_stops: 1,
      reasoning_reported: 2,
    });
    expect(readdirSync(dir)).toEqual([]);
  });
  test('attach only a payload-free timeline, correlate identical calls within a run only', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const env = { 'INPUT_REVIEW-TRACE': 'true', RUNNER_TEMP: dir };
    const event = {
      name: 'search',
      input: { query: 'sentinel-query', sessionId: 'sentinel-session' },
      output: 'sentinel-result',
      success: true,
      durationMs: 20,
    };
    const run = async () => {
      const path = configureDiagnostics(env)!;
      const m = startReviewMetrics('security', { acquire: async () => true, release: () => {} })!;
      m.diagnostics.onPass({ purpose: 'answer' });
      await m.limiter!.acquire();
      m.diagnostics.onFirstChunk({ type: 'sentinel-event' });
      m.limiter!.release();
      m.diagnostics.onToolExchange!(event);
      m.diagnostics.onToolExchange!({
        ...event,
        input: { sessionId: 'changed', query: 'sentinel-query' },
      });
      m.diagnostics.onToolExchange!({ ...event, name: 'sentinel-name' });
      m.diagnostics.onStep({ input: 60, output: 50, finish: 'sentinel-finish', textBytes: 64 });
      m.finish();
      const data = readFileSync(path, 'utf8');
      expect(data).not.toContain('sentinel');
      const rows = data
        .trim()
        .split('\n')
        .map(s => JSON.parse(s));
      expect(rows.map(r => r.event)).toEqual([
        'start',
        'check_start',
        'pass',
        'queue_start',
        'model_start',
        'first_chunk',
        'model_end',
        'tool',
        'tool',
        'tool',
        'step',
        'end',
      ]);
      expect(rows[7].input_tag).toEqual(rows[8].input_tag);
      expect(rows[7]).toMatchObject({ tool: 'search', duration_ms: 20, bytes: 15 });
      expect(rows[9].tool).toBe('other');
      expect(rows[10]).toMatchObject({ finish: 'unknown', text_bytes: 64 });
      return rows[7].output_tag;
    };
    expect(await run()).not.toEqual(await run());
  });
  test('runner path is fixed, independent of the workspace and never reused', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const env = {
      'INPUT_REVIEW-TRACE': 'true',
      RUNNER_TEMP: dir,
      GITHUB_ACTIONS: 'true',
      GITHUB_RUN_ID: '12345',
      GITHUB_RUN_ATTEMPT: '2',
    };
    expect(configureDiagnostics(env)).toBe(join(dir, 'visor-review-12345-2', 'review.jsonl'));
    expect(configureDiagnostics(env)).toBeUndefined();
    expect(configureDiagnostics({ ...env, GITHUB_RUN_ID: '../outside' })).toBeUndefined();
  });
  test('only ciphertext on disk and exact tool exchanges decrypt', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    configureDiagnostics({
      VISOR_REVIEW_METRICS: 'true',
      RUNNER_TEMP: dir,
      VISOR_TRACE_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    });
    const m = startReviewMetrics('security')!;
    const event = {
      name: 'search',
      input: { query: 'sensitive-query' },
      output: 'sensitive-code'.repeat(2048),
      success: true,
    };
    m.diagnostics.onToolExchange!(event);
    m.finish();
    const row = readFileSync(join(dir, 'visor-tool-trace.enc'), 'utf8');
    expect(row + JSON.stringify(log.mock.calls)).not.toContain('sensitive-');
    const [wrapped, iv, tag, ct] = JSON.parse(row).map((v: string) => Buffer.from(v, 'base64'));
    const key = privateDecrypt({ key: privateKey, oaepHash: 'sha256' }, wrapped);
    const dec = createDecipheriv('aes-256-gcm', key, iv);
    dec.setAuthTag(tag);
    expect(JSON.parse(Buffer.concat([dec.update(ct), dec.final()]).toString()).event).toEqual(
      event
    );
  });
});
