import { parseRequestHints, withRequestHints } from '../../src/request-hints';
import { requestedSkill } from '../../src/policy/assistant-skills';
import type { ConversationContext } from '../../src/types/bot';

function conversation(text: string): ConversationContext {
  const current = { role: 'user' as const, text, timestamp: '2' };
  return {
    transport: 'slack',
    thread: { id: 'thread' },
    messages: [{ ...current, timestamp: '1' }, { ...current }],
    current,
    attributes: {},
  };
}

describe('request hints', () => {
  test.each([
    'Explain "!fast or !beta" flags',
    'Explain “use !fast for speed”',
    'Explain `use !fast for speed`',
    'code\n```js\nif ( !fast ) return\n```',
    'quoted\n> use !fast for this',
    '>>> quoted\nbody !fast',
    '&gt; use !fast for this',
    '<https://example.org|Show !fast options>',
    '<@UBOT> !fast',
    'https://example.org/!fast',
    'example!fast',
    '!fastest question',
    '!fast=other question',
    '!fast, question',
    '!unknown question',
    '> !fast question',
    '`!fast` question',
    '!fast',
    '!fast !beta   ',
    '!constructor question',
    '!__proto__ question',
  ])('leaves literal input alone: %s', text => {
    expect(parseRequestHints(text, ['fast', 'beta', 'constructor', '__proto__'])).toBeUndefined();
  });

  test.each([
    ['Review this !fast', 'Review this'],
    ['Please !fast review this', 'Please review this'],
    ['<@UBOT> /review 42 !FAST', '<@UBOT> /review 42'],
    ['!unknown !fast question', '!unknown question'],
    ['Explain `!beta` !fast', 'Explain `!beta`'],
    ['```\nexample !beta\n```\n!fast', '```\nexample !beta\n```'],
  ])('finds hints anywhere in the request: %s', (input, text) => {
    expect(parseRequestHints(input, ['fast', 'beta'])).toEqual({ text, hints: { fast: true } });
  });

  test('deduplicates enabled names while preserving unknown names', () => {
    expect(
      parseRequestHints('  !FAST !fast !new-ui !unknown\n!fast body', ['fast', 'new-ui'])
    ).toEqual({
      text: '!unknown\nbody',
      hints: { fast: true, 'new-ui': true },
    });
  });

  test('normalizes a Slack webhook once and preserves slash detection, history and raw event', () => {
    const text = '<@U123> !fast !beta /team:review 44';
    const original = conversation(text);
    const payload = { slack_conversation: original, event: { text } };
    const webhookData = new Map<string, unknown>([
      ['/slack', payload],
      ['__store', {}],
    ]);
    const result = withRequestHints({ webhookContext: { webhookData } }, ['fast', 'beta'])!;
    const normalized = result.conversation!;
    expect(result.hints).toEqual({ fast: true, beta: true });
    expect(requestedSkill(normalized.current, true)).toBe('team:review');
    expect(normalized.current.text).toBe('<@U123> /team:review 44');
    expect(normalized.messages.map(m => m.text)).toEqual([text, normalized.current.text]);
    expect(result.webhookContext!.webhookData!.get('/slack')).toEqual({
      slack_conversation: normalized,
      event: { text },
    });
    expect(result.webhookContext!.webhookData!.get('__store')).toBe(webhookData.get('__store'));
    expect(payload.slack_conversation.current.text).toBe(text);
    expect(original.messages[1].text).toBe(text);
    expect(webhookData.get('/slack')).toBe(payload);
  });

  test('ignores bots, expanded attachments, earlier messages and undeclared flags', () => {
    const ctx = { conversation: conversation('!fast explain') };
    expect(withRequestHints(ctx)).toBe(ctx);
    expect(withRequestHints(ctx, ['beta'])).toEqual({ ...ctx, hints: { beta: false } });
    ctx.conversation.current.role = 'bot';
    expect(withRequestHints(ctx, ['fast'])).toEqual({ ...ctx, hints: { fast: false } });
    ctx.conversation.current.role = 'user';
    ctx.conversation.current.has_attachment_text = true;
    expect(withRequestHints(ctx, ['fast'])).toEqual({ ...ctx, hints: { fast: false } });
    ctx.conversation.current = { role: 'user', text: 'question', timestamp: '3' };
    expect(withRequestHints(ctx, ['fast'])).toEqual({ ...ctx, hints: { fast: false } });
  });

  test('keeps independent contexts for simultaneous turns on one thread', () => {
    const a = { conversation: conversation('!fast first') };
    const b = { conversation: conversation('second') };
    const runs = [a, b].map(ctx => withRequestHints(ctx, ['fast']));
    expect(runs.map(c => c?.hints?.fast)).toEqual([true, false]);
    expect(runs.map(c => c?.conversation?.current.text)).toEqual(['first', 'second']);
  });
});
