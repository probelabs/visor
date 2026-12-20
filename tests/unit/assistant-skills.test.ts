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
      await readAssistantSkill('help', plugin, policy, 'other:help');
      expect(runtime.readSkillInstructions).toHaveBeenLastCalledWith(
        expect.objectContaining({ activate: undefined })
      );
      await readAssistantSkill('help', plugin, policy, 'example:help');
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
    expect(command('<@U123> /example:publish item')).toBe('example:publish');
    expect(command('example:publish item')).toBe('example:publish');
    expect(command('/example:publish:other')).toBeUndefined();
    expect(command('/example:')).toBeUndefined();
    expect(requestedSkill({ role: 'bot', text: '/example:publish' })).toBeUndefined();
    expect(command('publish my notes')).toBeUndefined();
    expect(command('/publish my notes')).toBe('publish');
    expect(command('my-skill item')).toBe('my-skill');
    expect(command('please quote /my-skill')).not.toBe('my-skill');
    expect(command('/my-skill-extra')).not.toBe('my-skill');
    expect(requestedSkill({ role: 'assistant', text: '/my-skill' })).toBeUndefined();
  });
});

it.each(['/inspect', '/example:inspect', 'example:inspect'])(
  'uses only declared dependencies for %s',
  async command => {
    jest.doMock('../../src/policy/assistant-skills', () => ({
      ...jest.requireActual('../../src/policy/assistant-skills'),
      readAssistantSkill: jest.fn().mockResolvedValue('instructions'),
    }));
    const { ScriptCheckProvider } = await import('../../src/providers/script-check-provider');
    const { readFileSync } = await import('node:fs');
    const { load } = await import('js-yaml');
    const workflow = load(
      readFileSync(join(__dirname, '../../defaults/assistant.yaml'), 'utf8')
    ) as any;
    try {
      const provider = new ScriptCheckProvider();
      const result = await provider.execute(
        { files: [] } as any,
        {
          ...workflow.steps['build-config'],
          _workflowId: 'assistant',
          _stepId: 'build-config',
          eventContext: { conversation: { current: { role: 'user', text: command + ' item' } } },
          workflowInputs: {
            intents: [{ id: 'chat', default_skills: ['write'] }],
            skills: [
              { id: 'inspect', plugin: 'example', requires: ['read'] },
              { id: 'read' },
              { id: 'write', tools: { bash: {} } },
            ],
          },
        },
        new Map([
          ['route-intent', { issues: [], output: { intent: 'chat', skills: ['write'] } } as any],
        ])
      );
      expect(result.output).toMatchObject({
        activated_skills: ['inspect', 'read'],
        knowledge_content: expect.stringContaining('instructions'),
        bash_enabled: false,
      });
    } finally {
      jest.dontMock('../../src/policy/assistant-skills');
    }
  }
);
