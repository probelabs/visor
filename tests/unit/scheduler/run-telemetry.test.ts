import { context, trace, SpanStatusCode } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import { Scheduler } from '../../../src/scheduler/scheduler';
import { withVisorRun } from '../../../src/telemetry/trace-helpers';
import { recordAiCall, currentRunSource } from '../../../src/telemetry/metrics';
import { captureCheckOutput } from '../../../src/telemetry/state-capture';

describe('scheduled workflow tracing', () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider();
  const manager = new AsyncLocalStorageContextManager();
  beforeAll(() => {
    provider.addSpanProcessor(new SimpleSpanProcessor(exporter));
    provider.register({ contextManager: manager.enable() });
  });
  afterEach(() => exporter.reset());
  afterAll(async () => {
    trace.disable();
    context.disable();
    manager.disable();
    await provider.shutdown();
  });

  const schedule = {
    id: 'private-id',
    isRecurring: true,
    workflowInputs: { text: 'private reminder' },
  };
  it('starts a fresh trace even in a Slack callback and isolates concurrent AI counts', async () => {
    const scheduler = Object.create(Scheduler.prototype);
    const traceIds = new Set<string>();
    scheduler.executeSimpleReminder = async () => {
      const active = trace.getActiveSpan()!;
      traceIds.add(active.spanContext().traceId);
      recordAiCall({});
      await Promise.resolve();
      const check = trace.getTracer('test').startSpan('check');
      captureCheckOutput(check, { ok: true });
      check.end();
      return 42;
    };
    await withVisorRun({ 'visor.run.source': 'slack' }, { source: 'slack' }, async span => {
      recordAiCall({});
      await Promise.all([scheduler.executeWorkflow(schedule), scheduler.executeWorkflow(schedule)]);
      expect(traceIds.size).toBe(2);
      expect(traceIds.has(span.spanContext().traceId)).toBe(false);
      expect(currentRunSource()).toBe('slack');
      recordAiCall({});
    });
    const runs = exporter.getFinishedSpans().filter(s => s.name === 'visor.run');
    expect(runs).toHaveLength(3);
    for (const run of runs.slice(0, 2)) {
      expect(run.parentSpanId).toBeUndefined();
      expect(traceIds.has(run.spanContext().traceId)).toBe(true);
      expect(run.attributes).toMatchObject({
        'visor.run.source': 'scheduler',
        'visor.trigger.workflow': 'default',
        'visor.run.ai_calls': 1,
        'visor.scheduler.recurring': true,
        'visor.scheduler.job_hash': 'a5b0b59fcaac0530',
        'visor.run.duration_ms': expect.any(Number),
      });
      expect(JSON.stringify(run.attributes)).not.toContain('private');
    }
    expect(runs[2].attributes['visor.run.ai_calls']).toBe(2);
    expect(
      exporter
        .getFinishedSpans()
        .filter(s => s.name === 'check' && s.attributes['visor.run.source'] === 'scheduler')
    ).toHaveLength(2);
  });
  it('propagates errors and separates test fires from production', async () => {
    const scheduler = Object.create(Scheduler.prototype);
    scheduler.engine = {};
    scheduler.visorConfig = { checks: { valid: {} } };
    await expect(
      scheduler.executeWorkflow({ ...schedule, workflow: 'missing' }, true)
    ).rejects.toThrow('not found');
    const [failed] = exporter.getFinishedSpans();
    expect(failed.status.code).toBe(SpanStatusCode.ERROR);
    expect(failed.attributes['visor.run.source']).toBe('scheduler_test');
  });
});
