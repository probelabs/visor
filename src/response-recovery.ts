/** Opt-in contract for a structured assistant response with a text field. */
export interface ResponseRecovery {
  required_sections: string[];
  read_only_tools?: string[];
}

export function responseRecoveryOptions(value: unknown) {
  if (!value) return undefined;
  const { required_sections: sections, read_only_tools: reads = [] } = value as ResponseRecovery;
  if (
    !Array.isArray(sections) ||
    !sections.length ||
    !sections.every(s => typeof s === 'string' && s.trim()) ||
    !Array.isArray(reads) ||
    !reads.every(s => typeof s === 'string' && /^[a-zA-Z0-9_-]+$/.test(s))
  ) {
    throw new Error('Invalid response_recovery configuration');
  }
  return {
    instruction:
      'Return the requested JSON with a complete text field including these sections: ' +
      sections.join(', '),
    readOnlyTools: reads,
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
        if (/^\s*[{\[]/.test(raw)) return false;
      }
      if (typeof text !== 'string' || /<tool_call\b|^\s*INCOMPLETE\b/i.test(text)) return false;
      const normalized = text.toLowerCase();
      return sections.every(section => normalized.includes(section.toLowerCase()));
    },
  };
}
