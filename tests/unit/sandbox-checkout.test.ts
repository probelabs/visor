import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkflowRegistry } from '../../src/workflow-registry';
import { runChecks } from '../../src/sdk';
import { ConfigManager } from '../../src/config';
import { SandboxCheckouts } from '../../src/sandbox/checkout';
import { SshSandbox } from '../../src/sandbox/ssh-sandbox';
import { worktreeManager } from '../../src/utils/worktree-manager';
import type { CheckConfig, VisorConfig } from '../../src/types/config';
import type { WorktreeInfo } from '../../src/types/git-checkout';

const linux = {
  engine: 'bubblewrap',
  network: false,
  transport: {
    type: 'ssh',
    host: 'linux.example',
    user: 'runner',
    identity_file: '/fixture/id',
    known_hosts_file: '/fixture/known_hosts',
  },
} as const;
const source: CheckConfig = { type: 'git-checkout', repository: 'fixture/project', ref: 'HEAD' };
const build: CheckConfig = {
  type: 'command',
  sandbox: 'linux',
  depends_on: ['source'],
  sandbox_checkout: 'source',
  exec: 'cat source/hello',
};
const config: VisorConfig = {
  version: '1.0',
  checks: { source, build },
  sandboxes: { linux },
  output: { pr_comment: { format: 'table', group_by: 'check', collapse: false } },
};

describe('remote checkout selection', () => {
  const validator = new ConfigManager();
  it('allows both commands and AI to import a direct managed checkout', () => {
    validator.validateConfig(config, true);
    validator.validateConfig(
      {
        ...config,
        checks: {
          source,
          review: {
            type: 'ai',
            prompt: 'inspect',
            sandbox: 'linux',
            depends_on: ['source'],
            sandbox_checkout: 'source',
          },
        },
      },
      true
    );
  });

  it.each([
    { checks: { source, build: { ...build, depends_on: [] } } },
    { checks: { source, build: { ...build, sandbox_checkout: '{{ inputs.id }}' } } },
    { checks: { source: { type: 'command', exec: 'echo output' }, build } },
    { checks: { source: { ...source, working_directory: '/other' }, build } },
    { checks: { source: { ...source, forEach: true }, build } },
    { sandboxes: { linux: { ...linux, transport: undefined } } },
    { sandboxes: { linux: { ...linux, network: true } } },
    { sandboxes: { linux: { ...linux, read_only: true } } },
  ])('rejects unsupported route or ambiguous source %#', overrides => {
    expect(() =>
      validator.validateConfig({ ...config, ...overrides } as VisorConfig, true)
    ).toThrow(/sandbox_checkout/);
  });
});

