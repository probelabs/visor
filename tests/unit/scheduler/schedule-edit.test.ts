import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ScheduleStore } from '../../../src/scheduler/schedule-store';
import { SqliteStoreBackend } from '../../../src/scheduler/store/sqlite-store';
import {
  buildScheduleToolContext,
  getScheduleToolDefinition,
  handleScheduleAction,
  ScheduleToolArgs,
} from '../../../src/scheduler/schedule-tool';
import { executeScheduleTool } from '../../../src/slack/schedule-tool-handler';

jest.mock('../../../src/scheduler/scheduler', () => ({ getScheduler: () => undefined }));

const origin = { userId: 'U123', channel: 'C123', channelType: 'channel' as const };
const ctx = buildScheduleToolContext({ slackContext: { ...origin, channelId: origin.channel } });
const edit = { action: 'update' as const, reminder_text: 'Summarize fresh topics in two bullets.' };

describe('schedule reminder edits (SQLite)', () => {
  let store: ScheduleStore;
  let backend: SqliteStoreBackend;
  let id: string;
  let dir: string;
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-edit-'));
    backend = new SqliteStoreBackend(path.join(dir, 'test.db'));
    store = ScheduleStore.createIsolated({ path: path.join(dir, 'test.json') }, undefined, backend);
    jest.spyOn(ScheduleStore, 'getInstance').mockReturnValue(store);
    await store.initialize();
    const created = await handleScheduleAction(
      {
        action: 'create',
        reminder_text: 'Original weekly spotlight with a very long title',
        target_type: 'channel',
        target_id: origin.channel,
        cron: '15 10 * * 2',
      },
      ctx
    );
    id = created.schedule!.id;
    await store.updateAsync(id, {
      previousResponse: 'prior output',
      runCount: 5,
      lastRunAt: 1770000000000,
      status: 'paused',
      workflowInputs: { ...created.schedule!.workflowInputs, secret: 'sensitive input' },
    });
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await backend.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('exposes the operations, routing and full prompt without history or unrelated inputs', async () => {
    expect(getScheduleToolDefinition().inputSchema?.properties?.action.enum).toEqual(
      expect.arrayContaining(['get', 'update'])
    );
    const list = await handleScheduleAction({ action: 'list' }, ctx);
    expect(list.message).toContain('slack:C123');
    const get = await handleScheduleAction({ action: 'get', schedule_id: id.slice(0, 8) }, ctx);
    expect(JSON.parse(get.message)).toMatchObject({
      schedule_id: id,
      status: 'paused',
      destination: 'slack:C123',
      cron: '15 10 * * 2',
      reminder_text: 'Original weekly spotlight with a very long title',
    });
    expect(JSON.stringify(get)).not.toMatch(/prior output|sensitive input/);
  });

  it('applies a threaded edit twice in place without losing timing, output routing or previousResponse', async () => {
    const before = (await store.getAsync(id))!;
    const request = { ...edit, schedule_id: id.slice(0, 8) };
    const reply = await executeScheduleTool(request, { ...origin, threadTs: '123.45' });
    expect(reply).toContain(id);
    const result = await handleScheduleAction(request, ctx);
    expect(result.schedule?.id).toBe(id);
    expect(await store.getByCreatorAsync(ctx.userId)).toEqual([
      {
        ...before,
        workflowInputs: { ...before.workflowInputs, text: edit.reminder_text },
        outputContext: {
          ...before.outputContext,
          metadata: { ...before.outputContext?.metadata, reminderText: edit.reminder_text },
        },
      },
    ]);
    const read = await executeScheduleTool({ action: 'get', schedule_id: id }, origin);
    expect(JSON.parse(read).reminder_text).toBe(edit.reminder_text);
  });

  it.each([
    { reminder_text: '   ' },
    { reminder_text: 123 },
    { cron: '0 0 * * *' },
    { target_type: 'dm' },
    { targetId: 'C222' },
    { require_output: false },
    { workflow_inputs: { text: 'oops' } },
    { workflow: 'other' },
  ])('rejects unsupported fields or bad text %j without touching the job', async patch => {
    const before = await store.getAsync(id);
    const msg = await executeScheduleTool({ ...edit, schedule_id: id, ...patch }, origin);
    expect(msg).toMatch(/^Error:/);
    expect(await store.getAsync(id)).toEqual(before);
  });

  it.each(['get', 'update', 'pause', 'resume', 'cancel', 'test'] as const)(
    'rejects %s outside the current channel',
    async action => {
      const request = { ...edit, action, schedule_id: id };
      expect(await executeScheduleTool(request, { ...origin, channel: 'C999' })).toMatch(/^Error:/);
      expect(
        (await handleScheduleAction(request, { ...ctx, userId: 'U789', channelId: 'C999' })).success
      ).toBe(false);
      expect(await store.getAsync(id)).toBeDefined();
    }
  );

  it('hides other channels and does not disclose shared prompts', async () => {
    await store.updateAsync(id, { status: 'active', originalExpression: 'sensitive input' });
    const list = await handleScheduleAction({ action: 'list' }, { ...ctx, channelId: 'C999' });
    expect(list.schedules).toHaveLength(0);
    const other = { ...ctx, userId: 'U789', contextType: 'slack:U789' };
    const shared = await handleScheduleAction({ action: 'list' }, other);
    expect(shared.message).toContain(id.slice(0, 8));
    expect(JSON.stringify(shared)).not.toMatch(/Original weekly|sensitive input|prior output/);
    for (const action of ['get', 'update', 'cancel', 'test'] as const) {
      expect(
        (await handleScheduleAction({ ...edit, action, schedule_id: id }, other)).success
      ).toBe(false);
    }
  });

  it('rejects scheduler-initiated edits, policy denials, and ambiguous or too short prefixes', async () => {
    const request = { ...edit, schedule_id: id };
    const before = (await store.getAsync(id))!;
    await backend.importSchedule({ ...before, id: id.slice(0, 8) + '-second' });
    for (const context of [
      { ...ctx, executionSource: 'scheduler' as const },
      { ...ctx, permissions: { allowChannel: false } },
      { ...ctx, permissions: { deniedWorkflows: ['reminder'] } },
    ])
      expect((await handleScheduleAction(request, context)).success).toBe(false);
    for (const n of [7, 8]) {
      expect(
        (await handleScheduleAction({ ...request, schedule_id: id.slice(0, n) }, ctx)).success
      ).toBe(false);
    }
    expect(await store.getAsync(id)).toEqual(before);
    expect((await handleScheduleAction(request, ctx)).success).toBe(true);
  });

  it('disallows changing named workflows, and keeps their inputs private', async () => {
    await store.updateAsync(id, { workflow: 'daily-report' });
    const get = await handleScheduleAction({ action: 'get', schedule_id: id }, ctx);
    expect(get.message).not.toMatch(/Original weekly|sensitive input|prior output/);
    expect((await handleScheduleAction({ ...edit, schedule_id: id }, ctx)).success).toBe(false);
  });

  it('retains DM ownership and returns the exact cancelled ID for a partial execution receipt', async () => {
    const dm = { ...origin, channelType: 'dm' as const, channel: 'D123' };
    await store.updateAsync(id, { outputContext: { type: 'slack', target: dm.channel } });
    expect(await executeScheduleTool({ ...edit, schedule_id: id }, dm)).toContain(id);
    const result = await handleScheduleAction(
      { action: 'cancel', schedule_id: id.slice(0, 8) },
      buildScheduleToolContext({ slackContext: { ...dm, channelId: dm.channel } })
    );
    expect(result.schedule?.id).toEqual(id);
    expect(await store.getAsync(id)).toBeUndefined();
  });

  it('corrects malformed create fields without creating or cancelling anything', async () => {
    const bad = {
      action: 'create',
      prompt: 'new',
      schedule: 'Tuesday',
      targetType: 'channel',
    } as ScheduleToolArgs;
    const result = await handleScheduleAction(bad, ctx);
    expect(result.error).toMatch(/reminder_text.*cron.*target_type.*target_id/);
    expect(await store.getByCreatorAsync(ctx.userId)).toHaveLength(1);
  });
});
