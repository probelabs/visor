function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function stripWrapperPrefixes(text: string): string {
  let cleaned = text.trim();
  const wrapperPatterns = [
    /^AI analysis failed:\s*/i,
    /^Claude Code analysis failed:\s*/i,
    /^ProbeAgent execution failed:\s*/i,
    /^Workflow step '[^']+' failed:\s*/i,
    /^Error:\s*/i,
  ];

  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of wrapperPatterns) {
      const next = cleaned.replace(pattern, '');
      if (next !== cleaned) {
        cleaned = next.trim();
        changed = true;
      }
    }
  }

  return cleaned;
}

function collectErrorStrings(
  value: unknown,
  seen = new WeakSet<object>(),
  depth = 0,
  out: string[] = []
): string[] {
  if (value == null || depth > 3) return out;

  if (typeof value === 'string') {
    if (value.trim()) out.push(value.trim());
    return out;
  }

  if (typeof value !== 'object') {
    out.push(String(value));
    return out;
  }

  if (seen.has(value)) return out;
  seen.add(value);

  const obj = value as Record<string, unknown>;
  // Treat an HTTP status as evidence without matching arbitrary numbers in IDs or durations.
  for (const status of [obj.statusCode, obj.status]) {
    if (status === 429 || status === '429') out.push('HTTP 429');
  }
  // Keep machine-readable codes on the allowlist. Arbitrary codes may contain internal details.
  if (
    typeof obj.code === 'string' &&
    /^(?:rate_limit_(?:error|exceeded)|UND_ERR_SOCKET|ECONNRESET)$/i.test(obj.code)
  ) {
    out.push(obj.code);
  }
  const candidateKeys = ['message', 'responseBody', 'error', 'details', 'body', 'cause'];

  for (const key of candidateKeys) {
    if (key in obj) collectErrorStrings(obj[key], seen, depth + 1, out);
  }

  return out;
}

export function toolStreamFailureReason(raw: string) {
  if (/Expected 'function\.name' to be a string/i.test(raw)) return 'missing-name';
  if (/tool call even though tool choice was none/i.test(raw)) return 'tools-disabled';
  if (/Incomplete response: unable to recover a verified final answer/i.test(raw))
    return 'incomplete-recovery';
  return undefined;
}

function matchUserFacingErrorMessage(raw: string): string | null {
  switch (toolStreamFailureReason(raw)) {
    case 'missing-name':
      return 'A tool request was missing its name. I could not finish the answer. Please retry.';
    case 'tools-disabled':
      return 'The model requested another tool after tools were disabled. Please retry.';
    case 'incomplete-recovery':
      return 'I could not finish the answer after a recovery attempt. Please retry.';
  }
  if (/no api key provided and neither claude nor codex command found/i.test(raw)) {
    return 'No API key provided and neither claude nor codex command found.';
  }

  if (/budget limit exceeded|budget exceeded/i.test(raw)) {
    return 'The AI provider budget limit was exceeded before a response could be generated. Please retry later or switch model/provider.';
  }

  if (
    /currently experiencing high demand|status.?unavailable|spikes in demand are usually temporary/i.test(
      raw
    )
  ) {
    return 'The AI provider is currently experiencing high demand and did not generate a response. Please retry shortly.';
  }

  if (/\baccount\b.{0,100}\bis suspended\b/i.test(raw)) {
    return 'The provider account is suspended. Check account status and billing before retrying.';
  }

  // Review, check and frontend layers may all format the same failure. A list of
  // possible causes (including the legacy no-output message) is not a diagnosis.
  if (
    /\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?: code)?)[:\s=]+429\b|^429\b|\btoo many requests\b/i.test(
      raw
    ) ||
    /\brate[ _-]?limit[ _-](?:was[ _-])?(?:exceeded|reached)\b|\brate_limit_error\b/i.test(raw)
  ) {
    if (/\bapi\.github\.com\b|\bgithub (?:api )?rate limit/i.test(raw)) {
      return 'The GitHub API rate limit was reached. Please retry later.';
    }
    return 'The AI provider rate limit was reached before a response could be generated. Please retry shortly.';
  }

  if (/\b401\b|authentication|api key|unauthorized/i.test(raw)) {
    return 'The AI provider request was rejected before a response could be generated. Please check credentials and provider access.';
  }

  if (/\b403\b|forbidden/i.test(raw)) {
    return 'The AI provider rejected the request before a response could be generated. This is usually caused by budget limits, access policy, or model permissions.';
  }

  if (
    /^request timed out$/i.test(raw) ||
    (/timed out|timeout|context deadline exceeded/i.test(raw) &&
      /(failed to get response from ai model|ai request|probeagent|provider|model|streamtext|llm call|streaming response)/i.test(
        raw
      ))
  ) {
    return 'The AI request timed out before a response could be generated. Please retry.';
  }

  if (
    /failed to process successful response|other side closed|UND_ERR_SOCKET|ECONNRESET/i.test(raw)
  ) {
    return 'The AI response was interrupted or could not be processed. Please retry.';
  }

  if (/\bAbortError\b|\b(?:operation|request) was aborted\b/i.test(raw)) {
    return 'The AI request was aborted.';
  }

  if (
    /no output generated|failed to get response from ai model|the ai provider failed before generating any response/i.test(
      raw
    )
  ) {
    return 'The AI request returned no usable response. Please retry.';
  }

  return null;
}