describe('remote checkout provenance', () => {
  const oldConfig = worktreeManager.getConfig();
  const cwd = mkdtempSync(join(tmpdir(), 'visor-checkout-'));
  let tree: WorktreeInfo;
  const slug = 'fixture/project';
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

  beforeAll(async () => {
    git('init', '-q', '-b', 'main');
    for (const text of ['initial', 'committed']) {
      writeFileSync(join(cwd, 'hello'), text);
      git('add', 'hello');
      git(
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.org',
        'commit',
        '--no-gpg-sign',
        '-qm',
        text
      );
    }
    worktreeManager.configure({ base_path: join(cwd, 'cache') });
    tree = await worktreeManager.createWorktree(slug, cwd, 'HEAD', { sessionId: 'fixture-test' });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    if (tree) await worktreeManager.removeWorktree(tree.id);
    worktreeManager.configure(oldConfig);
    rmSync(cwd, { recursive: true, force: true });
  });

  it.each([false, true])(
    'imports one checkout and shares the sandbox across commands (nested=%s)',
    async nested => {
      const resolve = jest.spyOn(worktreeManager, 'getRepositoryUrl').mockReturnValue(cwd);
      const received: string[] = [];
      // Changes on the controller after checkout must stay off the worker.
      const original = SandboxCheckouts.prototype.record;
      jest.spyOn(SandboxCheckouts.prototype, 'record').mockImplementation(function (
        this: SandboxCheckouts,
        id,
        info
      ) {
        original.call(this, id, info);
        writeFileSync(join(info.path, 'hello'), 'local edit');
        writeFileSync(join(info.path, 'untracked'), 'local only');
      });
      // Jest's suite-level process shim normally replaces spawn with a stub.
      const stub = jest.mocked(spawn).getMockImplementation()!;
      const actual = jest.requireActual('node:child_process').spawn;
      jest
        .mocked(spawn)
        .mockImplementation((command, args, options) =>
          command === 'git' && Array.isArray(args) && args.includes('archive')
            ? actual(command, args, options)
            : stub(command, args, options)
        );
      const imported = jest
        .spyOn(SshSandbox.prototype, 'importArchive')
        .mockImplementation(async (stream, dir) => {
          const chunks = [];
          for await (const chunk of stream) chunks.push(chunk);
          const input = Buffer.concat(chunks);
          received.push(
            dir,
            execFileSync('tar', ['-tf', '-'], { input, encoding: 'utf8' }).trim(),
            execFileSync('tar', ['-xOf', '-', 'hello'], { input, encoding: 'utf8' })
          );
        });
      const exec = jest.spyOn(SshSandbox.prototype, 'exec').mockImplementation(async options => {
        received.push(options.command);
        return { stdout: 'ok', stderr: '', exitCode: 0 };
      });
      const steps = {
        source: { ...source, repository: "{{ 'fixture/project' }}" },
        build,
        inspect: {
          type: 'command' as const,
          sandbox: 'linux',
          depends_on: ['build'],
          exec: 'ls source',
        },
      };
      const registry = WorkflowRegistry.getInstance();
      const workflow = 'test-workspace';
      const stop = jest.spyOn(SshSandbox.prototype, 'stop').mockResolvedValue();
      if (nested)
        registry.register({
          id: workflow,
          version: '1.0',
          name: workflow,
          sandboxes: { linux },
          steps,
        });
      try {
        await runChecks({
          cwd,
          config: nested
            ? {
                version: '1.0',
                output: config.output,
                checks: {
                  test: {
                    type: 'workflow',
                    workflow,
                    criticality: 'internal',
                    if: 'true',
                    guarantee: 'true',
                  },
                },
              }
            : { ...config, checks: steps },
          strictValidation: true,
        });
      } finally {
        if (nested) registry.unregister(workflow);
        jest.mocked(spawn).mockImplementation(stub);
      }
      expect(resolve.mock.calls[0]?.[0]).toBe(slug);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(imported).toHaveBeenCalledTimes(1);
      expect(exec.mock.instances[0]).toBe(imported.mock.instances[0]);
      expect(exec.mock.instances[1]).toBe(imported.mock.instances[0]);
      expect(received).toEqual(['source', 'hello', 'committed', 'cat source/hello', 'ls source']);
    },
    30000
  );

  it('rejects a replay, forged path, changed commit, failed source, unsupported target and moved HEAD', async () => {
    const target = new SshSandbox('linux', linux);
    const imported = jest.spyOn(target, 'importArchive').mockResolvedValue();
    const checks = new SandboxCheckouts();
    const output = {
      success: true,
      is_worktree: true,
      repository: slug,
      path: tree.path,
      commit: tree.commit,
      worktree_id: tree.id,
    };
    const transfer = (overrides = {}) =>
      checks.transfer('source', { output: { ...output, ...overrides }, issues: [] }, target);
    await expect(transfer()).rejects.toThrow(/evidence/);
    checks.record('source', tree);
    for (const change of [
      { path: cwd },
      { commit: 'a'.repeat(40) },
      { success: false },
      { skipped: true },
      { worktree_id: 'other' },
    ]) {
      await expect(transfer(change)).rejects.toThrow(/evidence/);
    }
    await expect(
      checks.transfer(
        'source',
        { output, issues: [] },
        { name: 'empty', config: linux, exec: target.exec, stop: target.stop }
      )
    ).rejects.toThrow(/does not support/);
    git('-C', tree.path, 'checkout', '--detach', '-q', 'HEAD~1');
    await expect(transfer()).rejects.toThrow(/changed/);
    expect(imported).not.toHaveBeenCalled();
  });
});
