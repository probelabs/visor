import { decisionNotes } from './decision-notes';
import type { Pending } from '../interactions/store';
import { choices, missing, setAnswer } from '../interactions/questions';

const plain = (text: string) => ({ type: 'plain_text', text, emoji: false });
const section = (text: string) => ({ type: 'section', text: plain(text), expand: true });
// Keep previews inert. Plain text avoids rendering mention or link markup.
export function readable(value: string) {
  return value
    .split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/gm)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/^#{1,6}\s+(.+)$/gm, '$1')
            .replace(/\*\*([^*\n]+)\*\*/g, '$1')
            .replace(/^[*-] (.+)$/gm, '• $1')
            .replace(/^---$/gm, '')
    )
    .join('')
    .trim();
}
function sections(value: string) {
  const result = [];
  while (value.length > 2900) {
    let pos = value.lastIndexOf('\n', 2900);
    if (pos < 1700) pos = 2900;
    if (/[\uD800-\uDBFF]/.test(value[pos - 1])) pos--;
    const chunk = value.slice(0, pos);
    if (chunk.trim()) result.push(section(chunk));
    value = value.slice(pos).trimStart();
  }
  if (value.trim()) result.push(section(value));
  return result;
}
export const confirmText = (p: Pending) => 'confirm ' + p.id.slice(0, 8) + '-' + p.rev;
export const taskFooter = (p: Pending) => ({
  type: 'context',
  elements: [plain('task_id: ' + p.taskId)],
});

export function card(p: Pending) {
  return renderCard(p, false);
}

function renderCard(p: Pending, compact: boolean): { blocks: unknown[]; text: string } {
  const d = p.decision;
  const action = (id: string, label: string, primary = false) => ({
    type: 'button',
    text: plain(label),
    action_id: `visor:` + p.id + ':' + p.rev + ':' + id,
    ...(primary ? { style: 'primary' } : {}),
  });
  const blocks: unknown[] = [
    { type: 'header', text: plain(readable(d.form.title) || d.form.title) },
  ];
  const notes = readable(p.context || '');
  const approval = d.form.questions.some(q => q.type === 'confirmation');
  const fold = !approval && notes.length > 440;
  const lead = notes.match(/^[\s\S]{1,400}?(?:[.!?](?=\s)|\n)/)?.[0]?.trim();
  const summary = fold && !d.detail ? lead || 'Open details for the full background.' : notes;
  const body = fold && !d.detail ? summary : p.context || '';
  const notesBlocks = decisionNotes(body);
  blocks.push(
    ...(notesBlocks.length && notesBlocks.length <= 14 ? notesBlocks : sections(summary))
  );
  const buttons = [];
  if (fold) {
    blocks.push({
      type: 'actions',
      elements: [action('details', d.detail ? 'Hide details' : 'Show details')],
    });
  }
  if (d.detail && d.form.evidence?.trim()) blocks.push(...decisionNotes(d.form.evidence));
  const remaining = missing(d);
  const visible = d.walk && remaining.length && !d.review ? [remaining[0]] : d.form.questions;
  for (const q of visible) {
    if (!compact && visible.length > 1 && q !== visible[0]) blocks.push({ type: 'divider' });
    const opts = choices(q);
    const selected = d.answers[q.id];
    const prompt =
      (d.form.questions.length > 1 ? d.form.questions.indexOf(q) + 1 + '. ' : '') +
      q.label +
      (q.required === false ? ' (optional)' : '') +
      (q.hint ? '\n' + q.hint : '');
    const label = selected ? prompt + '\n✓ ' + selected : prompt;
    blocks.push(section(label));
    const suggestion = d.suggestions?.[q.id];
    if (!selected && suggestion && !d.review) {
      blocks.push(section('Suggested answer\n' + suggestion));
      blocks.push({
        type: 'actions',
        elements: [action('suggest:' + q.id, 'Use suggested answer')],
      });
    }
    if (!opts.length || selected) continue;
    const labels = opts.map((option, i) => String.fromCharCode(65 + i) + '. ' + option);
    const pick = (i: number, text: string) => ({
      ...action('pick:' + q.id + ':' + i, text),
      accessibility_label: q.type === 'confirmation' ? opts[i] : labels[i],
    });
    const clickable = !d.review && q.type !== 'multiple_choice' && opts.length <= 4;
    if (clickable && q.type === 'confirmation') {
      blocks.push({ type: 'actions', elements: opts.map((v, i) => pick(i, v)) });
    } else if (!compact && !d.review) {
      // Slack can collapse whitespace within plain_text. Each choice gets a real row.
      labels.forEach((v, i) =>
        blocks.push({
          ...section(v),
          ...(clickable ? { accessory: pick(i, String.fromCharCode(65 + i)) } : {}),
        })
      );
    } else {
      // One native list for dense cards. No mrkdwn or user-controlled links.
      blocks.push({
        type: 'rich_text',
        elements: [
          {
            type: 'rich_text_list',
            style: 'bullet',
            elements: labels.map(text => ({
              type: 'rich_text_section',
              elements: [{ type: 'text', text }],
            })),
          },
        ],
      });
      if (clickable)
        blocks.push({
          type: 'actions',
          elements: opts.map((_, i) => pick(i, String.fromCharCode(65 + i))),
        });
    }
  }
  if (!remaining.length)
    buttons.push(
      action(
        d.review || d.conversational ? 'continue' : 'review',
        d.conversational ? 'Send answers' : d.review ? 'Confirm answers' : 'Review answers',
        true
      )
    );
  buttons.push(action('form', d.review ? 'Edit answers' : 'Answer in form'));
  if (d.form.questions.length > 1 && remaining.length)
    buttons.push(action('walk', d.walk ? 'Show all' : 'Walk me through it'));
  if (!fold && d.form.evidence?.trim())
    buttons.push(action('details', d.detail ? 'Hide details' : 'Show details'));
  const hasStopChoice = d.form.questions.some(q =>
    q.options?.some(option => /^stop$/i.test(option))
  );
  buttons.push(action('cancel', hasStopChoice ? 'Cancel task' : 'Stop'));
  blocks.push({ type: 'actions', elements: buttons });
  const progress = d.conversational
    ? 'Reply in your own words, choose an option or use the form.'
    : remaining.length
      ? `${remaining.length} required · Reply in thread or open the form · Type stop to cancel`
      : d.review
        ? 'Check the answers, then confirm here or reply “' + confirmText(p) + '”.'
        : 'Review answers before continuing.';
  blocks.push({
    type: 'context',
    elements: [
      plain(
        progress +
          ' · Expires ' +
          new Date(p.expires).toISOString().slice(0, 16).replace('T', ' ') +
          ' UTC'
      ),
    ],
  });
  blocks.push(taskFooter(p));
  const text = [
    d.form.title,
    summary,
    ...visible.map(
      q =>
        q.id +
        ': ' +
        q.label +
        (q.hint ? '\n' + q.hint : '') +
        '\n' +
        (d.answers[q.id] ||
          choices(q)
            .map((o, i) => String.fromCharCode(65 + i) + '. ' + o)
            .join('\n'))
    ),
    ...(d.detail && d.form.evidence ? [d.form.evidence] : []),
    progress,
    'task_id: ' + p.taskId,
  ]
    .join('\n')
    .replace(/[<>&]/g, ' ');
  if (blocks.length > 50 && !compact) return renderCard(p, true);
  if (blocks.length > 50) throw Error('Interaction exceeds Slack capacity');
  // Omit long top-level text so Slack builds accessible text from the full blocks.
  return { blocks, text: text.length <= 3900 ? text : '' };
}

