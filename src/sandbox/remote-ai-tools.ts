import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { ProbeAgentOptions } from '@probelabs/probe';
import type { AIReviewConfig } from '../ai-review-service';
import type { SandboxInstance } from './types';

// Probe uses the per-server timeout for its own timer and the MCP SDK.
// Reserve time for queueing, lazy SSH setup and returning the command result.
const defaultToolTimeoutMs = 55_000;
const transportMarginMs = 300_000;
const maxToolTimeoutMs = 1_800_000 - transportMarginMs;

const tools = [
  { name: 'read', description: 'Read a remote workspace text file', fields: ['path'] },
  { name: 'write', description: 'Replace a remote workspace text file', fields: ['path', 'text'] },
  {
    name: 'shell',
    description: 'Run a shell command in the remote workspace',
    fields: ['command'],
  },
];

export function validateRemoteAI(config: AIReviewConfig): string[] {
  const timeout = config.remoteToolTimeoutMs;
  if (
    timeout !== undefined &&
    (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > maxToolTimeoutMs)
  ) {
    throw new Error(`remoteToolTimeoutMs must be an integer from 1 to ${maxToolTimeoutMs}`);
  }
  const allowed = config.allowedTools;
  if (
    !allowed?.length ||
    !Array.isArray(allowed) ||
    allowed.some(t => !tools.some(tool => t === 'remote_' + tool.name))
  ) {
    throw new Error(
      'SSH AI checks require explicit allowedTools from remote_read, remote_write, remote_shell'
    );
  }
  if (allowed.includes('remote_shell') && !config.allowBash) {
    throw new Error('remote_shell requires allowBash');
  }
  if (allowed.some(t => t !== 'remote_read') && !config.allowEdit) {
    throw new Error('remote_shell and remote_write require allowEdit');
  }
  if (
    !['openai', 'google', 'anthropic', 'bedrock'].includes(config.provider || '') ||
    config.fallback ||
    config.enableDelegate ||
    config.enableTasks ||
    config.enableExecutePlan ||
    config.disableTools ||
    config.bashConfig ||
    config.mcpServers ||
    config.skillBundle ||
    config.codexExecutionProfile ||
    config.governedCodexTransport ||
    process.env.AUTO_FALLBACK === '1' ||
    process.env.USE_CLAUDE_CODE === 'true' ||
    process.env.USE_CODEX === 'true'
  ) {
    throw new Error('SSH AI checks require an explicit API provider and isolated remote tools');
  }
  return allowed;
}

function commandFor(name: string, args: Record<string, unknown>): string {
  if (name === 'shell') {
    if (typeof args.command !== 'string' || !args.command || args.command.includes('\0'))
      throw Error('Invalid remote command');
    return args.command;
  }
  // Accept simple relative file paths only. Never resolve or open a model-provided path locally.
  const path = args.path;
  if (
    typeof path !== 'string' ||
    path.length > 1024 ||
    path.split('/').some(p => !/^[a-zA-Z0-9_. -]+$/.test(p) || p === '.' || p === '..')
  ) {
    throw Error('Expected a relative remote file path');
  }
  const file = "'./" + path + "'";
  const guard =
    'p=' + file + '; while [ "$p" != . ]; do [ ! -L "$p" ] || exit 2; p=${p%/*}; done; ';
  if (name === 'read') return guard + '[ -f ' + file + ' ] && cat ' + file;
  if (name !== 'write' || typeof args.text !== 'string' || Buffer.byteLength(args.text) > 65536)
    throw Error('Expected up to 64 KiB of text');
  return (
    guard +
    '[ ! -e ' +
    file +
    ' ] || [ -f ' +
    file +
    ' ] || exit 2; ' +
    "printf %s '" +
    Buffer.from(args.text).toString('base64') +
    "' | base64 -d > " +
    file
  );
}

// Probe accepts an SDK transport instance. No local listener or remote Probe installation.
export async function connectRemoteTools(
  sandbox: Pick<SandboxInstance, 'exec'>,
  config: AIReviewConfig,
  options: ProbeAgentOptions
) {
  const allowed = validateRemoteAI(config);
  const timeoutMs = config.remoteToolTimeoutMs ?? defaultToolTimeoutMs;
  const selected = tools.filter(t => allowed.includes('remote_' + t.name));
  const [client, peer] = InMemoryTransport.createLinkedPair();
  const server = new Server({ name: 'remote', version: '1' }, { capabilities: { tools: {} } });
  let transportFailed = false;
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: selected.map(({ name, description, fields }) => ({
      name,
      description,
      inputSchema: {
        type: 'object' as const,
        properties: Object.fromEntries(fields.map(k => [k, { type: 'string' }])),
        required: fields,
        additionalProperties: false,
      },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const tool = selected.find(t => t.name === params.name);
    const args = params.arguments || {};
    if (transportFailed || !tool || Object.keys(args).some(k => !tool.fields.includes(k)))
      throw Error('Remote tool unavailable');
    const command = commandFor(tool.name, args);
    try {
      const result = await sandbox.exec({
        command,
        env: {},
        timeoutMs,
        maxBuffer: 256 * 1024,
      });
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
    } catch {
      transportFailed = true;
      throw Error('SSH sandbox execution failed');
    }
  });
  await server.connect(peer);
  // Probe auto-loads project instructions from its root. Give it no local repository.
  const root = mkdtempSync(join(tmpdir(), 'visor-empty-'));
  Object.assign(options, {
    path: root,
    cwd: root,
    allowedFolders: [root],
    allowedTools: allowed.map(t => 'mcp__' + t),
    allowEdit: false,
    enableBash: false,
    enableDelegate: false,
    enableTasks: false,
    enableExecutePlan: false,
    searchDelegate: false,
    enableSkills: false,
    enableMcp: true,
    mcpConfig: {
      mcpServers: {
        remote: {
          transport: 'memory',
          transportInstance: client,
          timeout: timeoutMs + transportMarginMs,
        },
      },
    },
  });
  function verifyProvider(agent: unknown) {
    // Check before initialize(), which can otherwise select a local CLI when credentials are absent.
    const probe = agent as { apiType?: string; fallbackManager?: unknown };
    if (probe.apiType !== config.provider || probe.fallbackManager)
      throw Error('SSH sandbox requires the configured API provider without fallback');
  }
  return {
    verifyProvider,
    verify(agent: unknown) {
      verifyProvider(agent);
      const exposed = Object.keys(
        (agent as { toolImplementations?: object }).toolImplementations || {}
      );
      if (
        transportFailed ||
        exposed.length !== selected.length ||
        !exposed.every(t => allowed.includes(t))
      ) {
        throw Error('SSH sandbox tool availability check failed');
      }
    },
    async close() {
      try {
        await server.close();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  };
}
