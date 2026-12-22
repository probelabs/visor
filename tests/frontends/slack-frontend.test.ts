import { EventBus } from '../../src/event-bus/event-bus';
import { SlackFrontend } from '../../src/frontends/slack-frontend';
import { logger } from '../../src/logger';

function makeFakeSlack() {
  const chat = {
    // underscore unused param to satisfy lint
    postMessage: jest.fn(async (_req: any) => ({
      ok: true,
      ts: '123.456',
      message: { ts: '123.456' },
    })),
    update: jest.fn(async (_req: any) => ({ ok: true })),
  };
  return { chat } as any;
}

describe('SlackFrontend (event-bus)', () => {
  afterEach(() => {
    logger.setSink(undefined);
  });

  test('posts direct reply for AI checks with simple schemas', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '123.456', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r1' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: 'Hello!' } },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.channel).toBe('C1');
    expect(req.thread_ts).toBe('123.456');
    expect(req.text).toBe('Hello!');
  });

  test('suppresses unexecuted tool requests for scheduled messages', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'schedule_triggered', channel: 'C1', ts: '123.456', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r1' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: ' <tool_call>internal</tool_call>' } },
    });

    expect(slack.chat.postMessage).not.toHaveBeenCalled();
  });

  test('appends task_id when telemetry is enabled in a tracked run', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '123.456', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support', telemetry: { enabled: true } },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r1' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await logger.withTaskContext('task-123', async () => {
      await bus.emit({
        type: 'CheckCompleted',
        checkId: 'reply',
        scope: [],
        result: { issues: [], output: { text: 'Hello!' } },
      });
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.text).toContain('`task_id: task-123`');
  });

  test('does not post a second direct reply when task live updates are enabled', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '123.456', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        task_live_updates: { enabled: true },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r1' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: 'Hello!' } },
    });

    expect(slack.chat.postMessage).not.toHaveBeenCalled();
  });

  test('still posts the normal direct reply when task live updates are explicitly disabled', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '123.456', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        task_live_updates: { enabled: false },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r1' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: 'Hello!' } },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.channel).toBe('C1');
    expect(req.thread_ts).toBe('123.456');
    expect(req.text).toBe('Hello!');
  });

  test('does not post for non-AI checks or structured schemas by default', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '999.1', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          jsonRouter: {
            type: 'ai',
            group: 'chat',
            schema: {
              type: 'object',
              properties: { intent: { type: 'string' } },
              required: ['intent'],
            },
          },
          logStep: { type: 'log', group: 'other' },
        },
      },
      run: { runId: 'r2' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'jsonRouter',
      scope: [],
      result: { issues: [], output: { intent: 'chat' } },
    });
    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'logStep',
      scope: [],
      result: { issues: [], output: { text: 'log' } },
    });

    expect(slack.chat.postMessage).not.toHaveBeenCalled();
  });

  test('posts reply for workflow checks with output.text', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '777.1', text: 'hello' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          chat: { type: 'workflow', workflow: 'assistant' },
        },
      },
      run: { runId: 'r4' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'chat',
      scope: [],
      result: { issues: [], output: { text: 'AI response here', intent: 'chat' } },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.channel).toBe('C1');
    expect(req.thread_ts).toBe('777.1');
    expect(req.text).toBe('AI response here');
  });

  test('posts error fallback when workflow output.text is null but has system error issues', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '888.1', text: 'do something' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          chat: { type: 'workflow', workflow: 'assistant' },
        },
      },
      run: { runId: 'r5' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    // Simulate: generate-response timed out, workflow output.text is null,
    // but error issues propagated up from the inner check
    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'chat',
      scope: [],
      result: {
        issues: [
          {
            file: 'system',
            line: 0,
            ruleId: 'system/ai-execution-error',
            message: 'AI review timed out after 1800000ms',
            severity: 'error',
            category: 'logic',
          },
        ],
        output: { text: null, intent: 'chat' },
      },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.text).toContain('timed out');
  });

  test('posts error fallback when workflow output.text is empty and only a guarantee failure is present', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '888.2', text: 'do something else' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          chat: { type: 'workflow', workflow: 'assistant' },
        },
      },
      run: { runId: 'r5b' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'chat',
      scope: [],
      result: {
        issues: [
          {
            file: 'contract',
            line: 0,
            ruleId: 'contract/guarantee_failed',
            message: "Guarantee failed: (output?.text ?? '').length > 0",
            severity: 'error',
            category: 'logic',
          },
        ],
        output: { text: '', intent: 'chat' },
      },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.text).toContain('failed to produce a response');
  });

  test('posts error notice for execution failures on completed checks', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '555.777', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          cmd: { type: 'command' },
        },
      },
      run: { runId: 'r3' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'cmd',
      scope: [],
      result: {
        issues: [
          {
            ruleId: 'cmd/command/timeout',
            message: 'Command execution timed out after 1000 milliseconds',
            severity: 'error',
            file: 'command',
            line: 0,
          },
        ],
      },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.text).toContain('Check failed');
    expect(req.text).toContain('Command execution timed out');
  });

  test('sanitizes raw AI provider failures before posting error notices', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '111.222', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          chat: { type: 'workflow', workflow: 'assistant' },
        },
      },
      run: { runId: 'r6' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckErrored',
      checkId: 'generate-response',
      scope: [],
      error: {
        message:
          'AI analysis failed: ProbeAgent execution failed: Error: Failed to get response from AI model. No output generated. Check the stream for errors.',
      },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.text).toContain('The AI request returned no usable response. Please retry.');
    expect(req.text).not.toContain('ProbeAgent execution failed');
  });

  test('posts long AI replies in multiple chunks with code fences preserved', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: { type: 'app_mention', channel: 'C1', ts: '123.456', text: 'hi' },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r1' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    // Create text > 4000 characters with an embedded code block
    const codeLines = Array(150).fill('const sampleVar = "line of code inside fenced block";');
    const longText = `Summary:\n\`\`\`typescript\n${codeLines.join('\n')}\n\`\`\`\nConclusion`;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: longText } },
    });

    expect(slack.chat.postMessage.mock.calls.length).toBeGreaterThan(1);
    for (const [req] of slack.chat.postMessage.mock.calls) {
      expect(req.channel).toBe('C1');
      expect(req.thread_ts).toBe('123.456');
      expect(req.text.length).toBeLessThanOrEqual(4000);
    }

    // First chunk should close the code block
    const firstChunk = slack.chat.postMessage.mock.calls[0][0].text;
    expect(firstChunk.endsWith('```')).toBe(true);

    // Second chunk should reopen with ```typescript
    const secondChunk = slack.chat.postMessage.mock.calls[1][0].text;
    expect(secondChunk.startsWith('```typescript\n')).toBe(true);
  });

  test('schedule_triggered event posts as top-level message without threadTs', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: {
        type: 'schedule_triggered',
        channel: 'C08527XAJGL',
        schedule_id: 'sched-123',
      },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r-sched' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: 'Here is your scheduled report.' } },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.channel).toBe('C08527XAJGL');
    expect(req.text).toBe('Here is your scheduled report.');
    // No thread_ts — this is a top-level channel message
    expect(req.thread_ts).toBeUndefined();
  });

  test('schedule_triggered event bypasses live updates and posts directly', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: {
        type: 'schedule_triggered',
        channel: 'C08527XAJGL',
        schedule_id: 'sched-456',
      },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        task_live_updates: { enabled: true, frontends: { slack: { enabled: true } } },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r-sched-live' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: 'Scheduled report with live updates on.' } },
    });

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    const [req] = slack.chat.postMessage.mock.calls[0];
    expect(req.channel).toBe('C08527XAJGL');
    expect(req.text).toBe('Scheduled report with live updates on.');
    expect(req.thread_ts).toBeUndefined();
  });

  test('schedule_triggered event without channel skips posting', async () => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    const sink = jest.fn();
    logger.setSink(sink);
    const fe = new SlackFrontend({ defaultChannel: 'C1', debounceMs: 0 });
    const map = new Map<string, unknown>();
    map.set('/bots/slack/support', {
      event: {
        type: 'schedule_triggered',
        // No channel — should skip
      },
    });
    fe.start({
      eventBus: bus,
      logger: console as any,
      config: {
        slack: { endpoint: '/bots/slack/support' },
        checks: {
          reply: { type: 'ai', group: 'chat', schema: 'plain' },
        },
      },
      run: { runId: 'r-sched2' },
      webhookContext: { webhookData: map },
    } as any);
    (fe as any).getSlack = () => slack;

    await bus.emit({
      type: 'CheckCompleted',
      checkId: 'reply',
      scope: [],
      result: { issues: [], output: { text: 'Should not post' } },
    });

    expect(slack.chat.postMessage).not.toHaveBeenCalled();
  });
});

