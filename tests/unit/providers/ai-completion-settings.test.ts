import { AIReviewService } from '../../../src/ai-review-service';
import { AICheckProvider } from '../../../src/providers/ai-check-provider';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import path from 'node:path';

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
const step = (load(readFileSync(path.resolve('defaults/assistant.yaml'), 'utf8')) as any).steps[
  'generate-response'
];
const settings = async (
  ai: object,
  inputs: object = {},
  responseAI: object = {},
  hints = {},
  callerModel?: string
) => {
  let actual: { model?: string; completionPrompt?: string } | undefined;
  const spy = jest
    .spyOn(AIReviewService.prototype, 'executeReview')
    .mockImplementationOnce(async function (this: AIReviewService) {
      actual = this['config'];
      return { issues: [], output: { text: 'ok' } } as any;
    });
  try {
    await new AICheckProvider().execute(
      pr,
      {
        type: 'ai',
        prompt: 'Inspect the change',
        ai: { provider: 'mock', ...ai },
        workflowInputs: inputs,
      } as any,
      new Map([['build-config', { issues: [], output: { response_ai: responseAI } } as any]]),
      { hints, callerModel }
    );
    expect(spy).toHaveBeenCalledTimes(1);
    return actual!;
  } finally {
    spy.mockRestore();
  }
};

test('assistant checks run alongside the default accuracy prompt and render values only once', async () => {
  const ai = { model: step.ai.model, completion_prompt: step.ai.completion_prompt };
  const result = await settings(
    ai,
    {},
    { model: 'selected-model', completion_prompt: 'Check {{ inputs.missing }} against the source.' }
  );
  expect(result.model).toBe('selected-model');
  expect(result.completionPrompt).toContain('VALIDATION STEP');
  expect(result.completionPrompt).toContain('Check {{ inputs.missing }} against the source.');
  const normal = await settings(ai);
  expect(normal.model).not.toBe('selected-model');
  expect(normal.completionPrompt).toContain('VALIDATION STEP');
  expect(normal.completionPrompt).not.toContain('inputs.missing');
});
test('workflow tool selects its own model and skips empty completion checks', async () => {
  const ai = {
    model: "{% if inputs.role == 'draft' %}alternate{% else %}usual{% endif %}",
    completion_prompt: "{% if inputs.role == 'draft' %}Check omissions{% endif %}",
  };
  const draft = await settings(ai, { role: 'draft' });
  expect(draft).toMatchObject({ model: 'alternate', completionPrompt: 'Check omissions' });
  const normal = await settings(ai, { role: 'chat' });
  expect(normal.model).toBe('usual');
  expect(normal.completionPrompt).toBeUndefined();
});

test('bound settings stay scoped to one workflow call', async () => {
  const ai = {
    model: "{{ inputs.agent.model | default: 'usual' }}",
    completion_prompt: '{{ inputs.agent.completion_prompt }}',
  };
  const active = await settings(ai, {
    agent: { model: 'chosen', completion_prompt: 'Check the caller.' },
  });
  const other = await settings(ai, { agent: {} });
  expect(active).toMatchObject({ model: 'chosen', completionPrompt: 'Check the caller.' });
  expect(other.model).toBe('usual');
  expect(other.completionPrompt).toBeUndefined();
});

test('AI steps can select a model from hints without persisting it', async () => {
  const ai = { model: '{% if hints.fast %}quick{% else %}normal{% endif %}' };
  expect((await settings(ai, {}, {}, { fast: true })).model).toBe('quick');
  expect((await settings(ai)).model).toBe('normal');
});

test('a workflow can opt into the caller model without trusting tool input or changing pinned steps', async () => {
  const ai = { model: "{{ inputs.agent.model | default: caller.model | default: 'standard' }}" };
  const inputs = { agent: {}, caller: { model: 'untrusted' } };
  expect((await settings(ai, inputs, {}, {}, 'quick')).model).toBe('quick');
  expect((await settings(ai, inputs)).model).toBe('standard');
  expect((await settings(ai, { agent: { model: 'pinned' } }, {}, {}, 'quick')).model).toBe(
    'pinned'
  );
  expect((await settings({ model: 'independent' }, inputs, {}, {}, 'quick')).model).toBe(
    'independent'
  );
});
