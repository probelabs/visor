import { hostSkillPolicy, installPlugin, readSkillPolicy } from './skill-host';
import { isAbsolute } from 'node:path';
import type { AIReviewConfig } from '../ai-review-service';

export interface SkillBundle {
  root: string;
  sha256: string;
  activate?: string;
  allow: string[];
  resources: string[];
}

type SkillSelection = Pick<import('../types/config').AIProviderConfig, 'plugins' | 'skills'>;

export interface SkillGrant {
  name: string;
  bundle: SkillBundle;
  tools: string[];
  requireToolSuccess: boolean;
}

function names(value: unknown, label: string): string[] {
  if (
    !Array.isArray(value) ||
    value.some(v => typeof v !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(v))
  ) {
    throw new Error('Expected literal names for ' + label);
  }
  return [...new Set(value)];
}

// This file belongs to the deployment. Workflow inputs and checked-out PRs
// cannot supply a root, digest, resource path, dependency list or a tool grant.
export async function resolveSkillGrant(
  check: string,
  skill: unknown,
  policyPath = hostSkillPolicy,
  selection: SkillSelection = {}
): Promise<SkillGrant> {
  if (!policyPath || !isAbsolute(policyPath))
    throw new Error('Missing absolute VISOR_SKILL_POLICY');
  const selecting = selection.skills !== undefined || selection.plugins !== undefined;
  if (
    !check ||
    check === 'unknown' ||
    (skill === undefined ? !selecting : typeof skill !== 'string' || !/^[a-z0-9-]+$/.test(skill))
  ) {
    throw new Error('Expected a named check and literal skill');
  }
  const policy = await readSkillPolicy(policyPath);
  const { bindings, plugins, reviews } = policy;
  let binding = bindings && Object.hasOwn(bindings, check) && bindings[check];
  const review = reviews.get(check);
  const selected = selection.plugins?.[0];
  const nameHint = review?.plugin ?? (typeof selected === 'string' ? selected : selected?.name);
  const source = plugins.find(p => p.name === nameHint);
  if (review) binding = { skill: review.skill, tools: ['readDocument'], requireToolSuccess: true };
  else if (check === 'assistant' && source) binding = { catalog: source.skills ?? [] };
  const catalogue = binding?.catalog !== undefined;
  const name = binding?.skill ?? check;
  if (
    !binding ||
    typeof name !== 'string' ||
    (skill === undefined ? !catalogue : binding.skill !== skill)
  )
    throw new Error('Skill not authorized for check ' + check);
  const tools =
    binding.tools === undefined ? ['listSkills', 'useSkill'] : names(binding.tools, 'skill tools');
  if (catalogue && (binding.resources !== undefined || binding.dependencies !== undefined))
    throw new Error('Catalogue cannot preload resources or dependencies');
  if (binding.requireToolSuccess !== undefined && typeof binding.requireToolSuccess !== 'boolean')
    throw new Error('Expected a boolean for requireToolSuccess');
  const resources = binding.resources ?? [];
  if (!Array.isArray(resources) || resources.some(s => typeof s !== 'string')) {
    throw new Error('Invalid pinned skill resources');
  }
  let allow = catalogue
    ? names(binding.catalog, 'catalogue')
    : [...new Set([name, ...names(binding.dependencies ?? [], 'skill dependencies')])];
  const { root, sha256 } = source ? await installPlugin(source, policyPath) : policy;
  if (
    typeof root !== 'string' ||
    !isAbsolute(root) ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256)
  ) {
    throw new Error('Invalid skill bundle pin');
  }
  if (selecting) {
    // Resolve against the verified index before capability evaluation. Only pass
    // the resulting finite list to the agent, never an unresolved plugin pattern.
    const { ProbeAgent } = require('@probelabs/probe');
    if (typeof ProbeAgent?.resolveSkillCatalog !== 'function')
      throw new Error('This Probe installation does not support skill selection');
    const resolved: string[] = await ProbeAgent.resolveSkillCatalog({
      root,
      sha256,
      allow,
      skills: selection.skills,
      plugins: selection.plugins,
    });
    allow = catalogue ? resolved : [...new Set([name, ...resolved])];
  }
  return {
    name,
    requireToolSuccess: binding.requireToolSuccess === true,
    bundle: { root, sha256, allow, resources, ...(catalogue ? {} : { activate: name }) },
    tools,
  };
}

// Expand only against the finite deployment grant, never against all Probe tools.
export function narrowSkillTools(granted: string[], requested?: string[]): string[] {
  if (requested === undefined) return [...granted];
  if (!Array.isArray(requested) || requested.some(s => typeof s !== 'string')) {
    throw new Error('Invalid skill tool selection');
  }
  const matches = (tool: string, pattern: string) =>
    /^[a-zA-Z0-9_*-]+$/.test(pattern) &&
    new RegExp('^' + pattern.replace(/\*/g, '.*') + '$').test(tool);
  return granted.filter(
    tool =>
      requested.some(p => matches(tool, p)) &&
      !requested.some(p => p.startsWith('!') && matches(tool, p.slice(1)))
  );
}

export function applySkillCeiling(config: AIReviewConfig, tools: string[]): void {
  config.allowedTools = config.disableTools ? [] : narrowSkillTools(tools, config.allowedTools);
  const has = (name: string) => config.allowedTools!.includes(name);
  if (!has('bash') || !config.allowBash) {
    config.allowBash = false;
    delete config.bashConfig;
  }
  if (!has('edit') && !has('create')) config.allowEdit = false;
  if (!has('delegate')) config.enableDelegate = false;
  if (!has('execute_plan')) config.enableExecutePlan = false;
  if (!has('task')) config.enableTasks = false;
  if (!config.allowedTools.some(name => name.startsWith('mcp__'))) delete config.mcpServers;
}

// Skill sessions are never reused. Keep failures local to this one execution,
// including errors during schema recovery. Never include raw tool arguments.
export function guardSkillTools(events: import('node:events').EventEmitter): () => void {
  let failed = false;
  events.on('toolCall', event => {
    if (event?.status === 'error') failed = true;
  });
  return () => {
    if (failed) throw new Error('Required skill tool failed. The result is incomplete.');
  };
}
