import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { QuestionStore } from '../../src/interactions/store';
import { decision } from '../../src/interactions/questions';

const owner = { team: 'T', channel: 'C', thread: '123', user: 'U' };
const fields = { title: 'Scope', questions: [{ id: 'scope', label: 'Scope', type: 'text' }] };
const data = {
  original: 'Draft',
  taskId: 'task',
  check: 'chat',
  outputs: {},
  configHash: 'version',
};

test('100 pending questions, two SQLite connections, stale cards and duplicate claims', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'visor-answers-'));
  const file = join(dir, 'test.db');
  const a = new Database(file),
    b = new Database(file);
  try {
    const first = new QuestionStore(a),
      other = new QuestionStore(b);
    const pending = Array.from({ length: 100 }, (_, i) => {
      const p = first.open(
        { ...owner, user: 'U' + i },
        { ...data, taskId: 'task' + i },
        decision(fields, { enabled: true })
      );
      first.attach(p, '1.' + i);
      return p;
    });
    expect(other.byId('T', 'U1', pending[0].id, 1)).toBeUndefined();
    expect(other.byId('X', 'U0', pending[0].id, 1)).toBeUndefined();
    expect(other.find({ ...owner, user: 'U1', thread: 'xyz' })).toBeUndefined();
    await Promise.all(
      pending.slice(0, 20).map(async p => {
        const stale = other.find(p)!;
        p.decision.answers.scope = 'narrow';
        expect(first.change(p, 'edit')).toBe(true);
        expect(other.change(stale, 'submit')).toBe(false);
        expect(other.change(p, 'submit')).toBe(true);
        expect(first.claim(p.id)?.decision.answers).toEqual({ scope: 'narrow' });
        expect(other.claim(p.id)).toBeUndefined();
        other.finish(p.id);
      })
    );
    const expired = pending[20];
    a.prepare('UPDATE interaction_requests SET expires=0 WHERE id=?').run(expired.id);
    expect(other.find(expired)).toBeUndefined();
    expect(other.change(expired, 'submit')).toBe(false);
    expect(other.expire()).toMatchObject([{ taskId: 'task20',channel: expired.channel, message:expired.message }]);
    expect(first.ready()).toEqual([]);
    expect(a.prepare('SELECT COUNT(*) AS n FROM interaction_requests').get()).toEqual({ n: 79 });
  } finally {
    a.close();
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
