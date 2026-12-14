import { assertReviewResults, localSearchTools } from '../../src/utils/review-options';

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
