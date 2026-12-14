import type { ExecutionFailureDiagnostic } from '../types/execution';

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
export function assertReviewResults(
  groups: ReviewGroups,
  unresolved: readonly ExecutionFailureDiagnostic[] = []
): void {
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
  // Thrown provider errors can leave no grouped issue. The runner records the
  // latest outcome after routing, so a successful retry clears an exception.
  // The runner also flags ordinary rules ending in /error as execution failures.
  const names = new Set(failures.map(check => check.checkName));
  for (const failure of unresolved) {
    if (
      failure.kind === 'exception' ||
      failure.kind === 'dependency' ||
      !failure.ruleId ||
      failure.ruleId === failure.checkName + '/execution_error' ||
      failure.ruleId === failure.checkName + '/error'
    ) {
      names.add(failure.checkName);
    }
  }
  if (names.size) {
    throw new Error('Review execution or output validation failed for ' + [...names].join(', '));
  }
}
