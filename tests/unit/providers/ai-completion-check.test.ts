import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { ProbeAgent, type ProbeAgentOptions } from '@probelabs/probe';
import { AICheckProvider } from '../../../src/providers/ai-check-provider';
import { AIReviewService } from '../../../src/ai-review-service';
import { SessionRegistry } from '../../../src/session-registry';
import { SlackAdapter } from '../../../src/slack/adapter';
import { ConfigManager } from '../../../src/config';
import { emitImmediateSpan } from '../../../src/telemetry/trace-helpers';

jest.mock('@probelabs/probe', () => ({
  ...jest.requireActual('@probelabs/probe'),
  ProbeAgent: jest.fn(),
}));
jest.mock('../../../src/telemetry/trace-helpers', () => ({
  ...jest.requireActual('../../../src/telemetry/trace-helpers'),
  emitImmediateSpan: jest.fn(),
}));

const assistant = (load(readFileSync('defaults/assistant.yaml', 'utf8')) as any).steps[
  'generate-response'
].ai;
const prompt = 'Check for unsupported claims.';
const policy = {
  mode: 'shadow',
  decision: {
    provider: 'google',
    model: 'gemini-decision-2',
    api_key_env: 'HOST_KEY',
    endpoint_env: 'HOST_ENDPOINT',
    timeout_ms: 2500,
  },
  questions: { grounded: 'Are factual claims supported?', clear: 'Is the answer clear?' },
};
const pr = {
  number: 1,
  title: 'example',
  body: '',
  author: 'test',
  base: 'main',
  head: 'test',
  files: [],
  totalAdditions: 0,
  totalDeletions: 0,
};
const agent = jest.mocked(ProbeAgent);
beforeEach(() => {
  jest.clearAllMocks();
  agent.mockImplementation(
    () =>
      ({
        initialize: jest.fn(),
        answer: jest.fn().mockResolvedValue('{"issues":[]}'),
      }) as any
  );
});

async function execute(
  ai: object,
  inputs: object = {},
  outputs: Record<string, unknown> = {},
  hooks?: object,
  current?: object
): Promise<ProbeAgentOptions | undefined> {
  const count = agent.mock.calls.length;
  await new AICheckProvider().execute(
    pr,
    {
      type: 'ai',
      prompt: 'Internal instructions which must stay private',
      ai: { provider: 'google', completion_prompt: prompt, ...ai },
      workflowInputs: inputs,
      ...(current && { eventContext: { conversation: { current } } }),
    } as any,
    new Map(Object.entries(outputs).map(([id, output]) => [id, { issues: [], output } as any])),
    { hooks } as any
  );
  return agent.mock.calls[count]?.[0];
}

test('passes a per-generation budget to Probe only when requested', async () => {
  expect(await execute({})).not.toHaveProperty('maxResponseTokens');
  expect(await execute({ max_response_tokens: 65536 })).toMatchObject({ maxResponseTokens: 65536 });
  expect(await execute({ max_response_tokens: '{{ inputs.size }}' }, { size: 8192 })).toMatchObject(
    { maxResponseTokens: 8192 }
  );
});

test.each([0, -1, 1.5, true, null, '12k', '{{ inputs.missing }}', '9007199254740992'])(
  'rejects invalid response budget %p before model dispatch',
  async value => {
    await expect(execute({ max_response_tokens: value })).rejects.toThrow(/max_response_tokens/);
    expect(agent).not.toHaveBeenCalled();
  }
);

test('direct check binds only explicit request and evidence, once', async () => {
  const check = {
    ...policy,
    mode: 'conditional',
    request: '{{ inputs.question }}',
    evidence: '{{ outputs.receipt.state }}',
  };
  const result = await execute(
    { completion_check: check },
    { question: 'Status? {{ env.HOST_KEY }}', history: ['private'] },
    { receipt: { state: 'queued', token: 'private' } }
  );
  expect(result?.completionPrompt).toBe(prompt);
  expect(result?.completionCheck).toEqual({
    ...check,
    request: 'Status? {{ env.HOST_KEY }}',
    evidence: 'queued',
  });
  expect((await execute({ completion_check: policy }))?.completionCheck?.request).toBeUndefined();
});

