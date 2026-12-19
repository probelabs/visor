import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAssistantSkill, requestedSkill } from '../../src/policy/assistant-skills';
const plugin = 'example';

describe('assistant skill activation', () => {
  it('requires the assistant catalogue and passes only the selected grant', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'skills-'));
    const policy = join(dir, 'assistant.yaml');
    const runtime = {
      installPlugin: jest.fn().mockResolvedValue({ root: dir, sha256: '1'.repeat(64) }),
      readSkillInstructions: jest.fn().mockResolvedValue('guide'),
      readAutomaticSkill: jest.fn().mockResolvedValue('guide'),
    };
    jest.doMock('@probelabs/probe', () => ({ ProbeAgent: runtime }));
    try {
      await writeFile(
        policy,
        `plugins:
  - name: example
    source: ./local
    skills: [help, other]
`
      );
      expect(await readAssistantSkill('help', plugin, policy)).toBe('guide');
      expect(runtime.installPlugin).toHaveBeenCalledWith(
        expect.objectContaining({ source: join(dir, 'local'), name: plugin })
      );
      const { installPlugin } = await import('../../src/policy/skill-host');
      await installPlugin(
        {
          name: plugin,
          source: 'https://github.com/example/plugins.git',
          ref: 'dist',
          refresh_interval: '5m',
          cache_strategy: 'background',
          skills: ['help'],
        },
        policy
      );
      expect(runtime.installPlugin).toHaveBeenLastCalledWith(
        expect.objectContaining({
          refreshInterval: '5m',
          cacheStrategy: 'background',
          requiredSkills: ['help'],
        })
      );
      expect(runtime.readSkillInstructions).toHaveBeenCalledWith(
        expect.objectContaining({ allow: ['help'], plugin, name: 'help', activate: undefined })
      );
      await expect(readAssistantSkill('help', 'missing', policy)).rejects.toThrow();
      await expect(readAssistantSkill('missing', plugin, policy, 'missing')).rejects.toThrow();
      runtime.readSkillInstructions.mockResolvedValueOnce(null);
      expect(await readAssistantSkill('help', plugin, policy, 'other')).toContain('/help');
      await readAssistantSkill('help', plugin, policy, 'help');
      expect(runtime.readSkillInstructions).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'help', activate: 'help', allow: ['help'] })
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('only accepts a command at the start of the current user message', () => {
    const command = (text: string) => requestedSkill({ role: 'user', text });
    expect(command('<@U123> /my-skill item')).toBe('my-skill');
    expect(command('publish my notes')).toBeUndefined();
    expect(command('/publish my notes')).toBe('publish');
    expect(command('my-skill item')).toBe('my-skill');
    expect(command('please quote /my-skill')).not.toBe('my-skill');
    expect(command('/my-skill-extra')).not.toBe('my-skill');
    expect(requestedSkill({ role: 'assistant', text: '/my-skill' })).toBeUndefined();
  });
});
