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

test.each([
  ['Find this !fast', true, 'quick-model'],
  ['Find this', true, undefined],
  ['Find this !fast', false, undefined],
] as const)('code explorer for %s with inheritance %s', async (text, inherit, expected) => {
  const registry = WorkflowRegistry.getInstance();
  const read = (name: string) => load(readFileSync('defaults/' + name + '.yaml', 'utf8')) as any;
  const talk = read('code-talk');
  const setup = read('project-setup');
  // Keep the real workflow boundary and AI settings. Replace git with local fixtures.
  setup.steps = {
    'route-projects': { type: 'ai', prompt: 'route', ai: setup.steps['route-projects'].ai },
  };
  setup.outputs = [{ name: 'checkout_projects', value_js: 'return [{path: "."}];' }];
  talk.steps['explore-code'] = {
    type: 'ai',
    depends_on: ['setup-projects'],
    prompt: 'explore',
    ai: talk.steps['explore-code'].ai,
  };
  talk.outputs = [{ name: 'answer', value_js: 'return "done";' }];
  expect(registry.register(setup).valid).toBe(true);
  expect(registry.register(talk).valid).toBe(true);
  const seen: unknown[] = [];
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
    const { model, search_delegate_model } = this['config'];
    seen.push([model, search_delegate_model]);
    if (seen.length === 1)
      await executeWorkflowAsTool(
        talk.id,
        { question: 'Find this', ai_model: 'untrusted', inherit_model: !inherit },
        toolContext,
        {
          architecture: 'example',
          docs_repo: 'example/docs',
          projects: [{ id: 'example', repo: 'example/code', description: 'demo' }],
          inherit_model: inherit,
        }
      );
    return { issues: [], output: { text: 'done', projects: ['example'] } } as any;
  });
  try {
    await new AICheckProvider().execute(
      pr,
      {
        type: 'ai',
        prompt: 'Use code-talk',
        ai: { provider: 'mock', model: '{% if hints.fast %}quick-model{% endif %}' },
        ai_custom_tools: [{ workflow: talk.id }],
      } as any,
      new Map(),
      {
        ...parent,
        _engineMode: 'state-machine',
        _parentContext: { executionContext: parent, config: {}, event: 'manual' },
      } as any
    );
    expect(seen).toEqual([
      [text.includes('!fast') ? 'quick-model' : 'mock-model', undefined],
      [expected ?? 'mock-model', expected],
      [expected ?? 'mock-model', expected],
    ]);
    expect(parent).not.toHaveProperty('callerModel');
  } finally {
    jest.restoreAllMocks();
    registry.unregister(talk.id);
    registry.unregister(setup.id);
  }
});
