import { SlackSocketRunner } from '../../src/slack/socket-runner';
import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import { SqliteTaskStore } from '../../src/agent-protocol/task-store';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const cfg: any = {
  version: '1.0',
  workspace: { enabled: false },
  task_live_updates: false,
  checks: {
    lookup: { type: 'script', content: 'return { fact: "known" }' },
    ask: {
      type: 'human-input',
      depends_on: ['lookup'],
      prompt: 'Scope',
      interaction: {
        enabled: true,
        questions: [
          { id: 'choice', type: 'single_choice', label: 'Approach', options: ['Config', 'Core'] },
          { id: 'reason', type: 'text', label: 'Reason' },
        ],
      },
    },
    finish: {
      type: 'script',
      depends_on: ['lookup', 'ask'],
      content: 'return { text: outputs.lookup.fact + " " + outputs.ask.answers.reason }',
    },
  },
};
test.each(['socket', 'http'])(
  '%s click, restart, plain reply, confirmation and replay use one task',
  async transport => {
    const dir = mkdtempSync(join(tmpdir(), 'visor-socket-'));
    const store = new SqliteTaskStore(join(dir, 'tasks.db'));
    const posts: any[] = [];
    const client = {
      chat: {
        postMessage: jest.fn(async (m: any) => {
          posts.push(m);
          return { ts: '9000.1', ok: true };
        }),
        update: jest.fn(async (m: any) => {
          posts.push(m);
          return { ok: true };
        }),
      },
      reactions: {
        add: jest.fn(async () => ({ ok: true })),
        remove: jest.fn(async () => ({ ok: true })),
      },
      getUserInfo: async () => ({ ok: true, user: { name: 'tester' } }),
      openModal: jest.fn(),
    };
    const runner = () => {
      const r: any = new SlackSocketRunner(new StateMachineExecutionEngine(), cfg, {
        appToken: 'test',
        httpSigningSecret: transport === 'http' ? 'fixture' : undefined,
        mentions: 'all',
      });
      r.setTaskStore(store);
      r.client = client;
      r.getSlackAdapter = () => undefined;
      r.send = jest.fn();
      return r;
    };
    let r = runner();
    const send = async (payload: any, kind = 'interactive') => {
      if (transport === 'socket')
        return r.handleMessage(JSON.stringify({ type: kind, envelope_id: '123', payload }));
      const raw =
        kind === 'interactive'
          ? new URLSearchParams({ payload: JSON.stringify(payload) }).toString()
          : JSON.stringify({ ...payload, type: 'event_callback' });
      const ts = String(Math.floor(Date.now() / 1000)),
        signature =
          'v0=' +
          require('crypto')
            .createHmac('sha256', 'fixture')
            .update('v0:' + ts + ':' + raw)
            .digest('hex');
      const headers = { 'x-slack-signature': signature, 'x-slack-request-timestamp': ts };
      const calls: number[] = [];
      await r.handleSignedRequest(headers, raw + ' ', (status: number) => calls.push(status));
      await r.handleSignedRequest(headers, raw, (status: number) => calls.push(status));
      expect(calls).toEqual([401, 200]);
    };
    const action = (label: string) => {
      const buttons = posts
        .at(-1)
        .blocks.flatMap((b: any) => (b.accessory ? [b.accessory] : b.elements || []));
      const button = buttons.find(
        (b: any) => b.text?.text === label || b.accessibility_label === label
      );
      expect(button).toBeDefined();
      return {
        type: 'block_actions',
        team: { id: 'T' },
        user: { id: 'U' },
        channel: { id: 'C' },
        container: { message_ts: '9000.1' },
        actions: [button],
        trigger_id: 'test',
      };
    };
    try {
      await store.initialize();
      await send(
        {
          team_id: 'T',
          event: { type: 'app_mention', channel: 'C', ts: '8000.1', user: 'U', text: 'Start' },
        },
        'events_api'
      );
      const task = store.listTasks({}).tasks[0];
      expect(task.status.state).toBe('input_required');
      expect(posts.at(-1).blocks).toBeDefined();
      expect(client.reactions.add).not.toHaveBeenCalledWith(
        expect.objectContaining({ name: 'thumbsup' })
      );
      const choice = action('A. Config');
      await send({ ...choice, user: { id: 'X' } });
      expect(client.chat.update).not.toHaveBeenCalled();
      await send(choice);
      expect(posts.at(-1).text).toContain('Config');
      await store.shutdown();
      await store.initialize();
      r = runner();
      await send(action('Answer in form'));
      expect(client.openModal).toHaveBeenCalledTimes(1);
      await send(
        {
          team_id: 'T',
          event: {
            type: 'message',
            ts: '9001.1',
            channel: 'C',
            thread_ts: '8000.1',
            user: 'U',
            text: 'customer impact',
          },
        },
        'events_api'
      );
      const confirm = action('Confirm answers');
      await send(confirm);
      await send(confirm);
      expect(store.getTask(task.id)?.status.state).toBe('completed');
      expect(store.listTasks({}).tasks).toHaveLength(1);
      expect(store.getTask(task.id)?.status.message?.parts[0]).toEqual({
        text: 'known customer impact',
      });
    } finally {
      await store.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000
);

test('Slack turns progress into the AI question and resumes the same task on a natural reply', async () => {
  const { AICheckProvider } = await import('../../src/providers/ai-check-provider');
  const { SlackTaskLiveUpdateSink } = await import(
    '../../src/agent-protocol/task-live-update-slack'
  );
  const dir = mkdtempSync(join(tmpdir(), 'visor-slack-ai-'));
  const store = new SqliteTaskStore(join(dir, 'tasks.db'));
  const config: any = {
    version: '1.0',
    workspace: { enabled: false },
    task_live_updates: true,
    checks: {
      ask: {
        type: 'ai',
        prompt: 'Ask about scope',
        interaction: { enabled: true, replies: 'conversational' },
      },
    },
  };
  const chat = {
    postMessage: jest.fn(async (_m: any) => ({ ok: true, ts: '9000.1' })),
    update: jest.fn(async (_m: any) => ({ ok: true })),
  };
  const ai = jest
    .spyOn(AICheckProvider.prototype, 'execute')
    .mockResolvedValueOnce({
      issues: [],
      output: {
        text: 'Already inspected.',
        interaction: {
          title: 'Where?',
          questions: [
            { type: 'single_choice', id: 'scope', label: 'Who?', options: ['Admins', 'All'] },
          ],
        },
      },
    })
    .mockResolvedValueOnce({ issues: [], output: { text: 'Draft updated.' } });
  jest.spyOn(SlackTaskLiveUpdateSink.prototype, 'start').mockImplementation(async function (
    this: InstanceType<typeof SlackTaskLiveUpdateSink>
  ) {
    return this.update('Reading the project');
  });
  const create = () => {
    const r: any = new SlackSocketRunner(new StateMachineExecutionEngine(), config, {
      appToken: 'test',
      mentions: 'all',
    });
    r.setTaskStore(store);
    r.client = {
      chat,
      reactions: { add: async () => ({ ok: true }), remove: async () => ({ ok: true }) },
      getUserInfo: async () => ({ ok: true, user: { name: 'test' } }),
    };
    r.getSlackAdapter = () => undefined;
    r.send = jest.fn();
    return r;
  };
  const send = (r: any, event: any) =>
    r.handleMessage(
      JSON.stringify({
        type: 'events_api',
        envelope_id: event.ts,
        payload: { team_id: 'T', event: { channel: 'C', user: 'U', ...event } },
      })
    );
  try {
    await store.initialize();
    await send(create(), { type: 'app_mention', ts: '8000.1', text: 'Refine' });
    const t = store.listTasks({}).tasks[0];
    expect(t.status.state).toBe('input_required');
    expect(chat.postMessage).toHaveBeenCalledTimes(1);
    expect(chat.update.mock.calls.at(-1)![0]).toMatchObject({
      ts: '9000.1',
      text: expect.stringContaining(t.id),
    });
    expect(chat.update.mock.calls.at(-1)![0].blocks[0].type).toBe('header');
    await store.shutdown();
    await store.initialize();
    const reply = 'Admins to start with. Leave existing groups alone.';
    await send(create(), {
      type: 'message',
      thread_ts: '8000.1',
      ts: String(Date.now() / 1000 + 1),
      text: reply,
    });
    expect(ai).toHaveBeenCalledTimes(2);
    expect(ai.mock.calls[1][1].prompt).toContain(reply);
    expect(ai.mock.calls[1][1].prompt).toContain('Already inspected.');
    expect(store.getTask(t.id)?.status.state).toBe('completed');
    expect(store.listTasks({}).tasks).toHaveLength(1);
  } finally {
    jest.restoreAllMocks();
    await store.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
