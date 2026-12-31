import { CheckProvider, CheckProviderConfig, ExecutionContext } from './check-provider.interface';
import type { PRInfo } from '../pr-analyzer';
import type { ReviewSummary } from '../reviewer';
import { validateDecisionStep } from '../config/decision';
import { decide, DecisionError } from '../decisions/client';
import { emitImmediateSpan } from '../telemetry/trace-helpers';
import { createExtendedLiquid } from '../liquid-extensions';
import { buildProviderTemplateContext } from '../utils/template-context';

/** A decision check scores only the supplied input. Never create an agent or attach tools. */
export class DecisionCheckProvider extends CheckProvider {
  private readonly liquid = createExtendedLiquid({
    strictVariables: true,
    strictFilters: true,
    keepOutputType: true,
  });

  getName(): string {
    return 'decision';
  }

  getDescription(): string {
    return 'Evaluate independent yes/no and single-choice questions in one model request';
  }

  async validateConfig(config: unknown): Promise<boolean> {
    try {
      validateDecisionStep(config);
      return true;
    } catch {
      return false;
    }
  }

  // Preserve a bound object's type. Do not render template syntax inside user/tool values.
  private async renderInput(value: unknown, bindings: Record<string, unknown>): Promise<unknown> {
    if (typeof value === 'string') return this.liquid.parseAndRender(value, bindings);
    if (Array.isArray(value)) return Promise.all(value.map(v => this.renderInput(v, bindings)));
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        await Promise.all(
          Object.entries(value).map(async ([key, field]) => [
            key,
            await this.renderInput(field, bindings),
          ])
        )
      );
    }
    return value;
  }

  async execute(
    prInfo: PRInfo,
    config: CheckProviderConfig,
    dependencyResults?: Map<string, ReviewSummary>,
    context?: ExecutionContext
  ): Promise<ReviewSummary> {
    validateDecisionStep(config);
    const bindings = buildProviderTemplateContext(
      prInfo,
      dependencyResults,
      undefined,
      config.__outputHistory as Map<string, unknown[]> | undefined,
      context?.stageHistoryBase,
      { args: context?.args }
    );
    bindings.inputs = config.workflowInputs ?? context?.workflowInputs;
    bindings.hints = context?.hints ?? {};
    bindings.conversation = context?.conversation ?? config.eventContext?.conversation;
    const input = await this.renderInput(config.input, bindings);

    if (context?.hooks?.mockForStep && !context.hooks.allowLiveDecisions) {
      const name = config.checkName ?? 'decision';
      const output = context.hooks.mockForStep(name);
      if (output === undefined) {
        throw new Error(
          `Missing mock for decision step "${name}". Use --no-mocks-for decision for live calls.`
        );
      }
      return { issues: [], output };
    }

    const remaining = context?.deadline === undefined ? undefined : context.deadline - Date.now();
    if (remaining !== undefined && remaining <= 0) throw new Error('Decision deadline exceeded');
    const signal =
      remaining !== undefined ? AbortSignal.timeout(Math.min(remaining, 2147483647)) : undefined;
    const started = Date.now();
    const fields = {
      provider: config.decision.provider,
      model: config.decision.model,
      question_count: Object.keys(config.questions).length,
    };
    try {
      const output = await decide(config.decision, input, config.questions, signal);
      emitImmediateSpan('visor.decision', {
        ...fields,
        ...output.usage,
        outcome: 'scored',
        duration_ms: Date.now() - started,
      });
      return { issues: [], output };
    } catch (error) {
      emitImmediateSpan('visor.decision', {
        ...fields,
        outcome: 'failed',
        reason: error instanceof DecisionError ? error.code : 'unexpected',
        duration_ms: Date.now() - started,
      });
      // An advisory score is optional. Never turn an outage into an answer.
      if (
        config.criticality === 'info' &&
        config.continue_on_failure !== false &&
        error instanceof DecisionError &&
        ['http', 'transport', 'response', 'timeout'].includes(error.code)
      ) {
        return { issues: [], output: null };
      }
      throw error;
    }
  }

  getSupportedConfigKeys(): string[] {
    return ['type', 'decision', 'input', 'questions', 'depends_on', 'on', 'if', 'group', 'timeout'];
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  getRequirements(): string[] {
    return ['A decision model and its configured host API key, or an explicit test mock'];
  }
}
