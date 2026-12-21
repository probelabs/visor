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
});
