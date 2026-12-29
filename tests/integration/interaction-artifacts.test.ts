import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { DraftStore, validateArtifacts } from '../../src/interactions/artifacts';
const owner = { team: 'T', channel: 'C', thread: 't', user: 'a' };
const policy = { files: ['draft.md', 'edits.patch'], version: '1' };
const scope = { repository: 'sample', commit: 'a'.repeat(40), config: 'cfg' };
const dir = mkdtempSync(join(tmpdir(), 'visor-drafts-'));
const database = join(dir, 'test.db');
let db = new Database(database);
const worker = () => {
  const cwd = mkdtempSync(join(dir, 'job-'));
  return {
    cwd,
    exec: async ({ command }: { command: string }) => {
      try {
        const stdout = execFileSync(
          '/bin/sh',
          [
            '-c',
            process.platform === 'darwin' ? command.replace('stat -c %h', 'stat -f %l') : command,
          ],
          { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
        );
        return { stdout, stderr: '', exitCode: 0 };
      } catch {
        return { stdout: '', stderr: '', exitCode: 1 };
      }
    },
  };
};
const finish = async () => ({ issues: [] });
afterAll(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  jest.restoreAllMocks();
  db.exec('DELETE FROM interaction_drafts');
});
test('fresh process restores only named drafts at 23h59m, never executes patch, expires at hard cap', async () => {
  const epoch = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(epoch);
  const a = worker(),
    content = 'a\nb\n$(touch unsafe) ⚙️';
  await new DraftStore(db).use(owner, policy, scope, a, async () => {
    writeFileSync(join(a.cwd, 'draft.md'), content);
    writeFileSync(join(a.cwd, 'edits.patch'), 'other');
    writeFileSync(join(a.cwd, '.env'), 'excluded');
    return finish();
  });
  db.close();
  rmSync(a.cwd, { recursive: true });
  db = new Database(database);
  const fresh = new DraftStore(db);
  for (const h of [24, 48, 72]) {
    clock.mockReturnValue(epoch + h * 3600000 - h * 60000);
    const b = worker();
    await fresh.use(owner, policy, scope, b, async () => {
      expect(readFileSync(join(b.cwd, 'draft.md'), 'utf8')).toBe(content);
      expect(readFileSync(join(b.cwd, 'edits.patch'), 'utf8')).toBe('other');
      expect(existsSync(join(b.cwd, 'unsafe'))).toBe(false);
      expect(existsSync(join(b.cwd, '.env'))).toBe(false);
      return finish();
    });
  }
  clock.mockReturnValue(epoch + 72 * 3600000);
  expect(fresh.sweep()).toBe(1);
});
test('lease, actor, tenant, revision, cancellation and integrity boundaries', async () => {
  const store = new DraftStore(db);
  await store.use(owner, policy, scope, worker(), async () => {
    expect(() => store.forget(owner)).toThrow(/busy/);
    await expect(store.use(owner, policy, scope, worker(), finish)).rejects.toThrow(/active/);
    return finish();
  });
  for (const change of [{ team: 'T2' }, { user: 'b' }, { thread: 'b' }, { channel: 'b' }])
    expect(store.forget({ ...owner, ...change })).toBe(0);
  await expect(
    store.use(owner, policy, { ...scope, commit: 'b'.repeat(40) }, worker(), finish)
  ).rejects.toThrow(/revision/);
  db.exec("UPDATE interaction_drafts SET data='bad'");
  await expect(store.use(owner, policy, scope, worker(), finish)).rejects.toThrow(/damaged/);
  expect(store.forget(owner)).toBe(1);
});
test('rejects links, unapproved files, oversized data and sensitive content without retaining them', async () => {
  const store = new DraftStore(db);
  for (const path of ['../x.md', 'file.sh', '.env', 'secret.txt', '*'])
    expect(() => validateArtifacts({ ...policy, files: [path] })).toThrow();
  for (const content of ['link', 'x'.repeat(32769), 'password=example']) {
    const a = worker(),
      f = join(a.cwd, 'draft.md');
    if (content === 'link') symlinkSync(database, f);
    else writeFileSync(f, content);
    await expect(store.use(owner, policy, scope, a, finish)).rejects.toThrow();
    expect(store.forget(owner)).toBe(0);
  }
});
