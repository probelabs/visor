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

  it('coalesces late callbacks per job and releases the slot even on failure', async () => {
    const { scheduler } = setup([]);
    scheduler.visorConfig.scheduler = { recover_missed_ticks: true };
    scheduler.runningTicks = new Set();
    const execute = jest
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue(undefined);
    const tick = scheduler.cronCallback('job', execute);
    const first = tick(new Date(1000));
    const duplicate = tick(new Date(2000));
    const independent = scheduler.cronCallback('other', execute)(new Date(1000));
    await expect(first).rejects.toThrow('unavailable');
    await Promise.all([duplicate, independent]);
    expect(execute).toHaveBeenCalledTimes(2);
    await tick(new Date(3000));
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('suppresses the same scheduled second after a fast success or failure', async () => {
    const { scheduler } = setup([]);
    scheduler.visorConfig.scheduler = { recover_missed_ticks: true };
    scheduler.runningTicks = new Set();
    const execute = jest
      .fn()
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValue(undefined);
    const tick = scheduler.cronCallback('job', execute);
    await expect(tick(new Date(1010))).rejects.toThrow('failed');
    await tick(new Date(1020));
    expect(execute).toHaveBeenCalledTimes(1);
    await tick(new Date(2010));
    await tick(new Date(2020));
    expect(execute).toHaveBeenCalledTimes(2);
    await tick('manual');
    await tick('manual');
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it('preserves existing callbacks when recovery is disabled', async () => {
    const { scheduler } = setup([]);
    const execute = jest.fn().mockResolvedValue(undefined);
    const tick = scheduler.cronCallback('job', execute);
    await tick(new Date(1010));
    await tick(new Date(1020));
    expect(execute).toHaveBeenCalledTimes(2);
  });
});
