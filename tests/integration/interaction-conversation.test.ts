import Database from 'better-sqlite3';
import { SlackTaskLiveUpdateSink } from '../../src/agent-protocol/task-live-update-slack';
import { InteractionRun } from '../../src/interactions/run';
import { SlackInteractions } from '../../src/slack/interactions';
import { logger } from '../../src/logger';
import { card, modal } from '../../src/slack/interaction-blocks';
import { ConfigManager } from '../../src/config';

const owner = { team: 'T', channel: 'C', thread: '100.1', user: 'U' };
const option = (id: string, options: string[]) => ({
  id,
  label: 'Which ' + id + '?',
  type: 'single_choice',
  options,
});
const questions = [
  option('update', ['Full replace lists', 'Add/remove diff lists']),
  option('access', ['Needs user_groups write', 'Admin users write only']),
  option('sso', [
    'Refuse changes, accept unchanged',
    'Refuse any group field',
    'Ignore the group field',
  ]),
  option('developer', ['Same as GlobalRoleIDs', 'Refuse any rows']),
  option('tasks', ['Re-cut into 6 sub-tasks', 'Keep both existing tasks, add missing']),
  { id: 'reason', type: 'text', label: 'Reason', required: false },
];
const settings = { enabled: true, replies: 'conversational' } as const;
const dbs: Database.Database[] = [];
afterEach(() => {
  jest.restoreAllMocks();
  for (const db of dbs.splice(0)) db.close();
});
async function fixture(fields: unknown[] = questions, progress?: string, reject = false) {
  const db = new Database(':memory:');
  dbs.push(db);
  const tasks = {
    getDatabase: () => db,
    updateTaskState: jest.fn(),
    getTask: () => ({ status: { state: 'completed' } }),
  };
  const chat = {
    postMessage: jest.fn(async (_m: any) => ({ ok: true, ts: '123.1' })),
    update: jest.fn(async (_m: any) => ({ ok: !reject })),
  };
  const resume = jest.fn(async (_p: any) => {});
  const host = new SlackInteractions(
    tasks as any,
    { chat } as any,
    () => true,
    resume,
    () => 'cfg'
  );
  const run = new InteractionRun();
  jest.spyOn(run, 'completed').mockReturnValue({});
  run.pause(
    'chat',
    settings,
    { title: 'Choose an approach', questions: fields, evidence: 'Supporting details' },
    'Prefer full replacement. ' + 'context '.repeat(700) + 'end notes'
  );
  jest.spyOn(logger, 'getCurrentTaskId').mockReturnValue('task-ref');
  await host.open(run, owner, 'Initial question', 'cfg', undefined, progress);
  const current = () => host.store.find(owner)!;
  const click = async (id: string, p = current()) =>
    host.interactive(
      {
        type: 'block_actions',
        team: { id: 'T' },
        user: { id: 'U' },
        channel: { id: 'C' },
        container: { message_ts: p.message },
        actions: [{ action_id: 'visor:' + p.id + ':' + p.rev + ':' + id }],
      },
      jest.fn()
    );
  return { host, chat, current, resume, click };
}
test('progress turns into a single card, late ticks cannot overwrite, all six fields remain distinct', async () => {
  const chat = { postMessage: jest.fn(async () => ({ ok: true, ts: '120.1' })), update: jest.fn() };
  const sink = new SlackTaskLiveUpdateSink({ chat } as any, 'C', '100.1');
  const pending = sink.update('Working');
  const ts = await sink.takeProgressMessage();
  await pending;
  expect(ts).toBe('120.1');
  const f = await fixture(questions, ts);
  await sink.update('Waiting for your response in this thread.');
  expect(chat.update).not.toHaveBeenCalled();
  await f.host.message(owner, 'This was sent before the question', '120.2');
  expect(f.resume).not.toHaveBeenCalled();
  expect(f.chat.postMessage).not.toHaveBeenCalled();
  expect(f.chat.update).toHaveBeenCalledTimes(1);
  const first = f.chat.update.mock.calls[0][0];
  expect(first.ts).toBe(ts);
  expect(first.blocks.filter((b: any) => b.accessory)).toHaveLength(11);
  expect(first.blocks.filter((b: any) => b.type === 'divider')).toHaveLength(5);
  expect(
    first.blocks.find((b: any) => b.text?.text === 'B. Refuse any group field').accessory.action_id
  ).toContain('pick:sso:1');
  expect(first.text).toContain('Prefer full replacement.');
  expect(first.text).toContain('task_id: task-ref');
  expect(JSON.stringify(first)).not.toContain('end notes');
  await f.click('details');
  const opened = f.chat.update.mock.calls.at(-1)![0];
  expect(opened.ts).toBe(ts);
  expect(JSON.stringify(opened.blocks)).toContain('end notes');
  expect(JSON.stringify(opened.blocks)).toContain('Supporting details');
  expect(opened.blocks.filter((b: any) => b.type === 'section').every((b: any) => b.expand)).toBe(
    true
  );
  await f.click('details');
  expect(JSON.stringify(card(f.current()))).not.toContain('end notes');
});
test('a rejected update posts one usable replacement', async () => {
  const f = await fixture(questions, '120.1', true);
  expect(f.chat.postMessage).toHaveBeenCalledTimes(1);
  expect(f.current().message).toBe('123.1');
});
test('partial click and free reply survive together and only the owner resumes once', async () => {
  const f = await fixture();
  const stale = f.current();
  await f.click('pick:access:1');
  await f.click('pick:update:0', stale);
  const words = 'Keep both, but why change anything for SSO?';
  await f.host.message({ ...owner, user: 'other' }, words, '129.1');
  expect(f.resume).not.toHaveBeenCalled();
  await Promise.all([f.host.message(owner, words, '130.1'), f.host.message(owner, words, '130.1')]);
  expect(f.resume).toHaveBeenCalledTimes(1);
  const row = f.resume.mock.calls[0][0];
  expect(row.decision.answers).toEqual({ access: 'Admin users write only' });
  expect(row.decision.replyText).toBe(words);
  expect(row.original).toBe('Initial question');
  expect(f.current()).toBeUndefined();
  for (const [m] of f.chat.update.mock.calls.slice(-2)) {
    expect(m.blocks.some((b: any) => b.accessory)).toBe(false);
    expect(m.text).toContain('task_id: task-ref');
  }
});
test.each(['button', 'modal', 'text'])(
  'one %s response resumes without redundant confirmation',
  async path => {
    const f = await fixture([questions[0]]);
    const p = f.current();
    const ack = jest.fn();
    if (path === 'button') await f.click('pick:update:0');
    if (path === 'text') await f.host.message(owner, 'Replace the entire list please', '130.1');
    if (path === 'modal') {
      expect(modal(p).submit.text).toBe('Send answers');
      await f.host.interactive(
        {
          type: 'view_submission',
          team: { id: 'T' },
          user: { id: 'U' },
          view: {
            callback_id: 'visor:questions',
            private_metadata: p.id + ':' + p.rev,
            state: { values: { update: { value: { selected_option: { value: '0' } } } } },
          },
        },
        ack
      );
      expect(ack).toHaveBeenCalledWith({ response_action: 'clear' });
    }
    expect(f.resume).toHaveBeenCalledTimes(1);
    const d = f.resume.mock.calls[0][0].decision;
    if (path === 'text') expect(d.replyText).toBe('Replace the entire list please');
    else expect(d.answers.update).toBe('Full replace lists');
  }
);
test('confirmation displays the full draft and preserves review even on an AI step', async () => {
  const f = await fixture([{ type: 'confirmation', id: 'confirm', label: 'Approve?' }]);
  expect(JSON.stringify(card(f.current()))).toContain('end notes');
  await f.host.message(owner, 'Sure, publish everything', '130.1');
  await f.click('pick:confirm:0');
  expect(f.resume).not.toHaveBeenCalled();
  await f.click('continue');
  expect(f.resume).toHaveBeenCalledTimes(1);
});
test('maximum question set fits Slack without dropping choices', async () => {
  const f = await fixture(
    Array.from({ length: 8 }, (_, i) =>
      option(
        'q' + i,
        Array.from({ length: 10 }, (_, j) => 'Answer ' + i + '-' + j)
      )
    )
  );
  const p = f.current();
  p.decision.detail = true;
  p.context = 'x'.repeat(29000);
  const c = card(p);
  expect(c.blocks.length).toBeLessThanOrEqual(50);
  expect(JSON.stringify(c.blocks)).toContain('Answer 7-9');
});
test('fixed human input rejects conversational mode', () => {
  expect(() =>
    new ConfigManager().validateConfig({
      version: '1.0',
      checks: { ask: { type: 'human-input', prompt: 'Choose', interaction: settings } },
    })
  ).toThrow(/Conversational replies/);
});

