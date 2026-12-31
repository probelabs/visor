import { decide, type DecisionAnswer } from '../../src/decisions/client';
import { routeDecision, validateRouterConfig, type RouterConfig } from '../../src/decisions/router';

jest.mock('../../src/decisions/client', () => ({
  ...jest.requireActual('../../src/decisions/client'),
  decide: jest.fn(),
}));

const mockDecide = jest.mocked(decide);
const config: RouterConfig = { mode: 'decision', decision: { provider: 'google', model: 'test' } };
const chat = { id: 'chat', description: 'General chat' };
const audit = { id: 'audit', description: 'Inspect a change' };
const read = { id: 'lookup', description: 'Find a record' };
const write = { id: 'update', description: 'Update a record' };
const input = {
  question: 'Find the latest record.',
  intents: [chat, audit],
  skills: [read, write],
};
const usage = { input_tokens: 502, output_tokens: 0 };
const yes: DecisionAnswer = { type: 'boolean', probability: 0.86, confidence: 0.86 };
const no: DecisionAnswer = { type: 'boolean', probability: 0.01, confidence: 0.99 };
const intent: DecisionAnswer = {
  type: 'choice',
  value: 'chat',
  probabilities: { chat: 0.9, audit: 0.1 },
};
function stub(answers: Record<string, DecisionAnswer>) {
  mockDecide.mockResolvedValueOnce({ provider: 'google', model: 'test', usage, answers });
}

beforeEach(() => mockDecide.mockReset());

