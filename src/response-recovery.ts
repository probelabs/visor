/** Opt-in contract for a structured assistant response with a text field. */
export interface ResponseRecovery {
  mode?: 'text';
  required_sections?: string[];
  read_only_tools?: string[];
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
      if (typeof text !== 'string' || !text.trim() || /<tool_call\b|^\s*INCOMPLETE\b/i.test(text))
        return false;
      const normalized = text.toLowerCase();
      return sections.every(section => normalized.includes(section.toLowerCase()));
    },
  };
}
