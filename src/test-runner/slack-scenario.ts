import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { SqliteTaskStore } from '../agent-protocol/task-store';
import { SlackSocketRunner } from '../slack/socket-runner';
import { StateMachineExecutionEngine } from '../state-machine-execution-engine';
import type { VisorConfig } from '../types/config';
import { RecordingSlack } from './recorders/slack-recorder';

interface Turn {
  mention?: string;
  reply?: string;
  click?: string;
  restart?: boolean;
  submit?: Record<string, string | string[]>;
  expect: {
    state?: string;
    text?: string;
    buttons?: string[];
    added?: string[];
    removed?: string[];
    result?: string;
    fields?: string[];
  };
}

// Exercise the real receiver, engine and checkpoint store. Replace the Slack transport only.
export async function runSlackScenario(cfg: VisorConfig, turns: Turn[]) {
  if (!turns[0]?.mention || turns.slice(1).some(t => t.mention))
    throw Error('Start with exactly one mention');
  const directory = mkdtempSync(join(tmpdir(), 'visor-slack-'));
  const store = new SqliteTaskStore(join(directory, 'tasks.db'));
  const recorder = new RecordingSlack();
  const team = { id: 'T_TEST' },
    user = { id: 'U_TEST' },
    channel = { id: 'C_TEST' };
  const root = '8000.1';
  const create = () => {
    const runner = new SlackSocketRunner(new StateMachineExecutionEngine(), structuredClone(cfg), {
      appToken: 'fixture',
      mentions: 'all',
    });
    runner.setTaskStore(store);
    // No connection, token lookup, user directory or external thread fetch.
    Object.assign(runner, { client: recorder, getSlackAdapter: () => undefined });
    return runner;
  };
  try {
    await store.initialize();
    let runner = create();
    let card: any, form: any;
    let taskId: string | undefined;
    for (const [index, turn] of turns.entries()) {
      const fail = (s: string): never => {
        throw Error('Slack turn ' + (index + 1) + ': ' + s);
      };
      const start = recorder.calls.length;
      if (turn.restart) {
        await store.shutdown();
        await store.initialize();
        runner = create();
      } else {
        let payload: unknown;
        const message = turn.mention || turn.reply;
        if (message) {
          payload = {
            team_id: team.id,
            event: {
              channel: channel.id,
              user: user.id,
              text: message,
              ...(turn.mention
                ? { type: 'app_mention', ts: root }
                : { type: 'message', ts: String(8000 + index) + '.1', thread_ts: root }),
            },
          };
        } else if (turn.click) {
          const button = buttons(card).find(
            (b: any) => b.text?.text === turn.click || b.accessibility_label === turn.click
          );
          if (!button) fail('Button not found: ' + turn.click);
          payload = {
            type: 'block_actions',
            team,
            user,
            channel,
            container: { message_ts: card.ts },
            actions: [button],
            trigger_id: 'test',
          };
        } else if (turn.submit) {
          if (!form) fail('Open a modal before submitting answers');
          const values: Record<string, unknown> = {};
          for (const [id, text] of Object.entries(turn.submit)) {
            const field = form.blocks.find((b: any) => b.block_id === id)?.element;
            if (!field) fail('Unknown field ' + id);
            if ((field.type === 'checkboxes') !== Array.isArray(text))
              fail('Wrong answer type for ' + id);
            const option = (label: string) =>
              field.options?.find((o: any) => o.text.text === label) ??
              fail('Unknown choice for ' + id);
            const answer = Array.isArray(text)
              ? { selected_options: text.map(option) }
              : field.options
                ? { selected_option: option(text) }
                : { value: text };
            values[id] = { [field.action_id]: answer };
          }
          payload = { type: 'view_submission', team, user, view: { ...form, state: { values } } };
          form = undefined;
        } else fail('Missing Slack action');
        await runner['handleMessage'](
          JSON.stringify({
            type: message ? 'events_api' : 'interactive',
            envelope_id: String(index),
            payload,
          })
        );
      }
      const calls = recorder.calls.slice(start);
      for (const c of calls) {
        if (c.op === 'chat.postMessage' || c.op === 'chat.update')
          card = { ts: '1000.1', ...c.args };
        if (c.op === 'views.open') form = c.args.view;
      }
      const tasks = store.listTasks({}).tasks;
      if (tasks.length !== 1) fail('Expected one task, got ' + tasks.length);
      taskId ??= tasks[0].id;
      if (tasks[0].id !== taskId) fail('Continuation created a different task');
      const status = tasks[0].status;
      const e = turn.expect;
      if (e.state && status.state !== e.state)
        fail('Expected ' + e.state + ', got ' + status.state);
      if (e.text && !card?.text?.includes(e.text)) fail('Card text missing ' + e.text);
      if (e.result && !status.message?.parts.some(p => 'text' in p && p.text?.includes(e.result!)))
        fail('Task result missing ' + e.result);
      const exact = (key: string, want: string[] | undefined, got: string[]) => {
        if (want && JSON.stringify(want) !== JSON.stringify(got))
          fail('Expected ' + key + ' ' + JSON.stringify(want) + ', got ' + JSON.stringify(got));
      };
      for (const label of e.buttons || [])
        if (
          !buttons(card).some((b: any) => b.text?.text === label || b.accessibility_label === label)
        )
          fail('Missing button ' + label);
      exact('fields', e.fields, form?.blocks.map((b: any) => b.block_id) ?? []);
      for (const [op, want] of [
        ['add', e.added],
        ['remove', e.removed],
      ] as const) {
        const reactions = calls.filter(
          c => c.op === 'reactions.' + op && c.args.timestamp === root
        );
        if (reactions.some(c => c.args.channel !== channel.id)) fail('Wrong reaction channel');
        exact(
          op,
          want,
          reactions.map(c => String(c.args.name))
        );
      }
    }
  } finally {
    try {
      await store.shutdown();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
function buttons(card: any) {
  return (card?.blocks || [])
    .flatMap((b: any) => (b.accessory ? [b.accessory] : b.elements || []))
    .filter((e: any) => e.type === 'button');
}