describe('intent router with native decisions', () => {
  it('scores one intent and multiple eligible skills with the same shared context in one call', async () => {
    const token = new AbortController();
    const rules = 'For a draft, select only the drafting stage.';
    const context = 'We were discussing release notes.';
    const request = {
      ...input,
      skills: [
        { ...read, routing_description: 'Search', tools: { credential: 'private' } },
        { ...write, requires: ['internal'] },
        { id: 'internal', description: 'Hidden helper', selectable: false },
        { id: 'post', description: 'Slash only', require_slash: true },
      ],
      tags: [{ id: 'unused', description: 'not a skill' }],
      routing_instructions: rules,
    };
    stub({ standalone: yes, intent, skill_0: { ...yes, probability: 0.5 }, skill_1: no });
    const result = await routeDecision(config, request, context, token.signal);
    expect(result).toEqual({
      output: { intent: 'chat', topic: 'Find the latest record?', skills: ['lookup'] },
      usage,
    });
    expect(mockDecide).toHaveBeenCalledTimes(1);
    expect(mockDecide).toHaveBeenCalledWith(
      config.decision,
      {
        available_skills: { lookup: 'Search', update: write.description },
        instructions: expect.stringContaining(rules),
        thread: context,
        message: input.question,
      },
      {
        intent: {
          type: 'choice',
          instructions: expect.any(String),
          options: { chat: chat.description, audit: audit.description },
        },
        standalone: { type: 'boolean', instructions: expect.any(String) },
        skill_0: { type: 'boolean', instructions: 'Is lookup directly requested?' },
        skill_1: { type: 'boolean', instructions: 'Is update directly requested?' },
      },
      token.signal
    );
  });
  it('uses the configured inclusion threshold on probability of yes, never confidence', async () => {
    stub({ intent, skill_0: { ...yes, probability: 0.35 }, skill_1: no });
    const result = await routeDecision({ ...config, skill_threshold: 0.35 }, input, '');
    expect(result.output.skills).toEqual(['lookup']);
  });
  it('legacy tags work without skills and a high confidence no gives an empty result', async () => {
    stub({ tag_0: no });
    const { output } = await routeDecision(
      config,
      { question: 'Hello', intents: [chat], tags: [read] },
      ''
    );
    expect(output).toEqual({ intent: 'chat', topic: 'Hello?', tags: [] });
    expect(mockDecide.mock.calls[0][2]).not.toHaveProperty('intent');
  });
  it('returns the single intent with no model call when no questions remain', async () => {
    const result = await routeDecision(config, { question: 'hello', intents: [chat] }, '');
    expect(mockDecide).not.toHaveBeenCalled();
    expect(result).toEqual({
      output: { intent: 'chat', topic: 'hello?', tags: [] },
      usage: { input_tokens: 0, output_tokens: 0 },
    });
  });
  it('honors explicit percent and hash markers while preserving unrelated PR references', async () => {
    stub({ skill_0: no, skill_1: no });
    const result = await routeDecision(
      config,
      { ...input, question: '<@U054> Check #59 #lookup #lookup %audit' },
      ''
    );
    expect(result.output).toEqual({ intent: 'audit', topic: 'Check #59?', skills: ['lookup'] });
    expect(mockDecide.mock.calls[0][2]).not.toHaveProperty('intent');
  });
  it('returns the existing error marker for an invalid explicit intent and keeps the closest result', async () => {
    stub({ intent, skill_0: no, skill_1: no });
    const { output } = await routeDecision(
      config,
      { ...input, question: 'How does it work? %missing' },
      ''
    );
    expect(output.intent).toBe('chat');
    expect(output.topic).toBe('How does it work?');
    expect(output.rationale).toMatch(/ERROR: explicit intent 'missing' not found/);
  });
  it.each([
    'Show me how to use `%audit #update`',
    'Explain "/update %audit #update" here',
    "Show '#update %audit' syntax",
    'Here is a quote\n> #update %audit',
    'Explain\n&gt; #update %audit',
    'Explain this code\n```\n#update %audit\n```',
    'Explain this quote\n>>> example\n#update %audit',
    'Explain <https://example.org|#update %audit> and https://example.org#update',
  ])('does not force markers from quoted examples, code or links in %s', async question => {
    stub({ intent, skill_0: no, skill_1: no });
    const result = await routeDecision(config, { ...input, question }, '');
    expect(result.output.skills).toEqual([]);
    expect(result.output.intent).toBe('chat');
  });
  it('passes slash commands to the assistant resolver without forcing a skill here', async () => {
    stub({ intent, skill_0: no, skill_1: no });
    const { output } = await routeDecision(
      config,
      { ...input, question: '/plugin:lookup filed yesterday' },
      'old request'
    );
    expect(mockDecide.mock.calls[0][2]).not.toHaveProperty('standalone');
    expect(output.skills).toEqual([]);
  });
  it('defers to a writer when a follow-up needs an expanded topic, except during shadow scoring', async () => {
    const args = { ...input, question: 'yes' };
    const answers = { intent, standalone: no, skill_0: yes, skill_1: no };
    stub(answers);
    await expect(routeDecision(config, args, 'previous request')).rejects.toMatchObject({
      code: 'ambiguous_topic',
      usage,
    });
    stub(answers);
    const result = await routeDecision(
      { ...config, mode: 'shadow', topic: 'rewrite' },
      args,
      'previous request'
    );
    expect(result.output.skills).toEqual(['lookup']);
    expect(result.wouldDefer).toBe('rewrite_required');
    stub(answers);
    const shadow = await routeDecision({ ...config, mode: 'shadow' }, args, 'previous request');
    expect(shadow.wouldDefer).toBe('ambiguous_topic');
  });
  it('preserves topic shape without breaking emoji at the truncation point', async () => {
    const { output } = await routeDecision(
      config,
      { intents: [chat], question: '`Ask`\n' + 'a'.repeat(234) + '🚀 later' },
      ''
    );
    expect(output.topic).toEqual('Ask ' + 'a'.repeat(234) + '?');
  });
  it('does not guess on a tied intent', async () => {
    stub({
      intent: { ...intent, probabilities: { chat: 0.5, audit: 0.5 } },
      skill_0: no,
      skill_1: no,
    });
    await expect(routeDecision(config, input, '')).rejects.toMatchObject({
      code: 'ambiguous_intent',
    });
  });
  it.each([
    { intent, skill_0: no },
    { intent: { ...intent, value: 'unknown' }, skill_0: no, skill_1: no },
    { intent, skill_0: { type: 'boolean', probability: NaN }, skill_1: no },
  ] as Record<string, DecisionAnswer>[])('requires complete valid results', async response => {
    stub(response);
    await expect(routeDecision(config, input, '')).rejects.toMatchObject({
      code: 'incomplete_decision',
    });
  });
  it('never truncates excess results to the router schema limit', async () => {
    const skills = Array.from({ length: 13 }, (_, i) => ({ ...read, id: 'item' + i }));
    stub(Object.fromEntries(skills.map((_, i) => ['skill_' + i, yes])));
    await expect(
      routeDecision(config, { ...input, intents: [chat], skills }, '')
    ).rejects.toMatchObject({ code: 'selection_limit' });
  });
  it('defers to a writer without calling both models for an explicitly requested rewrite', async () => {
    await expect(routeDecision({ ...config, topic: 'rewrite' }, input, '')).rejects.toMatchObject({
      code: 'rewrite_required',
    });
    expect(mockDecide).not.toHaveBeenCalled();
  });
  it.each([
    { intents: [] },
    { skills: [read, read] },
    { question: '' },
    { skills: [{ id: '__proto__', description: 'x' }] },
  ])('rejects invalid inputs before calling a provider', async patch => {
    await expect(routeDecision(config, { ...input, ...patch }, '')).rejects.toMatchObject({
      code: 'invalid_input',
    });
    expect(mockDecide).not.toHaveBeenCalled();
  });
  it('does not guess between conflicting manual overrides', async () => {
    await expect(
      routeDecision(config, { ...input, question: 'Ask %chat %audit' }, '')
    ).rejects.toMatchObject({ code: 'ambiguous_intent' });
    expect(mockDecide).not.toHaveBeenCalled();
  });
});

