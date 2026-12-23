import {
  assertReviewResults,
  describeReviewerFailure,
  isInvalidReviewOutput,
  localSearchTools,
} from '../../src/utils/review-options';

describe('review options', () => {
  it('preserves tool restrictions when delegation is disabled', () => {
    expect(localSearchTools()).toEqual(['*', '!analyze_all']);
    expect(localSearchTools(['search', 'analyze_all'])).toEqual(['search']);
    expect(localSearchTools([])).toEqual([]);
    expect(localSearchTools(null)).toEqual([]);
  });
  it.each(['contract/schema_validation_failed', 'system/ai-execution-error', 'quality/error'])(
    'detects %s without echoing provider responses',
    ruleId => {
      expect(() =>
        assertReviewResults({ review: [{ checkName: 'quality', issues: [{ ruleId }] }] })
      ).toThrow('failed for quality');
    }
  );
  it('accepts normal findings and checks without issues', () => {
    assertReviewResults({
      review: [
        { checkName: 'quality', issues: [{ ruleId: 'lint/error' }] },
        { checkName: 'overview' },
      ],
    });
  });
});

describe('strict action terminal outcomes', () => {
  it.each(['exception', 'dependency'] as const)(
    'fails an unresolved %s with no grouped issues',
    kind => {
      expect(() =>
        assertReviewResults({ review: [] }, [
          { kind, checkName: 'security', message: 'private detail' },
        ])
      ).toThrow(/^Review execution or output validation failed for security$/);
    }
  );
  it('does not treat a normal rule ending in error as an exception', () => {
    assertReviewResults(
      { review: [{ checkName: 'quality', issues: [{ ruleId: 'lint/error' }] }] },
      [{ kind: 'execution', checkName: 'quality', message: 'finding', ruleId: 'lint/error' }]
    );
  });
  it('deduplicates diagnostics across the engine and grouped results', () => {
    expect(() =>
      assertReviewResults(
        { review: [{ checkName: 'security', issues: [{ ruleId: 'security/error' }] }] },
        [{ kind: 'exception', checkName: 'security', message: 'private' }]
      )
    ).toThrow(/failed for security$/);
  });
});

describe('reviewer failures', () => {
  const broken = {
    ruleId: 'contract/schema_validation_failed',
    severity: 'error',
    message: 'Output schema validation failed',
  };
  it.each([broken, { ...broken, ruleId: 'quality/system/ai-execution-error' }])(
    'describes $ruleId as a failed review',
    issue => {
      expect(describeReviewerFailure([issue])).toContain('not a finding about the code');
    }
  );
  it('keeps real findings as findings', () => {
    const real = { ruleId: 'security/xss', severity: 'error', message: 'XSS' };
    expect(describeReviewerFailure([])).toBeUndefined();
    expect(describeReviewerFailure([real])).toBeUndefined();
    expect(describeReviewerFailure([broken, real])).toBeUndefined();
  });
  it('recognizes output without a list of issues', () => {
    expect(isInvalidReviewOutput('code-review', { output: { text: 'I found nothing' } })).toBe(
      true
    );
    expect(isInvalidReviewOutput('code-review', { output: null })).toBe(true);
    expect(isInvalidReviewOutput('code-review', { output: { issues: [] } })).toBe(false);
    expect(isInvalidReviewOutput('code-review', {})).toBe(false);
    expect(isInvalidReviewOutput('overview', { output: { text: 'ok' } })).toBe(false);
  });
});
