import { hostSkillPolicy } from './skill-host';
import { isAbsolute } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { AIReviewConfig } from '../ai-review-service';

export interface SkillBundle {
  root: string;
  sha256: string;
  activate?: string;
  allow: string[];
  resources: string[];
}

export interface SkillGrant {
  bundle: SkillBundle;
  tools: string[];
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
  policyPath = hostSkillPolicy
): Promise<SkillGrant> {
  if (!policyPath || !isAbsolute(policyPath))
    throw new Error('Missing absolute VISOR_SKILL_POLICY');
  if (!check || check === 'unknown' || typeof skill !== 'string' || !/^[a-z0-9-]+$/.test(skill)) {
    throw new Error('Expected a named check and literal skill');
  }
  const { root, sha256, bindings } = JSON.parse(await readFile(policyPath, 'utf8'));
  if (typeof root !== 'string' || !isAbsolute(root) || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Invalid skill bundle pin');
  }
  const binding = bindings && Object.hasOwn(bindings, check) && bindings[check];
  if (!binding || binding.skill !== skill)
    throw new Error('Skill not authorized for check ' + check);
  const tools = names(binding.tools, 'skill tools');
  if (binding.catalog !== undefined) {
    if (binding.resources || binding.dependencies)
      throw new Error('Catalogue cannot preload resources or dependencies');
    return {
      bundle: { root, sha256, allow: names(binding.catalog, 'catalogue'), resources: [] },
      tools,
    };
  }
  const resources = binding.resources ?? [];
  if (!Array.isArray(resources) || resources.some(s => typeof s !== 'string')) {
    throw new Error('Invalid pinned skill resources');
  }
  const allow = [...new Set([skill, ...names(binding.dependencies ?? [], 'skill dependencies')])];
  return { bundle: { root, sha256, activate: skill, allow, resources }, tools };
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
