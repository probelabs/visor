import { DraftStore } from '../interactions/artifacts';
import type { SlackClient } from './client';
import { QuestionStore, type Pending, type Owner } from '../interactions/store';
import { choices, missing, reply, setAnswer } from '../interactions/questions';
import { card, modal, submitForm, confirmText, taskFooter } from './interaction-blocks';
import type { TaskStore } from '../agent-protocol/task-store';
import type { InteractionRun } from '../interactions/run';
import { logger } from '../logger';

import { recordInteraction } from '../interactions/events';
const record = recordInteraction.bind(null, 'slack');
export class SlackInteractions {
  readonly store: QuestionStore;
  readonly drafts: DraftStore;
  constructor(
    private tasks: TaskStore,
    private client: SlackClient,
    private allowed: (ch: string) => boolean,
    private resume: (row: Pending) => Promise<void>,
    private hash: () => string
  ) {
    const sqlite = tasks as TaskStore & { getDatabase: () => import('better-sqlite3').Database };
    if (!sqlite.getDatabase) throw Error('Durable Slack interactions require SQLite task tracking');
    this.store = new QuestionStore(sqlite.getDatabase());
    this.drafts = new DraftStore(sqlite.getDatabase());
  }
  pendingJob(job: string) {
    return this.store.pendingJob(job);
  }
  async verifyOwner(user: string, channel?: string) {
    if (!/^U[A-Z0-9]{5,}$/.test(user)) throw Error('Expected one Slack user ID');
    const team = this.client.workspaceId;
    const info = await this.client.getUserInfo(user);
    const u = info.user;
    if (
      !team ||
      !info.ok ||
      !u ||
      u.id !== user ||
      u.team_id !== team ||
      u.deleted ||
      u.is_bot ||
      u.is_app_user
    )
      throw Error('Slack decision owner unavailable');
    const dm = await this.client.openDM(user);
    if (
      !dm.ok ||
      !dm.channel?.startsWith('D') ||
      (channel && dm.channel !== channel) ||
      !this.allowed(dm.channel)
    )
      throw Error('Cannot deliver private question');
    return { team, user, channel: dm.channel };
  }
  async askOwner(
    run: InteractionRun,
    user: string,
    automation: NonNullable<Pending['automation']>
  ) {
    const owner = await this.verifyOwner(user, run.previous?.channel);
    await this.open(
      run,
      { ...owner, thread: run.previous?.thread || 'pending:' + automation.job },
      '',
      this.hash(),
      automation
    );
  }
  async open(
    run: InteractionRun,
    owner: Owner,
    original: string,
    hash: string,
    automation?: Pending['automation'],
    progressTs?: string
  ) {
    const waiting = run.waiting!;
    const taskId = logger.getCurrentTaskId();
    if (!taskId || !Object.values(owner).every(Boolean) || !this.allowed(owner.channel))
      throw Error('Missing interaction owner or task');
    const start = Date.now();
    const { decision } = waiting;
    if (
      waiting.cfg.replies === 'conversational' &&
      !decision.form.questions.some(q => q.type === 'confirmation')
    ) {
      decision.conversational = true;
    }
    const p = this.store.open(
      owner,
      {
        check: waiting.step,
        automation,
        taskId,
        configHash: hash,
        original,
        // The progress timestamp predates the question. Reject delayed messages sent before handoff.
        replyAfter: progressTs ? Date.now() / 1000 : undefined,
        outputs: run.completed(),
        route: run.route,
        context: waiting.context,
        prior:
          run.previous && run.previous.check === waiting.step
            ? [
                ...(run.previous.prior || []),
                {
                  title: run.previous.decision.form.title,
                  answers: run.previous.decision.answers,
                  replyText: run.previous.decision.replyText,
                },
              ].slice(-8)
            : [],
      },
      waiting.decision,
      waiting.cfg.timeout
    );
    try {
      record('requested', p);
      this.tasks.updateTaskState(taskId, 'input_required');
      const content = { channel: p.channel, ...card(p) };
      const root = !!automation && !run.previous;
      let ts: string | undefined;
      if (progressTs && !root) {
        const updated = await this.client.chat.update({ ...content, ts: progressTs });
        if (updated.ok) ts = progressTs;
        else record('fallback', p);
      }
      if (!ts) {
        const posted = await this.client.chat.postMessage({
          ...content,
          thread_ts: root ? undefined : p.thread,
        });
        if (!posted.ok || !posted.ts) throw Error('Could not deliver interaction');
        ts = String(posted.ts);
      }
      this.store.attach(p, ts, root);
      record('delivered', p, start);
    } catch (e) {
      record('delivery_failed', p);
      this.store.finish(p.id);
      throw e;
    }
  }
  private async redraw(p: Pending, closed?: string) {
    const start = Date.now();
    const result = await this.client.chat.update({
      channel: p.channel,
      ts: p.message,
      ...(closed
        ? {
            text: closed + '\n' + 'task_id: ' + p.taskId,
            blocks: [
              { type: 'section', text: { type: 'plain_text', text: closed, emoji: false } },
              ...(p.status === 'running'
                ? card(p)
                    .blocks.filter((b: any) => b.type === 'section' || b.type === 'rich_text')
                    .map((b: any) =>
                      b.accessory ? { type: 'section', text: b.text, expand: true } : b
                    )
                : []),
              taskFooter(p),
            ],
          }
        : card(p)),
    });
    if (result.ok && p.status === 'running' && closed?.endsWith('Continuing…'))
      record('updated', p, start);
    if (!result.ok && !closed) {
      record('fallback', p);
      // An old message is already fenced by revision. Restore controls on a new card.
      const replacement = await this.client.chat.postMessage({
        channel: p.channel,
        thread_ts: p.thread,
        ...card(p),
      });
      if (replacement.ok && replacement.ts) this.store.replaceCard(p, replacement.ts);
      else logger.warn('[Interactions] Slack card update failed');
    }
  }
  async message(owner: Owner, text: string, ts: string) {
    const p = this.store.find(owner);
    if (!p) return false;
    if (Number(ts) <= Math.max(Number(p.message), p.replyAfter ?? 0)) return true;
    if (p.configHash !== this.hash()) {
      if (this.store.change(p, 'cancel')) {
        this.tasks.updateTaskState(p.taskId, 'failed');
        await this.redraw(
          p,
          'Configuration changed. Start a new request to use the current workflow.'
        );
      }
      return true;
    }
    const command = text.trim().toLowerCase();
    if (command === 'stop') {
      if (this.store.change(p, 'cancel')) {
        this.tasks.updateTaskState(p.taskId, 'canceled');
        record('canceled', p);
        await this.redraw(p, 'Stopped. No answers submitted.');
      }
    } else if (p.decision.conversational && command) {
      p.decision.replyText = text;
      if (this.store.change(p, 'submit')) await this.process(p.id);
    } else if (command === confirmText(p) && p.decision.review && !missing(p.decision).length) {
      if (this.store.change(p, 'submit')) await this.process(p.id);
    } else if (/^(why\??|evidence)$/i.test(command) && p.decision.form.evidence) {
      p.decision.detail = true;
      if (this.store.change(p, 'edit')) await this.redraw(p);
    } else if (!/^confirm\b/.test(command) && reply(p.decision, text)) {
      if (this.store.change(p, 'edit')) await this.redraw(p);
    } else {
      await this.client.chat.postMessage({
        channel: p.channel,
        thread_ts: p.thread,
        text: 'I haven’t changed your answers. Use the current card to edit or confirm. You can also reply with a choice and a reason, or type stop.',
      });
    }
    return true;
  }
  // Only process authenticated Socket Mode envelopes. The actor, workspace and
  // message must all match. A modal carries just an opaque ID and revision.
  async interactive(payload: any, ack: (body?: unknown) => void) {
    const started = Date.now();
    const acknowledge = ack;
    ack = body => {
      acknowledge(body);
      record('ack', undefined, started);
    };
    const submit =
      payload.type === 'view_submission' && payload.view?.callback_id === 'visor:questions';
    const action = payload.type === 'block_actions' ? payload.actions?.[0] : undefined;
    const parts = submit
      ? String(payload.view.private_metadata).split(':')
      : String(action?.action_id || '').split(':');
    if (!submit) {
      ack();
      if (parts.shift() !== 'visor') return;
    }
    const [id, v, op, qid, index] = parts;
    const p = this.store.byId(
      String(payload.team?.id || ''),
      String(payload.user?.id || ''),
      id,
      Number(v)
    );
    if (!p || !this.allowed(p.channel) || p.configHash !== this.hash()) {
      if (submit) ack({ response_action: 'clear' });
      record('rejected');
      return;
    }
    if (submit) {
      const errors = submitForm(p, payload.view?.state?.values);
      if (Object.keys(errors).length) {
        ack({ response_action: 'errors', errors });
        return;
      }
      const send = p.decision.conversational && !missing(p.decision).length;
      const changed = this.store.change(p, send ? 'submit' : 'edit');
      ack({ response_action: 'clear' });
      if (changed) {
        if (send) await this.process(p.id);
        else await this.redraw(p);
      }
      return;
    }
    if (payload.channel?.id !== p.channel || payload.container?.message_ts !== p.message) return;
    const d = p.decision;
    switch (op) {
      case 'form':
        if (!payload.trigger_id) return;
        await this.client.openModal(payload.trigger_id, modal(p));
        return;
      case 'details':
        d.detail = !d.detail;
        break;
      case 'walk':
        d.walk = !d.walk;
        break;
      case 'suggest': {
        const suggestion = d.suggestions?.[qid];
        if (!suggestion || d.answers[qid] || typeof suggestion !== 'string') return;
        setAnswer(d, qid, suggestion);
        d.review = !missing(d).length;
        break;
      }
      case 'pick': {
        const q = d.form.questions.find(q => q.id === qid);
        if (!q || q.type === 'multiple_choice' || !/^[0-9]$/.test(index)) return;
        const value = choices(q)[Number(index)];
        if (!value) return;
        setAnswer(d, qid, value);
        d.review = !missing(d).length;
        break;
      }
      case 'review':
        if (missing(d).length) return;
        d.review = true;
        break;
      case 'continue':
        if (
          (!d.review && !d.conversational) ||
          missing(d).length ||
          !this.store.change(p, 'submit')
        )
          return;
        await this.process(p.id);
        return;
      case 'cancel':
        if (!this.store.change(p, 'cancel')) return;
        this.tasks.updateTaskState(p.taskId, 'canceled');
        record('canceled', p);
        await this.redraw(p, 'Stopped. No answers submitted.');
        return;
      default:
        return;
    }
    if (
      d.conversational &&
      (op === 'pick' || op === 'suggest') &&
      d.form.questions.every(q => d.answers[q.id])
    ) {
      if (this.store.change(p, 'submit')) await this.process(p.id);
      return;
    }
    if (this.store.change(p, 'edit')) await this.redraw(p);
  }
  async process(id: string) {
    const start = Date.now();
    const p = this.store.claim(id);
    if (!p) return;
    try {
      if (!this.allowed(p.channel) || p.configHash !== this.hash())
        throw Error('Invalid continuation');
      record('accepted', p);
      await this.redraw(
        p,
        p.decision.conversational ? 'Reply received. Continuing…' : 'Answers confirmed. Continuing…'
      ).catch(() => record('delivery_failed', p));
      await this.resume(p);
      const state = this.tasks.getTask(p.taskId)?.status.state;
      if (state === 'input_required' && this.store.find(p)?.id !== undefined) {
        await this.redraw(
          p,
          p.decision.conversational
            ? 'Continued in this thread.'
            : 'Answers recorded. Another decision is waiting.'
        );
      } else if (state === 'completed')
        await this.redraw(
          p,
          p.decision.conversational ? 'Workflow complete.' : 'Answers recorded. Workflow complete.'
        );
      else throw Error('Continuation did not finish');
      record('resumed', p, start);
    } catch {
      const state = this.tasks.getTask(p.taskId)?.status.state;
      if (state === 'working' || state === 'input_required')
        this.tasks.updateTaskState(p.taskId, 'failed');
      await this.redraw(p, 'Unable to continue safely. The workflow was not restarted.').catch(
        () => {}
      );
      record('resume_failed', p, start);
      logger.warn('[Interactions] Continuation failed');
    } finally {
      this.store.finish(p.id);
    }
  }
  async maintain() {
    this.store.interrupted();
    for (const row of this.store.abandonClaimed()) {
      if (this.tasks.getTask(row.taskId)?.status.state === 'input_required')
        this.tasks.updateTaskState(row.taskId, 'failed');
    }
    for (const { taskId } of this.store.abandonUndelivered()) {
      if (this.tasks.getTask(taskId)?.status.state === 'input_required')
        this.tasks.updateTaskState(taskId, 'failed');
      record('delivery_failed');
    }
    this.drafts.sweep();
    for (const { taskId, channel, message } of this.store.expire()) {
      record('expired');
      if (this.tasks.getTask(taskId)?.status.state === 'input_required')
        this.tasks.updateTaskState(taskId, 'canceled');
      if (message && this.allowed(channel)) {
        const text = 'This request expired. Start a new request to continue.\n\ntask_id: ' + taskId;
        await this.client.chat
          .update({ channel, ts: message, text, blocks: [] })
          .catch(() => record('delivery_failed'));
      }
    }
    for (const { id } of this.store.ready()) await this.process(id);
  }
}
