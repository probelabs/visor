import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  guardSkillTools,
  resolveSkillGrant,
  narrowSkillTools,
  applySkillCeiling,
} from '../../src/policy/skill-policy';
import { EnvironmentResolver } from '../../src/utils/env-resolver';
import type { AIReviewConfig } from '../../src/ai-review-service';

describe('trusted skill bindings', () => {
  let dir: string;
  let policy: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'visor-policy-'));
    policy = join(dir, 'policy.json');
    await writeFile(
      policy,
      JSON.stringify({
        root: dir,
        sha256: 'a'.repeat(64),
        bindings: {
          check: { skill: 'review', dependencies: ['lens'], tools: ['search', 'useSkill'] },
          help: { catalog: ['lens', 'other'] },
          strict: { skill: 'review', requireToolSuccess: true },
          invalid: { skill: 'review', requireToolSuccess: 'false' },
          closed: { skill: 'review', tools: [] },
          bad: { skill: 'review', tools: ['*'] },
        },
      })
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  it('requires an exact host authorization and never accepts a templated name', async () => {
    const grant = await resolveSkillGrant('check', 'review', policy);
    expect(grant.bundle.allow).toEqual(['review', 'lens']);
    await expect(resolveSkillGrant('check', '{{ inputs.skill }}', policy)).rejects.toThrow();
    await expect(resolveSkillGrant('check', 'write', policy)).rejects.toThrow();
    await expect(resolveSkillGrant('other', 'review', policy)).rejects.toThrow();
    await expect(resolveSkillGrant('bad', 'review', policy)).rejects.toThrow();
    expect(() =>
      EnvironmentResolver.withTemporaryEnv({ VISOR_SKILL_POLICY: policy }, () => {})
    ).toThrow();
  });
  it('defaults to skill readers, honors explicit denials and requires an activation for explicit grants', async () => {
    const runtime = { resolveSkillCatalog: jest.fn().mockResolvedValue(['lens']) };
    jest.doMock('@probelabs/probe', () => ({ ProbeAgent: runtime }));
    const selection = { plugins: [{ name: 'quality', skills: ['lens'] }] };
    const grant = await resolveSkillGrant('help', undefined, policy, selection);
    expect(runtime.resolveSkillCatalog).toHaveBeenCalledWith(
      expect.objectContaining({
        ...selection,
        allow: ['lens', 'other'],
        root: dir,
        sha256: 'a'.repeat(64),
      })
    );
    expect(grant.tools).toEqual(['listSkills', 'useSkill']);
    expect(grant.bundle.allow).toEqual(['lens']);
    expect(grant.bundle.activate).toBeUndefined();
    expect((await resolveSkillGrant('closed', 'review', policy)).tools).toEqual([]);
    await expect(resolveSkillGrant('check', undefined, policy, selection)).rejects.toThrow();
    await expect(resolveSkillGrant('help', 'review', policy, selection)).rejects.toThrow();
    runtime.resolveSkillCatalog.mockRejectedValueOnce(new Error('Unavailable plugin'));
    await expect(
      resolveSkillGrant('help', undefined, policy, { plugins: ['wrong'] })
    ).rejects.toThrow('Unavailable');
  });
  it('intersects static, policy and dynamic tools including wildcard requests and exclusions', async () => {
    const grant = await resolveSkillGrant('check', 'review', policy);
    const top = narrowSkillTools(grant.tools, ['*', '!search']);
    const config: AIReviewConfig = {
      allowedTools: ['*'],
      allowEdit: true,
      allowBash: true,
      enableDelegate: true,
      enableExecutePlan: true,
      bashConfig: { allow: ['echo'] },
      mcpServers: { any: {} },
    };
    applySkillCeiling(config, top);
    expect(config.allowedTools).toEqual(['useSkill']);
    expect(config.allowEdit).toBe(false);
    expect(config.allowBash).toBe(false);
    expect(config.enableDelegate).toBe(false);
    expect(config.enableExecutePlan).toBe(false);
    expect(config.mcpServers).toBeUndefined();
    expect(config.bashConfig).toBeUndefined();
    expect(narrowSkillTools(top, [])).toEqual([]);
    expect(narrowSkillTools(top, ['search'])).toEqual([]);
  });
  it('can require successful tool calls for one skill run without leaking failure to another', async () => {
    expect((await resolveSkillGrant('check', 'review', policy)).requireToolSuccess).toBe(false);
    expect((await resolveSkillGrant('strict', 'review', policy)).requireToolSuccess).toBe(true);
    await expect(resolveSkillGrant('invalid', 'review', policy)).rejects.toThrow('boolean');
    const events = new EventEmitter();
    const verify = guardSkillTools(events);
    events.emit('toolCall', { status: 'success' });
    verify();
    events.emit('toolCall', { status: 'error' });
    events.emit('toolCall', { status: 'success' });
    expect(verify).toThrow('incomplete');
    guardSkillTools(new EventEmitter())();
  });
});
