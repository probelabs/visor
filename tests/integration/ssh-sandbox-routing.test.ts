import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import { SandboxManager } from '../../src/sandbox/sandbox-manager';
import { commandExecutor } from '../../src/utils/command-executor';
import type { VisorConfig } from '../../src/types/config';

// Use real dispatch, dependency resolution, templating, transforms and provider
// registration. Substitute only the two process boundaries.
test('SSH steps share a run-local manager while adjacent commands stay local', async () => {
  const host = jest
    .spyOn(commandExecutor, 'execute')
    .mockResolvedValue({ stdout: 'local', stderr: '', exitCode: 0 });
  const remote = jest
    .spyOn(SandboxManager.prototype, 'exec')
    .mockResolvedValueOnce({ stdout: '{"path":"report"}', stderr: '', exitCode: 0 })
    .mockResolvedValueOnce({ stdout: 'remote', stderr: '', exitCode: 0 });
  const stop = jest.spyOn(SandboxManager.prototype, 'stopAll');
  try {
    const engine = new StateMachineExecutionEngine();
    await engine.executeChecks({
      checks: ['display'],
      config: {
        version: '1.0',
        sandboxes: {
          linux: {
            engine: 'bubblewrap',
            transport: {
              type: 'ssh',
              user: 'job',
              host: 'fixture.invalid',
              identity_file: '/fixture/key',
              known_hosts_file: '/fixture/hosts',
            },
          },
        },
        checks: {
          build: {
            type: 'command',
            sandbox: 'linux',
            exec: 'make report',
            transform: '{"file":"{{ output.path }}"}',
          },
          inspect: {
            type: 'command',
            sandbox: 'linux',
            depends_on: ['build'],
            exec: 'cat {{ outputs.build.file }}',
          },
          display: {
            type: 'command',
            depends_on: ['inspect'],
            exec: 'echo {{ outputs.inspect }}',
          },
        },
      } as VisorConfig,
    });
    expect(remote.mock.calls.map(([name, opts]) => [name, opts.command, opts.env])).toEqual([
      ['linux', 'make report', {}],
      ['linux', 'cat report', {}],
    ]);
    expect(remote.mock.contexts[0]).toBe(remote.mock.contexts[1]);
    expect(stop.mock.contexts).toContain(remote.mock.contexts[0]);
    expect(host.mock.calls.map(([command]) => command)).toEqual(['echo remote']);
  } finally {
    jest.restoreAllMocks();
  }
});
