import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { ReviewSummary } from '../reviewer';
import type { GitCheckoutOutput, WorktreeInfo } from '../types/git-checkout';
import type { SandboxInstance } from './types';

const git = promisify(execFile);
const gitEnv = () => ({
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_NO_LAZY_FETCH: '1',
  GIT_TERMINAL_PROMPT: '0',
});

// Only the real git-checkout provider registers a source. Never open a path
// from workflow output, which can be transformed, mocked or replayed.
export class SandboxCheckouts {
  private readonly sources = new Map<string, WorktreeInfo>();

  record(id: string, worktree: WorktreeInfo): void {
    this.sources.set(id, { ...worktree, metadata: { ...worktree.metadata } });
  }

  async transfer(
    id: string,
    dependency: ReviewSummary | undefined,
    target: SandboxInstance
  ): Promise<void> {
    const tree = this.sources.get(id);
    const output = dependency?.output as GitCheckoutOutput | undefined;
    if (
      !tree ||
      dependency?.issues?.length ||
      output?.success !== true ||
      output.is_worktree !== true ||
      output.skipped ||
      output.error ||
      output.path !== tree.path ||
      output.worktree_id !== tree.id ||
      output.commit !== tree.commit ||
      output.repository !== tree.metadata.repository ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(tree.commit)
    )
      throw new Error(`Missing or mismatched git-checkout evidence for '${id}'`);
    if (typeof target.importArchive !== 'function')
      throw new Error('Sandbox does not support checkout imports');

    // Do not block a git process on a full pipe while waiting for admission.
    await target.waitForSlot?.();
    const [root, bare] = await Promise.all([
      realpath(tree.path),
      realpath(tree.metadata.bare_repo_path),
    ]);
    const { stdout } = await git(
      'git',
      ['-C', root, 'rev-parse', '--show-toplevel', '--git-common-dir', 'HEAD'],
      {
        env: gitEnv(),
        timeout: 10000,
      }
    );
    const [top, common, head] = stdout.trimEnd().split('\n');
    if (
      !top ||
      !common ||
      head !== tree.commit ||
      (await realpath(top)) !== root ||
      (await realpath(resolve(root, common))) !== bare
    ) {
      throw new Error(`Checkout '${id}' moved or changed before transfer`);
    }

    // Use the object database, not the working tree. No uncommitted files,
    // checkout metadata or controller environment cross the transport.
    const producer = spawn('git', ['--git-dir', bare, 'archive', '--format=tar', tree.commit], {
      stdio: ['ignore', 'pipe', 'ignore'],
      env: gitEnv(),
      timeout: 450000,
    });
    try {
      const [[code]] = await Promise.all([
        once(producer, 'close'),
        target.importArchive(producer.stdout, id),
      ]);
      if (code !== 0) throw new Error(`Could not archive checkout '${id}'`);
    } finally {
      if (producer.exitCode === null && producer.signalCode === null) producer.kill();
    }
  }
}
