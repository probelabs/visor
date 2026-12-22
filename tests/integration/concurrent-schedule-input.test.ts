import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import { HttpInputProvider } from '../../src/providers/http-input-provider';

test.each([true, false])(
  'simultaneous schedules sharing an endpoint each run only their own command (reuse engine: %s)',
  async reuse => {
    const endpoint = '/scheduler/trigger';
    const original = HttpInputProvider.prototype.execute;
    let arrived = 0;
    let release!: () => void;
    const bothReady = new Promise<void>(resolve => {
      release = resolve;
    });
    // Reproduce two scheduler engines reaching the shared input provider together.
    const barrier = jest
      .spyOn(HttpInputProvider.prototype, 'execute')
      .mockImplementation(async function (this: HttpInputProvider, ...args) {
        if (++arrived === 2) release();
        await bothReady;
        return original.apply(this, args);
      });
    try {
      const shared = new StateMachineExecutionEngine();
      const runs = await Promise.all(
        ['support', 'payroll'].map(async id => {
          const engine = reuse ? shared : new StateMachineExecutionEngine();
          const result = await engine.executeChecks({
            checks: [id],
            config: {
              version: '1.0',
              checks: {
                source: { type: 'http_input', endpoint, on: ['schedule'], if: 'true' },
                [id]: {
                  type: 'command',
                  on: ['schedule'],
                  depends_on: ['source'],
                  if: "outputs.source?.data?.event?.schedule_id === '" + id + "'",
                  exec: 'echo ok',
                },
              },
            } as any,
            webhookContext: {
              eventType: 'schedule',
              webhookData: new Map([
                [endpoint, { event: { type: 'schedule_triggered', schedule_id: id } }],
              ]),
            } as any,
          });
          const history = (result.reviewSummary as any).history;
          return { id, executed: history?.[id]?.length ?? 0 };
        })
      );
      expect(runs).toEqual([
        { id: 'support', executed: 1 },
        { id: 'payroll', executed: 1 },
      ]);
    } finally {
      release();
      barrier.mockRestore();
    }
  },
  30000
);
