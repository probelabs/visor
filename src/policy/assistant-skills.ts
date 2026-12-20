import { hostSkillPolicy, installPlugin, readSkillPolicy } from './skill-host';
import { resolveSkillGrant } from './skill-policy';

// Only the current user's leading command can activate a manual skill.
// Accept a bare name too, since some chat clients intercept slash commands.
export function requestedSkill(current?: { role?: string; text?: string }): string | undefined {
  if (current?.role !== 'user' || typeof current.text !== 'string') return;
  const match = current.text.match(
    /^\s*(?:<@[A-Z0-9]+>\s+)?(\/?)([a-z0-9_-]+(?::[a-z0-9_-]+)?)(?=\s|$)/i
  );
  if (!match || (!match[1] && !/[-_:]/.test(match[2]))) return;
  return match[2].toLowerCase();
}

export async function readAssistantSkill(
  name: string,
  plugin?: string,
  policy = hostSkillPolicy,
  requested?: string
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
  const body = await ProbeAgent.readSkillInstructions({
    ...options,
    activate: requested === name || requested === `${plugin}:${name}` ? name : undefined,
  });
  return body ?? `Ask the user to start their message with /${name} to invoke this skill.`;
}
