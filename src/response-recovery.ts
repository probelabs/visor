import { Lexer, walkTokens } from 'marked';

/** Opt-in contract for a structured assistant response with a text field. */
export interface ResponseRecovery {
  mode?: 'text';
  required_sections?: string[];
  read_only_tools?: string[];
}

// Explanations of the protocol can legitimately quote its syntax. Count every
// marker in the original answer, including any outside a quoted example.
function hasUnquotedToolMarkup(text: string): boolean {
  const marker = /<\/?(?:tool_calls?\b|[｜|]DSML[｜|])/gi;
  let remaining = text.match(marker)?.length ?? 0;
  if (!remaining) return false;

  let explanation = false;
  try {
    walkTokens(Lexer.lex(text), token => {
      if (token.type === 'codespan') {
        remaining -= token.raw.match(marker)?.length ?? 0;
      } else if (token.type === 'code') {
        // Markdown accepts an unterminated fence through EOF. A truncated
        // model response must not be mistaken for a finished example.
        const fence = /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1];
        const closing = /\n {0,3}(`{3,}|~{3,})\s*$/.exec(token.raw)?.[1];
        if (fence && closing?.startsWith(fence)) {
          remaining -= token.text.match(marker)?.length ?? 0;
        }
      } else if (
        token.type === 'text' &&
        !('tokens' in token && token.tokens?.length) &&
        /\p{L}/u.test(token.raw)
      ) {
        explanation = true;
      }
    });
  } catch {
    return true;
  }
  return remaining !== 0 || !explanation;
}

export function responseRecoveryOptions(value: unknown, canRecover?: () => boolean) {
  if (!value) return undefined;
  const { mode, required_sections, read_only_tools: reads = [] } = value as ResponseRecovery;
  const sections = required_sections ?? [];
  if (
    !Array.isArray(sections) ||
    (mode === 'text' ? required_sections !== undefined : mode !== undefined || !sections.length) ||
    !sections.every(s => typeof s === 'string' && s.trim()) ||
    !Array.isArray(reads) ||
    !reads.every(s => typeof s === 'string' && /^[a-zA-Z0-9_-]+$/.test(s))
  ) {
    throw new Error('Invalid response_recovery configuration');
  }
  return {
    instruction:
      mode === 'text'
        ? 'Return a complete answer to the original question in the requested text field.'
        : 'Return the requested JSON with a complete text field including these sections: ' +
          sections.join(', '),
    readOnlyTools: reads,
    canRecover,
    validate(raw: string): boolean {
      if (typeof raw !== 'string' || !raw.trim()) return false;
      let text: unknown = raw;
      try {
        text = JSON.parse(
          raw
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/, '')
        ).text;
      } catch {
        // Probe can wrap a plain assistant answer in its text schema.
        if (/^\s*(?:```json\b|[{\[])/i.test(raw)) return false;
      }
      if (
        typeof text !== 'string' ||
        !text.trim() ||
        /^\s*INCOMPLETE\b/i.test(text) ||
        hasUnquotedToolMarkup(text)
      )
        return false;
      const normalized = text.toLowerCase();
      return sections.every(section => normalized.includes(section.toLowerCase()));
    },
  };
}
