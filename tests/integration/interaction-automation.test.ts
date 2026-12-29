import { Scheduler } from '../../src/scheduler/scheduler';
import { SlackInteractions } from '../../src/slack/interactions';
import { SqliteTaskStore } from '../../src/agent-protocol/task-store';
import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import { interactionHash } from '../../src/interactions/run';
import { confirmText } from '../../src/slack/interaction-blocks';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

test.each([
  'continue',
  'guarded',
  'skipped',
  'contract',
  'removed',
  'disabled',
  'cancel',
  'expired',
  'missing',
  'changed',
  'crash',
  'committed',
  'lost',
  'reloaded',
] as const)(
  'scheduled input %s',
  async mode => {
    const dir = mkdtempSync(join(tmpdir(), 'scheduled-'));
    const db = new SqliteTaskStore(join(dir, 'tasks.db'));
    await db.initialize();
    const user = 'U1234567';
    const job = { workflow: 'ask', ask_slack_user: user, enabled: true, schedule: '0 1 * * *' };
    const cfg: any = {
      version: '1.0',
      workspace: { enabled: false },
      scheduler: { cron: { demo: job } },
      checks: {
        ask: {
          type: 'human-input',
          prompt: 'Choose scope',
          interaction: {
            enabled: true,
            questions: [{ label: 'Scope', id: 'scope', type: 'text' }],
          },
        },
      },
    };
    if (mode === 'guarded' || mode === 'contract' || mode === 'skipped') {
      cfg.checks.trigger = {
        type: 'http_input',
        endpoint: '/scheduler/trigger',
        on: ['schedule'],
        criticality: 'internal',
        ...(mode === 'contract'
          ? { guarantee: "output?.data?.event?.type === 'schedule_triggered'" }
          : {}),
      };
      cfg.checks.ask.depends_on = ['trigger'];
      cfg.checks.ask.if =
        "outputs.trigger?.data?.event?.schedule_id === '__static_cron__:demo' && outputs.trigger.data.event.timestamp > 0";
    }
    const client: any = {
      workspaceId: 'TT',
      getUserInfo: jest.fn(async () => ({
        ok: true,
        user: { id: user, team_id: 'TT', deleted: mode === 'missing' },
      })),
      openDM: async () => ({ ok: true, channel: 'D123' }),
      chat: {
        postMessage: jest.fn(async () => ({ ok: true, ts: '101.1' })),
        update: jest.fn(async () => ({ ok: true })),
      },
    };
    const make = () => {
      const scheduler = new Scheduler(cfg, { storagePath: join(dir, 'jobs.json') });
      scheduler.setTaskStore(db);
      scheduler.setEngine(new StateMachineExecutionEngine());
      const host = new SlackInteractions(
        db,
        client,
        c => c === 'D123',
        p => scheduler.resumeInteraction(p),
        () => interactionHash(cfg)
      );
      scheduler.setInteractionDelivery(host);
      return { host, scheduler };
    };
    const owner = { team: 'TT', channel: 'D123', thread: '101.1', user };
    try {
      let { host, scheduler } = make();
      const tick = () => (scheduler as any).doExecuteStaticCronJob('demo', job);
      await tick();
      if (mode === 'missing') {
        expect(client.chat.postMessage).not.toHaveBeenCalled();
        expect(db.listTasks({}).tasks[0].status.state).toBe('failed');
        return;
      }
      expect(host.store.find(owner)).toBeDefined();
      await tick();
      expect(db.listTasks({}).tasks).toHaveLength(1);
      const task = host.store.find(owner)!.taskId;
      expect(db.getTask(task)?.status.state).toBe('input_required');
      expect(await host.message({ ...owner, user: 'U1111111' }, 'scope', '102.1')).toBe(false);
      if (mode === 'expired') {
        (db.getDatabase() as any).exec('UPDATE interaction_requests SET expires=0');
        await host.maintain();
      } else if (mode === 'cancel') await host.message(owner, 'stop', '102.1');
      else {
        await host.message(owner, 'Project', '102.1');
        ({ host, scheduler } = make());
        if (mode === 'removed') delete cfg.scheduler.cron.demo;
        if (mode === 'disabled') job.enabled = false;
        if (mode === 'reloaded')
          scheduler.updateDecisionConfig({ ...cfg, scheduler: { cron: {} } });
        if (mode === 'changed') job.schedule = '1 2 * * *';
        if (mode === 'skipped') {
          // Simulate an old trigger that no longer passes the resume guard.
          (db.getDatabase() as any).exec(
            "UPDATE interaction_requests SET payload=json_set(payload,'$.automation.triggeredAt',0)"
          );
        }
        const current = host.store.find(owner)!;
        if (mode === 'crash' || mode === 'lost' || mode === 'committed') {
          if (mode === 'lost')
            (db.getDatabase() as any).exec(
              "UPDATE interaction_requests SET message='',payload=json_set(payload,'$.openedAt',1)"
            );
          else {
            expect(host.store.change(current, 'submit')).toBe(true);
            if (mode === 'crash') {
              expect(host.store.claim(current.id)).toBeDefined();
              (db.getDatabase() as any).exec(
                "UPDATE interaction_requests SET payload=json_set(payload,'$.claimedAt',1)"
              );
            }
          }
          ({ host, scheduler } = make());
          await host.maintain();
        } else await host.message(owner, confirmText(current), '103.1');
        await host.process(current.id);
      }
      expect(db.getTask(task)?.status.state).toBe(
        ['continue', 'committed', 'guarded', 'contract'].includes(mode)
          ? 'completed'
          : mode === 'cancel' || mode === 'expired'
            ? 'canceled'
            : 'failed'
      );
      if (mode === 'guarded' || mode === 'contract') {
        const response = db.getTask(task)?.status.message;
        expect(JSON.stringify(response)).toContain('Project');
      }
      expect(host.store.find(owner)).toBeUndefined();
      expect(db.listTasks({}).tasks).toHaveLength(1);
    } finally {
      await db.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000
);
