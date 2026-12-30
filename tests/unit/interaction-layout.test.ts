import { decision, reply } from '../../src/interactions/questions';
import { card, submitForm } from '../../src/slack/interaction-blocks';
import { resultCard, ResultCards } from '../../src/slack/result-card';
const cfg = {
  enabled: true,
  allowed_views: ['findings', 'progress'],
  view_from: 'output.view',
  update: 'current',
} as const;
const example = () =>
  ({
    id: 'abc',
    rev: 1,
    expires: Date.now() + 60000,
    context: '**Decision**\n- item',
    decision: decision(
      {
        title: 'Select',
        questions: [
          {
            id: 'scope',
            label: 'Where?',
            type: 'single_choice',
            options: ['Here', 'A much longer option, with details that matter'],
            allow_custom: true,
          },
          { id: 'reason', label: 'Why?', type: 'text', depends_on: ['scope'] },
          {
            id: 'tags',
            label: 'Which?',
            type: 'multiple_choice',
            options: ['Small', 'Large'],
            required: false,
          },
        ],
      },
      { enabled: true }
    ),
  }) as any;
test('full option text is visible even on a narrow client', () => {
  const c = card(example());
  const text = JSON.stringify(c.blocks);
  expect(text).not.toContain('**');
  expect(text).toContain('B. A much longer option');
  expect(text).toContain('"accessibility_label":"B. A much longer option');
  expect(text).toContain('"text":"B"');
});
test('dependent rationale must be reconsidered after edit, without a modal loop', () => {
  const p = example();
  expect(reply(p.decision, 'reason: cache\nscope: B\ntags: Large, Small')).toBe(true);
  expect(reply(p.decision, 'reason: cache\nreason: no')).toBe(false);
  expect(
    submitForm(p, {
      scope: { value: { selected_option: { value: '0' } } },
      reason: { value: { value: 'cache' } },
    })
  ).toEqual({});
  expect(p.decision.review).toBe(false);
  expect(p.decision.answers).toEqual({ scope: 'Here' });
  expect(reply(p.decision, 'scope: Other: all\nreason: wide')).toBe(true);
  expect(p.decision.answers).toEqual({ scope: 'all', reason: 'wide' });
});
test('only allowlisted views and verified results can render', () => {
  for (const output of [
    { view: 'other' },
    { view: 'progress', completed: 10, total: 3 },
    { view: 'findings', findings: [{ url: 'bad' }] },
  ])
    expect(resultCard(cfg as any, { output: { ...output, text: 'bad' } }).text).not.toContain(
      'bad'
    );
  expect(
    resultCard(cfg as any, { output: { view: 'findings', text: 'bad' }, issues: [{}] }).blocks
  ).toEqual([]);
});
test('concurrent progress and repeated results edit one inert card', async () => {
  const client = {
    chat: {
      postMessage: jest.fn().mockResolvedValue({ ok: true, ts: '1' }),
      update: jest.fn().mockResolvedValue({ ok: true }),
    },
  };
  const cards = new ResultCards();
  const publish = (output: any) => cards.publish(client as any, 'C', 'T', cfg as any, { output });
  const last = { view: 'findings', summary: '<@U> @here', findings: ['Review'] };
  await Promise.all([
    publish({ view: 'progress', text: 'Testing', completed: 1, total: 2 }),
    publish(last),
    publish(last),
  ]);
  expect(client.chat.postMessage).toHaveBeenCalledTimes(1);
  expect(client.chat.update).toHaveBeenCalledTimes(1);
  expect(client.chat.update.mock.calls[0][0].text).not.toContain('@');
});
