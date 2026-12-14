// Probe exposes analyze_all independently of enableDelegate. Preserve existing
// restrictions, including a caller's explicit empty tool list.
export function localSearchTools(allowed: string[] | null = ['*']): string[] {
  if (!allowed) return [];
  if (allowed.includes('*')) return [...allowed, '!analyze_all'];
  return allowed.filter(tool => tool !== 'analyze_all');
}

type ReviewGroups = Record<string, { checkName: string; issues?: { ruleId?: string }[] }[]>;

// Engine failures are rendered as issues. Surface them to strict action
// callers without converting ordinary code findings into provider errors.
export function assertReviewResults(groups: ReviewGroups): void {
  const failures = Object.values(groups)
    .flat()
    .filter(check =>
      check.issues?.some(
        ({ ruleId }) =>
          ruleId === 'contract/schema_validation_failed' ||
          ruleId === 'system/ai-execution-error' ||
          ruleId === 'system/ai-session-reuse-error' ||
          ruleId === check.checkName + '/error'
      )
    );
  if (failures.length) {
    throw new Error(
      'Review execution or output validation failed for ' +
        failures.map(check => check.checkName).join(', ')
    );
  }
}