describe('Slack terminal reactions', () => {
  test.each(['ok', 'incomplete', 'failed reply', 'engine error', 'check exception'])('%s', async outcome => {
    const bus = new EventBus();
    const slack = makeFakeSlack();
    slack.reactions = { add: jest.fn(), remove: jest.fn() };
    const fe = new SlackFrontend();
    const event = { type: 'app_mention', channel: 'C1', ts: '100.1', text: 'question' };
    fe.start({
      eventBus: bus,
      logger: console,
      config: {
        task_live_updates: true,
        slack: { endpoint: '/bots/slack/support' },
        checks: { chat: { type: 'workflow', workflow: 'assistant' } },
      },
      run: { runId: 'terminal' },
      webhookContext: { webhookData: new Map([['/bots/slack/support', { event }]]) },
    } as any);
    (fe as any).getSlack = () => slack;
    await bus.emit({ type: 'CheckScheduled', checkId: 'chat', scope: [] } as any);
    if (outcome === 'check exception') {
      await bus.emit({
        type: 'CheckErrored',
        checkId: 'chat',
        scope: [],
        error: new Error('failed'),
      } as any);
    } else {
      const issues =
        outcome === 'failed reply'
          ? [
              {
                severity: 'error',
                ruleId: 'chat/system/error',
                message: 'The AI request returned no usable response. Please retry.',
              },
            ]
          : [];
      await bus.emit({
        type: 'CheckCompleted',
        checkId: 'chat',
        scope: [],
        result: { issues, output: { success: outcome !== 'incomplete', text: issues.length ? null : 'Done' } },
      } as any);
    }
    await bus.emit({
      type: 'StateTransition',
      from: 'WavePlanning',
      to: outcome === 'engine error' ? 'Error' : 'Completed',
    } as any);
    expect(slack.reactions.remove).toHaveBeenCalledWith(expect.objectContaining({ name: 'eyes' }));
    expect(slack.reactions.add.mock.calls.map(([req]: any[]) => req.name)).toEqual(
      outcome === 'ok' ? ['eyes', 'thumbsup'] : ['eyes']
    );
    expect(slack.chat.postMessage).not.toHaveBeenCalled();
  });
});
