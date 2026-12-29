import { WorkflowRegistry } from '../../src/workflow-registry';
import { InteractionRun } from '../../src/interactions/run';
import { AICheckProvider } from '../../src/providers/ai-check-provider';
import { StateMachineExecutionEngine } from '../../src/state-machine-execution-engine';
import path from 'path';

test('bundled assistant selects the configured skill and preserves the business schema on resume', async () => {
  const registry = WorkflowRegistry.getInstance();
  await registry.import(path.resolve('defaults/intent-router.yaml'));
  await registry.import(path.resolve('defaults/assistant.yaml'));
  const prompts: any[] = [];
  const ai = jest.spyOn(AICheckProvider.prototype, 'execute').mockImplementation(async (_pr, c) => {
    if (c.checkName === 'classify')
      return {
        issues: [],
        output: { intent: 'help', skills: ['draft'], tags: [], topic: 'Draft' },
      };
    prompts.push(c);
    return {
      issues: [],
      output:
        prompts.length === 1
          ? {
              text: 'Previous evidence',
              interaction: {
                title: 'Scope',
                questions: [{ id: 'reason', type: 'text', label: 'Why?' }],
              },
            }
          : { text: 'Draft ready' },
    };
  });
  const cfg: any = {
    version: '1.0',
    workspace: { enabled: false },
    checks: {
      chat: {
        type: 'workflow',
        workflow: 'assistant',
        interaction: { enabled: true },
        args: {
          question: 'draft this',
          intents: [{ id: 'help', description: 'help' }],
          skills: [{ id: 'draft', description: 'drafts', knowledge: 'Read only.' }],
        },
      },
    },
  };
  const go = (run: InteractionRun) =>
    run.run(() =>
      new StateMachineExecutionEngine().executeChecks({
        config: cfg,
        checks: ['chat'],
        showDetails: true,
        outputFormat: 'json',
      })
    );
  try {
    const run = new InteractionRun();
    const result = await go(run);
    expect(result.reviewSummary.issues).toEqual([]);
    expect(prompts[0]?.schema.properties.interaction).toBeDefined();
    expect(run.waiting?.step).toBe('chat');
    expect((result.reviewSummary as any).history.chat[0].interaction).toBeUndefined();
    const next = new InteractionRun({
      check: 'chat',
      outputs: run.completed(),
      route: run.route,
      context: run.waiting?.context,
      decision: { ...run.waiting!.decision, answers: { reason: 'compatibility' } },
    } as any);
    const final = await go(next);
    expect(prompts[1].prompt).toContain('compatibility');
    expect(prompts[1].prompt).toContain('Previous evidence');
    expect(next.waiting).toBeUndefined();
    expect(ai.mock.calls.filter(c => c[1].checkName === 'classify')).toHaveLength(1);
    expect(run.completed()).toEqual({});
    expect((final.reviewSummary as any).history.chat[0].text).toBe('Draft ready');
  } finally {
    ai.mockRestore();
  }
}, 30000);
