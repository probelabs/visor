import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { Owner } from './store';
import type { SandboxInstance } from '../sandbox/types';
import { emitImmediateSpan } from '../telemetry/trace-helpers';

export interface ArtifactPolicy {
  /** Literal inert files at the sandbox root. No paths, globs or launch scripts. */
  files: string[];
  /** Idle lifetime in seconds, capped at 24 hours. */
  ttl?: number;
  /** Change when updating the toolchain or workspace contract. */
  version: string;
}
type Target = Pick<SandboxInstance, 'exec'>;
type Item = Record<string, string>;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const limit = 32768;
export function validateArtifacts(cfg: ArtifactPolicy) {
  const ttl = cfg.ttl ?? 86400;
  if (
    !Number.isSafeInteger(ttl) ||
    ttl < 1 ||
    ttl > 86400 ||
    !Array.isArray(cfg.files) ||
    cfg.files.length === 0 ||
    cfg.files.length > 8 ||
    new Set(cfg.files).size !== cfg.files.length ||
    !cfg.files.every(
      f =>
        typeof f === 'string' &&
        /^[a-zA-Z][a-zA-Z0-9_-]{0,48}\.(md|txt|patch|diff)$/.test(f) &&
        !/(secret|credential|license|password|token|private)/i.test(f)
    ) ||
    typeof cfg.version !== 'string' ||
    !cfg.version.trim() ||
    cfg.version.length > 80
  )
    throw Error('Invalid sandbox checkpoint policy');
}
function checked(encoded: string) {
  const data = Buffer.from(encoded, 'base64');
  if (data.length > limit || data.toString('base64') !== encoded)
    throw Error('Invalid or oversized draft');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  if (
    /\x00|-----BEGIN [A-Z ]*PRIVATE KEY|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:api[_-]?key|password|token|secret)\s*[:=]\s*\S+|\b(?:ghp_|github_pat_|xox[baprs]-|AKIA)[A-Za-z0-9_-]{12,}/i.test(
      text
    )
  )
    throw Error('Refusing to retain sensitive draft');
}
async function exec(target: Target, command: string) {
  const r = await target.exec({ command, env: {}, timeoutMs: 15000, maxBuffer: 65536 });
  if (r.exitCode !== 0)
    throw Error(
      'Unable to transfer selected drafts safely. Reopen the original revision or start a fresh thread.'
    );
  return r.stdout.trim();
}
async function load(target: Target, cfg: ArtifactPolicy) {
  const result: Item = {};
  for (const f of cfg.files) {
    const out = await exec(
      target,
      `set -eu
file=./${f}
test ! -L "$file"
if test -e "$file"; then
  test -f "$file"
  test "$(stat -c %h "$file")" = 1
  test "$(wc -c < "$file")" -le 32768
  printf :
  base64 < "$file"
fi`
    );
    if (!out) continue;
    if (!out.startsWith(':')) throw Error('Invalid remote draft response');
    const data = out.slice(1).replace(/\s/g, '');
    checked(data);
    result[f] = data;
  }
  return result;
}
async function restore(target: Target, cfg: ArtifactPolicy, files: Item) {
  for (const [file, encoded] of Object.entries(files)) {
    if (!cfg.files.includes(file)) throw Error('Draft no longer permitted');
    checked(encoded);
    // No file contents or workspace paths are evaluated as shell commands.
    await exec(
      target,
      'set -Ce; umask 077; test ! -L ./' +
        file +
        '; test ! -e ./' +
        file +
        '; printf %s "' +
        encoded +
        '" | base64 -d > ./' +
        file
    );
  }
}
export class DraftStore {
  constructor(private db: Database.Database) {
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS interaction_drafts (id TEXT PRIMARY KEY, team TEXT NOT NULL, owner TEXT NOT NULL, revision TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, token TEXT NOT NULL, lease INTEGER NOT NULL, data TEXT NOT NULL, digest TEXT NOT NULL)'
    );
  }
  sweep() {
    return this.db
      .prepare('DELETE FROM interaction_drafts WHERE expires<=? AND lease<=?')
      .run(Date.now(), Date.now()).changes;
  }
  forget(owner: Owner) {
    const key = this.key(owner);
    return this.db
      .transaction(() => {
        if (
          this.db
            .prepare('SELECT 1 FROM interaction_drafts WHERE owner=? AND lease>?')
            .get(key, Date.now())
        )
          throw Error('Workspace is busy');
        return this.db.prepare('DELETE FROM interaction_drafts WHERE owner=?').run(key).changes;
      })
      .immediate();
  }
  private key(o: Owner) {
    const fields = [o.team, o.channel, o.thread, o.user];
    if (!fields.every(v => typeof v === 'string' && v)) throw Error('Missing draft owner');
    return hash(JSON.stringify(fields));
  }
  async use<T extends { issues?: unknown[]; output?: unknown }>(
    owner: Owner,
    policy: ArtifactPolicy,
    scope: { repository: string; commit: string; config: string },
    target: Target,
    run: () => Promise<T>
  ) {
    validateArtifacts(policy);
    if (!scope.repository || !scope.config || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(scope.commit))
      throw Error('Missing verified checkpoint revision');
    const user = this.key(owner),
      team = hash(owner.team);
    const id = hash(JSON.stringify([user, scope.repository]));
    const revision = hash(
      JSON.stringify([scope.commit, scope.config, policy.version, policy.files])
    );
    const token = randomUUID();
    const now = Date.now(),
      ttl = (policy.ttl ?? 86400) * 1000,
      lease = 90000;
    const row = this.db
      .transaction(() => {
        this.sweep();
        const saved = this.db
          .prepare('SELECT revision,created,data,digest,lease FROM interaction_drafts WHERE id=?')
          .get(id) as
          | { revision: string; created: number; data: string; digest: string; lease: number }
          | undefined;
        if (saved?.lease && saved.lease > now)
          throw Error('Another edit is active in this workspace. Retry when it finishes.');
        if (saved && (saved.revision !== revision || hash(saved.data) !== saved.digest))
          throw Error(
            'Draft revision changed or checkpoint damaged. Use the original revision, forget workspace or start another thread.'
          );
        if (!saved) {
          const quota = this.db
            .prepare(
              'SELECT count(*) AS total, count(CASE WHEN team=? THEN 1 END) AS member FROM interaction_drafts'
            )
            .get(team) as { total: number; member: number };
          if (quota.total >= 256 || quota.member >= 100) throw Error('Draft quota reached');
          this.db
            .prepare('INSERT INTO interaction_drafts VALUES(?,?,?,?,?,?,?,?,?,?)')
            .run(id, team, user, revision, now, now + ttl, token, now + lease, '{}', hash('{}'));
        } else
          this.db
            .prepare('UPDATE interaction_drafts SET token=?,lease=? WHERE id=?')
            .run(token, now + lease, id);
        return saved;
      })
      .immediate();
    const timer = setInterval(() => {
      try {
        this.db
          .prepare('UPDATE interaction_drafts SET lease=? WHERE id=? AND token=?')
          .run(Date.now() + lease, id, token);
      } catch {
        /* commit verifies ownership */
      }
    }, 30000);
    timer.unref();
    let saved = false;
    try {
      if (row) await restore(target, policy, JSON.parse(row.data));
      const result = await run();
      if (result.issues?.length || (result.output as { success?: boolean })?.success === false)
        return result;
      const files = await load(target, policy),
        data = JSON.stringify(files);
      const expires = Math.min(Date.now() + ttl, (row?.created ?? now) + 72 * 3600000);
      if (
        expires <= Date.now() ||
        !this.db
          .prepare(
            'UPDATE interaction_drafts SET data=?,digest=?,expires=?,lease=0,token=? WHERE id=? AND token=? AND lease>?'
          )
          .run(data, hash(data), expires, '', id, token, Date.now()).changes
      )
        throw Error('Draft lease expired. No changes saved.');
      saved = true;
      emitImmediateSpan('visor.interaction.drafts', {
        'interaction.restored': !!row,
        'interaction.files': Object.keys(files).length,
        'interaction.bytes': Buffer.byteLength(data),
      });
      return result;
    } finally {
      clearInterval(timer);
      if (!saved)
        this.db
          .prepare(
            row
              ? 'UPDATE interaction_drafts SET lease=0 WHERE id=? AND token=?'
              : 'DELETE FROM interaction_drafts WHERE id=? AND token=?'
          )
          .run(id, token);
    }
  }
}
