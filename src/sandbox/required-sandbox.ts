import type { CheckConfig, VisorConfig } from '../types/config';

/**
 * Resolve the operator's mandatory route at both config load and dispatch.
 * Workflow inputs may choose an optional sandbox, never a required one.
 */
export function requiredSandboxName(
  checkId: string,
  check: CheckConfig,
  config: Pick<VisorConfig, 'sandbox' | 'sandboxes'>
): string | undefined {
  if (check.require_sandbox === undefined || check.require_sandbox === false) return undefined;
  if (check.require_sandbox !== true) {
    throw new Error(`Check '${checkId}': require_sandbox must be a boolean`);
  }

  const name = check.sandbox ?? config.sandbox;
  if (typeof name !== 'string' || !name.trim() || name.includes('{{')) {
    throw new Error(`Check '${checkId}' requires a fixed sandbox name on the check or workspace`);
  }
  const definitions = config.sandboxes;
  if (!definitions || !Object.prototype.hasOwnProperty.call(definitions, name)) {
    throw new Error(`Check '${checkId}' requires sandbox '${name}', which is not defined`);
  }
  const engine = definitions[name]?.engine;
  if (engine !== 'docker' && engine !== 'bubblewrap' && engine !== 'seatbelt') {
    throw new Error(
      `Check '${checkId}' requires an explicit supported engine for sandbox '${name}'`
    );
  }
  return name;
}
