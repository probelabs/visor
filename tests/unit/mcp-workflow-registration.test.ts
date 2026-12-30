import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { startMcpServer } from '../../src/mcp-server';
import { runChecks } from '../../src/sdk';

jest.mock('../../src/sdk', () => ({ runChecks: jest.fn() }));

describe('MCP workflow registration', () => {
  it.each(['fixed', 'generic'])('advertises and validates the %s tool', async mode => {
    const fixed = mode === 'fixed';
    const [caller, listener] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'workflow-test', version: '1' });
    const connect = McpServer.prototype.connect;
    const spy = jest.spyOn(McpServer.prototype, 'connect').mockImplementationOnce(function (
      this: McpServer
    ) {
      return connect.call(this, listener);
    });
    const run = jest.mocked(runChecks);
    run.mockReset().mockResolvedValue({});
    try {
      await startMcpServer({
        toolName: 'check',
        configPath: fixed ? 'code-review' : undefined,
      });
      await client.connect(caller);
      const { tools } = await client.listTools();
      expect(tools.map(tool => tool.name)).toEqual(['check']);
      const schema = tools[0].inputSchema;
      expect(schema.required ?? []).toEqual(fixed ? [] : ['workflow']);
      expect(schema.properties?.workflow !== undefined).toBe(!fixed);
      expect(schema.properties?.checks).toMatchObject({ type: 'array', items: { type: 'string' } });
      expect(schema.properties?.format).toMatchObject({ default: 'json' });

      const args = fixed ? {} : { workflow: 'code-review' };
      const invalid = await client.callTool({ name: 'check', arguments: { ...args, checks: [1] } });
      expect(invalid.isError).toBe(true);
      expect(run).not.toHaveBeenCalled();
      const result = await client.callTool({
        name: 'check',
        arguments: { ...args, checks: ['lint'] },
      });
      expect(result.isError).not.toBe(true);
      expect(run).toHaveBeenCalledWith(
        expect.objectContaining({ checks: ['lint'], output: { format: 'json' } })
      );
    } finally {
      spy.mockRestore();
      await client.close();
      await listener.close();
    }
  });
});
