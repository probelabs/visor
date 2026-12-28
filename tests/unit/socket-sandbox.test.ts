import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { emitImmediateSpan } from '../../src/sandbox/sandbox-telemetry';
import { SshSandbox } from '../../src/sandbox/ssh-sandbox';
import { serveSandboxes, SocketSandbox } from '../../src/sandbox/socket-sandbox';
import type { SandboxConfig } from '../../src/sandbox/types';

jest.mock('../../src/sandbox/sandbox-telemetry', () => ({ emitImmediateSpan: jest.fn() }));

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
  async function pool(options: Parameters<typeof serveSandboxes>[2]) {
    await server.close();
    server = await serveSandboxes(path, { worker: config, gateway: config }, options);
  }

  test.each([
    { max_concurrent: 0 },
    { max_concurrent: null },
    { max_concurrent: 1.5 },
    { max_queue: -1 },
    { queue_timeout_ms: 900001 },
    { target_limits: { missing: 1 } },
  ])('rejects invalid server limits %j', async options => {
    await expect(
      serveSandboxes(
        join(root, 'invalid.sock'),
        { worker: config },
        options as Parameters<typeof serveSandboxes>[2]
      )
    ).rejects.toThrow();
  });

  describe('pool telemetry', () => {
    const previous = process.env.VISOR_TELEMETRY_ENABLED;
    const emit = jest.mocked(emitImmediateSpan);
    const events = (event: string) =>
      emit.mock.calls
        .filter(
          ([name, attrs]) => name === 'visor.sandbox.pool' && attrs?.['sandbox.event'] === event
        )
        .map(([, attrs]) => attrs!);
    beforeEach(() => {
      process.env.VISOR_TELEMETRY_ENABLED = 'true';
      emit.mockClear();
    });
    afterEach(() => {
      jest.useRealTimers();
      if (previous === undefined) delete process.env.VISOR_TELEMETRY_ENABLED;
      else process.env.VISOR_TELEMETRY_ENABLED = previous;
    });

    test('accepts a 15-minute queue and distinguishes command exits from lease outcomes', async () => {
      await pool({ max_concurrent: 1, max_queue: 1, queue_timeout_ms: 900000 });
      const first = client(),
        second = client('gateway');
      await first.waitForSlot();
      const waiting = second.waitForSlot();
      await expect(client().waitForSlot()).rejects.toThrow('busy');
      expect(events('sample')).toContainEqual(
        expect.objectContaining({
          'sandbox.active': 1,
          'sandbox.capacity': 1,
          'sandbox.queued': 1,
        })
      );
      expect(events('rejected')[0]['sandbox.result']).toBe('full');
      exec.mockResolvedValueOnce({
        exitCode: 2,
        stdout: 'private-output',
        stderr: 'private-error',
      });
      await first.exec({ ...cmd, command: 'private-command' });
      await first.stop();
      await waiting;
      expect(events('admitted')[1]).toMatchObject({
        'sandbox.target': 'gateway',
        'sandbox.wait_ms': expect.any(Number),
      });
      exec.mockResolvedValueOnce({ exitCode: 0, stdout: '', stderr: '' });
      await second.exec(cmd);
      stop.mockRejectedValueOnce(Error('private-workspace'));
      await expect(second.stop()).rejects.toThrow('Sandbox request failed');
      expect(events('command').map(e => e['sandbox.result'])).toEqual(['failed', 'ok']);
      expect(events('finished').map(e => e['sandbox.result'])).toEqual(['ok', 'cleanup_failed']);
      for (const e of [...events('command'), ...events('finished')]) {
        expect(e).toEqual({
          'sandbox.event': expect.any(String),
          'sandbox.result': expect.any(String),
          'sandbox.count': 1,
          'sandbox.target': expect.any(String),
          'sandbox.duration_ms': expect.any(Number),
        });
      }
      expect(JSON.stringify(emit.mock.calls)).not.toContain('private-');
    });

    test('records transport failures without including their error messages', async () => {
      await pool({});
      exec.mockRejectedValueOnce(Error('private-transport-error'));
      await expect(client().exec(cmd)).rejects.toThrow('Sandbox request failed');
      await server.close();
      expect(events('finished').map(e => e['sandbox.result'])).toEqual(['failed']);
      expect(JSON.stringify(emit.mock.calls)).not.toContain('private-');
    });

    test('samples a shared slice once per tick and reports missing samples separately', async () => {
      await server.close();
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      if (config.transport?.type !== 'ssh') throw Error('Expected SSH fixture');
      const target = {
        ...config,
        transport: { ...config.transport, host: 'private-worker', resource_slice: 'visor.slice' },
      };
      const sample = jest
        .spyOn(SshSandbox.prototype, 'sampleResources')
        .mockResolvedValueOnce({ cpuUsec: 100, memoryBytes: 1048576, tasks: 3 })
        .mockResolvedValueOnce({ cpuUsec: 30000100, memoryBytes: 2097152, tasks: 5 })
        .mockRejectedValueOnce(Error('private-sampling-error'));
      server = await serveSandboxes(
        path,
        { worker: target, gateway: target },
        { max_concurrent: 2 }
      );
      const a = client(),
        b = client('gateway');
      await Promise.all([a.waitForSlot(), b.waitForSlot()]);
      await jest.advanceTimersByTimeAsync(45000);
      await Promise.all([a.stop(), b.stop()]);
      await jest.advanceTimersByTimeAsync(15000);
      expect(sample).toHaveBeenCalledTimes(3);
      const base = { 'sandbox.event': 'resources', 'sandbox.count': 1, 'sandbox.result': 'ok' };
      expect(events('resources')).toEqual([
        { ...base, 'sandbox.memory_mib': 1, 'sandbox.tasks': 3 },
        { ...base, 'sandbox.memory_mib': 2, 'sandbox.tasks': 5, 'sandbox.cpu_cores': 2 },
        { ...base, 'sandbox.result': 'sample_failed' },
      ]);
      expect(JSON.stringify(emit.mock.calls)).not.toContain('private-');
    });
  });

  test('rejects host-wide exclusive locks with parallel workspaces', async () => {
    if (config.transport?.type !== 'ssh') throw Error('Expected SSH fixture');
    const exclusive = {
      ...config,
      transport: { ...config.transport, exclusive: true, workspace_root: '/work' },
    };
    await expect(
      serveSandboxes(join(root, 'exclusive.sock'), { worker: exclusive }, { max_concurrent: 2 })
    ).rejects.toThrow(/exclusive/i);
  });

  test('clients sharing a target route uploads and commands to separate SSH sandboxes', async () => {
    await pool({ max_concurrent: 2 });
    const a = client(),
      b = client();
    await a.importArchive(archive(), 'source');
    await b.importArchive(archive(), 'source');
    const [first, second] = upload.mock.instances;
    expect(first).not.toBe(second);
    await b.exec(cmd);
    await a.exec(cmd);
    await a.stop();
    await b.exec(cmd);
    expect(exec.mock.instances).toEqual([second, first, second]);
    expect(stop.mock.instances[0]).toBe(first);
    await b.stop();
    expect(stop.mock.instances[1]).toBe(second);
  });

  test('queue is bounded and takes the oldest eligible job without blocking other targets', async () => {
    await pool({
      max_concurrent: 2,
      target_limits: { gateway: 1 },
      max_queue: 3,
      queue_timeout_ms: 2000,
    });
    const gateway = client('gateway'),
      worker = client();
    await Promise.all([gateway.exec(cmd), worker.exec(cmd)]);
    const nextGateway = client('gateway'),
      first = client(),
      second = client();
    const gatewayWaiting = nextGateway.exec({ ...cmd, command: 'gateway' });
    const firstWaiting = first.exec({ ...cmd, command: 'first' });
    const secondWaiting = second.exec({ ...cmd, command: 'second' });
    await expect(client().exec(cmd)).rejects.toThrow(/busy|full/i);
    expect(exec).toHaveBeenCalledTimes(2);
    await worker.stop();
    await firstWaiting;
    await first.stop();
    await secondWaiting;
    await gateway.stop();
    await gatewayWaiting;
    expect(exec.mock.calls.slice(2).map(([c]) => c.command)).toEqual([
      'first',
      'second',
      'gateway',
    ]);
    await Promise.all([second.stop(), nextGateway.stop()]);
  });

  test('failed cleanup quarantines just that slot', async () => {
    await pool({ max_concurrent: 2 });
    const failed = client(),
      healthy = client();
    await failed.exec(cmd);
    stop.mockRejectedValueOnce(Error('private path'));
    await expect(failed.stop()).rejects.toThrow('Sandbox request failed');
    await healthy.exec(cmd);
    await expect(client().exec(cmd)).rejects.toThrow('busy');
    await healthy.stop();
    const fresh = client();
    await fresh.exec(cmd);
    await fresh.stop();
    expect(stop).toHaveBeenCalledTimes(3);
  });

  test('expired queue entries never execute after a slot opens', async () => {
    await pool({ max_concurrent: 1, max_queue: 1, queue_timeout_ms: 80 });
    const active = client();
    await active.exec(cmd);
    await expect(client().exec(cmd)).rejects.toThrow('Sandbox queue timed out');
    await active.stop();
    const fresh = client();
    await fresh.exec(cmd);
    await fresh.stop();
    expect(exec).toHaveBeenCalledTimes(2);
  });

  test('cancelling a queued call cannot run it later or abort the active job', async () => {
    await pool({ max_concurrent: 1, max_queue: 1, queue_timeout_ms: 2000 });
    const active = client(),
      abort = new AbortController();
    await active.exec(cmd);
    const waiting = client().exec({ ...cmd, signal: abort.signal });
    await expect(client().exec(cmd)).rejects.toThrow(/busy|full/i);
    abort.abort();
    await expect(waiting).rejects.toThrow(/abort/i);
    await active.exec(cmd);
    expect(stop).not.toHaveBeenCalled();
    await active.stop();
    const fresh = client();
    await fresh.exec(cmd);
    await fresh.stop();
    expect(exec).toHaveBeenCalledTimes(3);
  });

  test('stopping a queued upload cancels its source without reporting a cleanup failure', async () => {
    await pool({ max_concurrent: 1, max_queue: 1, queue_timeout_ms: 2000 });
    const active = client(),
      waiting = client(),
      source = archive();
    await active.exec(cmd);
    const cancelled = expect(waiting.importArchive(source, 'source')).rejects.toThrow(/abort/i);
    await expect(client().exec(cmd)).rejects.toThrow('busy');
    await Promise.all([waiting.stop(), waiting.stop(), cancelled]);
    expect(source.destroyed).toBe(true);
    await active.stop();
    expect(upload).not.toHaveBeenCalled();
    expect(stop.mock.instances).toContain(exec.mock.instances[0]);
  });

  test('shutdown drops the queue before cleaning up all active workspaces', async () => {
    await pool({ max_concurrent: 2, max_queue: 1, queue_timeout_ms: 2000 });
    await Promise.all([client().exec(cmd), client().exec(cmd)]);
    const waiting = expect(client().exec(cmd)).rejects.toThrow();
    await expect(client().exec(cmd)).rejects.toThrow(/busy|full/i);
    await server.close();
    await waiting;
    expect(stop).toHaveBeenCalledTimes(2);
    expect(exec).toHaveBeenCalledTimes(2);
  });

  test('server shutdown reclaims an idle workspace', async () => {
    const sandbox = client();
    await sandbox.exec(cmd);
    await server.close();
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(sandbox.exec(cmd)).rejects.toThrow();
  });
});
