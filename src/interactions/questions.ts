import Ajv from 'ajv';
import type { InteractionConfig, InteractionQuestion } from '../types/config';

export interface QuestionSet {
  title: string;
  questions: InteractionQuestion[];
  evidence?: string;
}
export type Answers = Record<string, string>;
export interface Decision {
  /** Set by the Slack host from trusted configuration, never by the model. */
  conversational?: boolean;
  replyText?: string;
  form: QuestionSet;
  answers: Answers;
  walk: boolean;
  review: boolean;
  detail: boolean;
  suggestions?: Answers;
}

// Providers can propose content, never callbacks, recipients or authorization.
export const questionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'questions'],
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 150 },
    evidence: { type: 'string', maxLength: 2400 },
    questions: {
      description:
        'One field per unresolved decision the requester can make now. Keep final approval for a later turn if answers would change the draft.',
      type: 'array',
      minItems: 1,
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'label', 'type'],
        properties: {
          id: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,31}$' },
          label: { type: 'string', minLength: 1, maxLength: 150 },
          hint: {
            type: 'string',
            description:
              'Optional short explanation of why this decision matters. Put the actual choices in options.',
            minLength: 1,
            maxLength: 150,
          },
          type: {
            type: 'string',
            enum: ['text', 'single_choice', 'multiple_choice', 'confirmation'],
          },
          depends_on: {
            type: 'array',
            maxItems: 7,
            uniqueItems: true,
            items: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,31}$' },
          },
          required: { type: 'boolean' },
          allow_custom: { type: 'boolean' },
          options: {
            description:
              'Preserve each distinct alternative, including narrower scopes. Never replace an option with a deferral.',
            type: 'array',
            minItems: 1,
            maxItems: 10,
            uniqueItems: true,
            items: { type: 'string', minLength: 1, maxLength: 64 },
          },
        },
      },
    },
  },
};
const valid = new Ajv().compile(questionSchema);
export function decision(data: unknown, cfg: InteractionConfig): Decision {
  if (!valid(data)) throw Error('Invalid interaction form');
  const form = data as unknown as QuestionSet;
  const ids = new Set<string>();
  if (!form.title.trim()) throw Error('Missing interaction title');
  for (const q of form.questions) {
    const choice = q.type.endsWith('_choice');
    if (
      !q.label.trim() ||
      (q.hint !== undefined && !q.hint.trim()) ||
      ids.has(q.id) ||
      q.depends_on?.some(id => !ids.has(id)) ||
      q.id in Object.prototype ||
      choice !== !!q.options ||
      (q.allow_custom && q.type !== 'single_choice') ||
      q.options?.some(o => o !== o.trim() || !o.trim() || /[\n\r]/.test(o)) ||
      (q.options && new Set(q.options.map(o => o.trim().toLowerCase())).size !== q.options.length)
    )
      throw Error('Invalid interaction question');
    ids.add(q.id);
  }
  return { form, answers: {}, walk: cfg.presentation === 'walk', review: false, detail: false };
}
export const choices = (q: InteractionQuestion) =>
  q.type === 'confirmation' ? ['Yes', 'No'] : q.options || [];
export function missing(d: Decision) {
  return d.form.questions.filter(q => q.required !== false && !d.answers[q.id]);
}
function invalidateFollowers(d: Decision, id: string) {
  for (const q of d.form.questions) {
    if (!q.depends_on?.includes(id)) continue;
    delete d.answers[q.id];
    invalidateFollowers(d, q.id);
  }
}
export function setAnswer(d: Decision, id: string, value: string) {
  const q = d.form.questions.find(f => f.id === id);
  if (!q || typeof value !== 'string' || value.length > 1500) throw Error('Invalid answer');
  value = value.trim();
  if (!value && d.answers[id]) invalidateFollowers(d, id);
  if (!value) {
    delete d.answers[id];
    return;
  }
  const opts = choices(q);
  if (opts.length && !q.allow_custom) {
    const picked = q.type === 'multiple_choice' ? value.split('\n') : [value];
    if (new Set(picked).size !== picked.length || picked.some(s => !opts.includes(s)))
      throw Error('Unknown answer');
  }
  if (d.answers[id] && d.answers[id] !== value) invalidateFollowers(d, id);
  d.answers[id] = value;
}

// Free text is a proposal. Only Review/Continue on a versioned card can commit it.
// Accept labels, short choices, and a choice with a reason. Never infer consent.
export function reply(d: Decision, text: string): boolean {
  const rest = missing(d);
  const answer = text.trim();
  if (
    !answer ||
    answer.length > 1500 ||
    answer.includes('?') ||
    /^(?:why|help|yes|no|ok|stop|cancel|confirm|continue|not sure|maybe)[.!]*$/i.test(answer)
  )
    return false;
  const values: Answers = {};
  const lines = answer.split('\n');
  for (const line of lines) {
    const pair = line.match(/^([a-z][a-z0-9_]*):\s*(.+)$/i);
    const id = pair?.[1].toLowerCase();
    const q = id ? d.form.questions.find(f => f.id === id) : rest[0];
    if (q && Object.hasOwn(values, q.id)) return false;
    if (
      !q ||
      (q.type === 'confirmation' && !id) ||
      (q.type === 'multiple_choice' && !id) ||
      (!id && lines.length > 1)
    )
      return false;
    const content = (pair?.[2] || line).trim();
    if (!content) return false;
    if (q.type === 'multiple_choice') {
      const list = content
        .split(',')
        .map(v => choices(q).find(c => c.toLowerCase() === v.trim().toLowerCase()));
      if (list.some(c => !c) || new Set(list).size !== list.length) return false;
      values[q.id] = list.join('\n');
      continue;
    }
    if (q.type === 'confirmation') {
      if (!/^(yes|no)$/i.test(content)) return false;
      values[q.id] = content.toLowerCase() === 'yes' ? 'Yes' : 'No';
      continue;
    }
    if (q.type === 'text') {
      values[q.id] = content;
      continue;
    }
    const [name, ...why] = content.split(/\s+because\s+/i);
    const options = choices(q);
    const opt =
      options.find(v => v.toLowerCase() === name.trim().toLowerCase()) ||
      (/^[a-j]$/i.test(name) ? options[name.toUpperCase().charCodeAt(0) - 65] : undefined);
    if (!opt && q.allow_custom && id && /^other\s*:\s*\S/i.test(content)) {
      values[q.id] = content.replace(/^other\s*:\s*/i, '');
      continue;
    }
    if (!opt) return false;
    values[q.id] = opt;
    if (why.length) {
      const reason = d.form.questions.find(
        f => f.type === 'text' && ['why', 'reason', 'rationale'].includes(f.id)
      );
      if (!reason || Object.hasOwn(values, reason.id)) return false;
      values[reason.id] = why.join(' because ');
    }
  }
  for (const q of d.form.questions)
    if (Object.hasOwn(values, q.id)) setAnswer(d, q.id, values[q.id]);
  d.review = !missing(d).length;
  return true;
}
