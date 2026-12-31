import { createServer } from 'node:http';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import {
  decide,
  DecisionConfig,
  DecisionQuestion,
  validateDecisionConfig,
  validateDecisionQuestions,
} from '../../src/decisions/client';

const input = { message: 'Check the status.', context: ['Use the current thread.'] };
const questions: Record<string, DecisionQuestion> = {
  intent: {
    type: 'choice',
    instructions: 'Which intent?',
    options: { chat: 'General chat', 'team:issue-read': 'Read ticket' },
  },
  write: { type: 'boolean', instructions: 'Is an edit explicitly requested?' },
};
const answers = {
  intent: {
    type: 'choice',
    choice: 'team:issue-read',
    probabilities: { chat: 0.1, 'team:issue-read': 0.9 },
    confidence: 0.8,
  },
  write: { type: 'noul', noul: 0.01, confidence: 0.99 },
};
const config: DecisionConfig = {
  provider: 'google',
  model: 'gemini-decision-2',
  api_key_env: 'VISOR_TEST_DECISION_KEY',
};
const google = { answers, usage: { total_input_tokens: 90, total_output_tokens: 0 } };
const gateway = { ...config, endpoint_env: 'VISOR_TEST_DECISION_URL' };

beforeEach(() => {
  jest.replaceProperty(process, 'env', {
    ...process.env,
    VISOR_TEST_DECISION_KEY: 'test-only-key',
  });
});
afterEach(() => jest.restoreAllMocks());

describe('decision provider contracts', () => {
  it('uses the Decisions endpoint and separates a confident no from a yes', async () => {
    const request = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(google));
    const result = await decide(config, input, questions);
    expect(request).toHaveBeenCalledTimes(1);
    const [url, options] = request.mock.calls[0];
    expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/decisions');
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
    });
    expect(new Headers(options!.headers).get('x-goog-api-key')).toBe('test-only-key');
    expect(JSON.parse(String(options!.body))).toEqual({
      model: config.model,
      input: [{ type: 'text', text: JSON.stringify(input) }],
      questions: {
        intent: {
          type: 'choice',
          instructions: 'Which intent?',
          criteria: questions.intent.options,
        },
        write: { type: 'noul', instructions: questions.write.instructions },
      },
    });
    expect(result).toEqual({
      provider: 'google',
      model: 'gemini-decision-2',
      usage: { input_tokens: 90, output_tokens: 0 },
      answers: {
        intent: {
          type: 'choice',
          value: 'team:issue-read',
          probabilities: answers.intent.probabilities,
          confidence: 0.8,
        },
        write: { type: 'boolean', probability: 0.01, confidence: 0.99 },
      },
    });
  });
  it.each([
    [
      'fireworks',
      'accounts/fireworks/models/drex',
      'https://api.fireworks.ai/inference/v1/systemone',
    ],
    ['typesafe', 'jev-1.16.0', 'https://api.typesafe.ai/v1/systemone'],
  ] as const)(
    'calls %s System One once, with typed state and provider usage',
    async (provider, model, url) => {
      const usage = { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 };
      const request = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(Response.json({ model, answers, usage }));
      const result = await decide({ ...config, provider, model }, input, questions);
      expect(result).toMatchObject({ provider, model, reported_model: model, usage });
      const [dest, opts] = request.mock.calls[0];
      expect(String(dest)).toBe(url);
      expect(new Headers(opts!.headers).get('authorization')).toBe('Bearer test-only-key');
      expect(JSON.parse(String(opts!.body))).toEqual({
        model,
        state: input,
        questions: {
          write: { type: 'noul', instructions: questions.write.instructions },
          intent: {
            type: 'choice',
            instructions: questions.intent.instructions,
            criteria: questions.intent.options,
          },
        },
      });
      expect(request).toHaveBeenCalledTimes(1);
    }
  );
  it('preserves a TypeSafe alias separately from its reported version', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        model: 'jev-1.16.0',
        answers,
        usage: { input_tokens: 100, output_tokens: 12 },
      })
    );
    await expect(
      decide({ ...config, provider: 'typesafe', model: 'jev-preview' }, input, questions)
    ).resolves.toMatchObject({ model: 'jev-preview', reported_model: 'jev-1.16.0' });
  });
});

