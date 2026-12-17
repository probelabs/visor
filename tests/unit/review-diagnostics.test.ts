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
