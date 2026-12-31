import { runIntentRouter } from '../../src/decisions/run-intent-router';
import { DecisionError } from '../../src/decisions/client';
import { routeDecision, RouterError } from '../../src/decisions/router';
import { emitImmediateSpan } from '../../src/telemetry/trace-helpers';
import { ConfigMerger } from '../../src/utils/config-merger';
import type { ExecutionContext } from '../../src/providers/check-provider.interface';

jest.mock('../../src/decisions/router', () => ({
  ...jest.requireActual('../../src/decisions/router'),
  routeDecision: jest.fn(),
}));
jest.mock('../../src/telemetry/trace-helpers', () => ({ emitImmediateSpan: jest.fn() }));

const decision = { provider: 'google', model: 'test' };
const router = { mode: 'decision', decision };
const inputs = { router, question: 'Check the result.' };
const llm = { issues: [], output: { intent: 'inspect', skills: ['read'] } };
const generate = jest.fn(async () => llm);
const candidate = {
  output: { intent: 'change', skills: ['write'], topic: 'Change?' },
  usage: { input_tokens: 10, output_tokens: 0 },
};
const route = jest.mocked(routeDecision);

beforeEach(() => {
  jest.clearAllMocks();
  route.mockResolvedValue(candidate);
});

it.each([{}, { mode: 'llm' }, { mode: 'shadow', shadow_sample: 0, decision }])(
  'does not call decision models for %j',
  async config => {
    expect(await runIntentRouter({ ...inputs, router: config }, undefined, generate)).toBe(llm);
    expect(route).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(1);
  }
);
it('uses only a bounded text history and sends no user or file objects', async () => {
  const history = [
    { text: 'old', role: 'user' },
    ...Array(10).fill({ text: 'ok', role: 'user' }),
    {
      role: 'bot',
      user: 'secret',
      text: '<@UUSER> https://example.com/private',
      files: [{ url: 'secret' }],
    },
    { role: 'user', text: inputs.question },
  ];
  const result = await runIntentRouter({ ...inputs, history }, undefined, generate);
  expect(generate).not.toHaveBeenCalled();
  expect(result.output).toEqual(candidate.output);
  expect(route).toHaveBeenCalledTimes(1);
  const text = route.mock.calls[0][2];
  expect(text).toContain('assistant: @user [link]');
  expect(text).not.toMatch(/old|secret|UUSER|private|Check the result/);
});
it('uses one LLM fallback, without retrying the classifier or disclosing data', async () => {
  route.mockRejectedValueOnce(new DecisionError('timeout', 'secret'));
  expect(await runIntentRouter(inputs, undefined, generate)).toBe(llm);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(route).toHaveBeenCalledTimes(1);
  expect(emitImmediateSpan).toHaveBeenCalledWith(
    'visor.router',
    expect.objectContaining({ outcome: 'fallback', reason: 'timeout' })
  );
  expect(JSON.stringify(jest.mocked(emitImmediateSpan).mock.calls)).not.toMatch(
    /secret|Check the result/
  );
});
it('does not substitute the LLM on strict failure or expired deadline', async () => {
  route.mockRejectedValueOnce(new RouterError('ambiguous_topic'));
  await expect(
    runIntentRouter({ ...inputs, router: { ...router, fallback: 'error' } }, undefined, generate)
  ).rejects.toThrow('ambiguous_topic');
  await expect(
    runIntentRouter(inputs, { deadline: Date.now() - 1 } as ExecutionContext, generate)
  ).rejects.toThrow('deadline');
  expect(generate).not.toHaveBeenCalled();
  expect(route).toHaveBeenCalledTimes(1);
});
it('shadow comparison cannot delay or override the primary result', async () => {
  let finish!: (r: typeof candidate) => void;
  route.mockReturnValueOnce(
    new Promise<typeof candidate>(resolve => {
      finish = resolve;
    })
  );
  const result = await runIntentRouter(
    { ...inputs, router: { ...router, mode: 'shadow', shadow_sample: 1 } },
    undefined,
    generate
  );
  expect(result).toBe(llm);
  expect(emitImmediateSpan).not.toHaveBeenCalled();
  finish(candidate);
  await new Promise(resolve => setImmediate(resolve));
  expect(emitImmediateSpan).toHaveBeenCalledWith(
    'visor.router',
    expect.objectContaining({
      outcome: 'compared',
      intent_match: false,
      decision_only: 1,
      llm_only: 1,
    })
  );
  expect(generate).toHaveBeenCalledTimes(1);
});
it('protects offline tests and rejects invalid configs even if no candidate would be sampled', async () => {
  await expect(
    runIntentRouter(inputs, { hooks: { mockForStep: jest.fn() } } as ExecutionContext, generate)
  ).rejects.toThrow('Mock');
  await expect(
    runIntentRouter(
      { ...inputs, router: { mode: 'shadow', shadow_sample: 0 } },
      undefined,
      generate
    )
  ).rejects.toThrow();
  expect(route).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});
it('replaces the entire provider binding on extends, retaining unrelated workflow arguments', () => {
  const previous = { ...decision, api_key_env: 'PRIVATE', endpoint_env: 'GATEWAY' };
  const merged = new ConfigMerger().merge(
    {
      checks: {
        chat: {
          type: 'workflow',
          workflow: 'assistant',
          args: { question: 'Hello', router: { mode: 'decision', decision: previous } },
        },
        guard: { type: 'decision', decision: previous },
      },
    },
    {
      checks: {
        chat: { args: { router } },
        guard: { decision: { provider: 'fireworks', model: 'test' } },
      },
    }
  );
  expect(merged.checks?.chat.args).toEqual({ question: 'Hello', router });
  expect(merged.checks?.guard.decision).toEqual({ provider: 'fireworks', model: 'test' });
});
