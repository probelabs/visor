import { Scheduler } from '../../src/scheduler/scheduler';
import { ScheduleStore } from '../../src/scheduler/schedule-store';
import { handleScheduleAction, type ScheduleToolContext } from '../../src/scheduler/schedule-tool';
import { SlackInteractions } from '../../src/slack/interactions';
import { SqliteTaskStore } from '../../src/agent-protocol/task-store';
import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import { interactionHash } from '../../src/interactions/run';
import { confirmText } from '../../src/slack/interaction-blocks';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

const user = 'U1234567';
const owner = { team: 'TEST', channel: 'D123456', thread: '101.1', user };
const context: ScheduleToolContext = {
  contextType: 'slack:' + user,
  userId: user,
  channelId: owner.channel,
  allowedScheduleType: 'personal',
};
const create = {
  action: 'create',
  ask_me: true,
  reminder_text: 'Ask me for scope before drafting',
  run_at: new Date(Date.now() + 60000).toISOString(),
} as const;
test.each([
  'once',
  'recurring',
  'test',
  'edit',
  'cancel',
  'stop',
  'expiry',
  'wrongDm',
  'named',
  'permissions',
  'plain',
  'paused',
] as const)('private scheduled question %s', async mode => {
  const dir = mkdtempSync(join(tmpdir(), 'private-schedule-'));
  const db = new SqliteTaskStore(join(dir, 'tasks.db'));
  await db.initialize();
  const cfg: any = {
    version: '1.0',
    workspace: { enabled: false },
    checks: {
      ask: {
        type: 'human-input',
        prompt: 'Which team?',
        interaction: { enabled: true, questions: [{ label: 'Team', id: 'team', type: 'text' }] },
      },
    },
  };
  const client: any = {
    workspaceId: owner.team,
    getUserInfo: async () => ({ ok: true, user: { id: user, team_id: owner.team } }),
    openDM: async () => ({ ok: true, channel: mode === 'wrongDm' ? 'D999' : owner.channel }),
    chat: {
      postMessage: jest.fn(async () => ({ ok: true, ts: owner.thread })),
      update: jest.fn(async () => ({ ok: true })),
    },
  };
  function start() {
    const scheduler = new Scheduler(cfg, {
      storagePath: join(dir, 'legacy.json'),
      storage: { driver: 'sqlite', connection: { filename: join(dir, 'jobs.db') } },
    });
    scheduler.setTaskStore(db);
    scheduler.setEngine(new StateMachineExecutionEngine());
    const host = new SlackInteractions(
      db,
      client,
      () => true,
      p => scheduler.resumeInteraction(p),
      () => interactionHash(cfg)
    );
    scheduler.setInteractionDelivery(host);
    return { host, scheduler };
  }
  let { scheduler, host } = start();
  const store = scheduler.getStore();
  try {
    if (mode === 'permissions') {
      for (const changed of [
        { channelId: 'C123' },
        { contextType: 'cli' },
        { executionSource: 'scheduler' as const },
        { permissions: { allowPersonal: false } },
      ]) {
        expect((await handleScheduleAction(create, { ...context, ...changed })).success).toBe(
          false
        );
      }
      expect((await handleScheduleAction({ ...create, target_id: 'D999' }, context)).success).toBe(
        false
      );
      return;
    }
    const out = await handleScheduleAction(
      {
        ...create,
        ...(mode === 'recurring' ? { cron: '0 9 * * 1', run_at: undefined } : {}),
        ...(mode === 'named' ? { workflow: 'ask' } : {}),
        ...(mode === 'plain'
          ? { ask_me: undefined, target_id: owner.channel, target_type: 'dm' as const }
          : {}),
      },
      context
    );
    expect(out.success).toBe(true);
    const job = out.schedule!;
    const get = async () =>
      JSON.parse(
        (await handleScheduleAction({ action: 'get', schedule_id: job.id }, context)).message
      );
    if (mode === 'plain') {
      expect((await get()).ask_me).toBe(false);
      expect(
        (
          await handleScheduleAction(
            {
              action: 'update',
              schedule_id: job.id,
              ask_me: true,
              reminder_text: 'Ask for feedback.',
            },
            context
          )
        ).success
      ).toBe(true);
      expect((await get()).ask_me).toBe(true);
      return;
    }
    expect((await get()).ask_me).toBe(true);
    const tick = () => (scheduler as any).executeSchedule(job);
    if (mode === 'test') expect((await scheduler.testSchedule(job.id)).success).toBe(true);
    else await Promise.all([tick(), tick()]);
    if (mode === 'wrongDm') {
      expect(client.chat.postMessage).not.toHaveBeenCalled();
      expect(db.listTasks({}).tasks).toHaveLength(0);
      return;
    }
    const p = host.store.find(owner)!;
    expect(p).toBeDefined();
    expect(client.chat.postMessage).toHaveBeenCalledTimes(1);
    await tick();
    expect(db.listTasks({}).tasks).toHaveLength(1);
    expect((await store.getAsync(job.id))?.runCount).toBe(0);
    expect(await host.message({ ...owner, user: 'U8888888' }, 'Other team', '102.1')).toBe(false);
    if (mode === 'stop' || mode === 'expiry') {
      if (mode === 'stop') await host.message(owner, 'stop', '102.1');
      else {
        (db.getDatabase() as any).exec('UPDATE interaction_requests SET expires=0');
        await host.maintain();
      }
      await tick();
      expect(await store.getAsync(job.id)).toBeUndefined();
      expect(client.chat.postMessage).toHaveBeenCalledTimes(1);
      return;
    }
    await host.message(owner, 'Cobalt', '102.1');
    ({ scheduler, host } = start());
    if (mode === 'edit')
      await handleScheduleAction(
        { action: 'update', schedule_id: job.id, reminder_text: 'Different task' },
        context
      );
    if (mode === 'cancel') await store.deleteAsync(job.id);
    if (mode === 'paused') await store.updateAsync(job.id, { status: 'paused' });
    const current = host.store.find(owner)!;
    await host.message(owner, confirmText(current), '103.1');
    await host.process(current.id);
    const status = db.getTask(p.taskId)!.status;
    if (['edit', 'cancel', 'paused'].includes(mode)) expect(status.state).toBe('failed');
    else {
      expect(status.state).toBe('completed');
      expect(JSON.stringify(status.message)).toContain('Cobalt');
      const after = await store.getAsync(job.id);
      if (mode === 'recurring' || mode === 'test')
        expect(after?.runCount).toBe(mode === 'test' ? 0 : 1);
      else expect(after).toBeUndefined();
    }
  } finally {
    await db.shutdown();
    await store.shutdown();
    ScheduleStore.resetInstance();
    rmSync(dir, { recursive: true, force: true });
  }
});
