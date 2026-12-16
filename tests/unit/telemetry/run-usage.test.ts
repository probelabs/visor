import { getRunUsageAttributes, inRunContext } from '../../../src/telemetry/metrics';

const mockRegister = jest.fn();
jest.mock('ai', () => ({
  registerTelemetryIntegration: (listener: unknown) => mockRegister(listener),
}));
function step(inputTokens?: number, outputTokens?: number) {
  mockRegister.mock.calls[0][0].onStepFinish({ usage: { inputTokens, outputTokens } });
}

describe('per-run AI SDK usage', () => {
  it('sums completed steps without mixing overlapping or nested runs', async () => {
    const values = await Promise.all(
      [1, 5].map(i =>
        inRunContext('scheduler', async () => {
          step(i, 2);
          await Promise.resolve();
          inRunContext('slack', () => {
            step(100, 200);
            expect(getRunUsageAttributes()['visor.run.total_tokens']).toBe(300);
          });
          step(2 * i, 3);
          return getRunUsageAttributes();
        })
      )
    );
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(values[0]).toEqual({
      'gen_ai.usage.input_tokens': 3,
      'gen_ai.usage.output_tokens': 5,
      'visor.run.total_tokens': 8,
      'visor.run.measured_steps': 2,
      'visor.run.missing_usage_steps': 0,
    });
    expect(values[1]['visor.run.total_tokens']).toBe(20);
    step(100, 200);
    expect(getRunUsageAttributes()).toEqual({});
  });
  it('keeps missing, partial and invalid usage distinct from measured zero', () => {
    inRunContext('slack_message_trigger', () => {
      expect(getRunUsageAttributes()).toEqual({});
      step(undefined, 4);
      step(-1, 2);
      step(NaN, 1);
      expect(getRunUsageAttributes()).toEqual({
        'visor.run.measured_steps': 0,
        'visor.run.missing_usage_steps': 3,
      });
      step(0, 0);
      expect(getRunUsageAttributes()['visor.run.total_tokens']).toBe(0);
      expect(getRunUsageAttributes()['visor.run.missing_usage_steps']).toBe(3);
    });
  });
});