export function formatUserFacingExecutionError(error: unknown): string {
  const collected = collectErrorStrings(error);
  const raw = normalizeWhitespace(collected.join(' | ') || String(error ?? 'Unknown error'));
  const matched = matchUserFacingErrorMessage(raw);
  if (matched) return matched;

  const cleaned = normalizeWhitespace(stripWrapperPrefixes(raw));
  return cleaned || 'The request failed before a response could be generated. Please retry.';
}

export function formatUserFacingExecutionMessage(message: string): string {
  return formatUserFacingExecutionError(message);
}

type IssueLike = {
  ruleId?: string;
  message?: string;
  severity?: string;
};

// Check only the terminal output of the requested workflow. A nested
// lookup can fail and be handled by the parent, or a later attempt can recover.
export function workflowFailureMessage(history: unknown, checkId?: string): string | null {
  if (!checkId || !history || typeof history !== 'object') return null;
  const entries = (history as Record<string, unknown>)[checkId];
  if (!Array.isArray(entries)) return null;
  return entries[entries.length - 1]?.success === false
    ? 'Workflow reported an incomplete result. Check the task before retrying.'
    : null;
}

// A resolved engine promise can still contain a failed execution. Ordinary
// review findings and human-input pauses are not execution failures.
export function executionFailureMessage(issues: unknown): string | null {
  if (!Array.isArray(issues)) return null;
  const failures = issues.filter(
    issue =>
      issue?.severity === 'error' &&
      !/awaiting human input/i.test(String(issue.message)) &&
      ([
        'system/error',
        'system/ai-execution-error',
        'system/execution_error',
        'system/timeout',
        'system/sandbox_runner_error',
      ].includes(String(issue.ruleId).split('/').slice(-2).join('/')) ||
        formatGuaranteeFailureMessage(issue) !== null)
  );
  return summarizeUserFacingIssues(failures);
}

function issuePriority(issue: IssueLike): number {
  const ruleId = String(issue.ruleId || '');
  const message = String(issue.message || '');

  if (ruleId.startsWith('system/') || ruleId.endsWith('/error')) return 0;
  if (ruleId.includes('timeout') || /timed out|timeout/i.test(message)) return 1;
  if (
    ruleId.includes('contract/guarantee_failed') &&
    /output\??\.\s*text|\btext\b.*length\s*>\s*0|\btext\b.*trim/i.test(message)
  ) {
    return 2;
  }
  return 3;
}

function formatGuaranteeFailureMessage(issue: IssueLike): string | null {
  const ruleId = String(issue.ruleId || '');
  const message = String(issue.message || '');
  if (!ruleId.includes('contract/guarantee_failed')) return null;
  if (/output\??\.\s*text|\btext\b.*length\s*>\s*0|\btext\b.*trim/i.test(message)) {
    return 'The assistant failed to produce a response. This is usually caused by a provider-side limit, outage, or invalid structured output. Please retry.';
  }
  return null;
}

export function summarizeUserFacingIssues(issues: unknown): string | null {
  if (!Array.isArray(issues) || issues.length === 0) return null;

  const candidates = issues.filter(
    (issue): issue is IssueLike =>
      !!issue &&
      typeof issue === 'object' &&
      String((issue as IssueLike).severity || '').toLowerCase() === 'error'
  );
  if (candidates.length === 0) return null;

  // A missing text guarantee is a consequence of the underlying error.
  const actionable = candidates.filter(issue => !formatGuaranteeFailureMessage(issue));
  const prioritized = (actionable.length ? actionable : candidates).sort(
    (a, b) => issuePriority(a) - issuePriority(b)
  );
  const seen = new Set<string>();
  const messages: string[] = [];

  for (const issue of prioritized) {
    const formatted =
      formatGuaranteeFailureMessage(issue) ||
      formatUserFacingExecutionMessage(String(issue.message || 'Execution error'));
    if (!formatted || seen.has(formatted)) continue;
    seen.add(formatted);
    messages.push(formatted);
    if (messages.length >= 2) break;
  }

  return messages.length > 0 ? messages.join('\n') : null;
}
