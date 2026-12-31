import { DecisionError } from './client';
import { routeDecision, RouterError, validateRouterConfig } from './router';
import { emitImmediateSpan } from '../telemetry/trace-helpers';
import type { ReviewSummary } from '../reviewer';
import type { ExecutionContext } from '../providers/check-provider.interface';
import type { ConversationContext } from '../types/bot';

function history(inputs: Record<string, unknown>, ctx?: ExecutionContext): string {
  // Use the transport conversation when available. Never serialize webhook objects,
  // user identities, attachment URLs or the workflow input bag into a model prompt.
  const event = ctx?.webhookContext?.webhookData?.values().next().value as
    | { slack_conversation?: ConversationContext; telegram_conversation?: ConversationContext }
    | undefined;
  const conversation =
    ctx?.conversation ?? event?.slack_conversation ?? event?.telegram_conversation;
  const messages = conversation?.messages?.length ? conversation.messages : inputs.history;
  if (!Array.isArray(messages)) return '';
  return messages
    .slice(-12)
    .flatMap((message, index, last) => {
      if (!message || typeof message.text !== 'string') return [];
      if (index === last.length - 1 && message.text === inputs.question && message.role === 'user')
        return [];
      const role = message.role === 'bot' || message.role === 'assistant' ? 'assistant' : 'user';
      const text = message.text
        .replace(/<@[A-Z0-9]+>/g, '@user')
        .replace(/https?:\/\/[^\s>]+/gi, '[link]');
      return [role + ': ' + text.slice(0, 1200)];
    })
    .join('\n');
}

function compare(primary: unknown, candidate: unknown) {
  const left = primary as { intent?: string; skills?: string[]; tags?: string[] } | undefined;
  const right = candidate as typeof left;
  if (!left?.intent || !right?.intent) return { comparable: false };
  const a = new Set(left.skills ?? left.tags ?? []);
  const b = new Set(right.skills ?? right.tags ?? []);
  return {
    comparable: true,
    intent_match: left.intent === right.intent,
    llm_only: [...a].filter(id => !b.has(id)).length,
    decision_only: [...b].filter(id => !a.has(id)).length,
  };
}

/** Classify once. The shadow candidate is never returned to the workflow. */
export async function runIntentRouter(
  inputs: Record<string, unknown>,
  ctx: ExecutionContext | undefined,
  generate: () => Promise<ReviewSummary>
): Promise<ReviewSummary> {
  const config = inputs.router;
  validateRouterConfig(config);
  const mode = config.mode ?? 'llm';
  const start = Date.now();
  // Never use the model's free-form output as a telemetry dimension.
  const selection = (output: unknown) => {
    const selected = output as { intent?: unknown; skills?: unknown; tags?: unknown } | undefined;
    const id = selected?.intent;
    const ids = selected?.skills ?? selected?.tags;
    const intent =
      typeof id === 'string' &&
      /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,79}$/.test(id) &&
      Array.isArray(inputs.intents) &&
      inputs.intents.some(item => item?.id === id)
        ? id
        : 'unknown';
    return { intent, skill_count: Array.isArray(ids) ? ids.length : 0 };
  };
  const record = (outcome: string, fields: Record<string, unknown>, output?: unknown) => {
    emitImmediateSpan('visor.router', {
      mode,
      ...(outcome !== 'llm' && config.decision
        ? {
            provider: config.decision.provider,
            model: config.decision.model,
          }
        : {}),
      outcome,
      ...fields,
      ...selection(output),
      total_duration_ms: Date.now() - start,
    });
  };
  // Record once, after the actual classifier returns. A failed fallback is
  // not a successful handoff and must never retry the original request.
  const generative = async (outcome: 'llm' | 'fallback', fields: Record<string, unknown>) => {
    let result: ReviewSummary;
    try {
      result = await generate();
    } catch (error) {
      record('failed', { ...fields, llm_failed: true });
      throw error;
    }
    record(outcome, fields, result.output);
    return result;
  };
  if (mode === 'llm' || (mode === 'shadow' && Math.random() >= (config.shadow_sample ?? 0.1))) {
    return generative('llm', {});
  }
  if (ctx?.hooks?.mockForStep && !ctx.hooks.allowLiveDecisions) {
    throw new Error('Mock the classify step or opt into live decision checks in the test runner');
  }
  const remaining = ctx?.deadline === undefined ? undefined : ctx.deadline - Date.now();
  if (remaining !== undefined && remaining <= 0) throw new Error('Intent routing deadline expired');
  const signal =
    remaining === undefined ? undefined : AbortSignal.timeout(Math.min(remaining, 2147483647));
  const classify = async () => {
    try {
      const { output, usage, wouldDefer } = await routeDecision(
        config,
        inputs,
        history(inputs, ctx),
        signal
      );
      return {
        output,
        fields: {
          ...usage,
          ...(wouldDefer ? { would_defer: wouldDefer } : {}),
          duration_ms: Date.now() - start,
        },
      };
    } catch (error) {
      const reason =
        error instanceof DecisionError || error instanceof RouterError ? error.code : 'unexpected';
      return {
        error: reason,
        fields: {
          ...(error instanceof RouterError ? error.usage : {}),
          reason,
          duration_ms: Date.now() - start,
        },
      };
    }
  };
  if (mode === 'shadow') {
    const candidate = classify();
    const primary = generate();
    // Compare selections only. No second build-config, tools, session or delivery.
    void Promise.all([candidate, primary])
      .then(([other, result]) => {
        record(
          other.output ? 'compared' : 'failed',
          {
            ...other.fields,
            ...compare(result.output, other.output),
          },
          result.output
        );
      })
      .catch(() => record('unavailable', {}));
    return primary;
  }
  const result = await classify();
  if (result.output) {
    record('selected', result.fields, result.output);
    return { issues: [], output: result.output };
  }
  if (config.fallback === 'error' || signal?.aborted) {
    record('failed', result.fields);
    throw new Error('Decision routing failed: ' + result.error);
  }
  return generative('fallback', result.fields);
}
