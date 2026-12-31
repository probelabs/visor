import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { WorkflowRegistry } from '../../../src/workflow-registry';
import type { WorkflowDefinition } from '../../../src/types/workflow';
import { AIReviewService } from '../../../src/ai-review-service';
import { AICheckProvider } from '../../../src/providers/ai-check-provider';
import { CustomToolsSSEServer } from '../../../src/providers/mcp-custom-sse-server';
import { executeWorkflowAsTool } from '../../../src/providers/workflow-tool-executor';
import { withRequestHints } from '../../../src/request-hints';

const workflow = load(
  readFileSync('examples/workflows/hint-summary.yaml', 'utf8')
) as WorkflowDefinition;
const pr = {
  number: 1,
  title: 'example',
  body: '',
  author: 'test',
  base: 'main',
  head: 'test',
  files: [],
  totalAdditions: 0,
  totalDeletions: 0,
};
const model = '{% if hints.fast %}quick-model{% else %}standard-model{% endif %}';

test.each([
  ['Summarize !fast', 'quick-model'],
  ['Summarize', 'standard-model'],
])('shares the chosen model with a workflow tool for %s', async (text, expected) => {
  const registry = WorkflowRegistry.getInstance();
  expect(registry.register(workflow).valid).toBe(true);
  const seen: string[] = [];
  const parent = withRequestHints({ conversation: { current: { role: 'user', text } } } as any, [
    'fast',
  ]);
  let toolContext: any;
  jest.spyOn(CustomToolsSSEServer.prototype, 'start').mockImplementation(async function (
    this: CustomToolsSSEServer
  ) {
    toolContext = this['workflowContext'];
    return 4444;
  });
  jest.spyOn(CustomToolsSSEServer.prototype, 'stop').mockResolvedValue(undefined);
  jest.spyOn(AIReviewService.prototype, 'executeReview').mockImplementation(async function (
    this: AIReviewService
  ) {
    seen.push(this['config'].model!);
    if (seen.length === 1)
      await executeWorkflowAsTool(workflow.id, { note: 'Example text' }, toolContext);
    return { issues: [], output: { text: 'Summary' } } as any;
  });
  try {
    await new AICheckProvider().execute(
      pr,
      {
        type: 'ai',
        prompt: 'Use hint-summary',
        ai: { provider: 'mock', model },
        ai_custom_tools: [{ workflow: workflow.id }],
      } as any,
      new Map(),
      {
        ...parent,
        _engineMode: 'state-machine',
        _parentContext: { executionContext: parent, config: {}, event: 'manual' },
      } as any
    );
    expect(seen).toEqual([expected, expected]);
    expect(parent).not.toHaveProperty('callerModel');
  } finally {
    jest.restoreAllMocks();
    registry.unregister(workflow.id);
  }
});
