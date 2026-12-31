import { withRequestHints } from '../../src/request-hints';
import { ConfigManager } from '../../src/config';
import { CheckProviderRegistry } from '../../src/providers/check-provider-registry';
import { DecisionCheckProvider } from '../../src/providers/decision-check-provider';
import { decide, DecisionError, type DecisionResult } from '../../src/decisions/client';
import { emitImmediateSpan } from '../../src/telemetry/trace-helpers';
import type { PRInfo } from '../../src/pr-analyzer';

jest.mock('../../src/telemetry/trace-helpers', () => ({
  ...jest.requireActual('../../src/telemetry/trace-helpers'),
  emitImmediateSpan: jest.fn(),
}));

jest.mock('../../src/decisions/client', () => ({
  ...jest.requireActual('../../src/decisions/client'),
  decide: jest.fn(),
}));

const pr = { files: [], title: 'Validation' } as unknown as PRInfo;
const result: DecisionResult = {
  provider: 'google',
  model: 'gemini-decision-2',
  answers: {
    verified: { type: 'boolean', probability: 0.01, confidence: 0.99 },
    status: { type: 'choice', value: 'pending', probabilities: { done: 0.02, pending: 0.98 } },
  },
  usage: { input_tokens: 300, output_tokens: 0 },
};
const step = {
  type: 'decision',
  decision: { provider: 'google', model: 'gemini-decision-2', api_key_env: 'UNSET_DECISION_KEY' },
  input: {
    receipt: '{{ outputs.source.receipt }}',
    values: ['{{ inputs.current }}', 'PR {{ pr.title }}'],
  },
  questions: {
    verified: { type: 'boolean', instructions: 'Is success verified?' },
    status: {
      type: 'choice',
      instructions: 'What status does the evidence support?',
      options: { done: 'Completed successfully', pending: 'Still waiting' },
    },
  },
} as const;
const cfg = { ...step, checkName: 'assess', workflowInputs: { current: false } };
const receipt = { count: 0, note: '{{ pr.title }}', checks: ['pending'] };
const deps = new Map([['source', { output: { receipt, discarded: 'private' } }]]);
const provider = new DecisionCheckProvider();

