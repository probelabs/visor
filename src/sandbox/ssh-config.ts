import { isIP } from 'node:net';
import type { SandboxConfig, SshTransportConfig } from './types';

function fixedPath(key: string, value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    !/^\/[A-Za-z0-9_./-]+$/.test(value) ||
    value
      .slice(1)
      .split('/')
      .some(part => !part || part === '.' || part === '..')
  ) {
    throw new Error(`SSH transport.${key} requires a fixed absolute path without traversal`);
  }
}

function validHost(host: unknown): boolean {
  if (typeof host !== 'string' || !host || host.length > 253) return false;
  if (isIP(host)) return true;
  if (/^[\d.]+$/.test(host)) return false;
  return host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

/** Recheck at execution time as SDK users may bypass YAML and schema validation. */
export function validateSshSandbox(
  config: SandboxConfig
): asserts config is SandboxConfig & { transport: SshTransportConfig } {
  const t = config.transport;
  if (t?.type !== 'ssh' || config.engine !== 'bubblewrap') {
    throw new Error('SSH transport requires transport.type: ssh and engine: bubblewrap');
  }
  for (const key of Object.keys(config)) {
    if (!['engine', 'transport', 'network', 'workdir', 'read_only', 'resources'].includes(key)) {
      throw new Error(`SSH sandbox does not support '${key}'`);
    }
  }
  for (const key of Object.keys(t)) {
    if (
      ![
        'type',
        'host',
        'user',
        'identity_file',
        'known_hosts_file',
        'port',
        'workspace_root',
        'exclusive',
        'resource_slice',
        'source',
        'source_mode',
      ].includes(key)
    ) {
      throw new Error(`Unsupported SSH transport property '${key}'`);
    }
  }
  if (config.workdir !== undefined && config.workdir !== '/workspace') {
    throw new Error('SSH sandbox workdir must be /workspace');
  }
  for (const key of ['network', 'read_only'] as const) {
    if (config[key] !== undefined && typeof config[key] !== 'boolean') {
      throw new Error(`SSH sandbox ${key} must be a boolean`);
    }
  }
  if (config.resources !== undefined) {
    const r = config.resources;
    if (
      !r ||
      Object.keys(r).some(k => k !== 'cpu' && k !== 'memory') ||
      typeof r.cpu !== 'number' ||
      !Number.isFinite(r.cpu) ||
      r.cpu < 0.01 ||
      r.cpu > 1024 ||
      typeof r.memory !== 'string' ||
      !/^[1-9][0-9]{0,6}[mg]$/i.test(r.memory)
    )
      throw Error('SSH resources require cpu and memory (e.g. 2 and 2g)');
  }
  if (!validHost(t.host))
    throw new Error('SSH transport.host requires a fixed DNS name or IP address');
  if (typeof t.user !== 'string' || !/^[a-z_][a-z0-9_-]*$/i.test(t.user) || t.user === 'root') {
    throw new Error('SSH transport.user requires a fixed non-root account name');
  }
  if (t.port !== undefined && (!Number.isInteger(t.port) || t.port < 1 || t.port > 65535)) {
    throw new Error('SSH transport.port must be an integer between 1 and 65535');
  }
  fixedPath('identity_file', t.identity_file);
  fixedPath('known_hosts_file', t.known_hosts_file);
  if (t.identity_file === t.known_hosts_file)
    throw new Error('SSH identity and known_hosts must be distinct files');
  if (t.workspace_root !== undefined) fixedPath('workspace_root', t.workspace_root);
  if (
    t.resource_slice !== undefined &&
    (typeof t.resource_slice !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9_]{0,62}\.slice$/.test(t.resource_slice))
  )
    throw Error('SSH resource_slice requires a top-level user slice such as build.slice');
  if (t.exclusive !== undefined && typeof t.exclusive !== 'boolean') {
    throw new Error('SSH exclusive must be a boolean');
  }
  if (t.exclusive && (!t.workspace_root || t.workspace_root === '/tmp')) {
    throw new Error('SSH exclusive requires a private workspace_root');
  }
  if (t.source !== undefined) fixedPath('source', t.source);
  if (t.source_mode !== undefined && t.source_mode !== 'copy' && t.source_mode !== 'readonly')
    throw Error('SSH source_mode must be copy or readonly');
  if (t.source_mode === 'readonly' && !t.source)
    throw Error('SSH source_mode readonly requires source');
  // A copied directory below /tmp is fine, but copying /tmp itself
  // would also copy the workspace we just created.
  const root = t.workspace_root || '/tmp';
  if (
    t.source &&
    (t.source === root ||
      ((root !== '/tmp' || t.source_mode === 'readonly') && t.source.startsWith(root + '/')) ||
      root.startsWith(t.source + '/'))
  ) {
    throw new Error('SSH source and workspace_root must be separate directories');
  }
}

/** A local socket selects only an operator-defined target. It cannot override SSH options. */
export function validateRemoteSandbox(config: SandboxConfig): void {
  const t = config.transport;
  if (t?.type !== 'socket') return validateSshSandbox(config);
  if (
    config.engine !== 'bubblewrap' ||
    config.network !== false ||
    Object.keys(config).some(k => !['engine', 'network', 'transport'].includes(k)) ||
    Object.keys(t).some(k => !['type', 'path', 'target'].includes(k)) ||
    typeof t.target !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(t.target)
  ) {
    throw new Error('Socket transport needs an offline Bubblewrap sandbox and a fixed target');
  }
  fixedPath('path', t.path);
  if (Buffer.byteLength(t.path) > 100) throw new Error('Sandbox socket path is too long');
}
