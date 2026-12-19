import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AICheckProvider } from '../../../src/providers/ai-check-provider';
import { AIReviewService } from '../../../src/ai-review-service';
import type { PRInfo } from '../../../src/pr-analyzer';
import * as host from '../../../src/policy/skill-host';

jest.mock('../../../src/policy/skill-host', () => ({
  ...jest.requireActual('../../../src/policy/skill-host'),
  __esModule: true,
  hostSkillPolicy: undefined,
}));
jest.mock('../../../src/ai-review-service');

describe('AI provider skill authorization', () => {
  const pr: PRInfo = {
    number: 1,
    title: 'title',
    body: '',
    author: 'example',
    base: 'main',
    head: 'topic',
    files: [],
    totalAdditions: 0,
    totalDeletions: 0,
  };
  const config = {
    checkName: 'draft',
    type: 'ai',
    ai: { skill: 'review', allowedTools: ['*'] },
    prompt: 'private preview',
  };
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'visor-grant-'));
    const policy = join(dir, 'policy.json');
    Object.assign(host, { hostSkillPolicy: policy });
    await writeFile(
      policy,
      JSON.stringify({
        root: dir,
        sha256: 'b'.repeat(64),
        bindings: {
          draft: { skill: 'review', tools: ['search', 'useSkill'], dependencies: ['inspect'] },
        },
      })
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  function context(evaluateCapabilities: jest.Mock) {
    return {
      _parentContext: { policyEngine: { evaluateCapabilities } },
      hooks: { mockForStep: () => ({ text: 'test' }) },
    } as unknown as Parameters<AICheckProvider['execute']>[3];
  }
  it('blocks denied capabilities and policy outages before provider invocation', async () => {
    const provider = new AICheckProvider();
    for (const decision of [
      jest.fn().mockResolvedValue({ allowed: false }),
      jest.fn().mockRejectedValue(new Error('outage')),
    ]) {
      await expect(provider.execute(pr, config, new Map(), context(decision))).rejects.toThrow();
      expect(decision).toHaveBeenCalledWith(
        'draft',
        expect.objectContaining({
          skill: {
            name: 'review',
            catalogue: false,
            digest: 'b'.repeat(64),
            dependencies: ['inspect'],
          },
          allowedTools: ['search', 'useSkill'],
        })
      );
    }
  });
  it('keeps dynamic tool requests inside the policy response', async () => {
    const provider = new AICheckProvider();
    const decision = jest
      .fn()
      .mockResolvedValue({ allowed: true, capabilities: { allowedTools: ['useSkill'] } });
    await provider.execute(
      pr,
      { ...config, ai_allowed_tools_js: "return ['*', 'bash', 'delegate']" },
      new Map(),
      context(decision)
    );
    expect(AIReviewService).toHaveBeenCalledWith(
      expect.objectContaining({
        skillBundle: expect.objectContaining({ activate: 'review', allow: ['review', 'inspect'] }),
        allowedTools: ['useSkill'],
        allowBash: false,
        allowEdit: false,
        enableDelegate: false,
      })
    );
  });
  it('blocks cross-session privilege inheritance', async () => {
    const provider = new AICheckProvider();
    await expect(
      provider.execute(pr, config, new Map(), { reuseSession: true, parentSessionId: 'other' })
    ).rejects.toThrow('fresh native Probe session');
  });
});
