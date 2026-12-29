import { validateArtifacts } from '../interactions/artifacts';
import type { CheckConfig, VisorConfig } from '../types/config';
import { validateRemoteSandbox } from './ssh-config';

/**
 * Resolve the operator's mandatory route at both config load and dispatch.
 * Workflow inputs may choose an optional sandbox, never a required one.
 */
export function requiredSandboxName(
  checkId: string,
  check: CheckConfig,
  config: Pick<VisorConfig, 'sandbox' | 'sandboxes' | 'steps' | 'checks'>
): string | undefined {
  if (check.require_sandbox !== undefined && typeof check.require_sandbox !== 'boolean') {
    throw new Error(`Check '${checkId}': require_sandbox must be a boolean`);
  }

  const definitions = config.sandboxes;
  const name = check.sandbox || config.sandbox;
  const selected = name && definitions?.[name];
  if (check.sandbox_checkpoint !== undefined) {
    const policy = check.sandbox_checkpoint;
    validateArtifacts(policy);
    const deps = Array.isArray(check.depends_on) ? check.depends_on : [check.depends_on];
    const checks = config.checks || config.steps;
    if (
      !selected ||
      !selected.transport ||
      selected.network ||
      selected.read_only ||
      !check.require_sandbox ||
      !deps.includes(policy.source) ||
      checks?.[policy.source]?.type !== 'git-checkout' ||
      !deps.some(
        id => id && checks?.[id]?.sandbox_checkout === policy.source && checks[id].sandbox === name
      )
    )
      throw Error(
        'Checkpoint requires the verified source and its offline sandbox preparation as dependencies'
      );
  }
  const source = check.sandbox_checkout;
  if (source !== undefined) {
    if (!selected || !selected.transport || selected.network || selected.read_only) {
      throw new Error(
        `Check '${checkId}': sandbox_checkout requires a writable offline remote sandbox`
      );
    }
    const deps = Array.isArray(check.depends_on) ? check.depends_on : [check.depends_on];
    const steps = config.checks || config.steps;
    if (
      typeof source !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(source) ||
      !deps.includes(source) ||
      source === checkId ||
      steps?.[source]?.type !== 'git-checkout' ||
      steps[source].working_directory ||
      steps[source].forEach
    ) {
      throw new Error(
        `Check '${checkId}': sandbox_checkout requires a literal, direct managed git-checkout dependency`
      );
    }
  }
  // The operator chooses the destination. A remote route cannot be redirected
  // by workflow inputs, or downgraded to host execution if SSH is unavailable.
  if (selected && selected.transport !== undefined) {
    validateRemoteSandbox(selected);
    if (check.type && !['command', 'ai'].includes(check.type)) {
      throw new Error(`Check '${checkId}': SSH sandbox supports only command and ai steps`);
    }
    if (check.type === 'command' && check.env && Object.keys(check.env).length) {
      throw new Error(`Check '${checkId}': SSH command steps do not support env`);
    }
  } else if (!check.require_sandbox) {
    const input = (check as { workflowInputs?: { sandbox?: string } }).workflowInputs?.sandbox;
    if (!check.sandbox && input && definitions?.[input]?.transport !== undefined) {
      throw new Error(`Check '${checkId}': workflow inputs cannot select an SSH sandbox`);
    }
    if (
      name?.includes('{{') &&
      Object.values(definitions || {}).some(s => s.transport !== undefined)
    ) {
      throw new Error(`Check '${checkId}': configure a fixed sandbox name when SSH is available`);
    }
    return undefined;
  }
  if (typeof name !== 'string' || !name.trim() || name.includes('{{')) {
    throw new Error(`Check '${checkId}' requires a fixed sandbox name on the check or workspace`);
  }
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
