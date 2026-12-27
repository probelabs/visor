import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { validateSshSandbox } from './ssh-config';
import type {
  SandboxConfig,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxInstance,
  SshTransportConfig,
} from './types';

// The outer shell gets a fixed script on stdin, never an interpolated SSH
// command line. Only the inner /bin/sh in the namespace interprets user code.
function literal(value: string): string {
  if (value.includes('\0')) throw new Error('NUL in sandbox argument');
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

const preamble = `set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin:"$HOME/.local/bin"
test "$(uname -s)" = Linux
test "$(id -u)" != 0`;

export class SshSandbox implements SandboxInstance {
  private readonly target: SshTransportConfig;
  private readonly dir: string;
  private ready?: Promise<void>;
  private stopped = false;
  private pending = new Set<Promise<SandboxExecResult>>();

  constructor(
    readonly name: string,
    readonly config: SandboxConfig
  ) {
    validateSshSandbox(config);
    this.target = { ...config.transport };
    this.dir = (this.target.workspace_root || '/tmp') + '/visor-' + randomUUID();
  }

  private async connect(
    script: string,
    timeout: number,
    maxBuffer: number,
    signal?: AbortSignal
  ): Promise<SandboxExecResult> {
    const t = this.target;
    const args = [
      '-T',
      '-F',
      '/dev/null',
      '-o',
      'BatchMode=yes',
      '-o',
      'LogLevel=ERROR',
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      'IdentityAgent=none',
      '-o',
      'ForwardAgent=no',
      '-o',
      'ClearAllForwardings=yes',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'GlobalKnownHostsFile=/dev/null',
      '-o',
      'UpdateHostKeys=no',
      '-o',
      'UserKnownHostsFile=' + t.known_hosts_file,
      '-o',
      'ConnectTimeout=10',
      '-o',
      'ServerAliveInterval=10',
      '-o',
      'ServerAliveCountMax=2',
      '-i',
      t.identity_file,
      '-p',
      String(t.port || 22),
      '-l',
      t.user,
      '--',
      t.host,
      'exec /bin/bash --noprofile --norc -s',
    ];
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const child = execFile(
        '/usr/bin/ssh',
        args,
        {
          signal,
          timeout,
          maxBuffer,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
          env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
        },
        (error, stdout, stderr) => {
          if (error && (error.killed || typeof error.code !== 'number' || error.code === 255)) {
            reject(
              new Error(
                signal?.aborted
                  ? 'SSH sandbox canceled'
                  : error.killed
                    ? 'SSH sandbox timed out'
                    : 'SSH sandbox transport failed (' + error.code + ')'
              )
            );
          } else {
            resolve({ stdout, stderr, exitCode: Number(error?.code ?? 0) });
          }
        }
      );
      // Early authentication or network failures can close the pipe before
      // the write completes. execFile still reports the authoritative exit.
      child.stdin?.on('error', () => {}).end(preamble + '\n' + script + '\n');
    });
  }

  private async prepare(): Promise<void> {
    const t = this.target;
    for (const file of [t.identity_file, t.known_hosts_file]) {
      const info = await stat(file);
      if (
        !info.isFile() ||
        !info.size ||
        (info.uid !== 0 && info.uid !== process.getuid?.()) ||
        info.mode & (file === t.identity_file ? 0o077 : 0o022)
      ) {
        throw new Error('SSH sandbox requires protected identity and known_hosts files');
      }
    }
    const root = t.workspace_root || '/tmp';
    const src = t.source;
    const setup = await this.connect(
      `for bin in bwrap timeout flock; do command -v "$bin" >/dev/null; done
test "$(realpath -e ${root})" = ${root}
${root === '/tmp' ? 'test -k /tmp' : `test "$(stat -c '%u:%a' ${root})" = "$(id -u):700"`}
${
  src
    ? `test -d ${src}
test "$(realpath -e ${src})" = ${src}`
    : ''
}
mkdir -m 700 -- ${this.dir}
cd ${this.dir}
trap 'cd /; rm -rf -- ${this.dir}' ERR
mkdir home workspace
printf '%s\\n' '127.0.0.1 localhost' '::1 localhost' > hosts
${src ? `timeout -k 3 90 cp -a --no-preserve=ownership --reflink=auto -- ${src}/. workspace/` : ''}
trap - ERR`,
      110000,
      65536
    );
    if (setup.exitCode !== 0 || setup.stdout) throw new Error('SSH sandbox setup failed');
  }

  async exec(options: SandboxExecOptions): Promise<SandboxExecResult> {
    if (this.stopped) throw new Error('SSH sandbox has stopped');
    if (Object.keys(options.env).length)
      throw new Error('SSH sandbox does not forward environment');
    const cmd = literal(options.command);
    const limit = options.timeoutMs || 600000;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2147000000)
      throw new Error('Invalid SSH timeout');
    const signal = options.signal;
    signal?.throwIfAborted();
    await (this.ready ??= this.prepare());
    if (this.stopped) throw new Error('SSH sandbox has stopped');
    const run = this.connect(
      `cd ${this.dir}
exec 9<.
flock -s 9
${this.target.exclusive ? 'exec 8<..\nflock -xn 8 || { echo "SSH sandbox busy" >&2; exit 75; }' : ''}
test "$(pwd -P)" = ${this.dir}
args=(--unshare-all --new-session --die-with-parent --clearenv
      --ro-bind /usr /usr --dev /dev --proc /proc --tmpfs /tmp
      --bind "$PWD/home" /home/visor
      ${this.config.read_only ? '--ro-bind' : '--bind'} "$PWD/workspace" /workspace
      --chdir /workspace --setenv HOME /home/visor --setenv TMPDIR /tmp
      --setenv PATH /usr/local/go/bin:/usr/local/bin:/usr/bin:/bin)
for d in /bin /lib /lib64; do
  if [[ -d "$d" ]]; then args+=(--ro-bind "$d" "$d"); fi
done
${
  this.config.network === true
    ? `args+=(--share-net)
for f in /etc/resolv.conf /etc/hosts /etc/ssl/certs /etc/pki/tls/certs; do
  if [[ -e "$f" ]]; then args+=(--ro-bind "$f" "$f"); fi
done`
    : 'args+=(--ro-bind "$PWD/hosts" /etc/hosts)'
}
exec timeout -k 2 ${limit / 1000}s bwrap "\${args[@]}" -- /bin/sh -c ${cmd} </dev/null`,
      limit + 15000,
      options.maxBuffer || 52428800,
      signal
    );
    this.pending.add(run);
    try {
      return await run;
    } finally {
      this.pending.delete(run);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (!this.ready) return;
    try {
      await this.ready;
    } catch {
      return;
    }
    await Promise.allSettled([...this.pending]);
    const result = await this.connect(
      `cd ${this.dir}
exec 9<.
flock -x -w 15 9
test "$(pwd -P)" = ${this.dir}
cd /
rm -rf --one-file-system -- ${this.dir}`,
      35000,
      65536
    );
    if (result.exitCode) throw new Error('SSH sandbox cleanup failed for ' + this.dir);
    this.ready = undefined;
  }
}
