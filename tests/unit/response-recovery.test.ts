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
