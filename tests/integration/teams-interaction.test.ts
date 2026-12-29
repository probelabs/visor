import { TeamsWebhookRunner } from '../../src/teams/webhook-runner';
import { TeamsAdapter } from '../../src/teams/adapter';
import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import { SqliteTaskStore } from '../../src/agent-protocol/task-store';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

test.each(['card', 'plain', 'expiry', 'stop', 'revoked', 'fallback'])(
  'authenticated Teams activity: %s',
  async mode => {
    const root = mkdtempSync(join(tmpdir(), 'teams-'));
    const tasks = new SqliteTaskStore(join(root, 'tasks.db'));
    await tasks.initialize();
    const cfg: any = {
      version: '1.0',
      workspace: { enabled: false },
      task_live_updates: false,
      checks: {
        ask: {
          type: 'human-input',
          prompt: 'Where?',
          interaction: {
            enabled: true,
            questions: [
              {
                id: 'location',
                label: 'Location',
                type: 'single_choice',
                options: ['North', 'South'],
              },
              { id: 'reason', type: 'text', label: 'Reason' },
            ],
          },
        },
        finish: {
          type: 'script',
          depends_on: ['ask'],
          content: 'return {text:outputs.ask.answers.location+" "+outputs.ask.answers.reason}',
        },
      },
    };
    const posted: any[] = [];
    const make = (user = 'person') => {
      const r: any = new TeamsWebhookRunner(new StateMachineExecutionEngine(), cfg, {
        appId: 'bot',
        appPassword: 'fake',
        userAllowlist: [user],
      });
      r.setTaskStore(tasks);
      r.client.getAdapter().continueConversationAsync = async (
        _app: any,
        _ref: any,
        callback: any
      ) =>
        callback({
          sendActivity: async (a: any) => {
            posted.push(a);
            return { id: 'message1' };
          },
          updateActivity: async (a: any) => {
            if (mode === 'fallback') throw Error('unavailable');
            posted.push(a);
          },
        });
      return r;
    };
    let r = make(),
      i = 0;
    const send = async (text: string, value?: any, user = 'person', tenantId = 'tenant') => {
      const msg = TeamsAdapter.parseActivity({
        type: 'message',
        id: String(++i),
        text,
        value,
        from: { id: user },
        recipient: { id: 'bot' },
        conversation: { id: 'dm', tenantId, conversationType: 'personal' },
        serviceUrl: 'https://example.invalid/',
        channelId: 'msteams',
      } as any);
      expect(msg).toBeTruthy();
      await r.handleMessage(msg);
    };
    const latest = () => posted.at(-1).attachments?.[0]?.content;
    try {
      await send('Choose a region');
      const task = tasks.listTasks({}).tasks[0];
      expect(task.status.state).toBe('input_required');
      const button = latest().actions[0].data;
      const submission = { ...button, q_location: '0', q_reason: 'Near team' };
      const n = posted.length;
      await send('', submission, 'wrong');
      await send('', submission, 'person', 'other');
      await send('', { ...submission, q_location: '9' });
      expect(posted).toHaveLength(n);
      if (mode === 'plain' || mode === 'fallback') await send('A because Near team');
      else await send('', submission);
      const review = latest();
      const confirm = mode === 'fallback' ? undefined : review.actions[0].data;
      r = make(mode === 'revoked' ? 'someone_else' : 'person');
      const count = posted.length;
      await send('', submission);
      expect(posted.length).toBe(count);
      if (mode === 'stop') await send('stop');
      else if (mode === 'expiry') {
        (tasks.getDatabase() as any).exec('UPDATE interaction_requests SET expires=0');
        await r.hostForDecisions().maintain();
      } else if (mode === 'plain' || mode === 'fallback')
        await send(posted.at(-1).text.match(/confirm [\w-]+/)[0]);
      else {
        await send('', confirm);
        await send('', confirm);
      }
      expect(tasks.getTask(task.id)?.status.state).toBe(
        mode === 'expiry' || mode === 'stop'
          ? 'canceled'
          : mode === 'revoked'
            ? 'input_required'
            : 'completed'
      );
      expect(tasks.listTasks({}).tasks).toHaveLength(1);
    } finally {
      await tasks.shutdown();
      rmSync(root, { recursive: true, force: true });
    }
  },
  30000
);
