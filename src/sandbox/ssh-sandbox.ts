import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { boundedArchive, extractArchive } from './ssh-archive';
import { validateSshSandbox } from './ssh-config';
import type {
  SandboxConfig,
  SandboxExecOptions,
  SandboxExecResult,
  SandboxInstance,
  SshTransportConfig,
} from './types';

// Quote remote shell arguments. Only the inner shell in the namespace
// interprets user commands. Archive streams never enter a command line.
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
  private readonly scope: string;
  private ready?: Promise<void>;
  private stopped = false;
  private pending = new Set<Promise<SandboxExecResult>>();

  constructor(
    readonly name: string,
    readonly config: SandboxConfig
  ) {
    validateSshSandbox(config);
    this.target = { ...config.transport };
    const slice = this.target.resource_slice;
    const r = config.resources;
    // systemd-run creates missing slices implicitly. Require a provisioned
    // unit before every operation so a typo cannot silently drop the policy.
    const check = slice
      ? `test -n "$(/usr/bin/systemctl --user show --value -p FragmentPath ${slice})" && `
      : '';
    const limits = r
      ? ` -p CPUQuota=${Math.floor(r.cpu! * 100)}% -p MemoryMax=${r.memory!.toUpperCase()} -p TasksMax=512`
      : '';
    this.scope =
      slice || r
        ? check +
          'exec /usr/bin/systemd-run --user --scope --quiet --description=Visor' +
          (slice ? ' --slice=' + slice : '') +
          limits +
          ' -- '
        : 'exec ';
    this.dir = (this.target.workspace_root || '/tmp') + '/visor-' + randomUUID();
  }

  private async connect(
    script: string,
    timeout: number,
    maxBuffer: number,
    options: { signal?: AbortSignal; archive?: Readable; outsideSlice?: boolean } = {}
  ): Promise<SandboxExecResult> {
    const t = this.target;
    const { signal, archive } = options;
    // Collection and cleanup must work independently of the resource budget.
    const scope = options.outsideSlice ? 'exec ' : this.scope;
    const body = preamble + '\n' + script + '\n';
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
      scope + '/bin/bash --noprofile --norc ' + (archive ? '-c ' + literal(body) : '-s'),
    ];
    signal?.throwIfAborted();
    let upload: Promise<void> | undefined;
    const result = new Promise<SandboxExecResult>((resolve, reject) => {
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
      if (archive) {
        upload = pipeline(archive, boundedArchive(), child.stdin!);
      } else {
        // Early failures can close the pipe. execFile reports the authoritative exit.
        child.stdin?.on('error', () => {}).end(body);
      }
    });
    if (!upload) return result;
    const [sent, remote] = await Promise.allSettled([upload, result]);
    if (remote.status === 'rejected') throw remote.reason;
    if (sent.status === 'rejected') throw sent.reason;
    return remote.value;
  }

  private async checkIdentity(): Promise<void> {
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
  }

  /** Aggregate cgroup v2 counters. Sampling never creates a workspace. */
  async sampleResources(): Promise<{ cpuUsec: number; memoryBytes: number; tasks: number }> {
    const slice = this.target.resource_slice;
    if (!slice) throw Error('SSH resource sampling requires a configured slice');
    await this.checkIdentity();
    const result = await this.connect(
      `cg=$(/usr/bin/systemctl --user show --value -p ControlGroup ${slice})
[[ "$cg" == /*/${slice} ]]
cd "/sys/fs/cgroup$cg"
awk '$1 == "usage_usec" {print $2}' cpu.stat
cat memory.current pids.current`,
      15000,
      1024,
      { outsideSlice: true }
    );
    const fields = result.stdout.trim().split(/\s+/);
    if (
      result.exitCode ||
      fields.length !== 3 ||
      fields.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    )
      throw Error('SSH resource sampling failed');
    const [cpuUsec, memoryBytes, tasks] = fields.map(Number);
    return { cpuUsec, memoryBytes, tasks };
  }

  private checkSource(): string {
    const src = this.target.source;
    return src
      ? `test -d ${src}
test "$(realpath -e ${src})" = ${src}`
      : '';
  }

  private async prepare(): Promise<void> {
    await this.checkIdentity();
    const t = this.target;
    const root = t.workspace_root || '/tmp';
    const src = t.source;
    const setup = await this.connect(
      `for bin in bwrap timeout flock; do command -v "$bin" >/dev/null; done
test "$(realpath -e ${root})" = ${root}
${root === '/tmp' ? 'test -k /tmp' : `test "$(stat -c '%u:%a' ${root})" = "$(id -u):700"`}
${this.checkSource()}
mkdir -m 700 -- ${this.dir}
cd ${this.dir}
trap 'cd /; rm -rf -- ${this.dir}' ERR
mkdir home workspace
printf '%s\\n' '127.0.0.1 localhost' '::1 localhost' > hosts
${src && t.source_mode !== 'readonly' ? `timeout -k 3 90 cp -a --no-preserve=ownership --reflink=auto -- ${src}/. workspace/` : ''}
trap - ERR`,
      110000,
      65536
    );
    if (setup.exitCode !== 0 || setup.stdout) throw new Error('SSH sandbox setup failed');
  }

  private setupNamespace(lock: 's' | 'x', mounts: string): string {
    return `cd ${this.dir}
exec 9<.
flock -${lock} 9
${this.target.exclusive ? 'exec 8<..\nflock -xn 8 || { echo "SSH sandbox busy" >&2; exit 75; }' : ''}
test "$(pwd -P)" = ${this.dir}
args=(--unshare-all --new-session --die-with-parent --clearenv
      --ro-bind /usr /usr --dev /dev --tmpfs /tmp
      ${mounts}
      --setenv PATH /usr/local/go/bin:/usr/local/bin:/usr/bin:/bin)
for d in /bin /lib /lib64; do
  if [[ -d "$d" ]]; then args+=(--ro-bind "$d" "$d"); fi
done`;
  }

  /** Import one uncompressed source snapshot before running workspace commands. */
  async importArchive(source: Readable, directory: string): Promise<void> {
    // A producer can fail while SSH is still preparing the workspace. Pipeline
    // observes the stored stream error when it attaches.
    const earlyError = () => {};
    source.on('error', earlyError);
    try {
      if (this.stopped) throw new Error('SSH sandbox has stopped');
      if (this.config.read_only || this.config.network)
        throw new Error('SSH archive requires a writable offline sandbox');
      if (typeof directory !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(directory))
        throw new Error('Invalid SSH archive directory');
      await (this.ready ??= this.prepare());
      if (this.stopped) throw new Error('SSH sandbox has stopped');
      const dest = '/workspace/' + directory;
      const mounts = `--bind "$PWD/import" ${dest} --chdir ${dest}`;
      const run = this.connect(
        `${this.setupNamespace('x', mounts)}
test ! -e workspace/${directory} && test ! -L workspace/${directory} || exit 1
mkdir -m 700 -- import
trap 'rm -rf --one-file-system -- import' EXIT
timeout -k 2 300 bwrap "\${args[@]}" -- /bin/bash --noprofile --norc -c ${literal(extractArchive)}
mv -T -- import workspace/${directory}`,
        315000,
        65536,
        { archive: source }
      );
      this.pending.add(run);
      try {
        const result = await run;
        if (result.exitCode !== 0 || result.stdout)
          throw new Error('SSH archive extraction failed');
      } finally {
        this.pending.delete(run);
      }
    } catch (error) {
      source.destroy();
      // A failed producer may have already sent a valid prefix. Discard the
      // entire job before returning, even if remote tar accepted that prefix.
      await this.stop();
      throw error;
    } finally {
      source.off('error', earlyError);
    }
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
    const seed = this.target.source_mode === 'readonly' ? this.target.source : undefined;
    const mounts = `--proc /proc
      ${seed ? `--ro-bind ${seed} /seed` : ''}
      --bind "$PWD/home" /home/visor
      ${this.config.read_only ? '--ro-bind' : '--bind'} "$PWD/workspace" /workspace
      --chdir /workspace --setenv HOME /home/visor --setenv TMPDIR /tmp`;
    const run = this.connect(
      `${this.setupNamespace('s', mounts)}
${seed ? this.checkSource() : ''}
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
      { signal }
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
      65536,
      { outsideSlice: true }
    );
    if (result.exitCode) throw new Error('SSH sandbox cleanup failed for ' + this.dir);
    this.ready = undefined;
  }
}