export function modal(p: Pending) {
  const blocks: unknown[] = [];
  for (const q of p.decision.form.questions) {
    const selected = p.decision.answers[q.id];
    const opts = choices(q).map((t, i) => ({ text: plain(t), value: String(i) }));
    const multi = q.type === 'multiple_choice';
    const initial = opts.filter(o => selected?.split('\n').includes(o.text.text));
    const custom = { value: 'custom', text: plain('Other — describe below') };
    if (q.allow_custom) opts.push(custom);
    const element = opts.length
      ? {
          type: multi ? 'checkboxes' : 'static_select',
          options: opts,
          ...(initial.length
            ? multi
              ? { initial_options: initial }
              : { initial_option: initial[0] }
            : selected && q.allow_custom
              ? { initial_option: custom }
              : {}),
        }
      : {
          type: 'plain_text_input',
          multiline: true,
          max_length: 1500,
          ...(selected ? { initial_value: selected } : {}),
        };
    blocks.push({
      type: 'input',
      block_id: q.id,
      label: plain(q.label),
      ...(q.hint ? { hint: plain(q.hint) } : {}),
      optional: q.required === false,
      element: { ...element, action_id: 'value' },
    });
    if (q.allow_custom)
      blocks.push({
        type: 'input',
        block_id: 'other:' + q.id,
        label: plain('Custom answer'),
        optional: true,
        element: {
          type: 'plain_text_input',
          action_id: 'value',
          max_length: 1500,
          ...(selected && !initial.length ? { initial_value: selected } : {}),
        },
      });
  }
  return {
    type: 'modal',
    callback_id: 'visor:questions',
    private_metadata: p.id + ':' + p.rev,
    title: plain(p.decision.conversational ? 'Your answers' : 'Review answers'),
    submit: plain(p.decision.conversational ? 'Send answers' : 'Review answers'),
    close: plain('Cancel'),
    blocks,
  };
}
type Option = { value: string };
type Values = Record<
  string,
  { value: { value?: string; selected_option?: Option; selected_options?: Option[] } }
>;
export function submitForm(p: Pending, values: Values) {
  const errors: Record<string, string> = {};
  const d = structuredClone(p.decision);
  for (const q of d.form.questions) {
    const v = values?.[q.id]?.value;
    const opts = choices(q);
    const lookup = (key: string) => {
      if (!/^[0-9]$/.test(key) || !opts[Number(key)]) throw Error('Unknown choice');
      return opts[Number(key)];
    };
    try {
      let value = '';
      if (!opts.length) value = v?.value || '';
      else if (q.type === 'multiple_choice')
        value = (v?.selected_options || []).map(o => lookup(o.value)).join('\n');
      else if (v?.selected_option) {
        const key = v.selected_option.value;
        if (key === 'custom' && q.allow_custom) {
          value = values['other:' + q.id]?.value?.value || '';
          if (!value.trim()) errors['other:' + q.id] = 'Describe your choice.';
        } else value = lookup(key);
      }
      // A modal submits all prefilled values. A dependent answer invalidated
      // earlier in this submission must be re-entered, even if it was prefilled.
      if (p.decision.answers[q.id] && !d.answers[q.id] && value === p.decision.answers[q.id]) {
        // Drop stale defaults. Ask again using the new revision.
        continue;
      }
      setAnswer(d, q.id, value);
      if (q.required !== false && !value.trim() && !errors['other:' + q.id])
        errors[q.id] = 'Please answer this question.';
    } catch {
      errors[q.id] = 'Check this answer.';
    }
  }
  if (!Object.keys(errors).length) p.decision = { ...d, review: !missing(d).length };
  return errors;
}