test('omitted policy, empty review, and mocks cannot dispatch a decision', async () => {
  const ai = { completion_check: policy };
  expect((await execute({}))?.completionCheck).toBeUndefined();
  expect((await execute({ completion_check: {} }))?.completionCheck).toEqual({ mode: 'always' });
  expect(
    (await execute({ ...ai, completion_prompt: '{{ inputs.none }}' }))?.completionCheck
  ).toBeUndefined();
  expect((await execute({ ...ai, provider: 'mock' }))?.completionCheck).toBeUndefined();
  expect(
    (await execute(ai, {}, {}, { mockForStep: () => undefined }))?.completionCheck
  ).toBeUndefined();
  expect(await execute(ai, {}, {}, { mockForStep: () => ({ text: 'ok' }) })).toBeUndefined();
  expect(
    (
      await execute(
        ai,
        {},
        {},
        {
          mockForStep: () => undefined,
          allowLiveDecisions: true,
        }
      )
    )?.completionCheck
  ).toMatchObject(policy);
});

test('assistant merges only catalog questions, binds the user request and emits bounded metadata', async () => {
  const inputs = {
    completion_check: policy,
    question: 'original user request',
    intents: [{ id: 'code' }],
    history: ['private history'],
  };
  const extra = {
    mode: 'conditional',
    decision: { provider: 'other' },
    request: 'private override',
    questions: { clear: 'Is the explanation precise?' },
  };
  const outputs = {
    'route-intent': { intent: 'code' },
    'build-config': { response_ai: { completion_check: extra } },
  };
  const ai = {
    assistant_completion_check: assistant.assistant_completion_check,
    completion_prompt: assistant.completion_prompt,
  };
  const options = await execute(ai, inputs, outputs);
  expect(options?.completionPrompt).toContain('VALIDATION STEP');
  expect(options?.completionCheck).toEqual({
    ...policy,
    request: inputs.question,
    questions: { ...policy.questions, ...extra.questions },
  });
  const event = {
    mode: 'shadow',
    outcome: 'pass',
    durationMs: 37,
    inputTokens: 12,
    outputTokens: 0,
    review: 'unchanged',
    reviewDurationMs: 110,
    reviewInputTokens: 4,
    reviewOutputTokens: 5,
    private: 'raw response',
    criteria: [
      { id: 'clear', outcome: 'pass', probability: 0.96 },
      { id: 'unknown criterion', outcome: 'fail', probability: 0.98 },
    ],
  } as const;
  options!.onCompletionCheck!(event as any);
  const common = {
    intent: 'code',
    mode: 'shadow',
    provider: 'google',
    model: 'gemini-decision-2',
    review: 'unchanged',
  };
  expect(
    jest.mocked(emitImmediateSpan).mock.calls.filter(([id]) => id.startsWith('visor.completion'))
  ).toEqual([
    [
      'visor.completion',
      {
        ...common,
        outcome: 'pass',
        duration_ms: 37,
        input_tokens: 12,
        output_tokens: 0,
        review_duration_ms: 110,
        review_input_tokens: 4,
        review_output_tokens: 5,
      },
    ],
    ['visor.completion.criterion', { ...common, id: 'clear', outcome: 'pass', probability: 0.96 }],
  ]);
  const unknown = await execute(ai, inputs, { 'route-intent': { intent: 'unconfigured' } });
  unknown!.onCompletionCheck!(event as any);
  expect(emitImmediateSpan).toHaveBeenLastCalledWith(
    'visor.completion.criterion',
    expect.objectContaining({ intent: 'unknown' })
  );
  expect((await execute(ai, {}, outputs))?.completionCheck).toBeUndefined();
});

test('only declared intents on the allowlist can dispatch a decision', async () => {
  const ai = { assistant_completion_check: true };
  const inputs = {
    question: 'request',
    intents: [{ id: 'code' }, { id: 'restricted' }],
    completion_check: { ...policy, intents: ['code', 'unconfigured', 'unknown'] },
  };
  for (const intent of ['restricted', 'unconfigured', undefined]) {
    const options = await execute(ai, inputs, { 'route-intent': { intent } });
    expect(options?.completionCheck).toEqual({ mode: 'always' });
    expect(options?.completionPrompt).toBe(prompt);
  }
  const options = await execute(ai, inputs, { 'route-intent': { intent: 'code' } });
  expect(options?.completionCheck).toEqual({ ...policy, request: 'request' });
});

