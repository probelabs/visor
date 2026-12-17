import { GitHubCheckService } from '../../src/github-check-service';
import { drainOnInterrupt } from '../../src/utils/signal-cleanup';

test('cancel only still pending managed checks owned by this invocation', async () => {
  const env = process.env;
  process.env = { ...env, GITHUB_ACTIONS: 'true', 'INPUT_REVIEW-PROFILE': 'openai' };
  try {
    let id = 0;
    const checks = {
      create: async () => ({ data: { id: ++id } }),
      update: jest.fn().mockResolvedValue({}),
    };
    const service = new GitHubCheckService({ rest: { checks } } as any);
    const input = { owner: 'a', repo: 'b', head_sha: 'abc', name: 'Visor: quality' };
    await service.createCheckRun(input);
    await service.createCheckRun(input);
    await service.completeCheckRun('a', 'b', 1, 'quality', []);
    delete process.env['INPUT_REVIEW-PROFILE'];
    await service.createCheckRun(input);
    checks.update.mockClear();
    await Promise.all([drainOnInterrupt(), drainOnInterrupt()]);
    expect(checks.update).toHaveBeenCalledTimes(1);
    expect(checks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'a',
        repo: 'b',
        check_run_id: 2,
        status: 'completed',
        conclusion: 'cancelled',
      })
    );
  } finally {
    process.env = env;
  }
});
