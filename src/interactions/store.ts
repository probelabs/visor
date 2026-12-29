import type Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import type { Decision } from './questions';

export interface Owner {
  team: string;
  channel: string;
  thread: string;
  user: string;
}
export interface ResumeData {
  check: string;
  configHash: string;
  original: string;
  outputs: Record<string, unknown>;
  context?: string;
  route?: { intent: string; topic: string; skills: string[]; tags: string[] };
  taskId: string;
  openedAt?: number;
  replyAfter?: number;
  automation?: {
    job: string;
    digest: string;
    triggeredAt?: number;
    scheduleId?: string;
    test?: boolean;
  };
  teams?: import('../teams/adapter').TeamsMessageInfo;
  prior?: { title: string; replyText?: string; answers: Record<string, string> }[];
}
export interface Pending extends Owner, ResumeData {
  id: string;
  rev: number;
  expires: number;
  message: string;
  decision: Decision;
  status: 'waiting' | 'ready' | 'running' | 'failed';
}

// Same connection as SqliteTaskStore. The guarded transition to ready IS the
// durable queue entry. No task output is sent to Slack by this store.
export class QuestionStore {
  constructor(private db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS interaction_requests(
      id TEXT PRIMARY KEY, team TEXT NOT NULL, channel TEXT NOT NULL, thread TEXT NOT NULL,
      user TEXT NOT NULL, rev INTEGER NOT NULL, expires INTEGER NOT NULL,
      message TEXT NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS active_interaction ON interaction_requests(team,channel,thread,user)
        WHERE status IN ('waiting','ready');
      CREATE INDEX IF NOT EXISTS interaction_expiry ON interaction_requests(expires);`);
  }
  private parse(row: unknown): Pending | undefined {
    if (!row) return;
    const { payload, ...fields } = row as Pending & { payload: string };
    return { ...JSON.parse(payload), ...fields };
  }
  open(owner: Owner, data: ResumeData, decision: Decision, seconds = 86400) {
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 604800)
      throw Error('Interaction timeout must be 1 to 604800 seconds');
    const id = randomUUID();
    const raw = JSON.stringify({ ...data, openedAt: Date.now(), decision });
    if (Buffer.byteLength(raw) > 1024 * 1024) throw Error('Interaction checkpoint exceeds 1 MiB');
    const row = {
      ...owner,
      id,
      rev: 1,
      expires: Date.now() + seconds * 1000,
      status: 'waiting',
      message: '',
      payload: raw,
    };
    this.db
      .prepare(
        'INSERT INTO interaction_requests VALUES (@id,@team,@channel,@thread,@user,@rev,@expires,@message,@status,@payload)'
      )
      .run(row);
    return this.parse(row)!;
  }
  pendingJob(job: string) {
    return !!this.db
      .prepare(
        "SELECT id FROM interaction_requests WHERE json_extract(payload,'$.automation.job')=? AND status IN ('waiting','ready','running') LIMIT 1"
      )
      .get(job);
  }
  attach(p: Pending, message: string, root = false) {
    if (
      !message ||
      !this.db
        .prepare(
          "UPDATE interaction_requests SET message=?,thread=CASE WHEN ?=1 THEN ? ELSE thread END WHERE id=? AND message='' AND status='waiting'"
        )
        .run(message, Number(root), message, p.id).changes
    )
      throw Error('Cannot attach interaction card');
    p.message = message;
    if (root) p.thread = message;
  }
  replaceCard(p: Pending, message: string) {
    this.db
      .prepare(
        "UPDATE interaction_requests SET message=? WHERE id=? AND rev=? AND status='waiting'"
      )
      .run(message, p.id, p.rev);
  }
  find(o: Owner) {
    return this.parse(
      this.db
        .prepare(
          "SELECT * FROM interaction_requests WHERE team=@team AND channel=@channel AND thread=@thread AND user=@user AND status='waiting' AND message!='' AND expires>@now"
        )
        .get({ ...o, now: Date.now() })
    );
  }
  byId(team: string, user: string, id: string, rev: number) {
    return this.parse(
      this.db
        .prepare(
          "SELECT * FROM interaction_requests WHERE team=? AND user=? AND id=? AND rev=? AND status='waiting' AND message!='' AND expires>?"
        )
        .get(team, user, id, rev, Date.now())
    );
  }
  change(p: Pending, op: 'edit' | 'submit' | 'cancel') {
    const { id, rev, decision } = p;
    const result =
      op === 'cancel'
        ? this.db
            .prepare(
              "DELETE FROM interaction_requests WHERE id=? AND rev=? AND status='waiting' AND expires>?"
            )
            .run(id, rev, Date.now())
        : this.db
            .prepare(
              "UPDATE interaction_requests SET rev=rev+1,payload=json_set(payload,'$.decision',json(?)),status=? WHERE id=? AND rev=? AND status='waiting' AND expires>?"
            )
            .run(
              JSON.stringify(decision),
              op === 'submit' ? 'ready' : 'waiting',
              id,
              rev,
              Date.now()
            );
    if (!result.changes) return false;
    p.rev++;
    if (op === 'submit') p.status = 'ready';
    return true;
  }
  // A card without an acknowledged message ID cannot safely be replayed.
  abandonUndelivered(teams = false) {
    return this.db
      .prepare(
        `DELETE FROM interaction_requests WHERE status='waiting' AND message='' AND (team LIKE 'teams:%')=? AND json_extract(payload,'$.openedAt') < ? RETURNING json_extract(payload,'$.taskId') AS taskId`
      )
      .all(Number(teams), Date.now() - 120000) as { taskId: string }[];
  }
  ready(teams = false) {
    return this.db
      .prepare(
        "SELECT id FROM interaction_requests WHERE status='ready' AND expires>? AND (team LIKE 'teams:%')=? LIMIT 10"
      )
      .all(Date.now(), Number(teams)) as { id: string }[];
  }
  claim(id: string) {
    return this.parse(
      this.db
        .prepare(
          "UPDATE interaction_requests SET status='running',payload=json_set(payload,'$.claimedAt',?) WHERE id=? AND status='ready' AND expires>? RETURNING *"
        )
        .get(Date.now(), id, Date.now())
    );
  }
  finish(id: string) {
    this.db.prepare('DELETE FROM interaction_requests WHERE id=?').run(id);
  }
  abandonClaimed(teams = false) {
    // Lost executor between claim and trackExecution. Never replay an
    // uncertain action. A new question on the same task owns the wait.
    return this.db
      .prepare(
        `DELETE FROM interaction_requests AS lost
      WHERE status='running' AND (team LIKE 'teams:%')=?
      AND json_extract(payload,'$.claimedAt')<?
      AND json_extract(payload,'$.taskId') IN (SELECT id FROM agent_tasks WHERE state='input_required')
      AND NOT EXISTS (SELECT 1 FROM interaction_requests AS live
        WHERE live.id!=lost.id AND json_extract(live.payload,'$.taskId')=json_extract(lost.payload,'$.taskId'))
      RETURNING json_extract(payload,'$.taskId') as taskId`
      )
      .all(Number(teams), Date.now() - 120000) as { taskId: string }[];
  }
  interrupted() {
    // A lost executor may have already performed effects. Never automatically
    // dispatch a running record a second time.
    return this.db
      .prepare(
        "DELETE FROM interaction_requests WHERE status='running' AND json_extract(payload,'$.taskId') IN (SELECT id FROM agent_tasks WHERE state IN ('failed','completed','canceled'))"
      )
      .run();
  }
  expire(teams = false) {
    return this.db
      .prepare(
        "DELETE FROM interaction_requests WHERE expires<=? AND (team LIKE 'teams:%')=? AND status!='running' RETURNING json_extract(payload,'$.taskId') AS taskId,channel,message"
      )
      .all(Date.now(), Number(teams)) as { taskId: string; channel: string; message: string }[];
  }
}