describe('structural validation', () => {
  it('validates without an API key or endpoint loaded', () => {
    delete process.env.VISOR_TEST_DECISION_KEY;
    expect(() => validateDecisionConfig(gateway)).not.toThrow();
    expect(() => validateDecisionQuestions(questions)).not.toThrow();
  });
  it.each([
    { model: ' ' },
    { provider: 'chat' },
    { endpoint_env: 'https://example.org' },
    { timeout_ms: 0 },
    { api_key: 'test' },
    { temperature: 1 },
    { api_key_env: '${KEY}' },
    { api_key_env: undefined, endpoint_env: 'OTHER_ENDPOINT' },
  ])('rejects bad config %#', override => {
    expect(() => validateDecisionConfig({ ...config, ...override })).toThrow();
  });
  it.each([
    {},
    { '': questions.write },
    { prototype: questions.write },
    { x: { type: 'score', instructions: 'score' } },
    { x: { type: 'choice', instructions: 'pick', options: { only: 'one' } } },
    { x: { ...questions.write, options: { a: 'a', b: 'b' } } },
    { x: { ...questions.intent, instructions: '' } },
    { x: { ...questions.intent, options: { a: 'a', b: ' ' } } },
  ])('rejects bad questions %#', q => expect(() => validateDecisionQuestions(q)).toThrow());
  it('respects provider-specific limits', () => {
    const large = Object.fromEntries(
      Array.from({ length: 257 }, (_, i) => ['q' + i, questions.write])
    );
    expect(() => validateDecisionQuestions(large, 'fireworks')).toThrow();
    expect(() => validateDecisionQuestions(large, 'google')).not.toThrow();
  });
  it.each([
    'http://example.test/path',
    'https://user:pass@example.test',
    'https://example.test/?key=bad',
    'https://example.test/v1#secret',
    'bad URL',
    'https://example.test/v1/chat/completions',
  ])('rejects invalid gateway URLs %#', async url => {
    process.env.VISOR_TEST_DECISION_URL = url;
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected fetch'));
    await expect(decide(gateway, input, questions)).rejects.toMatchObject({ code: 'config' });
    expect(request).not.toHaveBeenCalled();
  });
  it('never falls through to a provider key on missing gateway credentials', async () => {
    process.env.VISOR_TEST_DECISION_URL = 'https://gateway.example.test/decisions';
    delete process.env.VISOR_TEST_DECISION_KEY;
    process.env.GEMINI_API_KEY = 'must-not-send';
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected fetch'));
    await expect(decide(gateway, input, questions)).rejects.toMatchObject({ code: 'config' });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('failed or untrusted responses', () => {
  it.each([
    { model: 'another-model' },
    { usage: { total_input_tokens: -1, total_output_tokens: 0 } },
    { answers: {} },
    { answers: { ...answers, extra: answers.write } },
    { answers: { ...answers, write: { type: 'noul', noul: 1.2 } } },
    { answers: { ...answers, write: { type: 'noul', noul: '0.8' } } },
    { answers: { ...answers, write: { type: 'choice', noul: 0.3 } } },
    { answers: { ...answers, intent: { ...answers.intent, choice: 'missing' } } },
    { answers: { ...answers, intent: { ...answers.intent, choice: 'chat' } } },
    { answers: { ...answers, intent: { ...answers.intent, probabilities: { chat: 0.8 } } } },
    {
      answers: {
        ...answers,
        intent: { ...answers.intent, probabilities: { chat: 0.1, 'team:issue-read': 0.3 } },
      },
    },
  ])('rejects malformed result %#', async override => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ...google, ...override }));
    await expect(decide(config, input, questions)).rejects.toMatchObject({ code: 'response' });
  });
  it.each([429, 500])('never retries or exposes an error payload on HTTP %d', async status => {
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('test-only-key', { status }));
    await expect(decide(config, input, questions)).rejects.toMatchObject({
      code: 'http',
      message: 'Decision provider returned HTTP ' + status,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('redacts transport errors', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('test-only-key'));
    await expect(decide(config, input, questions)).rejects.toMatchObject({
      code: 'transport',
      message: 'Decision provider request failed',
    });
  });
  it('honors cancellation before dispatch', async () => {
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected fetch'));
    await expect(decide(config, input, questions, AbortSignal.abort())).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(request).not.toHaveBeenCalled();
  });
});

it('scores fifty questions over loopback in one request, refuses redirects and bounds hangs', async () => {
  const calls: string[] = [];
  const group = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => ['item_' + i, questions.write])
  );
  const server = createServer(async (req, res) => {
    calls.push(req.url!);
    if (req.url === '/hang/decisions') return;
    if (req.url === '/redirect/decisions') {
      res.writeHead(307, { Location: '/unexpected' });
      res.end();
      return;
    }
    let payload = '';
    for await (const piece of req) payload += piece;
    if (
      payload.includes('test-only-key') ||
      req.headers['x-goog-api-key'] !== 'test-only-key' ||
      req.method !== 'POST'
    ) {
      res.writeHead(400);
      res.end();
      return;
    }
    const wire = JSON.parse(payload);
    res.end(
      JSON.stringify({
        ...google,
        answers: Object.fromEntries(Object.keys(wire.questions).map(id => [id, answers.write])),
      })
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    process.env.VISOR_TEST_DECISION_URL = url + '/decisions';
    const result = await decide(gateway, 'hello', group);
    expect(Object.keys(result.answers)).toEqual(Object.keys(group));
    expect(calls).toEqual(['/decisions']);
    process.env.VISOR_TEST_DECISION_URL = url + '/redirect/decisions';
    await expect(decide(gateway, input, questions)).rejects.toMatchObject({ code: 'transport' });
    expect(calls).toEqual(['/decisions', '/redirect/decisions']);
    process.env.VISOR_TEST_DECISION_URL = url + '/hang/decisions';
    await expect(decide({ ...gateway, timeout_ms: 100 }, input, questions)).rejects.toMatchObject({
      code: 'timeout',
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