describe('router settings', () => {
  it.each([{}, { mode: 'llm' }, config, { ...config, mode: 'shadow', shadow_sample: 0 }])(
    'accepts valid router settings',
    value => expect(() => validateRouterConfig(value)).not.toThrow()
  );
  it.each([
    null,
    [],
    { mode: 'decision' },
    { mode: 'shadow' },
    { mode: 'auto' },
    { fallback: 'other' },
    { skill_threshold: 0 },
    { skill_threshold: NaN },
    { shadow_sample: 2 },
    { topic: 'invent' },
    { ...config, topic: 'rewrite', fallback: 'error' },
    { override: 'bad' },
  ])('rejects invalid router settings', value =>
    expect(() => validateRouterConfig(value)).toThrow()
  );
});

describe('generative skill catalog', () => {
  const template = require('js-yaml').load(
    require('fs').readFileSync(require.resolve('../../defaults/intent-router.yaml'), 'utf8')
  ).steps.classify.prompt;
  const liquid = new (require('liquidjs').Liquid)();
  function render(router?: RouterConfig) {
    return liquid.parseAndRenderSync(template, {
      inputs: {
        router,
        skills: [
          { id: 'a', description: 'Original wording', routing_description: 'Short wording' },
          { id: 'b', description: 'No replacement' },
          { id: 'c', description: 'Dependency only', selectable: false },
        ],
      },
    });
  }
  it('preserves the default classifier and opts into compact descriptions independently', () => {
    const original = render();
    expect(original).toContain('Original wording');
    expect(original).toContain('Dependency only');
    expect(original).not.toContain('Short wording');
    expect(render({ llm_catalog: 'full' })).toEqual(original);
    validateRouterConfig({ mode: 'llm', llm_catalog: 'compact' });
    const compact = render({ llm_catalog: 'compact' });
    expect(compact).toContain('Short wording');
    expect(compact).toContain('No replacement');
    expect(compact).not.toContain('Original wording');
    expect(compact).not.toContain('Dependency only');
    expect(() => validateRouterConfig({ llm_catalog: 'other' })).toThrow();
  });
});
