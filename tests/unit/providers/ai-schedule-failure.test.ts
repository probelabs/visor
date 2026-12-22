import { AIReviewService } from '../../../src/ai-review-service';
import { AICheckProvider } from '../../../src/providers/ai-check-provider';
import { CustomToolsSSEServer } from '../../../src/providers/mcp-custom-sse-server';
import { handleScheduleAction, ScheduleToolResult } from '../../../src/scheduler/schedule-tool';
import { summarizeUserFacingIssues } from '../../../src/utils/user-facing-error';

jest.mock('../../../src/scheduler/schedule-tool', () => ({
  ...jest.requireActual('../../../src/scheduler/schedule-tool'),
  handleScheduleAction: jest.fn(),
}));

const pr = {
  number: 1,
  title: 'test',
  body: '',
  author: 'test',
  base: 'main',
  head: 'test',
  files: [],
  totalAdditions: 0,
  totalDeletions: 0,
};
const check: Parameters<AICheckProvider['execute']>[1] = {
  checkName: 'generate-response',
  type: 'ai',
  prompt: 'edit my reminder',
  ai_custom_tools: ['schedule'],
  ai: { provider: 'mock', response_recovery: { mode: 'text' } },
};
const success = (id: string) =>
  ({
    success: true,
    message: 'private reminder contents',
    schedule: { id },
  }) as ScheduleToolResult;
const failed = { success: false, message: 'rejected', error: 'invalid input' };
const modelFailure = 'Model response contained a tool call even though tool choice was none.';

describe('scheduler failures in an AI check', () => {
  const dispatch = jest.mocked(handleScheduleAction);
  const provider = new AICheckProvider();
  let server: CustomToolsSSEServer;
  const call = (action: string) =>
    server['handleToolCall'](1, 'schedule', { action, schedule_id: 'untrusted' });

  beforeEach(() => {
    dispatch.mockReset();
    jest.spyOn(CustomToolsSSEServer.prototype, 'start').mockImplementation(async function (
      this: CustomToolsSSEServer
    ) {
      server = this;
      return 12345;
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  function simulate(run: (canRecover: () => boolean) => Promise<void>, reuse = false) {
    jest.spyOn(AIReviewService.prototype, 'executeReview').mockImplementationOnce(async function (
      this: AIReviewService
    ) {
      await run(this['config'].responseRecovery!.canRecover!);
      throw new Error(modelFailure);
    });
    if (reuse) {
      return provider.execute(pr, { ...check, reuse_ai_session: true }, new Map(), {
        reuseSession: true,
        parentSessionId: 'missing-session',
      });
    }
    return provider.execute(pr, check);
  }

  it('reports a confirmed cancellation and an unconfirmed replacement through Slack formatting', async () => {
    dispatch.mockResolvedValueOnce(success('aabbccdd-extra')).mockResolvedValueOnce(failed);
    const failure = await simulate(async canRecover => {
      expect(canRecover()).toBe(true);
      await call('cancel');
      await call('create');
      expect(canRecover()).toBe(false);
    }).catch(error => error);
    const summary = summarizeUserFacingIssues([
      { severity: 'error', ruleId: 'system/error', message: failure.message },
      { severity: 'error', ruleId: 'contract/guarantee_failed', message: 'output?.text' },
    ]);
    expect(summary).toContain('Cancelled schedule aabbccdd.');
    expect(summary).toContain('No replacement schedule was confirmed.');
    expect(summary).not.toMatch(/retry|private|untrusted|extra|Created schedule/i);
  });

  it('keeps receipts local to a check and records neither lists nor rejected actions', async () => {
    dispatch.mockResolvedValueOnce(success('abc12345')).mockResolvedValueOnce(success('fedcba98'));
    await expect(
      simulate(async () => {
        await call('cancel');
        await call('create');
      })
    ).rejects.toThrow(/Cancelled schedule abc12345\. Created schedule fedcba98\. Check/);

    dispatch.mockResolvedValueOnce(success('abcd1234')).mockResolvedValueOnce(failed);
    await expect(
      simulate(async canRecover => {
        await call('get');
        await call('update');
        expect(canRecover()).toBe(true);
      })
    ).rejects.toThrow('The model requested another tool after tools were disabled. Please retry.');
  });

  it('does not fall back to a second session after a confirmed write', async () => {
    const replay = jest
      .spyOn(AIReviewService.prototype, 'executeReviewWithSessionReuse')
      .mockRejectedValue(new Error('unexpected replay'));
    dispatch.mockResolvedValueOnce(success('feed1234'));
    await expect(
      simulate(async () => {
        await call('pause');
      }, true)
    ).rejects.toThrow('Paused schedule feed1234.');
    expect(replay).not.toHaveBeenCalled();
  });

  it('waits for in-flight edits before reporting their outcome', async () => {
    dispatch.mockImplementationOnce(
      () => new Promise(resolve => setImmediate(() => resolve(success('ffee1122'))))
    );
    await expect(
      simulate(async canRecover => {
        void call('update');
        expect(canRecover()).toBe(false);
      })
    ).rejects.toThrow('Updated schedule ffee1122.');
  });

  it('never replays a write with an unknown outcome or reports it as successful', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, VISOR_CUSTOM_TOOLS_RETRY_COUNT: '1' });
    dispatch
      .mockRejectedValueOnce(new Error('lost response'))
      .mockResolvedValueOnce(success('abc12345'));
    await expect(
      simulate(async canRecover => {
        await call('create');
        expect(canRecover()).toBe(false);
      })
    ).rejects.toThrow('Some scheduler changes could not be verified.');
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});
