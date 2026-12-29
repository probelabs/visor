import { decision, missing, reply, setAnswer } from '../../src/interactions/questions';
import { card, modal, submitForm } from '../../src/slack/interaction-blocks';
import { InteractionRun } from '../../src/interactions/run';
import type { Pending } from '../../src/interactions/store';

const form = {
  title: 'Plan',
  evidence: 'Evidence',
  questions: [
    {
      id: 'scope',
      label: 'Scope',
      type: 'single_choice',
      options: ['Config', 'Core'],
      allow_custom: true,
    },
    { id: 'reason', label: 'Reason', type: 'text' },
    {
      id: 'products',
      label: 'Products',
      type: 'multiple_choice',
      options: ['A', 'B'],
      required: false,
    },
    { id: 'confirm', label: 'Confirm the change?', type: 'confirmation' },
  ],
};
function fixture() {
  return {
    id: 'r',
    rev: 1,
    expires: Date.now() + 86400,
    decision: decision(form, { enabled: true }),
  } as Pending;
}
test.each([
  { ...form, questions: [] },
  { ...form, questions: Array(9).fill(form.questions[0]) },
  { ...form, questions: [form.questions[0], form.questions[0]] },
  { ...form, callback: 'run' },
  { ...form, questions: [{ id: 'constructor', type: 'text', label: 'Why' }] },
  { ...form, questions: [{ id: 'bad', type: 'single_choice', label: 'Pick' }] },
  { ...form, questions: [{ id: 'bad', type: 'text', label: '   ' }] },
])('rejects invalid fields or executable metadata %#', data => {
  expect(() => decision(data, { enabled: true })).toThrow();
});
test('typed answers never infer approval', () => {
  const d = fixture().decision;
  expect(reply(d, 'What about core?')).toBe(false);
  expect(reply(d, 'A because teams need control')).toBe(true);
  expect(d.answers).toEqual({ scope: 'Config', reason: 'teams need control' });
  expect(reply(d, 'yes')).toBe(false);
  expect(missing(d).map(q => q.id)).toEqual(['confirm']);
  expect(() => setAnswer(d, 'confirm', 'Run')).toThrow();
});
test('partial answer to form, custom choice, checkboxes, explicit confirmation', () => {
  const p = fixture();
  reply(p.decision, 'B');
  expect(modal(p).blocks[0]).toMatchObject({ element: { initial_option: { value: '1' } } });
  const input: any = {
    scope: { value: { selected_option: { value: 'custom' } } },
    products: { value: { selected_options: [{ value: '0' }, { value: '1' }] } },
  };
  expect(Object.keys(submitForm(p, input)).sort()).toEqual(['confirm', 'other:scope', 'reason']);
  expect(p.decision.answers).toEqual({ scope: 'Core' });
  input['other:scope'] = { value: { value: 'Custom' } };
  input.reason = { value: { value: 'Compatibility' } };
  input.confirm = { value: { selected_option: { value: '1' } } };
  expect(submitForm(p, input)).toEqual({});
  expect(p.decision.answers).toEqual({
    scope: 'Custom',
    reason: 'Compatibility',
    products: 'A\nB',
    confirm: 'No',
  });
  expect(JSON.stringify(card(p))).toContain('Confirm answers');
});
test('mode switch preserves partial values, details are opt in', () => {
  const p = fixture();
  p.decision.walk = true;
  expect(card(p).text).not.toContain('Reason');
  reply(p.decision, 'B');
  expect(card(p).text).toContain('Reason');
  p.decision.walk = false;
  expect(card(p).text).toContain('Core');
});
test('strip metadata and keep original AI schema intact', async () => {
  const run = new InteractionRun();
  const ctx: any = { config: { checks: { draft: { interaction: { enabled: true } } } } };
  run.plan(ctx);
  const schema = {
    type: 'object',
    properties: { value: { type: 'string' } },
    additionalProperties: false,
  };
  const result = await run.invoke(ctx, 'draft', { type: 'ai', schema }, {}, async cfg => {
    expect(cfg.schema).toHaveProperty('properties.interaction');
    return { issues: [], output: { value: 'original', interaction: form } };
  });
  expect(schema.properties).not.toHaveProperty('interaction');
  expect(result.output).toEqual({ value: 'original' });
  expect(run.waiting?.step).toBe('draft');
});