test.each([
  { mode: 'typo' },
  { ...policy, intents: 'chat' },
  { ...policy, questions: {} },
  { ...policy, questions: { 'free text': 'Is it clear?' } },
  { ...policy, decision: { ...policy.decision, api_key: 'inline' } },
  { ...policy, decision: { ...policy.decision, endpoint_env: 'https://example.test' } },
  { ...policy, decision: undefined },
])('rejects invalid policies before calling an agent', completion_check => {
  for (const step of [
    { type: 'ai', prompt: 'Check', ai: { completion_prompt: prompt, completion_check } },
    { type: 'workflow', workflow: 'assistant', args: { completion_check } },
  ]) {
    expect(() =>
      new ConfigManager().validateConfig({
        version: '1',
        checks: { run: { ...step, criticality: 'internal', if: 'true' } },
      } as any)
    ).toThrow(/completion_check/);
  }
});

test('defers assistant expression validation until inputs are resolved', async () => {
  for (const completion_check of [
    { expression: "return loadConfig('config/check.yaml');" },
    '{{ inputs.policy }}',
  ]) {
    new ConfigManager().validateConfig({
      version: '1',
      checks: {
        run: {
          type: 'workflow',
          workflow: 'assistant',
          args: { completion_check },
          criticality: 'internal',
          if: 'true',
        },
      },
    });
  }
  await expect(
    execute(
      { assistant_completion_check: true },
      { completion_check: { ...policy, evidence: 'not allowed in the assistant' } }
    )
  ).rejects.toThrow(/completion_check/);
  expect(agent).not.toHaveBeenCalled();
});

test('scheduled messages and expanded Slack attachments always keep the review local', async () => {
  const ai = { assistant_completion_check: true };
  const attachment = new SlackAdapter({} as any, {} as any).normalizeSlackMessage({
    ts: '1',
    text: 'question',
    attachments: [{ text: 'private' }],
  });
  expect(attachment.has_attachment_text).toBe(true);
  for (const current of [
    attachment,
    { text: '[Scheduled task] read this\nPrevious response: private', role: 'user' },
    { text: 'hello', role: 'bot' },
    { text: 'hello', role: 'user', files: [{ id: 'F1' }] },
  ]) {
    const inputs = { completion_check: policy, question: current.text };
    const options = await execute(ai, inputs, {}, undefined, current);
    expect(options?.completionCheck).toEqual({ mode: 'always' });
    expect(options?.completionPrompt).toBe(prompt);
  }
});

test.each(['append', 'clone'] as const)('keeps decision policy local to a %s turn', async mode => {
  const check = { ...policy, request: 'child request' } as const;
  const calls: unknown[] = [];
  const child: any = {
    completionPrompt: 'parent review',
    maxResponseTokens: 8192,
    completionCheck: { ...policy, request: 'parent request' },
    onCompletionCheck: jest.fn(),
    answer: jest.fn(async () => {
      calls.push([
        child.completionCheck?.request,
        child.completionPrompt,
        child.maxResponseTokens,
        typeof child.onCompletionCheck,
      ]);
      return '{"issues":[]}';
    }),
  };
  const parent = mode === 'append' ? child : { clone: () => child };
  const registry = SessionRegistry.getInstance();
  registry.registerSession('parent', parent);
  const review = (enabled: boolean) =>
    new AIReviewService({
      provider: 'google',
      ...(enabled && { completionCheck: check as any, completionPrompt: 'child review' }),
      ...(enabled && { maxResponseTokens: 65536 }),
    }).executeReviewWithSessionReuse(pr, 'inspect', 'parent', undefined, 'child', mode);
  if (mode === 'append') {
    await Promise.all([review(false), review(true)]);
  } else {
    await review(false);
    await review(true);
  }
  expect(calls).toEqual([
    [undefined, 'parent review', 8192, 'undefined'],
    ['child request', 'child review', 65536, 'function'],
  ]);
  expect(child.completionCheck).toBeUndefined();
  expect(child.onCompletionCheck).toBeUndefined();
  expect(child.completionPrompt).toBe('parent review');
  expect(child.maxResponseTokens).toBe(8192);
});
