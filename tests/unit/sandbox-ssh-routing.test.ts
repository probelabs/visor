import type { PRInfo } from '../../src/pr-analyzer';
import { CommandCheckProvider } from '../../src/providers/command-check-provider';
import type { CheckProviderConfig } from '../../src/providers/check-provider.interface';
import { CheckRunner } from '../../src/sandbox/check-runner';
import { remoteSandbox } from '../../src/sandbox/remote-context';
import { SandboxManager } from '../../src/sandbox/sandbox-manager';
import { executeWithSandboxRouting } from '../../src/state-machine/dispatch/sandbox-routing';
import type { CheckConfig, VisorConfig } from '../../src/types/config';
import type { EngineContext } from '../../src/types/engine';
import { commandExecutor } from '../../src/utils/command-executor';

const ssh = {
  engine: 'bubblewrap',
  transport: {
    type: 'ssh',
    host: 'sandbox.example',
    user: 'runner',
    identity_file: '/fixture/id',
    known_hosts_file: '/fixture/known_hosts',
  },
} as const;
const sandboxes = { linux: ssh, second: ssh };
const config = { sandbox: 'linux', sandboxes } as VisorConfig;
const pr = { files: [], number: 12, body: 'private body' } as unknown as PRInfo;
const step: CheckConfig = { type: 'command', exec: 'echo test', require_sandbox: true };

describe('parent-side SSH command execution', () => {
  let manager: SandboxManager;
  let run: jest.SpiedFunction<SandboxManager['exec']>;
  let local: jest.SpiedFunction<typeof commandExecutor.execute>;
  const command = new CommandCheckProvider();

  beforeEach(() => {
    manager = new SandboxManager(sandboxes, process.cwd(), 'main');
    local = jest
      .spyOn(commandExecutor, 'execute')
      .mockRejectedValue(new Error('unexpected local call'));
    run = jest.spyOn(manager, 'exec').mockResolvedValue({
      stdout: '{"result":"remote"}',
      stderr: '',
      exitCode: 0,
    });
  });

  afterEach(() => {
    expect(remoteSandbox.getStore()).toBeUndefined();
    expect(local.mock.calls.length).toBe(0);
    jest.restoreAllMocks();
  });

  function dispatch(check = step, overrides: Partial<EngineContext> = {}) {
    const context = { config, sandboxManager: manager, ...overrides } as EngineContext;
    const deps = new Map([['previous', { issues: [], output: 'unrelated dependency' }]]);
    return executeWithSandboxRouting('build', check, context, pr, deps, 5000, () =>
      command.execute(pr, check as CheckProviderConfig, deps)
    );
  }

  it('renders commands and applies transforms in Visor, with no inherited environment or child payload', async () => {
    const result = await dispatch({
      ...step,
      exec: 'echo {{ pr.number }} {{ env.PWD | default: "empty" }}',
      timeout: 1234,
      transform: '{"observed":"{{ output.result }}"}',
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('linux', {
      command: 'echo 12 empty',
      env: {},
      timeoutMs: 1234,
      maxBuffer: 1024 * 1024,
    });
    expect(result).toMatchObject({ issues: [], output: { observed: 'remote' } });
  });

  it('reports a transport failure with no local retry', async () => {
    run.mockRejectedValueOnce(new Error('connection closed'));
    expect(await dispatch()).toMatchObject({
      issues: [
        {
          ruleId: 'command/execution_error',
          message: expect.stringContaining('connection closed'),
        },
      ],
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('preserves a remote nonzero exit code even with parseable stdout', async () => {
    run.mockResolvedValueOnce({ stdout: '{"status":"ok"}', stderr: 'build failed', exitCode: 7 });
    expect(await dispatch()).toMatchObject({
      issues: [{ ruleId: 'command/execution_error' }],
      output: { exit_code: 7, error: true },
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('binds each concurrent provider to its own selected sandbox', async () => {
    const observations = await Promise.all(
      ['linux', 'second'].map(sandbox =>
        executeWithSandboxRouting(
          'test',
          { type: 'ai', sandbox, require_sandbox: true },
          { config, sandboxManager: manager } as EngineContext,
          pr,
          new Map(),
          10,
          async () => {
            await Promise.resolve();
            await remoteSandbox
              .getStore()!
              .exec({ command: sandbox, env: {}, timeoutMs: 10, maxBuffer: 1024 });
            return { issues: [] };
          }
        )
      )
    );
    expect(observations).toHaveLength(2);
    for (const name of ['linux', 'second']) {
      expect(run).toHaveBeenCalledWith(name, expect.objectContaining({ command: name }));
    }
  });

  it('rejects Docker project services before starting any local containers', async () => {
    const start = jest.spyOn(manager, 'startProjectServices');
    const provider = jest.fn().mockResolvedValue({ issues: [] });
    await expect(
      executeWithSandboxRouting(
        'test',
        step,
        { config, sandboxManager: manager } as EngineContext,
        pr,
        new Map(),
        5000,
        provider,
        { projectId: 'app', services: { db: { image: 'postgres' } } }
      )
    ).rejects.toThrow('project services');
    expect(start).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it('never serializes an SSH check into a child Visor command', async () => {
    await expect(CheckRunner.runCheck(manager, 'linux', ssh, step, pr)).rejects.toThrow('SSH');
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects inherited env references, missing managers and unsupported providers', async () => {
    await expect(dispatch({ ...step, env: { KEY: '$TOKEN' } })).rejects.toThrow(/env/i);
    await expect(
      dispatch({ ...step, require_sandbox: false }, { sandboxManager: undefined })
    ).rejects.toThrow(/sandbox/i);
    await expect(dispatch({ type: 'script', sandbox: 'linux' })).rejects.toThrow(/SSH/i);
    expect(run).not.toHaveBeenCalled();
  });
});
