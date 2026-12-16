'use strict';
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');

// Static Linux builds of the pinned Probe commit ship with this action.
const version = 'dca2cd322115eb317823f3d66edd681eb1a96cba';
const release = 'action-v0.1.202.2';
const builds = new Map([
  ['X64', ['x86_64', '4cce7f80bf16dc1893bc8d1824c53a1a4a4a4c2179f3e3b022130f9b911d810f']],
  ['ARM64', ['aarch64', 'c1268b81104f4e0ad09d3248bf7208bce53897f7bbc8713ad5c2b036bfeaa787']],
]);

function install(env, execute = execFileSync) {
  if (env.RUNNER_OS !== 'Linux' || !builds.has(env.RUNNER_ARCH))
    throw Error('Visor prepare requires Linux X64 or ARM64');
  const [arch, digest] = builds.get(env.RUNNER_ARCH);
  const asset = 'probe-' + version + '-' + arch + '-unknown-linux-musl';
  const dir = mkdtempSync(join(env.RUNNER_TEMP, 'visor-probe-'));
  try {
    const archive = join(dir, 'probe.tar.gz');
    const opts = { cwd: dir, env: { PATH: env.PATH }, timeout: 150000 };
    execute(
      'curl',
      [
        '-q',
        '-fsSL',
        '--proto',
        '=https',
        '--retry',
        '3',
        '--retry-max-time',
        '100',
        '--max-time',
        '60',
        'https://github.com/probelabs/visor/releases/download/' + release + '/' + asset + '.tar.gz',
        '-o',
        archive,
      ],
      opts
    );
    if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== digest)
      throw Error('Probe checksum mismatch');
    execute('tar', ['-xzf', archive, '--strip-components=1', asset + '/probe'], opts);
    rmSync(archive);
    const binary = join(dir, 'probe');
    execute(binary, ['--version'], opts);
    console.log('Verified Probe ' + version + ' for ' + arch);
    return binary;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
module.exports = { install };
