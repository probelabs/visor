import type { InteractionConfig } from '../types/config';
import type { SlackClient } from './client';
import { readable } from './interaction-blocks';

const labels = {
  progress: 'In progress',
  result: 'Result',
  findings: 'Findings',
  evidence: 'Evidence',
};
const plain = (text: string) => ({ type: 'plain_text', text, emoji: false });
const literal = (text: string) => text.replace(/[<>&@]/g, ' ');
const fallback = () => ({
  text: 'No verified summary is available for this step.',
  blocks: [] as unknown[],
});
function field(data: unknown, name: string): unknown {
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, name)) return;
  return (data as Record<string, unknown>)[name];
}
// The producer can select a named layout, never send raw blocks, actions or destinations.
export function resultCard(
  cfg: InteractionConfig,
  result: { issues?: unknown[]; output?: unknown }
) {
  const out = result?.output;
  if (
    result?.issues?.length ||
    field(out, 'success') === false ||
    !cfg.view_from?.startsWith('output.')
  )
    return fallback();
  const view = cfg.view_from.split('.').slice(1).reduce(field, out);
  if (
    typeof view !== 'string' ||
    !Object.hasOwn(labels, view) ||
    !cfg.allowed_views?.some(v => v === view)
  )
    return fallback();
  const heading = labels[view as keyof typeof labels];
  const summary = field(out, 'summary') ?? field(out, 'text');
  const details = field(out, view === 'findings' ? 'findings' : 'evidence');
  if (typeof summary !== 'string' || summary.length > 2300 || !readable(summary)) return fallback();
  const lines = [readable(summary)];
  if (view === 'progress') {
    const count = field(out, 'completed'),
      total = field(out, 'total');
    if (count !== undefined || total !== undefined) {
      if (
        typeof count !== 'number' ||
        typeof total !== 'number' ||
        !Number.isSafeInteger(count) ||
        !Number.isSafeInteger(total) ||
        count < 0 ||
        count > total ||
        total < 1
      )
        return fallback();
      lines.push(count + ' of ' + total + ' complete');
    }
  } else if (details !== undefined) {
    if (
      !Array.isArray(details) ||
      details.length > 8 ||
      details.some(d => typeof d !== 'string' || d.length > 300 || !d.trim())
    )
      return fallback();
    for (const item of details) lines.push('• ' + readable(item));
  }
  const text = literal([heading, ...lines].join('\n'));
  return {
    text: text.length <= 3900 ? text : '',
    blocks: [
      { type: 'header', text: plain(heading) },
      ...lines.map(line => ({ type: 'section', text: plain(line) })),
    ] as unknown[],
  };
}
// One instance per frontend. Serialize edits even when the event bus doesn't
// await its handlers. Never create a duplicate after a failed edit.
export class ResultCards {
  private last?: { channel: string; thread: string; ts: string; body: string };
  private tail = Promise.resolve();
  publish(
    client: SlackClient,
    channel: string,
    thread: string,
    cfg: InteractionConfig,
    result: Parameters<typeof resultCard>[1]
  ) {
    const card = resultCard(cfg, result);
    const task = this.tail.then(async () => {
      const body = JSON.stringify(card);
      if (
        cfg.update === 'current' &&
        this.last?.channel === channel &&
        this.last.thread === thread
      ) {
        if (this.last.body === body) return;
        const response = await client.chat.update({ channel, ts: this.last.ts, ...card });
        if (!response.ok) throw Error('Could not update workflow card');
        this.last.body = body;
      } else {
        const response = await client.chat.postMessage({ channel, thread_ts: thread, ...card });
        if (!response.ok || !response.ts) throw Error('Could not deliver workflow card');
        if (cfg.update === 'current') this.last = { channel, thread, ts: response.ts, body };
      }
    });
    this.tail = task.catch(() => {});
    return task;
  }
}
