import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import { boundedArchive, extractArchive } from '../../src/sandbox/ssh-archive';
import { SshSandbox } from '../../src/sandbox/ssh-sandbox';

jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  execFile: jest.fn(),
}));

const root = mkdtempSync(join(tmpdir(), 'visor-archive-'));
const transport = {
  type: 'ssh',
  host: 'builder.example',
  user: 'worker',
  port: 9443,
  identity_file: join(root, 'identity'),
  known_hosts_file: join(root, 'hosts'),
  workspace_root: '/srv/jobs',
  exclusive: true,
} as const;
for (const f of [transport.identity_file, transport.known_hosts_file])
  writeFileSync(f, 'fixture', { mode: 0o600 });
const content = 'binary\0test $HOME $(echo hello)\n';
writeFileSync(join(root, 'example.txt'), content);
const archive = execFileSync('tar', ['-cf', '-', '-C', root, 'example.txt'], {
  env: { PATH: process.env.PATH, COPYFILE_DISABLE: '1' },
});
const sessions: Array<{ args: string[]; input: Buffer[] }> = [];
let rejectImport = false;
let sampleOutput = '';

beforeEach(() => {
  sessions.length = 0;
  rejectImport = false;
  sampleOutput = '';
  // Use an in-memory SSH peer. No executable is launched and no pin is opened.
  (execFile as unknown as jest.Mock).mockImplementation((file, args, options, done) => {
    expect(file).toBe('/usr/bin/ssh');
    expect(options.env).toEqual({ PATH: '/usr/bin:/bin', LC_ALL: 'C' });
    const input: Buffer[] = [];
    sessions.push({ args, input });
    const stdin = new Writable({
      write(data, _, cb) {
        input.push(data);
        cb();
      },
    });
    stdin.on('error', () => {});
    stdin.once('close', () =>
      done(rejectImport && args.at(-1).includes('bwrap') ? { code: 2 } : null, sampleOutput, '')
    );
    return { stdin };
  });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

function sandbox(opts = {}) {
  return new SshSandbox('remote', { engine: 'bubblewrap', transport, ...opts });
}

test('streams bytes unchanged using pinned SSH and a fresh offline namespace', async () => {
  const s = sandbox();
  await s.importArchive(
    Readable.from([archive.subarray(0, 43), archive.subarray(43, 899), archive.subarray(899)]),
    'tyk.repo_1'
  );
  await s.exec({ command: 'pwd', env: {}, timeoutMs: 1000, maxBuffer: 1000 });
  await s.stop();
  expect(sessions).toHaveLength(4);
  const [start, upload, exec, end] = sessions;
  expect(upload.args.slice(0, -1)).toEqual(start.args.slice(0, -1));
  expect(upload.args).toEqual(
    expect.arrayContaining([
      'StrictHostKeyChecking=yes',
      'ForwardAgent=no',
      'IdentityAgent=none',
      '9443',
    ])
  );
  expect(Buffer.concat(upload.input)).toEqual(archive);
  expect(upload.args.join(' ')).not.toContain('$(echo hello)');
  const script = upload.args.at(-1)!;
  expect(script).toContain('--unshare-all');
  expect(script).toContain('--clearenv');
  expect(script).toContain('--bind "$PWD/import" /workspace/tyk.repo_1');
  expect(script).toContain('flock -x 9');
  expect(script).toContain('flock -xn 8');
  expect(script).toContain('test ! -L workspace/tyk.repo_1');
  expect(script).not.toMatch(/--share-net|\$PWD\/home|\$PWD\/workspace/);
  for (const body of [script, extractArchive, Buffer.concat(exec.input).toString()])
    execFileSync('/bin/bash', ['-n'], { input: body });
  expect(Buffer.concat(exec.input).toString()).toContain('--bind "$PWD/workspace" /workspace');
  expect(Buffer.concat(end.input).toString()).toContain('rm -rf --one-file-system');
});

test('read-only source is rechecked and mounted only for commands, never copied or used for archive import', async () => {
  const s = sandbox({
    transport: { ...transport, source: '/srv/shared', source_mode: 'readonly' },
  });
  await s.importArchive(Readable.from([archive]), 'project');
  await s.exec({ command: 'ls /seed', env: {}, timeoutMs: 1000, maxBuffer: 1000 });
  await s.stop();
  const [setup, upload, exec, cleanup] = sessions;
  const init = Buffer.concat(setup.input).toString();
  const run = Buffer.concat(exec.input).toString();
  for (const script of [init, run]) {
    execFileSync('/bin/bash', ['-n'], { input: script });
    expect(script).toContain('test -d /srv/shared');
    expect(script).toContain('test "$(realpath -e /srv/shared)" = /srv/shared');
    expect(script).not.toContain('cp -a');
  }
  expect(run).toContain('--ro-bind /srv/shared /seed');
  expect(run).toContain('--bind "$PWD/workspace" /workspace');
  expect(upload.args.join(' ')).not.toMatch(/\/seed|\/srv\/shared/);
  expect(Buffer.concat(cleanup.input).toString()).not.toMatch(/\/seed|\/srv\/shared/);
});

test.each([undefined, 'copy'])(
  'source mode %p preserves workspace copy behavior',
  async source_mode => {
    const s = sandbox({ transport: { ...transport, source: '/srv/shared', source_mode } });
    await s.exec({ command: 'pwd', env: {}, timeoutMs: 1000, maxBuffer: 1000 });
    await s.stop();
    expect(Buffer.concat(sessions[0].input).toString()).toContain('-- /srv/shared/. workspace/');
    expect(Buffer.concat(sessions[1].input).toString()).not.toContain('/seed');
  }
);

test.each([
  '',
  '../foo',
  '.',
  '..',
  '/root',
  'repo\n',
  'a/b',
  'foo bar',
  'x;echo',
  '-v',
  'a'.repeat(129),
])('rejects invalid destinations before SSH %p', async slug => {
  const source = Readable.from([archive]);
  await expect(sandbox().importArchive(source, slug)).rejects.toThrow(/directory/);
  expect(source.destroyed).toBe(true);
  expect(sessions).toHaveLength(0);
});
test.each([{ read_only: true }, { network: true }])(
  'requires writable network-isolated sandbox %p',
  async opts => {
    await expect(sandbox(opts).importArchive(Readable.from([archive]), 'repo')).rejects.toThrow(
      /offline/
    );
    expect(sessions).toHaveLength(0);
  }
);
test.each([
  ['truncated', archive.subarray(0, 1024)],
  ['non-aligned', archive.subarray(0, archive.length - 1)],
  ['compressed', gzipSync(archive)],
  ['concatenated', Buffer.concat([archive, archive])],
  ['non-file', Buffer.from(archive).fill(54, 156, 157)],
])('discards job on %s archive', async (_, bytes) => {
  const s = sandbox();
  await expect(s.importArchive(Readable.from([bytes]), 'a')).rejects.toThrow(/archive|tar/);
  expect(Buffer.concat(sessions.at(-1)!.input).toString()).toContain('rm -rf --one-file-system');
  await expect(
    s.exec({ command: 'true', env: {}, timeoutMs: 1000, maxBuffer: 1000 })
  ).rejects.toThrow('stopped');
});

test('caps a stream at 512 MiB without holding the archive in memory', async () => {
  const block = Buffer.alloc(1024 * 1024);
  const first = Buffer.from(archive.subarray(0, 512));
  first.write((512 * block.length - 512).toString(8).padStart(11, '0') + '\0', 124, 'latin1');
  const source = Readable.from([first, ...Array(512).fill(block)]);
  let consumed = 0;
  const sink = new Writable({
    write(chunk, _, cb) {
      consumed += chunk.length;
      cb();
    },
  });
  await expect(pipeline(source, boundedArchive(), sink)).rejects.toThrow('512 MiB');
  expect(consumed).toBeLessThanOrEqual(512 * block.length);
});
test('discards a job even when a producer fails after sending a valid tar', async () => {
  const s = sandbox();
  const source = Readable.from(
    (async function* () {
      yield archive;
      throw Error('producer stopped');
    })()
  );
  await expect(s.importArchive(source, 'repo')).rejects.toThrow('producer stopped');
  expect(Buffer.concat(sessions.at(-1)!.input).toString()).toContain('rm -rf --one-file-system');
});
test('discards a job when the extractor fails', async () => {
  rejectImport = true;
  await expect(sandbox().importArchive(Readable.from([archive]), 'repo')).rejects.toThrow(
    'extraction failed'
  );
  expect(Buffer.concat(sessions.at(-1)!.input).toString()).toContain('rm -rf --one-file-system');
});

test('uses transient limits for setup, import and commands while keeping cleanup independent', async () => {
  const s = sandbox({ resources: { cpu: 1.5, memory: '3g' } });
  await s.importArchive(Readable.from([archive]), 'source');
  await s.exec({ command: 'pwd', env: {}, timeoutMs: 1000, maxBuffer: 1000 });
  await s.stop();
  expect(sessions).toHaveLength(4);
  for (const { args } of sessions.slice(0, 3)) {
    expect(args.at(-1)).toContain('systemd-run --user --scope');
    expect(args.at(-1)).toContain('CPUQuota=150% -p MemoryMax=3G -p TasksMax=512');
  }
  expect(sessions[3].args.at(-1)).not.toContain('systemd-run');
});

const pooled = { ...transport, resource_slice: 'jobs.slice' };

test('shared slice checks for an installed unit on every operation without per-command limits', async () => {
  const s = sandbox({ transport: pooled });
  await s.importArchive(Readable.from([archive]), 'source');
  await s.exec({ command: 'pwd', env: {}, timeoutMs: 1000, maxBuffer: 1000 });
  await s.stop();
  expect(sessions).toHaveLength(4);
  for (const { args } of sessions.slice(0, 3)) {
    const cmd = args.at(-1)!;
    expect(cmd).toContain(
      'test -n "$(/usr/bin/systemctl --user show --value -p FragmentPath jobs.slice)" && exec /usr/bin/systemd-run'
    );
    expect(cmd).toContain('--slice=jobs.slice');
    expect(cmd).not.toMatch(/CPUQuota|MemoryMax|TasksMax/);
    execFileSync('/bin/bash', ['-n'], { input: cmd });
  }
  expect(sessions[3].args.at(-1)).not.toContain('systemd');
});

test('sample reads aggregate counters over pinned SSH outside the scope without a workspace', async () => {
  const s = sandbox({ transport: pooled });
  sampleOutput = '2334\n123456789\n4\n';
  await expect(s.sampleResources()).resolves.toEqual({
    cpuUsec: 2334,
    memoryBytes: 123456789,
    tasks: 4,
  });
  await s.stop();
  expect(sessions).toHaveLength(1);
  const [{ args, input }] = sessions;
  expect(args).toContain('StrictHostKeyChecking=yes');
  expect(args.at(-1)).not.toContain('systemd-run');
  const script = Buffer.concat(input).toString();
  execFileSync('/bin/bash', ['-n'], { input: script });
  expect(script).toContain('ControlGroup jobs.slice');
  expect(script).toContain('cpu.stat');
  expect(script).toContain('memory.current pids.current');
  expect(script).not.toMatch(/mkdir|workspace|bwrap/);
});

test('sampling requires a slice and rejects partial or invalid readings', async () => {
  await expect(sandbox().sampleResources()).rejects.toThrow(/configured slice/);
  expect(sessions).toHaveLength(0);
  for (sampleOutput of ['', '12 23', 'missing 45 5', '12 2 -1', '12 34 5 unexpected']) {
    await expect(sandbox({ transport: pooled }).sampleResources()).rejects.toThrow(
      /sampling failed/
    );
  }
});
