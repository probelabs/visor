import { ConfigManager } from '../../src/config';
import { requiredSandboxName } from '../../src/sandbox/required-sandbox';
import { validateSshSandbox } from '../../src/sandbox/ssh-config';
import type { SandboxConfig } from '../../src/sandbox/types';
import type { PRInfo } from '../../src/pr-analyzer';
import { executeStepInvocation } from '../../src/state-machine/dispatch/on-init-handlers';
import type { CheckConfig, VisorConfig } from '../../src/types/config';
import type { EngineContext } from '../../src/types/engine';
import { WorkflowExecutor } from '../../src/workflow-executor';

const transport = {
  type: 'ssh',
  user: 'builder',
  host: 'linux.internal',
  identity_file: '/run/secrets/ssh_key',
  known_hosts_file: '/run/ssh/known_hosts',
} as const;
const remote: SandboxConfig = { engine: 'bubblewrap', transport };
const config: VisorConfig = {
  version: '1.0',
  sandbox: 'remote',
  sandboxes: { remote, local: { engine: 'bubblewrap' } },
  checks: { test: { type: 'command', exec: 'pwd' } },
  output: { pr_comment: { format: 'table', group_by: 'check', collapse: false } },
};

describe('SSH sandbox configuration', () => {
  const manager = new ConfigManager();

  it.each([undefined, 'copy', 'readonly'] as const)(
    'validates SSH source mode %p in strict config validation',
    source_mode => {
      manager.validateConfig(config, true);
      manager.validateConfig(
        {
          ...config,
          sandboxes: {
            remote: {
              ...remote,
              network: false,
              read_only: true,
              transport: {
                ...transport,
                port: 2222,
                source: '/srv/approved',
                source_mode,
                workspace_root: '/srv/jobs',
              },
            },
          },
        },
        true
      );
    }
  );

  it.each([
    { type: 'other' },
    { user: 'root' },
    { host: '-invalid' },
    { host: 'other@host' },
    { host: '{{ inputs.host }}' },
    { user: 'user name' },
    { port: 0 },
    { port: 65536 },
    { port: 22.5 },
    { port: '22' },
    { identity_file: '~/key' },
    { identity_file: '/keys/../key' },
    { known_hosts_file: undefined },
    { known_hosts_file: transport.identity_file },
    { source: '/{{ inputs.branch }}' },
    { source: '/' },
    { source: '/tmp' },
    { source_mode: 'readonly' },
    { source_mode: 'write', source: '/srv/approved' },
    { source_mode: ['readonly'], source: '/srv/approved' },
    { source_mode: 'readonly', source: '/tmp/shared' },
    { source_mode: 'readonly', source: '/srv/jobs/shared', workspace_root: '/srv/jobs' },
    { source_mode: 'readonly', source: '/srv', workspace_root: '/srv/jobs' },
    { source_mode: 'readonly', source: '/srv/jobs', workspace_root: '/srv/jobs' },
    { source: '/var/../seed' },
    { source: '/srv/checkout', workspace_root: '/srv/checkout/jobs' },
    { workspace_root: 'relative' },
    { resource_slice: '' },
    { resource_slice: 4 },
    { resource_slice: 'jobs' },
    { resource_slice: '../jobs.slice' },
    { resource_slice: 'parent-child.slice' },
    { resource_slice: 'jobs.slice; echo x' },
    { resource_slice: 'jobs.slice\n' },
    { unsupported: true },
  ])('rejects invalid or dynamic connection details %p', patch => {
    expect(() =>
      validateSshSandbox({ ...remote, transport: { ...transport, ...patch } } as SandboxConfig)
    ).toThrow('SSH');
  });

  it.each([
    { engine: 'docker' },
    { engine: 'seatbelt' },
    { engine: undefined },
    { scratch: false },
    { workdir: 'host' },
    { bind_paths: [{ host: '/mnt' }] },
    { env_passthrough: ['*'] },
    { cache: { paths: ['/cache/go'] } },
    { resources: { cpu: 2 } },
    { resources: { cpu: 0, memory: '1g' } },
    { resources: { cpu: 1, memory: '1g extra' } },
    { resources: { cpu: 1, memory: '1g', unsupported: 1 } },
    { network: 'false' },
    { read_only: 1 },
    { transport: null },
    { transport: { ...transport, exclusive: true } },
    { transport: { ...transport, exclusive: 'true' } },
  ])('rejects incompatible sandbox settings %p even on unused sandboxes', patch => {
    expect(() =>
      manager.validateConfig({
        ...config,
        sandbox: undefined,
        sandboxes: { remote: { ...remote, ...patch } as SandboxConfig },
      })
    ).toThrow('SSH');
  });

  it('requires literal routes and never lets workflow inputs grant access', () => {
    const check: CheckConfig = { type: 'command', require_sandbox: false };
    const redirected = { ...check, workflowInputs: { sandbox: 'local' } };
    const injected = { ...check, workflowInputs: { sandbox: 'remote' } };
    expect(requiredSandboxName('test', redirected, config)).toBe('remote');
    expect(requiredSandboxName('test', { type: 'ai', sandbox: 'remote' }, config)).toBe('remote');
    expect(requiredSandboxName('test', { ...check, sandbox: 'local' }, config)).toBeUndefined();
    expect(() => requiredSandboxName('test', injected, { ...config, sandbox: undefined })).toThrow(
      'workflow inputs'
    );
    expect(() =>
      requiredSandboxName('test', { ...check, sandbox: '{{ inputs.sandbox }}' }, config)
    ).toThrow('fixed sandbox name');
    expect(() => requiredSandboxName('test', { type: 'http' }, config)).toThrow('command and ai');
    expect(() => requiredSandboxName('test', { ...check, env: { FOO: 'bar' } }, config)).toThrow(
      'env'
    );
  });

  it('blocks direct provider invocations even with no explicit require_sandbox flag', async () => {
    const prInfo = { files: [] } as unknown as PRInfo;
    await expect(
      executeStepInvocation({ step: 'test' }, { config } as EngineContext, [], prInfo, {}, {})
    ).rejects.toThrow('on_init');
    const result = await new WorkflowExecutor().execute(
      {
        id: 'example',
        name: 'Example',
        sandbox: config.sandbox,
        sandboxes: config.sandboxes,
        steps: config.checks!,
      },
      { instanceId: 'example', inputs: {}, stepResults: new Map() },
      { prInfo }
    );
    expect(result.error).toContain('legacy executor');
  });
});
