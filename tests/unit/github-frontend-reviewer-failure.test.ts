/* eslint-disable @typescript-eslint/no-explicit-any */
import { GitHubFrontend } from '../../src/frontends/github-frontend';
import { EventBus } from '../../src/event-bus/event-bus';

describe('GitHubFrontend reviewer failures', () => {
  const complete = async (issue: Record<string, unknown>) => {
    const update = jest.fn().mockResolvedValue({});
    const octokit = {
      rest: {
        checks: {
          create: jest.fn().mockResolvedValue({ data: { id: 7, html_url: 'url' } }),
          update,
          listForRef: jest.fn().mockResolvedValue({ data: { check_runs: [] } }),
        },
        pulls: { listCommits: jest.fn().mockResolvedValue({ data: [] }) },
      },
    };
    const bus = new EventBus();
    const frontend = new GitHubFrontend();
    frontend.start({
      eventBus: bus,
      logger: console,
      octokit,
      run: { runId: 'r', repo: { owner: 'o', name: 'r' }, pr: 1, headSha: 'abcdef1' },
      config: {
        fail_if: "output.issues.some(i => i.severity === 'error')",
        checks: { quality: { schema: 'code-review' } },
        output: { pr_comment: { enabled: false } },
      },
    } as any);
    await bus.emit({ type: 'CheckScheduled', checkId: 'quality', scope: [] } as any);
    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'quality',
      scope: [],
      result: { issues: [issue] },
    } as any);
    await new Promise(resolve => setImmediate(resolve));
    frontend.stop();
    return update.mock.calls.map(c => c[0]).find(c => c.status === 'completed');
  };

  it('stays red but says that the review did not complete', async () => {
    const run = await complete({
      file: 'contract',
      line: 0,
      ruleId: 'contract/schema_validation_failed',
      message: 'Output schema validation failed',
      severity: 'error',
    });
    expect(run.conclusion).toBe('failure');
    expect(run.output.title).toContain('Check Execution Failed');
    expect(run.output.text).toContain('not a finding about the code');
  });

  it('leaves a real finding as it was', async () => {
    const run = await complete({
      file: 'a.ts',
      line: 3,
      ruleId: 'quality/bug',
      message: 'Bug',
      severity: 'error',
    });
    expect(run.conclusion).toBe('failure');
    expect(run.output.title).toContain('Check Failed');
  });
});
