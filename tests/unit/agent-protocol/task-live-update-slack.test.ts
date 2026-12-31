import { SlackTaskLiveUpdateSink } from '../../../src/agent-protocol/task-live-update-slack';

describe('SlackTaskLiveUpdateSink', () => {
  it('posts the first progress update, then updates the same Slack message', async () => {
    const slack = {
      chat: {
        postMessage: jest.fn(async () => ({ ok: true, ts: '111.222' })),
        update: jest.fn(async () => ({ ok: true })),
        delete: jest.fn(async () => ({ ok: true })),
      },
    } as any;

    const sink = new SlackTaskLiveUpdateSink(slack, 'C123', '999.000');

    await sink.start();
    await sink.update('Still working');
    await sink.complete('Done');

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    expect(slack.chat.postMessage).toHaveBeenCalledWith({
      channel: 'C123',
      thread_ts: '999.000',
      text: 'Still working',
    });
    expect(slack.chat.update).toHaveBeenCalledTimes(1);
    expect(slack.chat.update).toHaveBeenNthCalledWith(1, {
      channel: 'C123',
      ts: '111.222',
      text: 'Done',
    });
    expect(slack.chat.delete).not.toHaveBeenCalled();
  });

  it('posts the final answer if the task finishes before the first progress update', async () => {
    const slack = {
      chat: {
        postMessage: jest.fn(async () => ({ ok: true, ts: '111.222' })),
        update: jest.fn(async () => ({ ok: true })),
        delete: jest.fn(async () => ({ ok: true })),
      },
    } as any;

    const sink = new SlackTaskLiveUpdateSink(slack, 'C123', '999.000');

    await sink.start();
    await sink.complete('Done');

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    expect(slack.chat.postMessage).toHaveBeenCalledWith({
      channel: 'C123',
      thread_ts: '999.000',
      text: 'Done',
    });
    expect(slack.chat.update).not.toHaveBeenCalled();
    expect(slack.chat.delete).not.toHaveBeenCalled();
  });

  it('does not repost a new progress message when chat.update fails', async () => {
    const slack = {
      chat: {
        postMessage: jest.fn().mockResolvedValueOnce({ ok: true, ts: '111.222' }),
        update: jest.fn(async () => ({ ok: false, error: 'cant_update_message' })),
        delete: jest.fn(async () => ({ ok: true })),
      },
    } as any;

    const sink = new SlackTaskLiveUpdateSink(slack, 'C123', '999.000');

    await sink.start();
    await sink.update('Still working');
    await sink.update('Still working again');

    expect(slack.chat.update).toHaveBeenCalledWith({
      channel: 'C123',
      ts: '111.222',
      text: 'Still working again',
    });
    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    expect(slack.chat.delete).not.toHaveBeenCalled();
  });

  it('keeps suppressing reposts across repeated progress update failures', async () => {
    const slack = {
      chat: {
        postMessage: jest.fn().mockResolvedValueOnce({ ok: true, ts: '111.222' }),
        update: jest.fn(async () => ({ ok: false, error: 'cant_update_message' })),
        delete: jest.fn(async () => ({ ok: true })),
      },
    } as any;

    const sink = new SlackTaskLiveUpdateSink(slack, 'C123', '999.000');

    await sink.start();
    await sink.update('Progress 1');
    await sink.update('Progress 2');
    await sink.update('Progress 3');
    await sink.update('Progress 4');
    await sink.update('Progress 5');

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(1);
    expect(slack.chat.update).toHaveBeenCalledTimes(4);
    expect(slack.chat.delete).not.toHaveBeenCalled();
  });

  it('still posts final message even after consecutive update failures', async () => {
    const slack = {
      chat: {
        postMessage: jest
          .fn()
          .mockResolvedValueOnce({ ok: true, ts: '111.222' })
          .mockResolvedValueOnce({ ok: true, ts: '444.555' }),
        update: jest.fn(async () => ({ ok: false, error: 'cant_update_message' })),
        delete: jest.fn(async () => ({ ok: true })),
      },
    } as any;

    const sink = new SlackTaskLiveUpdateSink(slack, 'C123', '999.000');

    await sink.start();
    await sink.update('Progress 1');
    await sink.update('Progress 2');
    await sink.update('Progress 3');
    await sink.update('Progress 4');
    await sink.complete('Final answer');

    expect(slack.chat.postMessage).toHaveBeenCalledTimes(2);
    expect(slack.chat.postMessage).toHaveBeenLastCalledWith({
      channel: 'C123',
      thread_ts: '999.000',
      text: 'Final answer',
    });
    expect(slack.chat.delete).toHaveBeenCalledWith({
      channel: 'C123',
      ts: '111.222',
    });
  });

  it('deletes the stale live update message when final fallback posts a new one', async () => {
    const slack = {
      chat: {
        postMessage: jest
          .fn()
          .mockResolvedValueOnce({ ok: true, ts: '111.222' })
          .mockResolvedValueOnce({ ok: true, ts: '333.444' }),
        update: jest.fn(async () => ({ ok: false, error: 'cant_update_message' })),
        delete: jest.fn(async () => ({ ok: true })),
      },
    } as any;

    const sink = new SlackTaskLiveUpdateSink(slack, 'C123', '999.000');

    await sink.start();
    await sink.update('Still working');
    await sink.complete('Done');

    expect(slack.chat.update).toHaveBeenCalledWith({
      channel: 'C123',
      ts: '111.222',
      text: 'Done',
    });
    expect(slack.chat.postMessage).toHaveBeenNthCalledWith(2, {
      channel: 'C123',
      thread_ts: '999.000',
      text: 'Done',
    });
    expect(slack.chat.delete).toHaveBeenCalledWith({
      channel: 'C123',
      ts: '111.222',
    });
  });

  it('updates an existing live-update message when initialized with a stored ts', async () => {
    const slack = {
      chat: {
        postMessage: jest.fn(async () => ({ ok: true, ts: '111.222' })),
        update: jest.fn(async () => ({ ok: true })),
        delete: jest.fn(async () => ({ ok: true })),
      },
    } as any;

    const sink = new SlackTaskLiveUpdateSink(slack, 'C123', '999.000', 'stored.123');

    await sink.start();
    await sink.update('Recovered progress');

    expect(slack.chat.postMessage).not.toHaveBeenCalled();
    expect(slack.chat.update).toHaveBeenCalledWith({
      channel: 'C123',
      ts: 'stored.123',
      text: 'Recovered progress',
    });
    expect(slack.chat.delete).not.toHaveBeenCalled();
  });
});

