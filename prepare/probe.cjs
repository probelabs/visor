'use strict';
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');

const version = 'v0.6.0-rc348';
const builds = new Map([
  ['X64', ['x86_64', 'f0ea6a6f0ece44ccd4ebd621553a89faf01b77d836ee0ff8603b3e3b3ed9cc51']],
  ['ARM64', ['aarch64', '245b18f1b692f566e2cce1a0e3333271ba8e2f4712e9a74b924069c277c8c5ca']],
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
        'https://github.com/probelabs/probe/releases/download/' + version + '/' + asset + '.tar.gz',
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
