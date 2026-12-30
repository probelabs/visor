import { Scheduler } from '../../../src/scheduler/scheduler';

describe('scheduler result tracking', () => {
  function setup(unresolvedFailures: unknown[]) {
    const scheduler = Object.create(Scheduler.prototype);
    const executeChecks = jest.fn().mockResolvedValue({
      executionStatistics: { failedExecutions: 1, unresolvedFailures },
    });
    scheduler.engine = {};
    scheduler.visorConfig = { checks: { report: { type: 'command' } } };
    scheduler.prepareExecution = () => ({ engine: { executeChecks }, config: {} });
    scheduler.store = { getAsync: jest.fn(), updateAsync: jest.fn() };
    scheduler.sendResult = jest.fn();
    return { scheduler, executeChecks };
  }

  it.each(['report', undefined])('reports terminal failures for %s', async workflow => {
    const { scheduler } = setup([{ checkName: 'report', message: 'private details' }]);
    await expect(
      scheduler.runWorkflow({
        id: 'job',
        workflow,
        workflowInputs: { text: 'generate report' },
      })
    ).rejects.toThrow(/^Scheduled checks failed: report$/);
  });

  it.each([true, false])(
    'exposes the scheduler test flag (%s) independently of inputs',
    async test => {
      const { scheduler, executeChecks } = setup([]);
      const job = { id: 'job', workflow: 'report', workflowInputs: { test: !test } };
      scheduler.store.getAsync.mockResolvedValue(job);
      if (test) await scheduler.testSchedule('job');
      else await scheduler.executeWorkflow(job);
      const data = executeChecks.mock.calls[0][0].webhookContext.webhookData;
      expect(data.get('/scheduler/trigger').event.test).toBe(test);
    }
  );

  it('uses the current workflow and accepts a recovered attempt', async () => {
    const { scheduler, executeChecks } = setup([]);
    const stored = {
      id: 'job',
      status: 'active',
      workflow: 'report',
      isRecurring: true,
      schedule: '0 9 * * *',
      timezone: 'UTC',
    };
    scheduler.store.getAsync.mockResolvedValue(stored);
    await scheduler.executeSchedule({ id: 'job', workflow: 'old' });
    expect(executeChecks).toHaveBeenCalledWith(expect.objectContaining({ checks: ['report'] }));
    expect(scheduler.sendResult).toHaveBeenCalledWith(
      stored,
      expect.objectContaining({ success: true })
    );
  });

  it.each([
    ['workflow', { reviewSummary: { history: { report: [{ success: false }] } } }],
    [
      'AI',
      {
        reviewSummary: {
          issues: [{ severity: 'error', ruleId: 'chat/system/error', message: 'failed' }],
        },
      },
    ],
    [
      'guard',
      {
        executionStatistics: {
          checks: [{ checkName: 'report', skipped: true, skipReason: 'assume' }],
        },
      },
    ],
  ])('rejects a resolved %s failure', async (_, result) => {
    const { scheduler, executeChecks } = setup([]);
    scheduler.visorConfig.checks.report.type = 'workflow';
    executeChecks.mockResolvedValue(result);
    await expect(scheduler.runWorkflow({ id: 'job', workflow: 'report' })).rejects.toThrow();
  });

  it.each([undefined, 0, 5])('honours recurring pause threshold %s', async threshold => {
    const { scheduler } = setup([]);
    scheduler.visorConfig.scheduler = { pause_after_failures: threshold };
    scheduler.cronJobs = new Map();
    const job = {
      id: 'job',
      isRecurring: true,
      schedule: '0 9 * * *',
      timezone: 'UTC',
      failureCount: 2,
    };
    await scheduler.handleScheduleFailure(job, new Error('failed'));
    const changes = Object.assign(
      {},
      ...scheduler.store.updateAsync.mock.calls.map((c: any[]) => c[1])
    );
    expect(changes.failureCount).toBe(3);
    if (threshold === undefined) expect(changes.status).toBe('failed');
    else {
      expect(changes.status).toBeUndefined();
      expect(changes.nextRunAt).toBeGreaterThan(Date.now());
    }
  });

  it('suppresses repeat scheduled seconds after fast jobs finish', async () => {
    const { scheduler } = setup([]);
    scheduler.visorConfig.scheduler = { recover_missed_ticks: true };
    scheduler.runningTicks = new Set();
    const execute = jest.fn().mockResolvedValue(undefined);
    const tick = scheduler.tickHandler('a', execute);
    await tick(new Date(1210));
    await tick(new Date(1230));
    expect(execute).toHaveBeenCalledTimes(1);
    await scheduler.tickHandler('b', execute)(new Date(1230));
    await tick(new Date(2050));
    await tick('manual');
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it('coalesces late callbacks per job and releases the slot even on failure', async () => {
    const { scheduler } = setup([]);
    scheduler.visorConfig.scheduler = { recover_missed_ticks: true };
    scheduler.runningTicks = new Set();
    const execute = jest
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue(undefined);
    const first = scheduler.runTick('job', execute);
    const duplicate = scheduler.runTick('job', execute);
    const independent = scheduler.runTick('other', execute);
    await expect(first).rejects.toThrow('unavailable');
    await Promise.all([duplicate, independent]);
    expect(execute).toHaveBeenCalledTimes(2);
    await scheduler.runTick('job', execute);
    expect(execute).toHaveBeenCalledTimes(3);
  });
});
