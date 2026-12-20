import { hostSkillPolicy, installPlugin, readSkillPolicy } from './skill-host';
import { resolveSkillGrant } from './skill-policy';

// Parse only the current user’s leading command.
// Accept a bare name too, since some chat clients intercept slash commands.
export function requestedSkill(
  current?: { role?: string; text?: string },
  requireSlash = false
): string | undefined {
  if (current?.role !== 'user' || typeof current.text !== 'string') return;
  const match = current.text.match(
    /^\s*(?:<@[A-Z0-9]+>\s+)?(\/?)([a-z0-9_-]+(?::[a-z0-9_-]+)?)(?=\s|$)/i
  );
  if (!match || (!match[1] && (requireSlash || !/[-_:]/.test(match[2])))) return;
  return match[2].toLowerCase();
}

export async function readAssistantSkill(
  name: string,
  plugin?: string,
  policy = hostSkillPolicy
): Promise<string> {
  const { ProbeAgent } = require('@probelabs/probe');
  if (plugin === undefined) {
    const { bundle } = await resolveSkillGrant('assistant', undefined, policy, { skills: [name] });
    return ProbeAgent.readAutomaticSkill({ ...bundle, name });
  }
  if (!policy) throw new Error('Missing VISOR_SKILL_POLICY');
  const { plugins } = await readSkillPolicy(policy);
  const source = plugins.find(p => p.name === plugin);
  if (!source || !Array.isArray(source.skills) || !source.skills.includes(name)) {
    throw new Error('Skill not authorized for assistant');
  }
  const bundle = await installPlugin(source, policy);
  const options = { ...bundle, name, plugin, allow: [name] };
  if (!ProbeAgent.readSkillInstructions) return ProbeAgent.readAutomaticSkill(options);
  // Visor has selected this named entry from the deployment grant. This
  // doesn't make the skill discoverable through Probe's own catalogue.
  const body = await ProbeAgent.readSkillInstructions({ ...options, activate: name });
  if (body == null) throw new Error('Unavailable assistant skill: ' + name);
  return body;
}
