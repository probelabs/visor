import { ConfigManager } from '../../src/config';
import type { PRInfo } from '../../src/pr-analyzer';
import {
  createWorkflowToolDefinition,
  executeWorkflowAsTool,
} from '../../src/providers/workflow-tool-executor';
import type { WorkflowDefinition } from '../../src/types/workflow';
import { WorkflowRegistry } from '../../src/workflow-registry';

const mockExecute = jest.fn().mockResolvedValue({ output: {} });
jest.mock('../../src/providers/workflow-check-provider', () => ({
  WorkflowCheckProvider: class {
    execute = mockExecute;
  },
}));

const router = {
  mode: 'decision',
  decision: { provider: 'google', model: 'gemini-decision-2', api_key_env: 'UNSET_KEY' },
};
const context = { prInfo: {} as PRInfo };

function workflow(id: string): WorkflowDefinition {
  return {
    id,
    name: id,
    inputs: [
      { name: 'question', schema: { type: 'string' } },
      { name: 'router', schema: { type: 'object' } },
    ],
    steps: {},
  } as WorkflowDefinition;
}

function validate(id: string, value: unknown, key = 'args') {
  new ConfigManager().validateConfig({
    version: '1',
    checks: {
      run: {
        type: 'workflow',
        workflow: id,
        criticality: 'internal',
        if: 'true',
        [key]: { router: value },
      },
    },
  });
}

afterEach(() => {
  jest.restoreAllMocks();
  mockExecute.mockClear();
});

describe.each(['assistant', 'intent-router'])('%s trusted router settings', id => {
  it('checks static settings without credentials and defers input bindings', () => {
    validate(id, undefined);
    validate(id, router);
    validate(id, { expression: 'inputs.router || {}' });
    validate(id, '{{ inputs.router }}');
    expect(() => validate(id, { mode: 'shado' })).toThrow(/args.router/);
    expect(() => validate(id, { mode: 'shadow' }, 'workflow_inputs')).toThrow(
      /workflow_inputs.router/
    );
    expect(() => validate(id, { ...router, skill_threshold: 2 })).toThrow(/args.router/);
    expect(() => validate(id, { ...router, decision: { api_key: 'inline' } })).toThrow(
      /args.router/
    );
  });

  it('hides router even for renamed tools and drops unsolicited settings at dispatch', async () => {
    const def = workflow(id);
    jest.spyOn(WorkflowRegistry.getInstance(), 'get').mockReturnValue(def);
    const schema = createWorkflowToolDefinition(def, undefined, 'alias').inputSchema;
    expect(schema?.properties).not.toHaveProperty('router');
    expect(schema?.required).toEqual(['question']);
    const args = { question: 'test', router, ['__proto__']: { router } };
    await executeWorkflowAsTool(id, args, context);
    expect(mockExecute.mock.calls[0][1].args).toEqual({ question: 'test' });
    expect(args.router).toBe(router);
  });

  it('permits the configured override only', async () => {
    const def = workflow(id);
    jest.spyOn(WorkflowRegistry.getInstance(), 'get').mockReturnValue(def);
    const tool = createWorkflowToolDefinition(def, { router });
    const args = { router: { expression: 'inputs.router' } };
    await executeWorkflowAsTool(id, args, context, tool.__argsOverrides);
    expect(mockExecute.mock.calls[0][1].args.router).toBe(router);
  });
});

it('preserves unrelated workflows with a router input', async () => {
  const id = 'custom';
  const def = workflow(id);
  jest.spyOn(WorkflowRegistry.getInstance(), 'get').mockReturnValue(def);
  const custom = { network: 'local' };
  validate(id, custom);
  expect(createWorkflowToolDefinition(def).inputSchema?.properties).toHaveProperty('router');
  await executeWorkflowAsTool(id, { router: custom }, context);
  expect(mockExecute.mock.calls[0][1].args.router).toBe(custom);
});

it('keeps assistant completion policy and criteria under workflow author control', async () => {
  const def = workflow('assistant');
  def.inputs!.push(
    { name: 'completion_check', schema: { type: 'object' } },
    { name: 'intents', schema: { type: 'array' } },
    { name: 'skills', schema: { type: 'array' } }
  );
  jest.spyOn(WorkflowRegistry.getInstance(), 'get').mockReturnValue(def);
  const untrusted = { question: 'test', completion_check: { mode: 'conditional' } };
  expect(createWorkflowToolDefinition(def).inputSchema?.properties).not.toHaveProperty(
    'completion_check'
  );
  await executeWorkflowAsTool('assistant', untrusted, context);
  expect(mockExecute.mock.calls[0][1].args).toEqual({ question: 'test' });

  const overrides = { completion_check: { mode: 'shadow' }, intents: [{ id: 'safe' }] };
  const tool = createWorkflowToolDefinition(def, overrides, 'alias');
  expect(Object.keys(tool.inputSchema!.properties!)).toEqual(['question']);
  await executeWorkflowAsTool(
    'assistant',
    { ...untrusted, intents: [{ id: 'other' }], skills: [{ id: 'invented' }] },
    context,
    tool.__argsOverrides
  );
  expect(mockExecute.mock.calls[1][1].args).toEqual({ question: 'test', ...overrides });
});
