import { responseRecoveryOptions } from '../../src/response-recovery';

describe('response recovery', () => {
  it('leaves normal requests alone', () => {
    expect(responseRecoveryOptions(undefined)).toBeUndefined();
  });

  it('forwards explicit reads only and requires the complete answer', () => {
    const policy = responseRecoveryOptions({
      required_sections: ['Status:', 'Draft'],
      read_only_tools: ['lookup'],
    })!;
    expect(policy.readOnlyTools).toEqual(['lookup']);
    expect(policy.validate('{"text":""}')).toBe(false);
    expect(policy.validate("I'll start the review")).toBe(false);
    expect(policy.validate('{"text":"Status: done"}')).toBe(false);
    expect(policy.validate('{"text":"Status: done. Draft attached."}')).toBe(true);
    expect(policy.validate('Status: done. Draft attached.')).toBe(true);
    expect(policy.validate('Status: done. Draft <tool_call>')).toBe(false);
  });

  it('rejects wildcard access and invalid configuration', () => {
    expect(() => responseRecoveryOptions({ required_sections: [] })).toThrow();
    expect(() =>
      responseRecoveryOptions({ required_sections: ['ok'], read_only_tools: ['*'] })
    ).toThrow();
    expect(responseRecoveryOptions({ required_sections: ['ok'] })?.readOnlyTools).toEqual([]);
  });
});

describe('free-form response recovery', () => {
  it('accepts chat answers without requiring security-report headings', () => {
    const policy = responseRecoveryOptions({ mode: 'text', read_only_tools: ['lookup'] })!;
    expect(policy.readOnlyTools).toEqual(['lookup']);
    expect(policy.validate('{"text":"The change shipped in July."}')).toBe(true);
    expect(policy.validate('The change shipped in July.')).toBe(true);
    for (const raw of [
      '{}',
      '{"text":"  "}',
      'INCOMPLETE',
      '<tool_call>abc',
      '{"text":',
      '```json\n{"text":',
    ]) {
      expect(policy.validate(raw)).toBe(false);
    }
  });
  it('keeps reads opt-in and rejects ambiguous or misspelled contracts', () => {
    expect(responseRecoveryOptions({ mode: 'text' })?.readOnlyTools).toEqual([]);
    for (const value of [
      {},
      { mode: 'text', required_sections: ['Required'] },
      { mode: 'txt' },
      { mode: 'text', read_only_tools: ['*'] },
    ]) {
      expect(() => responseRecoveryOptions(value)).toThrow();
    }
  });
});

describe('tool syntax in explanations', () => {
  const policy = responseRecoveryOptions({ mode: 'text' })!;
  const call = '<tool_call>{"name":"lookup","arguments":{}}</tool_call>';
  const dsml = '<｜DSML｜ calls>\n<｜DSML｜ invoke name="lookup">\n</｜DSML｜ calls>';

  it.each([
    'The pattern `/<tool_call\\b/i` rejects `<tool_call>` anywhere.',
    'The string **`Risk <tool_call> Next`** fails validation.',
    '| Input | Result |\n| --- | --- |\n| `Risk <tool_call> Next` | Fails |',
    'Un exemple de syntaxe\n```xml\n' + call + '\n```',
    '~~~xml\n' + dsml + '\n~~~\nThis is an example.',
    '工具标记 `<｜DSML｜ calls>`',
  ])('allows code examples in explanatory answers — %#', text => {
    expect(policy.validate(text)).toBe(true);
    expect(policy.validate(JSON.stringify({ text }))).toBe(true);
  });

  it.each([
    call,
    dsml,
    'Unfinished <tool_call',
    'A real call after an example `<tool_call>`\n' + call,
    'A real call after an example `<tool_call>`\n' + dsml,
    'Partial <|DSML| invoke',
    'Partial <tool_calls>',
    'Unexpected closing tag </tool_call>',
    'No closing tick `<tool_call>',
    'No closing fence\n```xml\n' + call,
    'Wrong fence\n```xml\n' + call + '\n~~~',
    'Bad closing fence\n```xml\n' + call + '\n```oops',
    '`' + call + '`',
    '```xml\n' + call + '\n```',
    '```\n' + dsml + '\n```',
    'INCOMPLETE with a quoted `<tool_call>`',
  ])('rejects raw, unclosed or standalone tool payloads — %#', text => {
    expect(policy.validate(text)).toBe(false);
    expect(policy.validate(JSON.stringify({ text }))).toBe(false);
  });

  it('keeps section and structured response requirements', () => {
    const sections = responseRecoveryOptions({ required_sections: ['Risk', 'Next'] })!;
    const text = 'Risk of a literal `<tool_call>`. Next step is a retry.';
    expect(sections.validate('```json\n' + JSON.stringify({ text }) + '\n```')).toBe(true);
    expect(sections.validate('Risk of a literal `<tool_call>`.')).toBe(false);
    expect(sections.validate('Risk <tool_call> Next')).toBe(false);
    expect(sections.validate('Risk <tool_callback> Next')).toBe(true);
  });
});