test('expanded notes preserve lists, paragraphs and emphasis with no executable Slack markup', async () => {
  const f = await fixture([option('scope', ['Confirm', 'Correct or add', 'Stop'])]);
  const p = f.current();
  p.context = [
    '## Summary',
    'Some **bold** and `code`.',
    '',
    ...Array.from({ length: 8 }, (_, n) => '- Item ' + n + ' ' + 'word '.repeat(90)),
    '',
    'To confirm:',
    'Scope: team',
    'Branch: test',
    '',
    '1. First',
    '2. Next',
    '<!channel> <@U12345> [external](https://example.invalid)',
  ].join('\n');
  p.decision.detail = true;
  p.decision.form.evidence = '- **Proof**\n- Second';
  const blocks = card(p).blocks as any[];
  const elements = blocks.filter(b => b.type === 'rich_text').flatMap(b => b.elements);
  const lists = elements.filter(e => e.type === 'rich_text_list');
  expect(lists.filter(e => e.style === 'bullet').flatMap(e => e.elements)).toHaveLength(10);
  expect(lists.find(e => e.style === 'ordered').elements).toHaveLength(2);
  const json = JSON.stringify(elements);
  expect(json).toContain('"bold":true');
  expect(json).toContain('"code":true');
  expect(json).not.toMatch(/"type":"(link|user|broadcast|channel|usergroup)"/);
  expect(JSON.stringify(blocks)).toContain('Cancel task');
});
