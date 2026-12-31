import {
  validateCompletionCheck,
  type CompletionCheckEvent,
  type CompletionCheckOptions,
} from '@probelabs/probe';
import type { ConversationContext } from '../types/bot';
import { emitImmediateSpan } from '../telemetry/trace-helpers';

function validIntent(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,79}$/.test(id);
}

// Validate both literal YAML and resolved workflow arguments. Only the host
// configuration may supply a decision provider or bind additional evidence.
export function completionConfig(
  value: unknown,
  assistant = false,
  intent?: string
): CompletionCheckOptions {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (assistant && ('request' in value || 'evidence' in value))
  ) {
    throw new Error('Invalid completion_check configuration');
  }
  const { intents, ...policy } = value as Record<string, unknown>;
  if (
    intents !== undefined &&
    (!assistant || !Array.isArray(intents) || !intents.every(validIntent))
  ) {
    throw new Error('Expected a list of assistant intent IDs in completion_check.intents');
  }
  const check: unknown = { mode: 'always', ...policy };
  validateCompletionCheck(check);
  if (check.mode === 'always' || (intents && (!intent || !intents.includes(intent)))) {
    return { mode: 'always' };
  }
  return check;
}

export function assistantCompletionCheck(
  inputs: Record<string, unknown>,
  outputs: Record<string, unknown>,
  conversation?: ConversationContext
): { check: CompletionCheckOptions; intent: string } {
  const route = outputs['route-intent'] as { intent?: unknown } | undefined;
  const id = route?.intent;
  const selected =
    validIntent(id) && Array.isArray(inputs.intents) && inputs.intents.some(item => item?.id === id)
      ? id
      : undefined;
  const config = completionConfig(inputs.completion_check, true, selected);
  const intent = selected ?? 'unknown';
  const current = conversation?.current;
  // Scheduled tasks can contain prior answers and system instructions. Slack
  // can append structured attachments to the current message as plain text.
  if (
    config.mode === 'always' ||
    typeof inputs.question !== 'string' ||
    /^\s*\[Scheduled task\]/i.test(inputs.question) ||
    current?.has_attachment_text ||
    current?.files?.length ||
    (current &&
      (current.role !== 'user' ||
        typeof current.text !== 'string' ||
        current.text.trim() !== inputs.question.trim()))
  )
    return { check: { mode: 'always' }, intent };
  const build = outputs['build-config'] as
    | { response_ai?: { completion_check?: { questions: Record<string, string> } } }
    | undefined;
  const extra = build?.response_ai?.completion_check?.questions;
  const check = {
    ...config,
    questions: { ...config.questions, ...extra },
    request: inputs.question,
  };
  validateCompletionCheck(check);
  return { check, intent };
}

export function completionTelemetry(check: CompletionCheckOptions, intent = 'unknown') {
  const provider = check.decision?.provider;
  const model = check.decision?.model;
  // Explicit allowlist. Never serialize the SDK event, request, evidence,
  // criterion text, answer, or provider configuration into a span.
  return (event: CompletionCheckEvent) => {
    const common = { intent, provider, model, mode: event.mode, review: event.review };
    emitImmediateSpan('visor.completion', {
      ...common,
      outcome: event.outcome,
      error_code: event.errorCode,
      duration_ms: event.durationMs,
      input_tokens: event.inputTokens,
      output_tokens: event.outputTokens,
      review_duration_ms: event.reviewDurationMs,
      review_input_tokens: event.reviewInputTokens,
      review_output_tokens: event.reviewOutputTokens,
    });
    for (const { id, outcome, probability } of event.criteria) {
      if (check.questions && Object.hasOwn(check.questions, id)) {
        emitImmediateSpan('visor.completion.criterion', { ...common, id, outcome, probability });
      }
    }
  };
}