describe('single-message delivery', () => {
  function setup() {
    const chat = {
      postMessage: jest.fn().mockResolvedValue({ ok: true, ts: 'first' }),
      update: jest.fn().mockResolvedValue({ ok: true }),
      delete: jest.fn().mockResolvedValue({ ok: true }),
    };
    return { chat, sink: new SlackTaskLiveUpdateSink({ chat } as any, 'C', 'T') };
  }

  it('bounds the first post and edits after formatting, even during a concurrent completion', async () => {
    const { chat, sink } = setup();
    const status = 'x'.repeat(3897) + '😀' + 'x'.repeat(1500);
    const answer = ['a'.repeat(2500), 'b'.repeat(2300), '`task_id: example`'].join('\n');
    await Promise.all([sink.update(status), sink.update(status), sink.complete(answer)]);
    expect(chat.postMessage).toHaveBeenCalledTimes(1);
    const first = chat.postMessage.mock.calls[0][0].text;
    expect(first).toBe('x'.repeat(3897) + '…');
    expect(chat.update.mock.calls[0][0]).toMatchObject({ ts: 'first', text: first });
    const final = chat.update.mock.calls[1][0];
    expect(final).toMatchObject({ ts: 'first', text: '' });
    expect(final.blocks.map((b: any) => b.text.text).join('\n')).toBe(answer);
    expect(chat.delete).not.toHaveBeenCalled();
  });

  it('posts a long answer in one message even without prior progress', async () => {
    const { chat, sink } = setup();
    await sink.complete('z'.repeat(4021));
    expect(chat.postMessage).toHaveBeenCalledTimes(1);
    const { blocks } = chat.postMessage.mock.calls[0][0];
    expect(blocks.map((b: any) => b.text.text).join('')).toBe('z'.repeat(4021));
    expect(blocks.every((b: any) => b.expand && b.text.text.length <= 3000)).toBe(true);
  });

  it('delivers the full final draft before deleting progress if Slack rejects blocks', async () => {
    const { chat, sink } = setup();
    await sink.update('Checking');
    chat.update.mockResolvedValueOnce({ ok: false, error: 'invalid_blocks' });
    chat.postMessage
      .mockResolvedValueOnce({ ok: false, error: 'invalid_blocks' })
      .mockResolvedValueOnce({ ok: true, ts: 'new' });
    const text = 'z'.repeat(4021);
    await sink.complete(text);
    expect(chat.postMessage).toHaveBeenLastCalledWith({ channel: 'C', thread_ts: 'T', text });
    expect(chat.delete).toHaveBeenCalledWith({ channel: 'C', ts: 'first' });
    expect(chat.delete.mock.invocationCallOrder[0]).toBeGreaterThan(
      chat.postMessage.mock.invocationCallOrder[2]
    );
  });

  it('does not retry an ambiguous post or delete the only known message', async () => {
    const { chat, sink } = setup();
    await sink.update('Checking');
    chat.update.mockResolvedValueOnce({ ok: false, error: 'cant_update_message' });
    chat.postMessage.mockResolvedValueOnce({ ok: false, error: 'timeout' });
    await sink.fail('z'.repeat(4021));
    expect(chat.postMessage).toHaveBeenCalledTimes(2);
    expect(chat.delete).not.toHaveBeenCalled();
  });
});