describe('native decision check', () => {
  beforeEach(() => {
    jest.mocked(emitImmediateSpan).mockClear();
    jest.mocked(decide).mockReset().mockResolvedValue(result);
  });

  it('loads the check through the registry and strict config validation without credentials', async () => {
    const p = CheckProviderRegistry.getInstance().getProviderOrThrow('decision');
    expect(p).toBeInstanceOf(DecisionCheckProvider);
    await expect(p.validateConfig(step)).resolves.toBe(true);
    new ConfigManager().validateConfig({ version: '1', checks: { assess: step } }, true);
  });

  it.each([
    { type: 'ai' },
    { input: null },
    { input: '  ' },
    { questions: {} },
    { decision: { provider: 'google', model: 'x', api_key: 'inline' } },
    { questions: { broken: { type: 'choice', instructions: 'Missing options' } } },
    { questions: { broken: { type: 'boolean', instructions: '' } } },
  ])('rejects malformed settings before calling the client (%j)', async patch => {
    await expect(provider.validateConfig({ ...step, ...patch })).resolves.toBe(false);
    expect(decide).not.toHaveBeenCalled();
  });

  it('reports malformed choices during workflow validation', () => {
    const invalid = { ...step, questions: { status: { ...step.questions.status, options: {} } } };
    expect(() =>
      new ConfigManager().validateConfig({ version: '1', checks: { assess: invalid } })
    ).toThrow(/choice options/);
  });

  it('can bind a request hint to decision input without leaking it to the next call', async () => {
    const config = { ...cfg, input: { preview: '{{ hints.beta }}' } };
    await provider.execute(pr, config, deps, { hints: { beta: true } });
    await provider.execute(pr, config, deps, withRequestHints({}, ['beta']));
    expect(jest.mocked(decide).mock.calls.map(call => call[1])).toEqual([
      { preview: true },
      { preview: false },
    ]);
  });

  it('sends one call with typed bindings, preserving false, nested objects and literal tool text', async () => {
    const response = await provider.execute(pr, cfg, deps, { deadline: Date.now() + 5000 });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledWith(
      step.decision,
      { receipt, values: [false, 'PR Validation'] },
      step.questions,
      expect.any(AbortSignal)
    );
    expect(response).toEqual({ issues: [], output: result });
    expect(jest.mocked(emitImmediateSpan).mock.calls).toEqual([
      [
        'visor.decision',
        {
          provider: 'google',
          model: 'gemini-decision-2',
          question_count: 2,
          outcome: 'scored',
          input_tokens: 300,
          output_tokens: 0,
          duration_ms: expect.any(Number),
        },
      ],
    ]);
  });

  it('supports direct scalar input and workflow context', async () => {
    await provider.execute(pr, { ...step, input: '{{ inputs.text }}' }, undefined, {
      workflowInputs: { text: 'A request' },
    });
    expect(decide).toHaveBeenCalledWith(step.decision, 'A request', step.questions, undefined);
  });

  it('never sends a request with missing evidence or an expired parent deadline', async () => {
    await expect(provider.execute(pr, cfg)).rejects.toThrow();
    await expect(provider.execute(pr, cfg, deps, { deadline: Date.now() - 5 })).rejects.toThrow(
      /deadline/
    );
    expect(decide).not.toHaveBeenCalled();
  });

  it('consumes one mock, then fails closed if a mock is missing', async () => {
    const hooks = { mockForStep: jest.fn().mockReturnValueOnce(result) };
    await expect(provider.execute(pr, cfg, deps, { hooks })).resolves.toEqual({
      issues: [],
      output: result,
    });
    expect(hooks.mockForStep).toHaveBeenCalledWith('assess');
    await expect(provider.execute(pr, cfg, deps, { hooks })).rejects.toThrow(/Missing mock/);
    expect(decide).not.toHaveBeenCalled();
  });

  it('honors explicit live mode and surfaces failures instead of assuming a negative result', async () => {
    const hooks = { mockForStep: jest.fn(), allowLiveDecisions: true };
    jest.mocked(decide).mockRejectedValueOnce(new DecisionError('http', 'provider unavailable'));
    await expect(provider.execute(pr, cfg, deps, { hooks })).rejects.toThrow(
      'provider unavailable'
    );
    expect(hooks.mockForStep).not.toHaveBeenCalled();
    expect(emitImmediateSpan).toHaveBeenCalledWith(
      'visor.decision',
      expect.objectContaining({ outcome: 'failed', reason: 'http' })
    );
    expect(JSON.stringify(jest.mocked(emitImmediateSpan).mock.calls)).not.toContain(
      'provider unavailable'
    );
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it.each(['http', 'transport', 'response', 'timeout'] as const)(
    'records %s without inventing an answer or retrying an informational check',
    async code => {
      jest.mocked(decide).mockRejectedValueOnce(new DecisionError(code, 'unavailable'));
      await expect(provider.execute(pr, { ...cfg, criticality: 'info' }, deps)).resolves.toEqual({
        issues: [],
        output: null,
      });
      expect(emitImmediateSpan).toHaveBeenCalledWith(
        'visor.decision',
        expect.objectContaining({ outcome: 'failed', reason: code })
      );
      expect(decide).toHaveBeenCalledTimes(1);
    }
  );

  it.each(['input', 'config', 'aborted'] as const)(
    'keeps advisory %s errors visible',
    async code => {
      jest.mocked(decide).mockRejectedValueOnce(new DecisionError(code, 'invalid'));
      await expect(provider.execute(pr, { ...cfg, criticality: 'info' }, deps)).rejects.toThrow(
        'invalid'
      );
    }
  );

  it('respects explicit failure policy even on an informational step', async () => {
    jest.mocked(decide).mockRejectedValueOnce(new DecisionError('http', 'down'));
    await expect(
      provider.execute(pr, { ...cfg, criticality: 'info', continue_on_failure: false }, deps)
    ).rejects.toThrow('down');
  });
});
