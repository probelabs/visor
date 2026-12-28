import { once } from 'node:events';
import { chmod } from 'node:fs/promises';
import { Agent, createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { emitImmediateSpan } from './sandbox-telemetry';
import { boundedArchive } from './ssh-archive';
import { validateRemoteSandbox, validateSshSandbox } from './ssh-config';
import { SshSandbox } from './ssh-sandbox';
import type {
  SandboxConfig,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxInstance,
} from './types';

const maxTimeout = 25 * 60_000;
const maxOutput = 1024 * 1024;
const maxCommand = 64 * 1024;
const directoryName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

async function json(body: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > limit) throw Error('Oversized sandbox message');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// A dedicated keep-alive connection owns the workspace. Only /open creates one.
// A dropped connection must fail the job rather than replay a possibly completed command.
export class SocketSandbox implements SandboxInstance {
  private readonly agent = new Agent({ keepAlive: true, maxSockets: 1 });
  private readonly path: string;
  private readonly target: string;
  private pending = Promise.resolve();
  private opened = false;
  private stopping?: Promise<void>;
  private readonly opening = new AbortController();

  constructor(
    readonly name: string,
    readonly config: SandboxConfig
  ) {
    validateRemoteSandbox(config);
    if (config.transport?.type !== 'socket' || config.network !== false)
      throw Error('Expected offline socket sandbox');
    this.path = config.transport.path;
    this.target = config.transport.target;
  }

  private async send(path: string, data: string | Readable, signal?: AbortSignal) {
    const req = request({ method: 'POST', socketPath: this.path, agent: this.agent, path, signal });
    const response = once(req, 'response').then(async ([message]) => {
      const res = message as IncomingMessage;
      if (res.statusCode !== 200) {
        res.resume();
        if (res.statusCode === 408) throw Error('Sandbox queue timed out');
        throw Error(res.statusCode === 409 ? 'Sandbox busy' : 'Sandbox request failed');
      }
      return json(res, 12 * maxOutput + 1024);
    });
    if (typeof data === 'string') req.end(data);
    else return (await Promise.all([response, pipeline(data, boundedArchive(), req)]))[0];
    return response;
  }

  private enqueue<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.stopping) return Promise.reject(Error('Sandbox has stopped'));
    const next = this.pending.then(async () => {
      if (!this.opened) {
        const signals = [this.opening.signal, AbortSignal.timeout(915000)];
        if (signal) signals.push(signal);
        await this.send('/open/' + this.target, '', AbortSignal.any(signals));
        this.opened = true;
      }
      return fn();
    });
    this.pending = next.then(() => undefined);
    this.pending.catch(() => this.agent.destroy());
    return next;
  }

  waitForSlot(): Promise<void> {
    return this.enqueue(async () => {});
  }

  async importArchive(source: Readable, directory: string): Promise<void> {
    const earlyError = () => {};
    source.on('error', earlyError);
    try {
      await this.enqueue(async () => {
        if (!directoryName.test(directory)) throw Error('Invalid archive directory');
        await this.send('/archive/' + directory, source, AbortSignal.timeout(450000));
      });
    } catch (error) {
      source.destroy();
      throw error;
    } finally {
      source.off('error', earlyError);
    }
  }

  exec({
    command,
    env,
    timeoutMs,
    maxBuffer,
    signal,
  }: SandboxExecOptions): Promise<SandboxExecResult> {
    return this.enqueue(async () => {
      if (Object.keys(env).length) throw Error('Socket sandbox does not forward environment');
      const deadline = AbortSignal.timeout(maxTimeout + 150000);
      const result = await this.send(
        '/exec',
        JSON.stringify({ command, timeoutMs, maxBuffer }),
        signal ? AbortSignal.any([signal, deadline]) : deadline
      );
      if (
        typeof result.stdout !== 'string' ||
        typeof result.stderr !== 'string' ||
        !Number.isInteger(result.exitCode)
      )
        throw Error('Invalid sandbox result');
      return result;
    }, signal);
  }

  stop(): Promise<void> {
    if (!this.opened) this.opening.abort();
    return (this.stopping ??= this.pending
      .catch(err => {
        // No lease was obtained. The caller of exec/import has the original failure.
        if (this.opened) throw err;
      })
      .then(async () => {
        if (this.opened) await this.send('/stop', '', AbortSignal.timeout(45000));
      })
      .finally(() => this.agent.destroy()));
  }
}

export interface SandboxServerOptions {
  max_concurrent?: number;
  target_limits?: Record<string, number>;
  max_queue?: number;
  queue_timeout_ms?: number;
}

interface Job {
  admitted: number;
  failed?: boolean;
  target: string;
  socket: Socket;
  sandbox: SshSandbox;
  abort: AbortController;
  imported: Set<string>;
  started: boolean;
  pending?: Promise<unknown>;
  cleanup?: Promise<void>;
}

