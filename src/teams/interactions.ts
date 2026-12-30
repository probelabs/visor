import type { TeamsMessageInfo } from './adapter';
import type { TeamsClient } from './client';
import type { TaskStore } from '../agent-protocol/task-store';
import type { InteractionRun } from '../interactions/run';
import { QuestionStore, type Pending } from '../interactions/store';
import { recordInteraction } from '../interactions/events';
import { choices, missing, reply, setAnswer } from '../interactions/questions';
import { logger } from '../logger';

function scope(msg: TeamsMessageInfo) {
  return {
    team: 'teams:' + msg.tenantId,
    user: msg.from.id,
    channel: msg.conversationId,
    thread:
      msg.conversationType === 'channel' ? msg.replyToId || msg.activityId : msg.conversationId,
  };
}
const confirm = (p: Pending) => 'confirm ' + p.id.slice(0, 8) + '-' + p.rev;
const plain = (v: string) => v.replace(/[<>*_~\[\]`]/g, ' ');
export function teamsQuestion(p: Pending) {
  const d = p.decision;
  const label = (q: (typeof d.form.questions)[number]) =>
    q.hint ? q.label + '\n' + plain(q.hint) : q.label;
  const fields = d.form.questions.map(q => {
    const items = choices(q);
    const selected = d.answers[q.id]?.split('\n') || [];
    const common = { id: 'q_' + q.id, label: label(q) };
    if (!items.length || q.allow_custom)
      return {
        ...common,
        type: 'Input.Text',
        maxLength: 1500,
        value: d.answers[q.id] || '',
        placeholder: items.join(' / ') || undefined,
      };
    return {
      ...common,
      type: 'Input.ChoiceSet',
      choices: items.map((title, i) => ({ title, value: String(i) })),
      value: items.flatMap((x, i) => (selected.includes(x) ? [String(i)] : [])).join(','),
      isMultiSelect: q.type === 'multiple_choice',
    };
  });
  const lines = d.form.questions.map(
    q =>
      q.id +
      ' — ' +
      label(q) +
      ' ' +
      choices(q).join(' / ') +
      (d.answers[q.id] ? ' → ' + d.answers[q.id] : '')
  );
  const title = plain(d.form.title);
  const action = (op: string, title: string) => ({
    type: 'Action.Submit',
    title,
    data: { visor: { id: p.id, rev: p.rev, op } },
  });
  const text = [
    title,
    ...lines.map(plain),
    d.review
      ? 'Send ' + confirm(p) + ' to confirm or stop to cancel.'
      : 'Reply with field: answer or stop to cancel.',
  ].join('\n');
  const card = {
    type: 'AdaptiveCard',
    version: '1.3',
    fallbackText: text,
    body: [
      { type: 'TextBlock', text: title, wrap: true, weight: 'Bolder' },
      ...(p.context ? [{ type: 'TextBlock', text: plain(p.context), wrap: true }] : []),
      ...(d.review
        ? lines.map(line => ({ type: 'TextBlock', text: plain(line), wrap: true }))
        : fields),
    ],
    actions: d.review
      ? [action('confirm', 'Confirm answers'), action('edit', 'Edit'), action('stop', 'Stop')]
      : [action('review', 'Review answers'), action('stop', 'Stop')],
  };
  if (Buffer.byteLength(JSON.stringify({ card, text })) > 25000)
    throw Error('Teams question exceeds the message limit');
  return { text, card };
}

export class TeamsInteractions {
  readonly store: QuestionStore;
  constructor(
    private tasks: TaskStore,
    private client: TeamsClient,
    private allowed: (m: TeamsMessageInfo) => boolean,
    private hash: () => string,
    private resume: (p: Pending) => Promise<void>
  ) {
    this.store = new QuestionStore((tasks as any).getDatabase());
  }
  async open(run: InteractionRun, msg: TeamsMessageInfo, hash: string) {
    const taskId = logger.getCurrentTaskId(),
      waiting = run.waiting!;
    if (
      !taskId ||
      !msg.tenantId ||
      !msg.activityId ||
      !msg.conversationId ||
      !msg.from.id ||
      !this.allowed(msg)
    )
      throw Error('Missing Teams identity');
    const original = { ...msg, submission: undefined };
    const p = this.store.open(
      scope(msg),
      {
        taskId,
        teams: original,
        original: msg.text,
        configHash: hash,
        outputs: run.completed(),
        check: waiting.step,
        context: waiting.context,
        route: run.route,
      },
      waiting.decision,
      waiting.cfg.timeout
    );
    recordInteraction('teams', 'requested', p);
    try {
      this.tasks.updateTaskState(taskId, 'input_required');
      const result = await this.client.sendMessage({
        conversationReference: msg.conversationReference,
        replyToActivityId: msg.activityId,
        ...teamsQuestion(p),
      });
      if (!result.ok || !result.activityId) throw Error('Teams delivery failed');
      this.store.attach(p, result.activityId);
      recordInteraction('teams', 'delivered', p);
    } catch (err) {
      this.store.finish(p.id);
      recordInteraction('teams', 'delivery_failed', p);
      throw err;
    }
  }
  private async update(p: Pending, text?: string) {
    const result = await this.client.updateMessage({
      conversationReference: p.teams!.conversationReference,
      activityId: p.message,
      ...(text ? { text } : teamsQuestion(p)),
    });
    if (!result.ok) {
      recordInteraction('teams', 'fallback', p);
      const sent = await this.client.sendMessage({
        conversationReference: p.teams!.conversationReference,
        replyToActivityId: p.teams!.activityId,
        text: text || teamsQuestion(p).text,
      });
      if (!sent.ok) recordInteraction('teams', 'delivery_failed', p);
    }
  }
  async receive(msg: TeamsMessageInfo) {
    const data = msg.submission,
      action = data?.visor;
    const owner = scope(msg);
    const p = action
      ? this.store.byId(owner.team, owner.user, action.id, action.rev)
      : this.store.find(owner);
    if (
      !p ||
      !p.teams ||
      !this.allowed(msg) ||
      owner.channel !== p.channel ||
      (p.thread !== owner.thread && msg.replyToId !== p.message) ||
      p.configHash !== this.hash()
    ) {
      if (action) recordInteraction('teams', 'rejected');
      return !!action || !!p;
    }
    const d = p.decision;
    const cmd = action?.op || msg.text.trim().toLowerCase();
    if (cmd === 'stop') {
      if (this.store.change(p, 'cancel')) {
        this.tasks.updateTaskState(p.taskId, 'canceled');
        recordInteraction('teams', 'canceled', p);
        await this.update(p, 'Stopped.');
      }
    } else if (cmd === (action ? 'confirm' : confirm(p)) && d.review && !missing(d).length) {
      if (this.store.change(p, 'submit')) await this.process(p.id);
    } else {
      if (action && cmd === 'review' && !d.review) {
        try {
          for (const q of d.form.questions) {
            const raw = data!['q_' + q.id] ?? '';
            if (typeof raw !== 'string') return true;
            const options = choices(q);
            if (!raw || !options.length || q.allow_custom) setAnswer(d, q.id, raw);
            else {
              if (!/^\d(,\d)*$/.test(raw)) return true;
              const selected = raw.split(',').map(n => options[Number(n)]);
              if (selected.some(s => !s)) return true;
              setAnswer(d, q.id, selected.join('\n'));
            }
          }
        } catch {
          return true;
        }
        d.review = !missing(d).length;
      } else if (action && cmd === 'edit') d.review = false;
      else if (action || !reply(d, msg.text)) return true;
      if (this.store.change(p, 'edit')) await this.update(p);
    }
    return true;
  }
  private async process(id: string) {
    const p = this.store.claim(id);
    if (!p) return;
    let status = 'Unable to continue safely.';
    const start = Date.now();
    try {
      if (!p.teams || !this.allowed(p.teams) || p.configHash !== this.hash())
        throw Error('Stale question');
      recordInteraction('teams', 'accepted', p);
      await this.resume(p);
      const state = this.tasks.getTask(p.taskId)?.status.state;
      if (state === 'completed') status = 'Answers recorded. Workflow complete.';
      else if (state === 'input_required' && this.store.find(p))
        status = 'Another decision is waiting.';
      else throw Error('Incomplete task');
      recordInteraction('teams', 'resumed', p, start);
    } catch {
      if (this.tasks.getTask(p.taskId)?.status.state === 'input_required')
        this.tasks.updateTaskState(p.taskId, 'failed');
      recordInteraction('teams', 'resume_failed', p, start);
    } finally {
      this.store.finish(id);
    }
    await this.update(p, status);
  }
  async maintain() {
    this.store.interrupted();
    for (const row of this.store.abandonClaimed(true)) {
      if (this.tasks.getTask(row.taskId)?.status.state === 'input_required')
        this.tasks.updateTaskState(row.taskId, 'failed');
    }
    for (const row of this.store.abandonUndelivered(true))
      if (this.tasks.getTask(row.taskId)?.status.state === 'input_required')
        this.tasks.updateTaskState(row.taskId, 'failed');
    for (const row of this.store.expire(true)) {
      if (this.tasks.getTask(row.taskId)?.status.state === 'input_required')
        this.tasks.updateTaskState(row.taskId, 'canceled');
      recordInteraction('teams', 'expired');
    }
    for (const row of this.store.ready(true)) await this.process(row.id);
  }
}
