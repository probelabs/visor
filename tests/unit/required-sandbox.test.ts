import { ConfigManager } from '../../src/config';
import type { PRInfo } from '../../src/pr-analyzer';
import { SandboxManager } from '../../src/sandbox/sandbox-manager';
import { executeStepInvocation } from '../../src/state-machine/dispatch/on-init-handlers';
import { executeWithSandboxRouting } from '../../src/state-machine/dispatch/sandbox-routing';
import type { CheckConfig, VisorConfig } from '../../src/types/config';
import type { EngineContext } from '../../src/types/engine';
import { WorkflowExecutor } from '../../src/workflow-executor';

describe('mandatory sandbox policy', () => {
  const check: CheckConfig = { type: 'command', exec: 'echo example', require_sandbox: true };
  const sandboxes = {
    approved: { engine: 'bubblewrap', read_only: true },
    other: { engine: 'seatbelt', read_only: true },
  } as const;
  const config = {
    version: '1.0',
    sandbox: 'approved',
    sandboxes,
    checks: { test: check },
    output: { pr_comment: { format: 'table', group_by: 'check', collapse: false } },
  } as VisorConfig;
  const prInfo = { files: [] } as unknown as PRInfo;
  const host = jest.fn().mockResolvedValue({ issues: [], output: 'host' });
  let manager: SandboxManager;
  let run: jest.SpiedFunction<SandboxManager['exec']>;

  beforeEach(() => {
    host.mockClear();
    manager = new SandboxManager(sandboxes, process.cwd(), 'main');
    run = jest.spyOn(manager, 'exec').mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify({ issues: [], output: 'isolated' }),
      stderr: '',
    });
  });

  function dispatch(step = check, overrides: Partial<EngineContext> = {}) {
    const context = { config, sandboxManager: manager, ...overrides } as EngineContext;
    return executeWithSandboxRouting('test', step, context, prInfo, new Map(), 5000, host);
  }

  it('accepts an explicit engine and rejects invalid policies before dispatch', () => {
    const configManager = new ConfigManager();
    expect(() => configManager.validateConfig(config, true)).not.toThrow();
    expect(() => configManager.validateConfig({ ...config, sandbox: undefined })).toThrow(
      'requires a fixed sandbox name'
    );
    expect(() =>
      configManager.validateConfig({ ...config, sandboxes: { approved: { image: 'node' } } })
    ).toThrow('requires an explicit supported engine');
    expect(() =>
      configManager.validateConfig({
        ...config,
        checks: { test: { ...check, require_sandbox: 'yes' as unknown as boolean } },
      })
    ).toThrow('require_sandbox must be a boolean');
  });

  it('never uses request inputs to redirect a mandatory check', async () => {
    const step = { ...check, workflowInputs: { sandbox: 'other' } };
    await expect(dispatch(step)).resolves.toMatchObject({ output: 'isolated' });
    expect(run).toHaveBeenCalledWith('approved', expect.anything());
    expect(host).not.toHaveBeenCalled();
  });

  it('honors the check-level selection above the workspace default', async () => {
    await dispatch({ ...check, sandbox: 'other' });
    expect(run).toHaveBeenCalledWith('other', expect.anything());
    expect(host).not.toHaveBeenCalled();
  });

  it('blocks a missing manager, selection, definition or engine without invoking a provider', async () => {
    await expect(dispatch(check, { sandboxManager: undefined })).rejects.toThrow('sandbox manager');
    await expect(dispatch(check, { config: { ...config, sandbox: undefined } })).rejects.toThrow(
      'fixed sandbox name'
    );
    await expect(dispatch({ ...check, sandbox: '{{ inputs.sandbox }}' })).rejects.toThrow(
      'fixed sandbox name'
    );
    await expect(dispatch({ ...check, sandbox: 'missing' })).rejects.toThrow('not defined');
    await expect(
      dispatch(check, { config: { ...config, sandboxes: { approved: { image: 'node' } } } })
    ).rejects.toThrow('explicit supported engine');
    expect(run).not.toHaveBeenCalled();
    expect(host).not.toHaveBeenCalled();
  });

  it.each([null, 'other'])(
    'rejects a manager resolving to %s instead of the required name',
    async name => {
      jest.spyOn(manager, 'resolveSandbox').mockReturnValue(name);
      await expect(dispatch()).rejects.toThrow('could not resolve required sandbox');
      expect(run).not.toHaveBeenCalled();
      expect(host).not.toHaveBeenCalled();
    }
  );

  it('propagates a backend failure without retrying on the host', async () => {
    run.mockRejectedValue(new Error('engine unavailable'));
    await expect(dispatch()).rejects.toThrow('engine unavailable');
    expect(host).not.toHaveBeenCalled();
  });

  it('keeps ordinary unconfigured checks on the host', async () => {
    await dispatch({ type: 'command' }, { sandboxManager: undefined });
    await dispatch(
      { type: 'command', require_sandbox: false },
      {
        config: { ...config, sandbox: undefined },
      }
    );
    expect(host).toHaveBeenCalledTimes(2);
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses direct host invocations outside normal routing', async () => {
    await expect(
      executeStepInvocation({ step: 'test' }, { config } as EngineContext, [], prInfo, {}, {})
    ).rejects.toThrow('cannot run directly in on_init');
    const result = await new WorkflowExecutor().execute(
      { id: 'example', name: 'Example', steps: { test: check } },
      { instanceId: 'example', inputs: {}, stepResults: new Map() },
      { prInfo }
    );
    expect(result).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('legacy executor'),
    });
  });
});
