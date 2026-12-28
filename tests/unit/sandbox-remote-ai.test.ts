import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProbeAgentOptions } from '@probelabs/probe';
import type { AIReviewConfig } from '../../src/ai-review-service';
import { connectRemoteTools, validateRemoteAI } from '../../src/sandbox/remote-ai-tools';
import { remoteSandbox } from '../../src/sandbox/remote-context';
import { AICheckProvider } from '../../src/providers/ai-check-provider';

const config: AIReviewConfig = {
  provider: 'openai',
  allowEdit: true,
  allowBash: true,
  allowedTools: ['remote_read', 'remote_write', 'remote_shell'],
};
test('Probe MCP tools share a sandbox, forward no parent env, and stop on transport loss', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'remote-sim-'));
  const options: ProbeAgentOptions = { enableBash: true, allowEdit: true };
  const exec = jest.fn(async ({ command }) => ({
    stdout: execFileSync('/bin/sh', ['-c', command], {
      cwd,
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
    }),
    stderr: '',
    exitCode: 0,
  }));
  const bridge = await connectRemoteTools({ exec }, config, options);
  const client = new Client({ name: 'test', version: '1' });
  try {
    const transport = options.mcpConfig.mcpServers.remote.transportInstance;
    await client.connect(transport);
    expect(options).toMatchObject({
      enableBash: false,
      allowEdit: false,
      enableDelegate: false,
      enableExecutePlan: false,
      enableTasks: false,
      allowedTools: ['mcp__remote_read', 'mcp__remote_write', 'mcp__remote_shell'],
    });
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name)).toEqual(['read', 'write', 'shell']);
    const call = async (name: string, args: Record<string, string>) => {
      const result = await client.callTool({ name, arguments: args });
      if (result.isError) throw Error('MCP error');
      return JSON.parse((result.content as Array<{ text: string }>)[0].text).stdout;
    };
    const path = 'hello world';
    const text = "line 1\n$HOME $(true) 'line 2'";
    await call('write', { path, text });
    await call('shell', { command: "printf '!' >> 'hello world'" });
    expect(await call('read', { path })).toBe(text + '!');
    expect(exec).toHaveBeenCalledWith(expect.objectContaining({ env: {} }));
    const agent = {
      apiType: 'openai',
      toolImplementations: { remote_read: 1, remote_write: 1, remote_shell: 1 },
    };
    bridge.verify(agent);
    expect(() => bridge.verifyProvider({ apiType: 'uninitialized' })).toThrow();
    expect(() => bridge.verifyProvider({ ...agent, fallbackManager: {} })).toThrow();
    expect(() => bridge.verify({ ...agent, apiType: 'codex' })).toThrow();
    expect(() => bridge.verify({ ...agent, toolImplementations: { bash: 1 } })).toThrow();
    for (const bad of ['../escape', '/etc/hosts', '.', "file'; true #"]) {
      await expect(call('read', { path: bad })).rejects.toThrow();
    }
    expect(exec).toHaveBeenCalledTimes(3);
    symlinkSync('hello world', join(cwd, 'link'));
    await expect(call('read', { path: 'link' })).rejects.toThrow();
    expect(() => bridge.verify(agent)).toThrow();
    await expect(call('shell', { command: 'pwd' })).rejects.toThrow();
    expect(exec).toHaveBeenCalledTimes(4);
  } finally {
    await client.close();
    await bridge.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
test.each([
  [undefined, 55_000],
  [1, 1],
  [1_200_000, 1_200_000],
  [1_500_000, 1_500_000],
])('applies %p to SSH and gives the MCP client a bounded margin', async (requested, expected) => {
  const exec = jest.fn().mockResolvedValue({ stdout: 'ok', stderr: '', exitCode: 0 });
  const options: ProbeAgentOptions = {};
  const bridge = await connectRemoteTools(
    { exec },
    { ...config, remoteToolTimeoutMs: requested },
    options
  );
  const client = new Client({ name: 'timeout-test', version: '1' });
  try {
    const remote = options.mcpConfig.mcpServers.remote;
    expect(remote.timeout).toBe(expected + 300_000);
    expect(remote.timeout).toBeLessThanOrEqual(1_800_000);
    await client.connect(remote.transportInstance);
    const call = { name: 'shell', arguments: { command: 'test' } };
    const result = await client.callTool(call, undefined, { timeout: remote.timeout });
    expect(result.isError).not.toBe(true);
    expect(exec).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: expected }));
    await expect(
      client.callTool({ ...call, arguments: { ...call.arguments, timeoutMs: 20 } })
    ).rejects.toThrow();
    expect(exec).toHaveBeenCalledTimes(1);
  } finally {
    await client.close();
    await bridge.close();
  }
});

test.each([0, -1, 1.5, 1_500_001, NaN, Infinity, null, '1000'])(
  'rejects invalid remote tool timeout %p before initialization',
  async remoteToolTimeoutMs => {
    const options: ProbeAgentOptions = {};
    await expect(
      connectRemoteTools(
        { exec: jest.fn() },
        { ...config, remoteToolTimeoutMs } as AIReviewConfig,
        options
      )
    ).rejects.toThrow('remoteToolTimeoutMs');
    expect(options.mcpConfig).toBeUndefined();
  }
);

test('SSH provider checks the configured timeout before calling a model', async () => {
  const provider = new AICheckProvider();
  await expect(
    remoteSandbox.run({ exec: jest.fn() }, () =>
      provider.execute(
        {} as any,
        { type: 'ai', prompt: 'test', ai: { ...config, remoteToolTimeoutMs: 1_500_001 } } as any
      )
    )
  ).rejects.toThrow('remoteToolTimeoutMs');
});

test.each([
  { allowedTools: ['bash'] },
  { allowedTools: ['*'] },
  { allowedTools: [] },
  { enableDelegate: true },
  { fallback: { auto: true } },
  { provider: 'codex' },
  { provider: 'claude-code' },
  { allowBash: false },
  { allowEdit: false },
  { enableTasks: true },
  { mcpServers: {} },
])('blocks unsafe remote settings %o', unsafe => {
  expect(() => validateRemoteAI({ ...config, ...unsafe } as AIReviewConfig)).toThrow();
});
test('a read-only agent cannot invoke an undisclosed tool', async () => {
  const options: ProbeAgentOptions = {};
  const exec = jest.fn();
  const bridge = await connectRemoteTools(
    { exec },
    { provider: 'openai', allowedTools: ['remote_read'] },
    options
  );
  const client = new Client({ name: 'test', version: '1' });
  try {
    await client.connect(options.mcpConfig.mcpServers.remote.transportInstance);
    expect((await client.listTools()).tools.map(t => t.name)).toEqual(['read']);
    await expect(
      client.callTool({ name: 'shell', arguments: { command: 'pwd' } })
    ).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  } finally {
    await client.close();
    await bridge.close();
  }
});
test('provider rejects dynamic tools and parent session reuse before consulting the model', async () => {
  const provider = new AICheckProvider();
  for (const cfg of [
    { ai_custom_tools_js: 'return []' },
    { reuse_ai_session: true },
    { ai_mcp_servers: {} },
  ]) {
    await expect(
      remoteSandbox.run({ exec: jest.fn() }, () =>
        provider.execute({} as any, { type: 'ai', prompt: 'test', ai: config, ...cfg } as any)
      )
    ).rejects.toThrow('SSH AI checks');
  }
});
