import { hostSkillPolicy } from './skill-host';
import { resolveSkillGrant } from './skill-policy';

// Only the host catalogue can grant a skill. Assistant configuration selects
// names, never a directory, a resource path, an executable or a permission.
export async function readAssistantSkill(
  name: string,
  plugin?: string,
  policy = hostSkillPolicy
): Promise<string> {
  const selection =
    plugin === undefined ? { skills: [name] } : { plugins: [{ name: plugin, skills: [name] }] };
  const { bundle } = await resolveSkillGrant('assistant', undefined, policy, selection);
  const { ProbeAgent } = require('@probelabs/probe');
  if (typeof ProbeAgent.readAutomaticSkill !== 'function') {
    throw new Error('This Probe installation does not support assistant skill imports');
  }
  return ProbeAgent.readAutomaticSkill({ ...bundle, name, plugin });
}
