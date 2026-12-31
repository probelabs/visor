import { runIntentRouter } from '../../src/decisions/run-intent-router';
import { routeDecision, RouterError } from '../../src/decisions/router';
import { emitImmediateSpan } from '../../src/telemetry/trace-helpers';

jest.mock('../../src/decisions/router', () => ({
  ...jest.requireActual('../../src/decisions/router'),
  routeDecision: jest.fn(),
}));
jest.mock('../../src/telemetry/trace-helpers', () => ({ emitImmediateSpan: jest.fn() }));
const route = jest.mocked(routeDecision);
const emit = jest.mocked(emitImmediateSpan);
const generate = jest.fn(async () => ({
  issues: [],
  output: { intent: 'chat', skills: ['secret_skill'] },
}));
const config = {
  intents: [{ id: 'chat' }, { id: 'ticket' }],
  question: 'private text',
  router: { mode: 'decision', decision: { provider: 'google', model: 'demo' } },
};
beforeEach(() => {
  jest.clearAllMocks();
  route.mockResolvedValue({
    output: { intent: 'ticket', skills: [], topic: 'private text' },
    usage: { input_tokens: 7, output_tokens: 0 },
  });
});
afterEach(() => {
  expect(emit).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(emit.mock.calls)).not.toMatch(/private text|secret_skill|sensitive_id/);
});
it('records the resolved intent and counters on decision success', async () => {
  await runIntentRouter(config, undefined, generate);
  expect(emit).toHaveBeenCalledWith(
    'visor.router',
    expect.objectContaining({
      intent: 'ticket',
      outcome: 'selected',
      input_tokens: 7,
      skill_count: 0,
    })
  );
});
it('attributes fallback to the actual generative intent', async () => {
  route.mockRejectedValueOnce(new RouterError('ambiguous_topic'));
  await runIntentRouter(config, undefined, generate);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(emit).toHaveBeenCalledWith(
    'visor.router',
    expect.objectContaining({
      intent: 'chat',
      skill_count: 1,
      outcome: 'fallback',
      reason: 'ambiguous_topic',
    })
  );
});
it('counts a failed fallback once and preserves the error', async () => {
  route.mockRejectedValueOnce(new RouterError('ambiguous_topic'));
  generate.mockRejectedValueOnce(new Error('private text'));
  await expect(runIntentRouter(config, undefined, generate)).rejects.toThrow('private text');
  expect(emit).toHaveBeenCalledWith(
    'visor.router',
    expect.objectContaining({ intent: 'unknown', outcome: 'failed', llm_failed: true })
  );
});
it.each([{ mode: 'llm' }, { ...config.router, mode: 'shadow', shadow_sample: 0 }])(
  'reports only catalog IDs for ordinary and unsampled requests',
  async router => {
    generate.mockResolvedValueOnce({ issues: [], output: { intent: 'sensitive_id', skills: [] } });
    await runIntentRouter({ ...config, router }, undefined, generate);
    expect(emit).toHaveBeenCalledWith(
      'visor.router',
      expect.objectContaining({ outcome: 'llm', intent: 'unknown' })
    );
    expect(route).not.toHaveBeenCalled();
  }
);
it('records the actual primary intent for a shadow comparison', async () => {
  await runIntentRouter(
    { ...config, router: { ...config.router, mode: 'shadow', shadow_sample: 1 } },
    undefined,
    generate
  );
  await new Promise(resolve => setImmediate(resolve));
  expect(emit).toHaveBeenCalledWith(
    'visor.router',
    expect.objectContaining({ outcome: 'compared', intent: 'chat', intent_match: false })
  );
});
