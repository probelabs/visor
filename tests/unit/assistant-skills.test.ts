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
        expect.objectContaining({ allow: ['help'], plugin, name: 'help', activate: 'help' })
      );
      await expect(readAssistantSkill('help', 'missing', policy)).rejects.toThrow();
      await expect(readAssistantSkill('missing', plugin, policy)).rejects.toThrow();
      runtime.readSkillInstructions.mockResolvedValueOnce(null);
      await expect(readAssistantSkill('help', plugin, policy)).rejects.toThrow('Unavailable');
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

describe('configured skill activation', () => {
  beforeAll(() => {
    jest.doMock('../../src/policy/assistant-skills', () => ({
      ...jest.requireActual('../../src/policy/assistant-skills'),
      readAssistantSkill: jest.fn().mockResolvedValue('instructions'),
    }));
  });
  afterAll(() => jest.dontMock('../../src/policy/assistant-skills'));
  it.each(['/inspect', '/example:inspect', 'example:inspect'])(
    'uses only declared dependencies for %s',
    async command => {
      expect(await route(command + ' item', ['write'], {}, ['write'])).toMatchObject({
        activated_skills: ['inspect', 'read'],
        knowledge_content: expect.stringContaining('instructions'),
        bash_enabled: false,
      });
    }
  );
  async function route(
    text: string,
    selected: string[],
    skill: Record<string, unknown>,
    defaults: string[] = [],
    intentAI: Record<string, unknown> = {},
    completion_check?: object
  ) {
    const { ScriptCheckProvider } = await import('../../src/providers/script-check-provider');
    const { readFileSync } = await import('node:fs');
    const { load } = await import('js-yaml');
    const workflow = load(
      readFileSync(join(__dirname, '../../defaults/assistant.yaml'), 'utf8')
    ) as any;
    const result = await new ScriptCheckProvider().execute(
      { files: [] } as any,
      {
        ...workflow.steps['build-config'],
        _workflowId: 'assistant',
        _stepId: 'build-config',
        eventContext: { conversation: { current: { role: 'user', text } } },
        workflowInputs: {
          completion_check,
          intents: [{ id: 'chat', default_skills: defaults, ai: intentAI }],
          skills: [
            { id: 'inspect', plugin: 'example', requires: ['read'], ...skill },
            { id: 'read', knowledge: 'read evidence' },
            { id: 'write', tools: { bash: {} } },
            { id: 'helper', requires: ['inspect'] },
          ],
        },
      },
      new Map([
        ['route-intent', { issues: [], output: { intent: 'chat', skills: selected } } as any],
      ])
    );
    return result.output;
  }

  it.each([
    [['inspect'], []],
    [[], ['inspect']],
    [['helper'], []],
  ])(
    'loads configured instructions via selection %j or defaults %j',
    async (selected, defaults) => {
      expect(await route('please check', selected, {}, defaults)).toMatchObject({
        activated_skills: expect.arrayContaining(['inspect', 'read']),
        knowledge_content: expect.stringContaining('instructions'),
      });
    }
  );
  it('combines configured checks and prefers the selected skill model', async () => {
    const ai = { model: 'specialist', completion_prompt: 'Verify assumptions.' };
    const intent = { model: 'general', completion_prompt: 'Verify sources.' };
    for (const [text, skills] of [
      ['/inspect', []],
      ['please check', ['inspect']],
    ] as const) {
      expect(await route(text, [...skills], { ai }, [], intent)).toMatchObject({
        response_ai: {
          model: 'specialist',
          completion_prompt: 'Verify sources.\n\nVerify assumptions.',
        },
      });
    }
    expect(await route('help', ['helper'], { ai }, [], intent)).toMatchObject({
      response_ai: intent,
    });
    expect(await route('check', ['inspect'], { ai, require_slash: true })).toMatchObject({
      response_ai: {},
    });
  });
  it('combines intent settings and default skill checks', async () => {
    const intent = { model: 'general', completion_prompt: 'Check sources.' };
    const ai = { completion_prompt: 'Check omissions.' };
    expect(await route('hi', [], { ai }, [], intent)).toMatchObject({ response_ai: intent });
    expect(await route('hi', [], { ai }, ['inspect'], intent)).toMatchObject({
      response_ai: { model: 'general', completion_prompt: 'Check sources.\n\nCheck omissions.' },
    });
  });
  it('collects criteria only from eligible skills and the selected intent when enabled', async () => {
    const intent = { completion_check: { questions: { clear: 'clear?', source: 'linked?' } } };
    const ai = { completion_check: { questions: { clear: 'precise?', scope: 'in scope?' } } };
    const parent = { mode: 'shadow', questions: { safe: 'safe?' } };
    const direct = await route('inspect', ['inspect'], { ai }, [], intent, parent);
    expect(direct).toMatchObject({
      response_ai: {
        completion_check: {
          questions: {
            clear: 'precise?',
            source: 'linked?',
            scope: 'in scope?',
          },
        },
      },
    });
    expect(await route('hi', ['helper'], { ai }, [], intent, parent)).toMatchObject({
      response_ai: intent,
    });
    expect(await route('hi', ['inspect'], { ai }, [], intent)).toMatchObject({
      response_ai: {},
    });
  });
  it('loads an intent-bound skill with its dependencies', async () => {
    expect(await route('please inspect', [], { intent: 'chat' })).toMatchObject({
      activated_skills: ['inspect', 'read'],
      knowledge_content: expect.stringContaining('instructions'),
    });
  });
  it('rejects a different owner even if suggested by the router', async () => {
    expect(await route('/wrong:inspect', ['inspect'], {})).toMatchObject({ activated_skills: [] });
  });
  it.each(['please inspect', 'example:inspect', 'please quote /inspect', '/other:inspect'])(
    'withholds a slash-only skill and its dependencies for %s',
    async text => {
      expect(
        await route(text, ['inspect'], { require_slash: true, always: true, intent: 'chat' }, [
          'inspect',
        ])
      ).toMatchObject({
        activated_skills: [],
        knowledge_content: expect.not.stringContaining('instructions'),
      });
    }
  );
  it.each(['/inspect', '<@UBOT> /example:inspect'])(
    'allows the slash-only skill for %s',
    async text => {
      expect(await route(text, ['write'], { require_slash: true })).toMatchObject({
        activated_skills: ['inspect', 'read'],
        bash_enabled: false,
      });
    }
  );
  it('isolates a routed skill from other suggestions and defaults', async () => {
    expect(
      await route('inspect this', ['write', 'inspect'], { isolated: true }, ['write'])
    ).toMatchObject({
      activated_skills: ['inspect', 'read'],
      bash_enabled: false,
    });
  });
});
