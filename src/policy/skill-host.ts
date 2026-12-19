import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { load } from 'js-yaml';
import type { PluginSource } from '../types/config';

// A trusted runner opts into one absolute config file before dotenv or step
// overrides. Never load source definitions from PRs, workflow inputs or imports.
export const hostSkillPolicy = process.env.VISOR_SKILL_POLICY;
const cache = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'visor', 'plugins');

export async function readSkillPolicy(path: string) {
  if (!isAbsolute(path)) throw Error('Expected an absolute skill policy path');
  // Existing preinstalled policies also parse as YAML.
  const policy = load(await readFile(path, 'utf8')) as {
    root?: string;
    sha256?: string;
    bindings?: Record<string, any>;
    plugins?: PluginSource[];
  };
  const plugins = policy.plugins ?? [];
  if (!Array.isArray(plugins) || new Set(plugins.map(p => p.name)).size !== plugins.length)
    throw Error('Expected unique plugin names');
  const reviews = new Map<
    string,
    NonNullable<PluginSource['reviews']>[string] & { plugin: string; skill: string }
  >();
  for (const plugin of plugins) {
    for (const [skill, review] of Object.entries(plugin.reviews ?? {})) {
      if (reviews.has(skill)) throw Error('Ambiguous review skill');
      reviews.set(skill, { ...review, plugin: plugin.name, skill });
    }
  }
  return { ...policy, plugins, reviews };
}

// Only requested for canonical github.com HTTPS sources when checking Git.
async function githubToken(_owner: string, repo: string) {
  const { resolveAuthFromEnvironment, resolvePrivateKey } = await import('../github-auth');
  const { appId, installationId, privateKey, token } = resolveAuthFromEnvironment();
  if (!appId || !privateKey || !installationId) return token;
  const { createAppAuth } = await import('@octokit/auth-app');
  const auth = createAppAuth({ appId, privateKey: resolvePrivateKey(privateKey) });
  return (
    await auth({
      type: 'installation',
      installationId: Number(installationId),
      repositoryNames: [repo],
      permissions: { contents: 'read' },
    })
  ).token;
}

export async function installPlugin(plugin: PluginSource, configPath: string) {
  const { ProbeAgent } = require('@probelabs/probe');
  if (typeof ProbeAgent.installPlugin !== 'function')
    throw Error('Upgrade Probe to use plugin sources');
  const { source, name, ref, path, sha256, inventory } = plugin;
  if (typeof source !== 'string' || !source) throw Error('Missing plugin source');
  const location = /^(?:[a-z][a-z+.-]*:|git@)/i.test(source)
    ? source
    : resolve(dirname(configPath), source);
  return ProbeAgent.installPlugin({
    name,
    source: location,
    ref,
    path,
    sha256,
    inventory,
    cache,
    githubToken,
    refreshInterval: plugin.refresh_interval,
    cacheStrategy: plugin.cache_strategy,
    requiredSkills: [...(plugin.skills ?? []), ...Object.keys(plugin.reviews ?? {})],
  }) as Promise<{ root: string; sha256: string }>;
}
