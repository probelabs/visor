import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { SshSandbox } from '../../src/sandbox/ssh-sandbox';
import { serveSandboxes, SocketSandbox } from '../../src/sandbox/socket-sandbox';
import type { SandboxConfig } from '../../src/sandbox/types';

const config: SandboxConfig = {
  engine: 'bubblewrap',
  transport: {
    type: 'ssh',
    host: 'worker',
    user: 'visor',
    identity_file: '/test/identity',
    known_hosts_file: '/test/pin',
  },
};
const cmd = { command: 'show', timeoutMs: 650000, maxBuffer: 1000, env: {} };
const archive = () => Readable.from([Buffer.alloc(1024)]);

describe('Unix sandbox transport', () => {
  let root: string, path: string;
  let server: Awaited<ReturnType<typeof serveSandboxes>>;
  let exec: jest.SpiedFunction<SshSandbox['exec']>;
  let stop: jest.SpiedFunction<SshSandbox['stop']>;
  let upload: jest.SpiedFunction<SshSandbox['importArchive']>;
  const client = (target = 'worker') =>
    new SocketSandbox('job', {
      engine: 'bubblewrap',
      network: false,
      transport: { type: 'socket', path, target },
    });
  beforeEach(async () => {
    root = await mkdtemp('/tmp/visor-sock-');
    path = join(root, 'service.sock');
    exec = jest
      .spyOn(SshSandbox.prototype, 'exec')
      .mockResolvedValue({ exitCode: 42, stdout: 'ok', stderr: 'error' });
    stop = jest.spyOn(SshSandbox.prototype, 'stop').mockResolvedValue();
    upload = jest.spyOn(SshSandbox.prototype, 'importArchive').mockImplementation(async stream => {
      for await (const chunk of stream) expect(chunk.length).toBeGreaterThan(0);
    });
    server = await serveSandboxes(path, { worker: config });
  });
  afterEach(async () => {
    await server.close().catch(() => {});
    jest.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });
  test('owner-only socket, two streamed sources, one lease, no forwarded environment', async () => {
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const sandbox = client();
    await sandbox.importArchive(archive(), 'frontend');
    await sandbox.importArchive(archive(), 'backend');
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls.map(c => c[1])).toEqual(['frontend', 'backend']);
    expect(upload.mock.instances[0]).toBe(upload.mock.instances[1]);
    await expect(client().exec(cmd)).rejects.toThrow('busy');
    await expect(sandbox.exec(cmd)).resolves.toEqual({
      exitCode: 42,
      stdout: 'ok',
      stderr: 'error',
    });
    expect(exec.mock.instances[0]).toBe(upload.mock.instances[0]);
    expect((exec.mock.instances[0] as unknown as SshSandbox).config.network).toBe(false);
    expect(exec.mock.calls[0][0]).toEqual({ ...cmd, signal: expect.anything() });
    await Promise.all([sandbox.stop(), sandbox.stop()]);
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(sandbox.exec(cmd)).rejects.toThrow('stopped');
    const fresh = client();
    await fresh.exec(cmd);
    expect(exec.mock.instances[1]).not.toBe(exec.mock.instances[0]);
    await fresh.stop();
  });
  test('concurrent client operations run in order without duplicate execution', async () => {
    let busy = false;
    exec.mockImplementation(async options => {
      if (busy) throw Error('Overlapping commands');
      busy = true;
      await delay(15);
      busy = false;
      return { stdout: options.command, stderr: '', exitCode: 0 };
    });
    const sandbox = client();
    const results = await Promise.all(
      ['first', 'second', 'third'].map(command => sandbox.exec({ ...cmd, command }))
    );
    expect(results.map(r => r.stdout)).toEqual(['first', 'second', 'third']);
    expect(exec).toHaveBeenCalledTimes(3);
    await sandbox.stop();
  });
  test('source error terminates the connection and invalidates all later operations', async () => {
    const sandbox = client();
    await sandbox.importArchive(archive(), 'good');
    await expect(
      sandbox.importArchive(Readable.from([Buffer.alloc(551)]), 'bad')
    ).rejects.toThrow();
    await expect(sandbox.exec(cmd)).rejects.toThrow();
    await delay(30);
    expect(exec).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
  });
  test('no import after a command or into a previous directory', async () => {
    const sandbox = client();
    await sandbox.exec(cmd);
    await expect(sandbox.importArchive(archive(), 'added')).rejects.toThrow();
    expect(upload).not.toHaveBeenCalled();
    await delay(25);
    const other = client();
    await other.importArchive(archive(), 'same');
    await expect(other.importArchive(archive(), 'same')).rejects.toThrow();
    expect(upload).toHaveBeenCalledTimes(1);
  });
  test('unknown targets and online servers are rejected', async () => {
    await expect(client('unlisted').exec(cmd)).rejects.toThrow();
    await expect(
      serveSandboxes(join(root, 'other.sock'), { a: { ...config, network: true } })
    ).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  });
  test.each([
    { env: { KEY: 'not forwarded' } },
    { timeoutMs: 1500001 },
    { timeoutMs: 0 },
    { command: 'x'.repeat(65537) },
  ])('reject invalid request %#', async overrides => {
    await expect(client().exec({ ...cmd, ...overrides })).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  });
  test('abort tears down an active command and forbids replay', async () => {
    const abort = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>(resolve => {
      started = resolve;
    });
    exec.mockImplementation(async ({ signal }) => {
      started();
      await new Promise((_, reject) =>
        signal!.addEventListener('abort', () => reject(Error('cancelled')))
      );
      throw Error('unreachable');
    });
    const sandbox = client();
    const call = sandbox.exec({ ...cmd, signal: abort.signal });
    await ready;
    abort.abort();
    await expect(call).rejects.toThrow();
    await expect(sandbox.exec(cmd)).rejects.toThrow();
    await delay(60);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });
  test('cleanup failures retain exclusive lease and do not leak server paths', async () => {
    stop.mockRejectedValue(Error('private workspace name'));
    const sandbox = client();
    await sandbox.exec(cmd);
    await expect(sandbox.stop()).rejects.toThrow('Sandbox request failed');
    await expect(client().exec(cmd)).rejects.toThrow('busy');
    expect(stop).toHaveBeenCalledTimes(1);
  });
  test('server shutdown reclaims an idle workspace', async () => {
    const sandbox = client();
    await sandbox.exec(cmd);
    await server.close();
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(sandbox.exec(cmd)).rejects.toThrow();
  });
});