// Mount the socket in trusted controllers only. SSH identities, destinations and
// host paths belong to the server. The caller can only select an offline target.
export async function serveSandboxes(
  path: string,
  sandboxes: Record<string, SandboxConfig>,
  options: SandboxServerOptions = {}
): Promise<{ close(): Promise<void> }> {
  const targets = new Map<string, SandboxConfig>();
  for (const [name, config] of Object.entries(sandboxes)) {
    validateSshSandbox(config);
    validateRemoteSandbox({
      engine: 'bubblewrap',
      network: false,
      transport: { type: 'socket', path, target: name },
    });
    if (config.network) throw Error('Expected named offline SSH sandbox');
    targets.set(name, { ...config, network: false, transport: { ...config.transport } });
  }
  if (!targets.size) throw Error('Sandbox socket needs an absolute path and SSH targets');

  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.keys(options).some(
      key => !['max_concurrent', 'target_limits', 'max_queue', 'queue_timeout_ms'].includes(key)
    )
  )
    throw Error('Invalid sandbox server options');
  const {
    max_concurrent: capacity = 1,
    max_queue: maxQueue = 0,
    queue_timeout_ms: waitMs = 120000,
    target_limits: limits = {},
  } = options;
  const valid = (n: number, min: number, max: number) =>
    Number.isSafeInteger(n) && n >= min && n <= max;
  if (
    !valid(capacity, 1, 128) ||
    !valid(maxQueue, 0, 1024) ||
    !valid(waitMs, 1, 900000) ||
    !limits ||
    typeof limits !== 'object' ||
    Array.isArray(limits)
  )
    throw Error('Invalid sandbox server limits');
  const perTarget = new Map(Object.entries(limits));
  for (const [name, limit] of perTarget)
    if (!targets.has(name) || !valid(limit, 1, capacity))
      throw Error('Invalid sandbox target limit');
  for (const { transport } of targets.values())
    if (capacity > 1 && transport?.type === 'ssh' && transport.exclusive)
      throw Error('Concurrent sandbox server requires non-exclusive SSH targets');

  const active = new Map<Socket, Job>();
  const waiting = new Map<
    Socket,
    { name: string; res: ServerResponse; since: number; timer: NodeJS.Timeout }
  >();
  let accepting = false;

  const enabled = process.env.VISOR_TELEMETRY_ENABLED === 'true';
  function record(
    event: string,
    result: string,
    target?: string,
    values: Record<string, number> = {}
  ) {
    if (!enabled) return;
    emitImmediateSpan('visor.sandbox.pool', {
      'sandbox.event': event,
      'sandbox.result': result,
      'sandbox.count': 1,
      ...(target ? { 'sandbox.target': target } : {}),
      ...values,
    });
  }
  function occupancy() {
    record('sample', 'ok', undefined, {
      'sandbox.active': active.size,
      'sandbox.queued': waiting.size,
      'sandbox.capacity': capacity,
    });
  }

  // Sample each active host/slice once per interval, independently of admission.
  const previous = new Map<string, { cpuUsec: number; time: number }>();
  let sampling = false;
  async function sample() {
    if (sampling) return;
    sampling = true;
    try {
      const seen = new Set<string>();
      for (const { sandbox, cleanup } of active.values()) {
        const t = sandbox.config.transport;
        if (cleanup || t?.type !== 'ssh' || !t.resource_slice) continue;
        const key = JSON.stringify([t.host, t.port, t.user, t.resource_slice]);
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          const { cpuUsec, memoryBytes, tasks } = await sandbox.sampleResources();
          const time = performance.now(),
            prior = previous.get(key);
          previous.set(key, { cpuUsec, time });
          const fields: Record<string, number> = {
            'sandbox.memory_mib': Math.round(memoryBytes / 1048576),
            'sandbox.tasks': tasks,
          };
          if (prior && cpuUsec >= prior.cpuUsec && time > prior.time && time - prior.time < 45000)
            fields['sandbox.cpu_cores'] =
              Math.round((cpuUsec - prior.cpuUsec) / (time - prior.time)) / 1000;
          record('resources', 'ok', undefined, fields);
        } catch {
          record('resources', 'sample_failed');
        }
      }
      for (const key of previous.keys()) if (!seen.has(key)) previous.delete(key);
    } finally {
      sampling = false;
    }
  }

  function available(name: string) {
    if (active.size >= capacity) return false;
    let free = perTarget.get(name) ?? capacity;
    for (const job of active.values()) if (job.target === name) free--;
    return free > 0;
  }

  function dequeue(socket: Socket) {
    clearTimeout(waiting.get(socket)?.timer);
    waiting.delete(socket);
  }

  function start(socket: Socket, name: string, res: ServerResponse, since = performance.now()) {
    if (socket.destroyed || res.destroyed) return;
    const job: Job = {
      admitted: performance.now(),
      socket,
      target: name,
      sandbox: new SshSandbox(name, targets.get(name)!),
      abort: new AbortController(),
      imported: new Set(),
      started: false,
    };
    active.set(socket, job);
    record('admitted', 'ok', name, { 'sandbox.wait_ms': Math.round(job.admitted - since) });
    occupancy();
    const life = setTimeout(() => socket.destroy(), 2 * 60 * 60_000).unref();
    socket.once('close', () => {
      clearTimeout(life);
      release(job).catch(() => {});
    });
    res.end('{}');
  }

  // FIFO among eligible jobs. Never let a saturated target block an unrelated one.
  function drain() {
    for (const [socket, entry] of waiting) {
      if (!accepting || active.size >= capacity) break;
      if (!available(entry.name)) continue;
      dequeue(socket);
      start(socket, entry.name, entry.res, entry.since);
    }
  }

  function release(job: Job, normal = false): Promise<void> {
    job.abort.abort();
    return (job.cleanup ??= (async () => {
      await job.pending?.catch(() => {});
      let outcome = job.failed ? 'failed' : normal ? 'ok' : 'cancelled';
      try {
        await job.sandbox.stop();
      } catch (error) {
        outcome = 'cleanup_failed';
        throw error;
      } finally {
        record('finished', outcome, job.target, {
          'sandbox.duration_ms': Math.round(performance.now() - job.admitted),
        });
      }
      // On cleanup failure keep the lease unavailable until operator reconciliation.
      active.delete(job.socket);
      occupancy();
      drain();
    })());
  }

  async function execute(job: Job, req: IncomingMessage) {
    if (req.url?.startsWith('/archive/')) {
      const dir = req.url.slice('/archive/'.length);
      if (job.started || !directoryName.test(dir) || job.imported.has(dir))
        throw Error('Unexpected archive');
      job.imported.add(dir);
      await job.sandbox.importArchive(req, dir);
      return {};
    }
    if (req.url !== '/exec') throw Error('Unknown sandbox operation');
    job.started = true;
    const data = await json(req, 6 * maxCommand + 1024);
    const { command, timeoutMs, maxBuffer } = data;
    if (
      Object.keys(data).length !== 3 ||
      typeof command !== 'string' ||
      !command ||
      command.includes('\0') ||
      Buffer.byteLength(command) > maxCommand ||
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > maxTimeout ||
      !Number.isSafeInteger(maxBuffer) ||
      maxBuffer < 1
    )
      throw Error('Invalid sandbox operation');
    job.abort.signal.throwIfAborted();
    return job.sandbox.exec({
      command,
      env: {},
      timeoutMs,
      maxBuffer: Math.min(maxBuffer, maxOutput),
      signal: job.abort.signal,
    });
  }

  const server = createServer({ requestTimeout: 450000 }, async (req, res) => {
    const socket = req.socket;
    const reject = (status: number) => {
      res.writeHead(status, { Connection: 'close' }).end();
    };
    try {
      if (!accepting || req.method !== 'POST') return reject(400);
      if (req.url?.startsWith('/open/')) {
        if (active.has(socket) || waiting.has(socket)) return reject(409);
        const name = req.url.slice('/open/'.length);
        if (!targets.has(name)) return reject(403);
        if (available(name)) return start(socket, name, res);
        if (waiting.size >= maxQueue) {
          record('rejected', 'full', name);
          return reject(409);
        }
        const since = performance.now();
        function abandon(reason: string) {
          if (!waiting.has(socket)) return;
          dequeue(socket);
          record('rejected', reason, name, {
            'sandbox.wait_ms': Math.round(performance.now() - since),
          });
          occupancy();
        }
        const timer = setTimeout(() => {
          abandon('timeout');
          reject(408);
        }, waitMs).unref();
        waiting.set(socket, { name, res, timer, since });
        occupancy();
        socket.once('close', () => abandon('cancelled'));
        return;
      }
      const job = active.get(socket);
      if (!job || job.cleanup || job.pending) return reject(409);
      if (req.url === '/stop') {
        await release(job, true);
        res.setHeader('Connection', 'close');
        return res.end('{}');
      }
      const started = performance.now();
      const result = await (job.pending = execute(job, req)
        .then(value => {
          if (req.url === '/exec' && 'exitCode' in value)
            record('command', value.exitCode === 0 ? 'ok' : 'failed', job.target, {
              'sandbox.duration_ms': Math.round(performance.now() - started),
            });
          return value;
        })
        .catch(error => {
          if (!job.abort.signal.aborted) job.failed = true;
          throw error;
        }));
      job.pending = undefined;
      res.end(JSON.stringify(result));
    } catch {
      reject(500);
    }
  });
  server.keepAliveTimeout = 20 * 60_000;
  server.listen(path);
  await once(server, 'listening');
  try {
    await chmod(path, 0o600);
    accepting = true;
  } catch (e) {
    server.close();
    throw e;
  }
  const ticker = enabled
    ? setInterval(() => {
        occupancy();
        void sample();
      }, 15000).unref()
    : undefined;
  occupancy();
  return {
    async close() {
      clearInterval(ticker);
      accepting = false;
      server.close();
      server.closeAllConnections();
      for (const socket of waiting.keys()) dequeue(socket);
      const results = await Promise.allSettled([...active.values()].map(job => release(job)));
      if (results.some(r => r.status === 'rejected')) throw Error('Sandbox cleanup failed');
    },
  };
}
