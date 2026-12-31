import { chunkText, formatSlackText } from '../slack/markdown';
import type { SlackClient } from '../slack/client';
import { logger } from '../logger';
import type { TaskLiveUpdateSink } from './task-live-updates';

export class SlackTaskLiveUpdateSink implements TaskLiveUpdateSink {
  readonly kind = 'slack';
  private messageTs?: string;
  private handedOff = false;

  /** Drain queued writes before the interaction card takes ownership of this message. */
  async takeProgressMessage(): Promise<string | undefined> {
    this.handedOff = true;
    await this.publishQueue.catch(() => null);
    return this.messageTs;
  }
  /** Serialize all publish calls to prevent concurrent postMessage races */
  private publishQueue: Promise<{ ref?: Record<string, unknown> } | null> = Promise.resolve(null);
  /** Count consecutive chat.update failures for observability and final-message fallback decisions */
  private consecutiveUpdateFailures = 0;

  constructor(
    private readonly slack: SlackClient,
    private readonly channel: string,
    private readonly threadTs: string,
    initialMessageTs?: string
  ) {
    this.messageTs = initialMessageTs;
  }

  async start(): Promise<{ ref?: Record<string, unknown> } | null> {
    logger.debug(
      `[TaskLiveUpdates][Slack] Initialized live update sink for channel=${this.channel} thread=${this.threadTs}`
    );
    return null;
  }

  async update(text: string): Promise<{ ref?: Record<string, unknown> } | null> {
    if (this.handedOff) return null;
    return this.enqueue(text, 'progress');
  }

  async complete(text: string): Promise<{ ref?: Record<string, unknown> } | null> {
    return this.enqueue(text, 'final');
  }

  async fail(text: string): Promise<{ ref?: Record<string, unknown> } | null> {
    return this.enqueue(text, 'final');
  }

  /**
   * Enqueue a publish call so they execute serially.
   * This prevents the race where tick() and complete() both see messageTs=undefined
   * and each call chat.postMessage, creating duplicate messages.
   */
  private enqueue(
    text: string,
    mode: 'progress' | 'final'
  ): Promise<{ ref?: Record<string, unknown> } | null> {
    this.publishQueue = this.publishQueue
      .catch(() => {}) // don't let a prior failure block the queue
      .then(() => this.publish(text, mode));
    return this.publishQueue;
  }

  private async publish(
    text: string,
    mode: 'progress' | 'final'
  ): Promise<{ ref?: Record<string, unknown> } | null> {
    const formatted = formatSlackText(text);
    // Slack may split a long post and return only the last ts. A status must
    // always have one owner, including the initial post and custom prompts.
    const progress = mode === 'progress';
    const body =
      progress && formatted.length > 3900
        ? formatted.slice(0, 3898).replace(/[\uD800-\uDBFF]$/, '') + '…'
        : formatted;
    const blocks = !progress && body.length > 3900 ? answerBlocks(body) : undefined;
    const payload = blocks ? { text: '', blocks } : { text: body };
    if (this.messageTs && (blocks || body.length <= 3900)) {
      logger.debug(
        `[TaskLiveUpdates][Slack] Updating existing message ts=${this.messageTs} in channel=${this.channel}`
      );
      const updated = await this.slack.chat.update({
        channel: this.channel,
        ts: this.messageTs,
        ...payload,
      });
      if (updated?.ok) {
        this.consecutiveUpdateFailures = 0;
        return null;
      }
      this.consecutiveUpdateFailures++;
      logger.warn(
        `[TaskLiveUpdates][Slack] chat.update failed for ts=${this.messageTs} error=${updated?.error || 'unknown_error'} (failure #${this.consecutiveUpdateFailures})`
      );
      // Never create a new progress message when an update fails.
      // Keeping the existing live-update message in place is less noisy than
      // attempting a post+delete recovery that can leave orphaned messages.
      if (mode === 'progress') {
        logger.warn(
          `[TaskLiveUpdates][Slack] Preserving existing live update ts=${this.messageTs}; suppressing progress post fallback to avoid Slack spam`
        );
        return null;
      }
    }
    logger.info(
      `[TaskLiveUpdates][Slack] Posting live update message in channel=${this.channel} thread=${this.threadTs}`
    );
    const target = { channel: this.channel, thread_ts: this.threadTs };
    let posted = await this.slack.chat.postMessage({ ...target, ...payload });
    // Only retry a definite rejection. A transport error may mean Slack already delivered it.
    if (
      blocks &&
      !posted?.ok &&
      ['invalid_blocks', 'invalid_blocks_format', 'msg_too_long'].includes(posted?.error || '')
    ) {
      posted = await this.slack.chat.postMessage({ ...target, text: body });
    }
    if (posted?.ok && posted.ts) {
      const previousTs = this.messageTs;
      this.messageTs = posted.ts;
      // Clean up the old stale message to avoid orphaned progress messages
      if (previousTs && previousTs !== posted.ts) {
        const deleted = await this.slack.chat.delete({
          channel: this.channel,
          ts: previousTs,
        });
        if (!deleted?.ok) {
          logger.warn(
            `[TaskLiveUpdates][Slack] chat.delete failed for stale live update ts=${previousTs} error=${deleted?.error || 'unknown_error'}`
          );
        } else {
          logger.info(
            `[TaskLiveUpdates][Slack] Removed stale live update message ts=${previousTs} after fallback post`
          );
        }
      }
      return {
        ref: {
          slack_live_update_channel: this.channel,
          slack_live_update_ts: posted.ts,
          slack_live_update_thread_ts: this.threadTs,
        },
      };
    }
    return null;
  }
}

// Keep moderately long answers in the original message. Empty top-level
// text lets Slack derive the accessible fallback from the sections.
function answerBlocks(text: string) {
  if (text.length > 40000) return;
  const chunks = chunkText(text, 2900);
  if (
    chunks.length > 50 ||
    chunks.some(chunk => !chunk.trim() || chunk.length > 3000 || /[\uD800-\uDBFF]$/.test(chunk))
  )
    return;
  return chunks.map(chunk => ({
    type: 'section',
    expand: true,
    text: { type: 'mrkdwn', text: chunk, verbatim: true },
  }));
}
