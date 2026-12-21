import {
  executeWorkflowAsTool,
  WorkflowToolContext,
} from '../../../src/providers/workflow-tool-executor';
import { WorkflowRegistry } from '../../../src/workflow-registry';

describe('nested workflow tool conditions', () => {
  const registry = WorkflowRegistry.getInstance();
  const context: WorkflowToolContext = {
    executionContext: { _engineMode: 'state-machine' } as WorkflowToolContext['executionContext'],
    prInfo: {
      number: 1,
      title: 'Test',
      body: '',
      author: 'test',
      base: 'main',
      head: 'test',
      files: [],
      totalAdditions: 0,
      totalDeletions: 0,
      eventType: 'manual',
    },
  };
  const id = 'test-guarded-tool';
  beforeAll(() => {
    const result = registry.register({
      id,
      name: 'Guarded tool',
      inputs: ['channel', 'timestamp', 'name'].map(name => ({
        name,
        schema: { type: 'string' as const },
      })),
      steps: {
        guarded: {
          type: 'script',
          if: 'inputs.channel?.length > 0 && inputs.timestamp?.length > 0 && inputs.name?.length > 0',
          content: 'return { timestamp: inputs.timestamp };',
        },
      },
      outputs: [{ name: 'receipt', value_js: 'return outputs.guarded?.timestamp ?? null;' }],
    });
    expect(result.valid).toBe(true);
  });
  afterAll(() => registry.clear());

  it.each([
    ['1700000000.123400', '1700000000.123400'],
    ['', null],
  ])(
    'evaluates the guard with the same timestamp as the script (%s)',
    async (timestamp, receipt) => {
      const output = await executeWorkflowAsTool(
        id,
        { channel: 'C1', name: 'eyes', timestamp },
        context
      );
      expect(output).toMatchObject({ receipt });
    }
  );
});
