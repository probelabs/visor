import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { SshSandbox } from '../../src/sandbox/ssh-sandbox';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { ProbeAgentOptions } from '@probelabs/probe';
import { SandboxManager } from '../../src/sandbox/sandbox-manager';
import { connectRemoteTools } from '../../src/sandbox/remote-ai-tools';
import type { SandboxConfig } from '../../src/sandbox/types';

// Operator-supplied JSON sandbox definition. Deliberately exclude actual keys
// and hosts from fixtures and never connect during an ordinary unit test run.
const path = process.env.VISOR_SSH_TEST_CONFIG;
const live = path ? test : test.skip;
live(
  'Linux SSH: share files within a task, isolate concurrent tasks and fail closed',
  async () => {
    const cfg = JSON.parse(readFileSync(path!, 'utf8')) as SandboxConfig;
    expect(cfg.transport?.type).toBe('ssh');
    const manager = new SandboxManager(
      { build: cfg, other: { ...cfg, read_only: true } },
      process.cwd(),
      'test'
    );
    const run = (name: string, command: string, timeoutMs = 30000) =>
      manager.exec(name, { command, timeoutMs, maxBuffer: 16384, env: {} });
    const file = 'proof-' + randomUUID();
    const value = "literal: $(uname) ' \n";
    const opts: ProbeAgentOptions = {};
    const target = await manager.getOrStart('build');
    const bridge = await connectRemoteTools(
      target,
      {
        provider: 'openai',
        allowEdit: true,
        allowBash: true,
        allowedTools: ['remote_read', 'remote_write', 'remote_shell'],
      },
      opts
    );
    const client = new Client({ name: 'ssh-check', version: '1' });
    try {
      await client.connect(opts.mcpConfig.mcpServers.remote.transportInstance);
      const call = async (name: string, args: Record<string, string>) => {
        const reply = await client.callTool({ name, arguments: args });
        const data = JSON.parse((reply.content as Array<{ text: string }>)[0].text);
        expect(data.exitCode).toBe(0);
        return data.stdout;
      };
      if (!cfg.network) {
        expect((await run('build', 'cat /etc/hosts')).stdout).toBe(
          '127.0.0.1 localhost\n::1 localhost\n'
        );
      }
      await call('write', { path: file, text: value });
      expect(await call('shell', { command: 'uname -s >> ' + file + '; pwd' })).toBe(
        '/workspace\n'
      );
      expect(await call('read', { path: file })).toBe(value + 'Linux\n');
      expect((await run('build', 'cat ' + file)).stdout).toBe(value + 'Linux\n');
      expect((await run('other', 'test ! -e ' + file)).exitCode).toBe(0);
      expect((await run('other', 'touch ' + file)).exitCode).not.toBe(0);
      expect((await run('build', 'exit 7')).exitCode).toBe(7);
      expect((await run('build', 'sleep 5', 400)).exitCode).toBe(124);
      await expect(run('build', 'exit 255')).rejects.toThrow(/transport failed/);
    } finally {
      await client.close();
      await bridge.close();
      await target.stop();
      await manager.stopAll();
    }
    await expect(
      target.exec({ command: 'true', env: {}, timeoutMs: 500, maxBuffer: 200 })
    ).rejects.toThrow(/stopped/);
  },
  150000
);

live(
  'Linux SSH: import source without exposing the host or adjacent checkouts',
  async () => {
    const cfg = JSON.parse(readFileSync(path!, 'utf8')) as SandboxConfig;
    const root = mkdtempSync(join(tmpdir(), 'fixture-'));
    const tar = () =>
      Readable.from([
        execFileSync('tar', ['-cf', '-', '-C', root, 'entry', 'alias'], {
          env: { PATH: process.env.PATH, COPYFILE_DISABLE: '1' },
        }),
      ]);
    const dir = 'source-' + randomUUID();
    const snapshot = () => new SshSandbox('snapshot', { ...cfg, network: false, read_only: false });
    try {
      const bytes = Buffer.from([0, 0xff, 0x24, 0x27, 0x0a]);
      writeFileSync(join(root, 'entry'), bytes, { mode: 0o700 });
      symlinkSync('entry', join(root, 'alias'));
      const s = snapshot();
      try {
        await s.importArchive(tar(), dir);
        const result = await s.exec({
          command: `test -x ${dir}/entry && test -L ${dir}/alias && base64 < ${dir}/alias`,
          env: {},
          timeoutMs: 5000,
          maxBuffer: 4096,
        });
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe(bytes.toString('base64'));
        await expect(s.importArchive(tar(), dir)).rejects.toThrow();
      } finally {
        await s.stop();
      }
      for (const target of ['../sibling/file', '/etc/passwd']) {
        rmSync(join(root, 'alias'));
        symlinkSync(target, join(root, 'alias'));
        const bad = snapshot();
        try {
          await expect(bad.importArchive(tar(), dir)).rejects.toThrow('extraction failed');
        } finally {
          await bad.stop();
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  150000
);
