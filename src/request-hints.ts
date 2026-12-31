import type { ExecutionContext } from './providers/check-provider.interface';
import type { ConversationContext } from './types/bot';

export type RequestHints = Readonly<Record<string, boolean | undefined>>;

// Skip pasted examples and Slack quotes before looking for standalone flags.
const tokens = new RegExp(
  [
    /^[ \t]*(?:>>>|(?:&gt;){3})[\s\S]*/,
    /^[ \t]*(?:>|&gt;).*/,
    /```[\s\S]*?(?:```|(?![\s\S]))|`[^`\n]*`/,
    /<[^<>\n]+>|"[^"\n]*"|“[^”\n]*”|(?<!\S)'[^'\n]*'/,
    /(?<!\S)!([a-z][a-z0-9_-]{0,31})(?=\s|$)[ \t]*/,
  ]
    .map(pattern => pattern.source)
    .join('|'),
  'gim'
);

export function parseRequestHints(text: string, names: readonly string[]) {
  const hints: Record<string, true> = {};
  const cleaned = text.replace(tokens, (token, flag?: string) => {
    const name = flag?.toLowerCase();
    if (!name || name === 'constructor' || !names.includes(name)) return token;
    hints[name] = true;
    return '';
  });
  if (cleaned === text || !cleaned.replace(/^\s*<@[A-Z0-9]+>/i, '').trim()) return;
  return { hints: Object.freeze(hints), text: cleaned.trim() };
}

const channels = [
  'slack_conversation',
  'telegram_conversation',
  'mcp_conversation',
  'teams_conversation',
  'whatsapp_conversation',
  'email_conversation',
] as const;

// Keep caches, original events and other runs untouched. Child workflows
// inherit the resulting execution context instead of parsing model/tool text.
export function withRequestHints(
  ctx?: ExecutionContext,
  names?: string[]
): ExecutionContext | undefined {
  if (!names?.length) return ctx;
  // Strict Liquid bindings also need a value when no flag was supplied.
  const defaults = Object.fromEntries(names.map(name => [name, false]));
  ctx = { ...ctx, hints: Object.freeze(defaults) };
  const data = ctx.webhookContext?.webhookData;
  let conversation = ctx.conversation;
  let source: { key: string; payload: Record<string, unknown>; field: string } | undefined;
  for (const [key, value] of data ?? []) {
    if (!value || typeof value !== 'object') continue;
    const payload = value as Record<string, unknown>;
    const field = channels.find(name => (payload[name] as ConversationContext)?.current);
    if (field) {
      conversation = payload[field] as ConversationContext;
      source = { key, payload, field };
      break;
    }
  }
  const current = conversation?.current;
  if (
    !conversation ||
    current?.role !== 'user' ||
    typeof current.text !== 'string' ||
    current.has_attachment_text
  )
    return ctx;
  const parsed = parseRequestHints(current.text, names);
  if (!parsed) return ctx;
  const cleaned = { ...current, text: parsed.text };
  const messages = conversation.messages?.map(m =>
    m === current ||
    (current.timestamp &&
      m.timestamp === current.timestamp &&
      m.role === current.role &&
      m.text === current.text)
      ? cleaned
      : m
  );
  const updated = { ...conversation, current: cleaned, messages };
  const result = {
    ...ctx,
    conversation: updated,
    hints: Object.freeze({ ...defaults, ...parsed.hints }),
  };
  if (source) {
    const webhookData = new Map(data);
    webhookData.set(source.key, { ...source.payload, [source.field]: updated });
    result.webhookContext = { ...ctx.webhookContext, webhookData };
  }
  return result;
}
