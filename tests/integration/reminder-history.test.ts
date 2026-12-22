import { Scheduler } from '../../src/scheduler/scheduler';

function fixture() {
  const scheduler = Object.create(Scheduler.prototype);
  const row = {
    id: 'spotlight',
    status: 'active',
    isRecurring: true,
    runCount: 0,
    schedule: '15 10 * * 2',
    timezone: 'UTC',
    creatorId: 'U1',
    workflowInputs: { text: 'Publish a new topic' },
    outputContext: { type: 'slack', target: 'C1' },
    previousResponse: 'prior edition',
  };
  scheduler.visorConfig = {
    version: '1.0',
    checks: {
      chat: { type: 'log', group: 'chat', on: ['schedule'], if: 'true', message: 'new edition' },
    },
  };
  scheduler.store = {
    getAsync: async () => ({ ...row }),
    updateAsync: async (_: string, patch: object) => Object.assign(row, patch),
  };
  scheduler.sendResult = jest.fn();
  const postMessage = jest.fn(async (_: any) => {
    await new Promise(resolve => setTimeout(resolve, 50));
    return { ok: true, ts: '1' };
  });
  scheduler.executionContext = { slack: { chat: { postMessage } } };
  return { scheduler, row, postMessage };
}

describe('recurring Slack reminder history', () => {
  test('stores confirmed output before returning and passes it to the next run once', async () => {
    const { scheduler, row, postMessage } = fixture();
    await scheduler.executeSchedule(row);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(row.previousResponse).toBe('new edition');
    const prepare = jest.spyOn(scheduler, 'prepareExecution');
    await scheduler.executeSchedule(row);
    const question = (prepare.mock.calls[0][2] as any).current.text;
    expect(question.match(/new edition/g)).toHaveLength(1);
    expect(question).not.toContain('prior edition');
    expect(row.runCount).toBe(2);
  }, 30000);

  test('test fires, suppressed posts and incomplete delivery keep the previous response', async () => {
    const { scheduler, row, postMessage } = fixture();
    await scheduler.testSchedule(row.id);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(row.previousResponse).toBe('prior edition');
    scheduler.visorConfig.checks.chat.message = '[SILENT]';
    await scheduler.executeSchedule(row);
    expect(postMessage).toHaveBeenCalledTimes(1);
    scheduler.visorConfig.checks.chat.message =
      'first '.repeat(620) + '\n\n' + 'second '.repeat(90);
    postMessage
      .mockResolvedValueOnce({ ok: true, ts: '2' })
      .mockRejectedValueOnce(new Error('delivery failed'));
    await scheduler.executeSchedule(row);
    expect(postMessage).toHaveBeenCalledTimes(3);
    expect(row.previousResponse).toBe('prior edition');
  }, 30000);
});
