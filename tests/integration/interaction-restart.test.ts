import { InteractionRun } from '../../src/interactions/run';
import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import { SqliteTaskStore } from '../../src/agent-protocol/task-store';
import { QuestionStore } from '../../src/interactions/store';
import { reply } from '../../src/interactions/questions';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
const owner = { team: 'T', channel: 'C', thread: '123.123', user: 'U' };
const execute = (run: InteractionRun) =>
  run.run(() =>
    new StateMachineExecutionEngine().executeChecks({
      checks: ['lookup', 'ask', 'finish'],
      outputFormat: 'json',
      showDetails: true,
      config: {
        version: '1.0',
        workspace: { enabled: false },
        checks: {
          lookup: { type: 'script', content: 'return { fact: "known" }' },
          ask: {
            type: 'human-input',
            depends_on: ['lookup'],
            prompt: 'What and why?',
            interaction: {
              enabled: true,
              questions: [
                {
                  id: 'choice',
                  type: 'single_choice',
                  label: 'Approach',
                  options: ['Config', 'Core'],
                },
                { id: 'reason', type: 'text', label: 'Reason' },
              ],
            },
          },
          finish: {
            type: 'script',
            depends_on: ['lookup', 'ask'],
            content: 'return { text: outputs.lookup.fact + " " + outputs.ask.answers.reason }',
          },
        },
      },
    } as any)
  );
test('resume on a new engine and database connection without re-running the lookup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'visor-checkpoint-'));
  const store = new SqliteTaskStore(join(dir, 'tasks.db'));
  try {
    await store.initialize();
    const first = new InteractionRun();
    const before = await execute(first);
    expect(first.waiting?.step).toBe('ask');
    expect((before.reviewSummary as any).history.finish).toBeUndefined();
    const db = new QuestionStore(store.getDatabase() as any);
    const p = db.open(
      owner,
      {
        check: 'ask',
        outputs: first.completed(),
        taskId: 't1',
        original: 'hello',
        configHash: 'a',
      },
      first.waiting!.decision
    );
    db.attach(p, '456.1');
    expect(p.outputs.lookup).toMatchObject({ fact: 'known' });
    expect(reply(p.decision, 'A')).toBe(true);
    expect(db.change(p, 'edit')).toBe(true);
    await store.shutdown();
    await store.initialize();
    const fresh = new QuestionStore(store.getDatabase() as any);
    expect(fresh.find({ ...owner, user: 'other' })).toBeUndefined();
    const read = fresh.find(owner)!;
    expect(read.decision.answers.choice).toBe('Config');
    expect(reply(read.decision, 'needs control')).toBe(true);
    expect(fresh.change(read, 'submit')).toBe(true);
    expect(fresh.change(p, 'submit')).toBe(false);
    const next = new InteractionRun(fresh.claim(read.id)!);
    expect(fresh.claim(read.id)).toBeUndefined();
    const after = await execute(next);
    expect((after.reviewSummary as any).history.finish).toEqual([
      expect.objectContaining({ text: 'known needs control' }),
    ]);
    expect((after.reviewSummary as any).history.lookup).toHaveLength(1);
    expect(next.waiting).toBeUndefined();
  } finally {
    await store.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
test('unattended yields a structured decision and never executes dependent writes', async () => {
  const result = await new StateMachineExecutionEngine().executeChecks({
    checks: ['lookup', 'ask', 'finish'],
    outputFormat: 'json',
    showDetails: true,
    config: {
      version: '1.0',
      workspace: { enabled: false },
      checks: {
        lookup: { type: 'script', content: 'return { fact: "observed" }' },
        ask: {
          type: 'human-input',
          depends_on: ['lookup'],
          prompt: 'Continue?',
          interaction: {
            enabled: true,
            unattended: 'return_needs_input',
            details_from: 'lookup.fact',
            questions: [{ id: 'ok', label: 'Proceed?', type: 'confirmation' }],
          },
        },
        finish: { type: 'script', depends_on: ['ask'], content: 'throw Error("should never run")' },
      },
    },
  } as any);
  expect(result.needs_input).toMatchObject({
    step: 'ask',
    form: { title: 'Continue?', evidence: 'observed' },
  });
  expect((result.reviewSummary as any).history.finish).toBeUndefined();
}, 30000);
