import { configureReview, reviewSampling } from '../../src/utils/review-profile';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { select, allowed, main } = require('../../prepare/index.cjs');
const { install } = require('../../prepare/probe.cjs');

describe('managed GitHub reviews', () => {
  const env = {
    GITHUB_REPOSITORY: 'org/repo',
    GITHUB_ACTOR: 'contributor',
    'INPUT_GITHUB-TOKEN': 'stub',
  };
  const pr = {
    head: { repo: { full_name: 'org/repo' } },
    user: { login: 'author' },
    author_association: 'MEMBER',
  };
  const fork = { ...pr, head: { repo: { full_name: 'other/repo' } } };
  test('restricts PR origin, actor and author', async () => {
    expect(await allowed('pull_request', { pull_request: pr }, env)).toBe(true);
    expect(await allowed('pull_request_target', { pull_request: pr }, env)).toBe(false);
    for (const candidate of [
      fork,
      {},
      { ...pr, author_association: 'NONE' },
      { ...pr, user: { login: 'dependabot[bot]' } },
    ])
      expect(
        await allowed('pull_request', { pull_request: candidate }, env, async () => ({
          ok: true,
          json: async () => ({ permission: 'read' }),
        }))
      ).toBe(false);
    expect(
      await allowed(
        'pull_request',
        { pull_request: pr },
        { ...env, GITHUB_ACTOR: 'dependabot[bot]' }
      )
    ).toBe(false);
  });
  test('asks for repository permission when the author looks like an outsider', async () => {
    const outsider = { ...pr, author_association: 'CONTRIBUTOR' };
    const answer = (permission: string) =>
      jest.fn(async () => ({ ok: true, json: async () => ({ permission }) }));
    const check = (candidate: unknown, request: unknown) =>
      allowed('pull_request', { pull_request: candidate }, env, request);

    const write = answer('write');
    expect(await check(outsider, write)).toBe(true);
    expect(String((write.mock.calls as unknown[][])[0][0])).toBe(
      'https://api.github.com/repos/org/repo/collaborators/author/permission'
    );
    expect(await check(outsider, answer('admin'))).toBe(true);
    expect(await check(outsider, answer('read'))).toBe(false);
    expect(await check(outsider, answer('none'))).toBe(false);
    expect(await check(outsider, async () => ({ ok: false, status: 404 }))).toBe(false);
    await expect(check(outsider, async () => ({ ok: false, status: 500 }))).rejects.toThrow('500');

    // Forks, Dependabot and known members never need the lookup.
    const unused = answer('admin');
    expect(await check({ ...outsider, head: fork.head }, unused)).toBe(false);
    expect(await check({ ...outsider, user: { login: 'dependabot[bot]' } }, unused)).toBe(false);
    expect(await check(pr, unused)).toBe(true);
    expect(unused).not.toHaveBeenCalled();
  });
  test('checks PR behind trusted comments and fails closed', async () => {
    const issue = { pull_request: {}, number: 4 };
    const comment = { author_association: 'COLLABORATOR' };
    const request = jest.fn(async () => ({ ok: true, json: async () => fork }));
    expect(await allowed('issue_comment', { issue, comment: {} }, env, request)).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(await allowed('issue_comment', { issue, comment }, env, request)).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(
      await allowed('issue_comment', { issue, comment }, env, async () => ({
        ok: true,
        json: async () => pr,
      }))
    ).toBe(true);
    await expect(
      allowed('issue_comment', { issue, comment }, env, async () => ({ ok: false, status: 404 }))
    ).rejects.toThrow('404');
    expect(await allowed('issue_comment', { issue: {}, comment }, env)).toBe(true);
    expect(await allowed('issues', { issue: comment }, env)).toBe(true);
  });
  test('untrusted events stop before installation or selection', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visor-test-'));
    try {
      fs.writeFileSync(path.join(dir, 'event'), JSON.stringify({ pull_request: fork }));
      await main({
        ...env,
        GITHUB_EVENT_PATH: path.join(dir, 'event'),
        GITHUB_OUTPUT: path.join(dir, 'out'),
        GITHUB_EVENT_NAME: 'pull_request',
      });
      expect(fs.readFileSync(path.join(dir, 'out'), 'utf8')).toBe('allowed=false\n');
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });
  test.each([
    ['proxy', 'VISOR_PROXY_API_KEY', 'bedrock', 'AWS_BEDROCK', 'https://proxy.test/review'],
    ['bedrock', 'VISOR_BEDROCK_API_KEY', 'bedrock', 'AWS_BEDROCK', undefined],
    ['google', 'GOOGLE_API_KEY', 'google', 'GOOGLE', 'https://google.test'],
    ['fireworks', 'FIREWORKS_API_KEY', 'openai', 'OPENAI', 'https://api.fireworks.ai/inference/v1'],
    ['openai', 'VISOR_OPENAI_API_KEY', 'openai', 'OPENAI', 'https://openai.test'],
  ] as const)('routes %s and removes stale credentials', (input, key, provider, prefix, url) => {
    const route = select({ INPUT_PROVIDER: input, 'INPUT_BEDROCK-PROXY': 'proxy' });
    expect(route.key).toBe(key);
    const e: NodeJS.ProcessEnv = {
      VISOR_API_KEY: 'fake',
      VISOR_MODEL: 'test-model',
      VISOR_GOOGLE_API_URL: 'https://google.test',
      VISOR_OPENAI_API_URL: 'https://openai.test',
      VISOR_BEDROCK_PROXY_URL: 'https://proxy.test/review',
      AWS_BEDROCK_BASE_URL: 'https://stale.test',
      GOOGLE_API_KEY: 'stale',
      OPENAI_API_KEY: 'stale',
      AWS_BEDROCK_API_KEY: 'stale',
    };
    configureReview(route.profile, e);
    expect(e.FORCE_PROVIDER).toBe(provider);
    expect(e['INPUT_AI-MODEL']).toBe('test-model');
    expect(e.DISABLE_FALLBACK).toBe('1');
    expect(Object.keys(e).filter(k => k.endsWith('_API_KEY'))).toEqual([prefix + '_API_KEY']);
    expect(e[prefix + '_API_KEY']).toBe('fake');
    expect(e[provider === 'bedrock' ? 'AWS_BEDROCK_BASE_URL' : prefix + '_API_URL']).toBe(url);
  });
  test('rejects invalid routes and missing settings', () => {
    expect(() => select({ INPUT_PROVIDER: 'other' })).toThrow();
    expect(() =>
      select({ INPUT_PROVIDER: 'bedrock-proxy', 'INPUT_PROXY-SECRET': 'OTHER_SECRET' })
    ).toThrow();
    expect(() => configureReview('bedrock', {})).toThrow();
    for (const url of ['', 'http://proxy.test', 'https://u:p@proxy.test'])
      expect(() =>
        configureReview('bedrock-proxy', {
          VISOR_API_KEY: 'fake',
          VISOR_MODEL: 'm',
          VISOR_BEDROCK_PROXY_URL: url,
        })
      ).toThrow();
  });
  test('rejects corrupted downloads before extraction', () => {
    const run = jest.fn((cmd: string, args: string[]) =>
      fs.writeFileSync(args[args.length - 1], 'corrupt')
    );
    expect(() =>
      install({ RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64', RUNNER_TEMP: os.tmpdir() }, run)
    ).toThrow('checksum');
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('managed review sampling', () => {
  const model = 'example-model';
  const env = { 'INPUT_REVIEW-PROFILE': 'openai', VISOR_MODEL: model };
  test('leaves the default to Probe and confines overrides to the managed review model', () => {
    expect(reviewSampling(env, model)).toEqual({});
    const custom = { ...env, VISOR_REVIEW_TEMPERATURE: '0.5' };
    expect(reviewSampling(custom, 'other')).toEqual({});
    expect(reviewSampling({ ...custom, 'INPUT_REVIEW-PROFILE': '' }, model)).toEqual({});
    expect(reviewSampling({ ...custom, 'INPUT_REVIEW-PROFILE': 'google' }, model)).toEqual({
      temperature: 0.5,
    });
  });
  test.each([
    ['0', 'low', 0, 'low'],
    ['0.3', 'high', 0.3, 'high'],
    ['1', '16384', 1, 16384],
  ] as const)('allows explicit temperature %s and effort %s', (temperature, effort, t, e) => {
    expect(
      reviewSampling(
        { ...env, VISOR_REVIEW_TEMPERATURE: temperature, VISOR_REVIEW_THINKING_EFFORT: effort },
        model
      )
    ).toEqual({ temperature: t, thinkingEffort: e });
  });
  test.each(['-1', '2.1', 'NaN', 'Infinity'])('rejects temperature %s', value => {
    expect(() => reviewSampling({ ...env, VISOR_REVIEW_TEMPERATURE: value }, model)).toThrow();
  });
  test.each(['-1', '0', '1e3', '3.5', '99999999999999999999', 'bogus'])(
    'rejects ambiguous effort %s',
    value => {
      expect(() =>
        reviewSampling({ ...env, VISOR_REVIEW_THINKING_EFFORT: value }, model)
      ).toThrow();
    }
  );
});

test('explicit chat tier stays on its managed OpenAI target', () => {
  const env = {
    'INPUT_REVIEW-PROFILE': 'openai',
    VISOR_MODEL: 'sample',
    VISOR_REVIEW_SERVICE_TIER: 'priority',
    VISOR_REVIEW_THINKING_EFFORT: '16384',
  };
  expect(reviewSampling(env, 'sample')).toEqual({ serviceTier: 'priority', thinkingEffort: 16384 });
  expect(reviewSampling(env, 'other')).toEqual({});
  for (const profile of ['google', 'bedrock-proxy']) {
    expect(reviewSampling({ ...env, 'INPUT_REVIEW-PROFILE': profile }, 'sample')).toEqual({
      thinkingEffort: 16384,
    });
  }
  expect(() =>
    reviewSampling({ ...env, VISOR_REVIEW_SERVICE_TIER: 'invalid' }, 'sample')
  ).toThrow();
});
