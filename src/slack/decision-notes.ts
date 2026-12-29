import { Lexer, type Token } from 'marked';

// Only literal text and style flags leave this renderer. A source document
// must never create a Slack mention, active link or interactive element.
type Style = { bold?: boolean; italic?: boolean; code?: boolean };
type Span = { type: 'text'; text: string; style?: Style };
const literal = (text: string, style?: Style): Span => ({
  type: 'text',
  text,
  ...(style ? { style } : {}),
});
function spans(tokens: Token[], style?: Style): Span[] {
  return tokens.flatMap((token): Span[] => {
    switch (token.type) {
      case 'strong':
      case 'em':
        return spans(token.tokens ?? [], {
          ...style,
          [token.type === 'strong' ? 'bold' : 'italic']: true,
        });
      case 'codespan':
        return [literal(token.raw.replace(/^\x60+|\x60+$/g, '') || token.raw, { code: true })];
      case 'escape':
        return [literal(token.raw.slice(1), style)];
      default:
        return [literal(token.raw, style)];
    }
  });
}

// Keep paragraph breaks and list boundaries even on Slack clients that
// collapse whitespace inside a plain_text section.
export function decisionNotes(value: string) {
  const blocks: unknown[] = [];
  type Section = { type: 'rich_text_section'; elements: Span[] };
  type List = {
    type: 'rich_text_list';
    style: 'ordered' | 'bullet';
    offset?: number;
    elements: Section[];
  };
  let elements: (Section | List)[] = [];
  let size = 0;
  let fence = false;
  const flush = () => {
    if (elements.length) blocks.push({ type: 'rich_text', elements });
    elements = [];
    size = 0;
  };
  for (const line of value.trim().split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    const list = !fence && /^\s*(?:[-*+•]|(\d{1,6})[.)])\s+(\S.*)/.exec(line);
    const heading = !fence && /^#{1,6}\s+(.+)/.exec(line);
    let text = list ? list[2] : heading ? heading[1] : line;
    if (!text.trim()) {
      const last = elements.at(-1);
      if (last?.type === 'rich_text_section' && last.elements.at(-1)?.text !== '\n')
        last.elements.push(literal('\n'));
      continue;
    }
    let first = true;
    while (text.length) {
      let end = Math.min(text.length, 2900);
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      const chunk = text.slice(0, end);
      text = text.slice(end);
      if (size + chunk.length > 2900 || elements.length >= 60) flush();
      size += chunk.length;
      const body = fence
        ? [literal(chunk, { code: true })]
        : spans(Lexer.lexInline(chunk, { gfm: false }), heading ? { bold: true } : undefined);
      const section: Section = { type: 'rich_text_section', elements: body };
      const prev = elements.at(-1);
      if (list && first) {
        const style = list[1] ? 'ordered' : 'bullet';
        if (prev?.type === 'rich_text_list' && prev.style === style) prev.elements.push(section);
        else
          elements.push({
            type: 'rich_text_list',
            style,
            ...(list[1] ? { offset: Math.max(0, Number(list[1]) - 1) } : {}),
            elements: [section],
          });
      } else {
        if (prev?.type === 'rich_text_section') prev.elements.push(literal('\n'), ...body);
        else elements.push(section);
      }
      first = false;
    }
  }
  flush();
  return blocks;
}
