import { once } from 'node:events';
import { chmod } from 'node:fs/promises';
import { Agent, createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
        const signals = [this.opening.signal, AbortSignal.timeout(315000)];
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
    !valid(waitMs, 1, 300000) ||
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
  const waiting = new Map<Socket, { name: string; res: ServerResponse; timer: NodeJS.Timeout }>();
  let accepting = false;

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

  function start(socket: Socket, name: string, res: ServerResponse) {
    if (socket.destroyed || res.destroyed) return;
    const job: Job = {
      socket,
      target: name,
      sandbox: new SshSandbox(name, targets.get(name)!),
      abort: new AbortController(),
      imported: new Set(),
      started: false,
    };
    active.set(socket, job);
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
      start(socket, entry.name, entry.res);
    }
  }

  function release(job: Job): Promise<void> {
    job.abort.abort();
    return (job.cleanup ??= (async () => {
      await job.pending?.catch(() => {});
      await job.sandbox.stop();
      // On cleanup failure keep the lease unavailable until operator reconciliation.
      active.delete(job.socket);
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
        if (waiting.size >= maxQueue) return reject(409);
        const timer = setTimeout(() => {
          dequeue(socket);
          reject(408);
        }, waitMs).unref();
        waiting.set(socket, { name, res, timer });
        socket.once('close', () => dequeue(socket));
        return;
      }
      const job = active.get(socket);
      if (!job || job.cleanup || job.pending) return reject(409);
      if (req.url === '/stop') {
        await release(job);
        res.setHeader('Connection', 'close');
        return res.end('{}');
      }
      job.pending = execute(job, req);
      const result = await job.pending;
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
  return {
    async close() {
      accepting = false;
      server.close();
      server.closeAllConnections();
      for (const socket of waiting.keys()) dequeue(socket);
      const results = await Promise.allSettled([...active.values()].map(release));
      if (results.some(r => r.status === 'rejected')) throw Error('Sandbox cleanup failed');
    },
  };
}
