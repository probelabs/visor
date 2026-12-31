import {
  validateDecisionConfig,
  validateDecisionQuestions,
  type DecisionConfig,
  type DecisionQuestion,
} from '../decisions/client';

export function validateDecisionStep<T>(step: T): asserts step is T & {
  type: 'decision';
  decision: DecisionConfig;
  input: string | Record<string, unknown> | unknown[];
  questions: Record<string, DecisionQuestion>;
} {
  if (!step || typeof step !== 'object' || !('type' in step) || step.type !== 'decision') {
    throw new Error('Expected a decision check');
  }
  const cfg = step as Record<string, unknown>;
  validateDecisionConfig(cfg.decision);
  validateDecisionQuestions(cfg.questions, cfg.decision.provider);
  if (
    !(typeof cfg.input === 'string' && cfg.input.trim()) &&
    !(typeof cfg.input === 'object' && cfg.input !== null && Object.keys(cfg.input).length)
  ) {
    throw new Error('Decision checks require nonempty shared input');
  }
}
