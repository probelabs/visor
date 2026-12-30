import {
  init_task_live_updates,
  isFrontendLiveUpdatesEnabled
} from "./chunk-SVUGCDGV.mjs";
import "./chunk-BVEATT5V.mjs";
import {
  chunkText,
  currentInteraction,
  extractFileSections,
  formatSlackText,
  init_markdown,
  init_questions,
  init_run,
  renderMermaidToPng,
  replaceFileSections,
  replaceMermaidBlocks
} from "./chunk-LMOQ2ASB.mjs";
import {
  executionFailureMessage,
  formatUserFacingExecutionMessage,
  init_user_facing_error,
  summarizeUserFacingIssues
} from "./chunk-YPGFIXSA.mjs";
import {
  init_logger,
  logger
} from "./chunk-6E625R3C.mjs";
import {
  context,
  init_lazy_otel,
  trace
} from "./chunk-B2OUZAWY.mjs";
import {
  __esm
} from "./chunk-J7LXIPZS.mjs";

// src/slack/decision-notes.ts
import { Lexer } from "marked";
var init_decision_notes = __esm({
  "src/slack/decision-notes.ts"() {
    "use strict";
  }
});

// src/slack/interaction-blocks.ts
function readable(value) {
  return value.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/gm).map(
    (part, i) => i % 2 ? part : part.replace(/^#{1,6}\s+(.+)$/gm, "$1").replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/^[*-] (.+)$/gm, "\u2022 $1").replace(/^---$/gm, "")
  ).join("").trim();
}
var init_interaction_blocks = __esm({
  "src/slack/interaction-blocks.ts"() {
    "use strict";
    init_decision_notes();
    init_questions();
  }
});

// src/slack/result-card.ts
function field(data, name) {
  if (!data || typeof data !== "object" || !Object.hasOwn(data, name)) return;
  return data[name];
}
function resultCard(cfg, result) {
  const out = result?.output;
  if (result?.issues?.length || field(out, "success") === false || !cfg.view_from?.startsWith("output."))
    return fallback();
  const view = cfg.view_from.split(".").slice(1).reduce(field, out);
  if (typeof view !== "string" || !Object.hasOwn(labels, view) || !cfg.allowed_views?.some((v) => v === view))
    return fallback();
  const heading = labels[view];
  const summary = field(out, "summary") ?? field(out, "text");
  const details = field(out, view === "findings" ? "findings" : "evidence");
  if (typeof summary !== "string" || summary.length > 2300 || !readable(summary)) return fallback();
  const lines = [readable(summary)];
  if (view === "progress") {
    const count = field(out, "completed"), total = field(out, "total");
    if (count !== void 0 || total !== void 0) {
      if (typeof count !== "number" || typeof total !== "number" || !Number.isSafeInteger(count) || !Number.isSafeInteger(total) || count < 0 || count > total || total < 1)
        return fallback();
      lines.push(count + " of " + total + " complete");
    }
  } else if (details !== void 0) {
    if (!Array.isArray(details) || details.length > 8 || details.some((d) => typeof d !== "string" || d.length > 300 || !d.trim()))
      return fallback();
    for (const item of details) lines.push("\u2022 " + readable(item));
  }
  const text = literal([heading, ...lines].join("\n"));
  return {
    text: text.length <= 3900 ? text : "",
    blocks: [
      { type: "header", text: plain(heading) },
      ...lines.map((line) => ({ type: "section", text: plain(line) }))
    ]
  };
}
var labels, plain, literal, fallback, ResultCards;
var init_result_card = __esm({
  "src/slack/result-card.ts"() {
    "use strict";
    init_interaction_blocks();
    labels = {
      progress: "In progress",
      result: "Result",
      findings: "Findings",
      evidence: "Evidence"
    };
    plain = (text) => ({ type: "plain_text", text, emoji: false });
    literal = (text) => text.replace(/[<>&@]/g, " ");
    fallback = () => ({
      text: "No verified summary is available for this step.",
      blocks: []
    });
    ResultCards = class {
      last;
      tail = Promise.resolve();
      publish(client, channel, thread, cfg, result) {
        const card = resultCard(cfg, result);
        const task = this.tail.then(async () => {
          const body = JSON.stringify(card);
          if (cfg.update === "current" && this.last?.channel === channel && this.last.thread === thread) {
            if (this.last.body === body) return;
            const response = await client.chat.update({ channel, ts: this.last.ts, ...card });
            if (!response.ok) throw Error("Could not update workflow card");
            this.last.body = body;
          } else {
            const response = await client.chat.postMessage({ channel, thread_ts: thread, ...card });
            if (!response.ok || !response.ts) throw Error("Could not deliver workflow card");
            if (cfg.update === "current") this.last = { channel, thread, ts: response.ts, body };
          }
        });
        this.tail = task.catch(() => {
        });
        return task;
      }
    };
  }
});

// src/slack/client.ts
var SlackClient;
var init_client = __esm({
  "src/slack/client.ts"() {
    "use strict";
    SlackClient = class {
      token;
      constructor(botToken) {
        if (!botToken || typeof botToken !== "string") {
          throw new Error("SlackClient: botToken is required");
        }
        this.token = botToken;
      }
      reactions = {
        add: async ({
          channel,
          timestamp,
          name
        }) => {
          const resp = await this.api("reactions.add", { channel, timestamp, name });
          if (!resp || resp.ok !== true) {
            const err = resp && resp.error || "unknown_error";
            console.warn(`Slack reactions.add failed (non-fatal): ${err}`);
            return { ok: false };
          }
          return { ok: true };
        },
        remove: async ({
          channel,
          timestamp,
          name
        }) => {
          const resp = await this.api("reactions.remove", { channel, timestamp, name });
          if (!resp || resp.ok !== true) {
            const err = resp && resp.error || "unknown_error";
            console.warn(`Slack reactions.remove failed (non-fatal): ${err}`);
            return { ok: false };
          }
          return { ok: true };
        }
      };
      async openModal(trigger_id, view) {
        const res = await this.api("views.open", { trigger_id, view });
        if (!res.ok) throw Error("Could not open Slack modal");
      }
      chat = {
        postMessage: async ({
          channel,
          text,
          thread_ts,
          blocks
        }) => {
          try {
            const resp = await this.api("chat.postMessage", {
              channel,
              text,
              thread_ts,
              ...blocks ? { blocks, unfurl_links: false, unfurl_media: false } : {}
            });
            if (!resp || resp.ok !== true) {
              const err = resp && resp.error || "unknown_error";
              const warnings = Array.isArray(resp?.response_metadata?.warnings) ? resp.response_metadata.warnings.join(",") : "";
              console.warn(
                `Slack chat.postMessage failed (non-fatal): error=${err} channel=${channel} thread_ts=${thread_ts || "-"} text_len=${text.length}${warnings ? ` warnings=${warnings}` : ""}`
              );
              return {
                ok: false,
                ts: void 0,
                message: void 0,
                data: resp,
                error: err
              };
            }
            return {
              ok: true,
              ts: resp.ts || resp.message && resp.message.ts || void 0,
              message: resp.message,
              data: resp,
              error: void 0
            };
          } catch (e) {
            console.warn(
              `Slack chat.postMessage threw (non-fatal): channel=${channel} thread_ts=${thread_ts || "-"} text_len=${text.length} error=${e instanceof Error ? e.message : String(e)}`
            );
            return {
              ok: false,
              ts: void 0,
              message: void 0,
              data: void 0,
              error: e instanceof Error ? e.message : String(e)
            };
          }
        },
        update: async ({
          channel,
          ts,
          text,
          blocks
        }) => {
          try {
            const resp = await this.api("chat.update", {
              channel,
              ts,
              text,
              ...blocks ? { blocks } : {}
            });
            if (!resp || resp.ok !== true) {
              const err = resp && resp.error || "unknown_error";
              const warnings = Array.isArray(resp?.response_metadata?.warnings) ? resp.response_metadata.warnings.join(",") : "";
              console.warn(
                `Slack chat.update failed (non-fatal): error=${err} channel=${channel} ts=${ts} text_len=${text.length}${warnings ? ` warnings=${warnings}` : ""}`
              );
              return { ok: false, ts, error: err, data: resp };
            }
            return { ok: true, ts: resp.ts || ts, error: void 0, data: resp };
          } catch (e) {
            console.warn(
              `Slack chat.update threw (non-fatal): channel=${channel} ts=${ts} text_len=${text.length} error=${e instanceof Error ? e.message : String(e)}`
            );
            return {
              ok: false,
              ts,
              error: e instanceof Error ? e.message : String(e),
              data: void 0
            };
          }
        },
        delete: async ({ channel, ts }) => {
          try {
            const resp = await this.api("chat.delete", { channel, ts });
            if (!resp || resp.ok !== true) {
              const err = resp && resp.error || "unknown_error";
              console.warn(
                `Slack chat.delete failed (non-fatal): error=${err} channel=${channel} ts=${ts}`
              );
              return { ok: false, ts, error: err, data: resp };
            }
            return { ok: true, ts: resp.ts || ts, error: void 0, data: resp };
          } catch (e) {
            console.warn(
              `Slack chat.delete threw (non-fatal): channel=${channel} ts=${ts} error=${e instanceof Error ? e.message : String(e)}`
            );
            return {
              ok: false,
              ts,
              error: e instanceof Error ? e.message : String(e),
              data: void 0
            };
          }
        }
      };
      async getBotUserId() {
        const resp = await this.api("auth.test", {});
        if (!resp || resp.ok !== true || !resp.user_id) {
          console.warn("Slack auth.test failed (non-fatal); bot user id unavailable");
          return "UNKNOWN_BOT";
        }
        this.workspaceId = resp.team_id;
        if (resp.bot_id) this._botId = String(resp.bot_id);
        return String(resp.user_id);
      }
      /** The bot's bot_id (from auth.test), used to detect own bot_message events */
      _botId;
      workspaceId;
      /**
       * Fetch user info from Slack API.
       * Returns user profile including guest status flags, email, display name, and timezone.
       */
      async getUserInfo(userId) {
        try {
          const resp = await this.apiForm("users.info", { user: userId });
          if (!resp || resp.ok !== true || !resp.user) {
            return { ok: false };
          }
          return {
            ok: true,
            user: {
              id: resp.user.id,
              team_id: resp.user.team_id,
              name: resp.user.name,
              real_name: resp.user.real_name || resp.user.profile?.real_name,
              email: resp.user.profile?.email,
              is_restricted: resp.user.is_restricted,
              is_ultra_restricted: resp.user.is_ultra_restricted,
              is_bot: resp.user.is_bot,
              is_app_user: resp.user.is_app_user,
              deleted: resp.user.deleted,
              tz: resp.user.tz,
              tz_offset: resp.user.tz_offset
            }
          };
        } catch (e) {
          console.warn(`Slack users.info failed: ${e instanceof Error ? e.message : String(e)}`);
          return { ok: false };
        }
      }
      /**
       * Open a DM channel with a user.
       * Returns the DM channel ID.
       */
      /**
       * Resolve a channel name (e.g. "function-cve-alerts") to a channel ID.
       * Uses conversations.list with pagination. Results are cached for the process lifetime.
       */
      channelNameCache = /* @__PURE__ */ new Map();
      async resolveChannelName(name) {
        const normalized = name.startsWith("#") ? name.slice(1) : name;
        if (this.channelNameCache.has(normalized)) return this.channelNameCache.get(normalized);
        let cursor;
        do {
          const params = {
            types: "public_channel,private_channel",
            limit: 200
          };
          if (cursor) params.cursor = cursor;
          const resp = await this.api("conversations.list", params);
          if (!resp?.ok) break;
          for (const ch of resp.channels || []) {
            this.channelNameCache.set(ch.name, ch.id);
            if (ch.name === normalized) return ch.id;
          }
          cursor = resp.response_metadata?.next_cursor;
        } while (cursor);
        return void 0;
      }
      async openDM(userId) {
        try {
          const resp = await this.api("conversations.open", { users: userId });
          if (!resp || resp.ok !== true || !resp.channel?.id) {
            console.warn(`Slack conversations.open failed: ${resp?.error || "unknown_error"}`);
            return { ok: false };
          }
          return { ok: true, channel: resp.channel.id };
        } catch (e) {
          console.warn(
            `Slack conversations.open failed: ${e instanceof Error ? e.message : String(e)}`
          );
          return { ok: false };
        }
      }
      async fetchThreadReplies(channel, thread_ts, limit = 40) {
        try {
          const params = new URLSearchParams({
            channel,
            ts: thread_ts,
            limit: String(limit)
          });
          const res = await fetch(`https://slack.com/api/conversations.replies?${params.toString()}`, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${this.token}`
            }
          });
          const resp = await res.json();
          if (!resp || resp.ok !== true || !Array.isArray(resp.messages)) {
            const err = resp && resp.error || "unknown_error";
            console.warn(
              `Slack conversations.replies failed (non-fatal): ${err} (channel=${channel}, ts=${thread_ts}, limit=${limit})`
            );
            return [];
          }
          return resp.messages.map((m) => ({
            ts: String(m.ts || ""),
            user: m.user,
            text: m.text,
            bot_id: m.bot_id,
            thread_ts: m.thread_ts,
            files: Array.isArray(m.files) ? m.files : void 0,
            attachments: Array.isArray(m.attachments) ? m.attachments : void 0
          }));
        } catch (e) {
          console.warn(
            `Slack conversations.replies failed (non-fatal): ${e instanceof Error ? e.message : String(e)} (channel=${channel}, ts=${thread_ts}, limit=${limit})`
          );
          return [];
        }
      }
      files = {
        /**
         * Upload a file to Slack using files.uploadV2 API
         * @param options Upload options including file content, filename, channel, and thread_ts
         */
        uploadV2: async ({
          content,
          filename,
          channel,
          thread_ts,
          title,
          initial_comment
        }) => {
          try {
            const getUrlResp = await this.apiForm("files.getUploadURLExternal", {
              filename,
              length: String(content.length)
            });
            if (!getUrlResp || getUrlResp.ok !== true || !getUrlResp.upload_url) {
              console.warn(
                `Slack files.getUploadURLExternal failed: ${getUrlResp?.error || "unknown"}`
              );
              return { ok: false };
            }
            const uploadResp = await fetch(getUrlResp.upload_url, {
              method: "POST",
              body: content
            });
            if (!uploadResp.ok) {
              console.warn(`Slack file upload to URL failed: ${uploadResp.status}`);
              return { ok: false };
            }
            const completeResp = await this.api("files.completeUploadExternal", {
              files: [{ id: getUrlResp.file_id, title: title || filename }],
              channel_id: channel,
              thread_ts,
              initial_comment
            });
            if (!completeResp || completeResp.ok !== true) {
              console.warn(
                `Slack files.completeUploadExternal failed: ${completeResp?.error || "unknown"}`
              );
              return { ok: false };
            }
            return {
              ok: true,
              file: completeResp.files?.[0] || { id: getUrlResp.file_id }
            };
          } catch (e) {
            console.warn(`Slack file upload failed: ${e instanceof Error ? e.message : String(e)}`);
            return { ok: false };
          }
        }
      };
      views = {
        publish: async ({
          user_id,
          view
        }) => {
          try {
            const resp = await this.api("views.publish", { user_id, view });
            if (!resp || resp.ok !== true) {
              const err = resp && resp.error || "unknown_error";
              console.warn(`Slack views.publish failed (non-fatal): ${err}`);
              return { ok: false, error: err };
            }
            return { ok: true };
          } catch (e) {
            console.warn(
              `Slack views.publish threw (non-fatal): ${e instanceof Error ? e.message : String(e)}`
            );
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
          }
        }
      };
      getWebClient() {
        return {
          conversations: {
            history: async ({ channel, limit }) => await this.api("conversations.history", { channel, limit }),
            open: async ({ users }) => await this.api("conversations.open", { users }),
            replies: async ({ channel, ts, limit }) => await this.api("conversations.replies", { channel, ts, limit })
          }
        };
      }
      async api(method, body) {
        const res = await fetch(`https://slack.com/api/${method}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            Authorization: `Bearer ${this.token}`
          },
          body: JSON.stringify(body)
        });
        return await res.json();
      }
      /** Send a Slack API request as application/x-www-form-urlencoded (required by some file methods). */
      async apiForm(method, params) {
        const body = new URLSearchParams(params);
        const res = await fetch(`https://slack.com/api/${method}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Bearer ${this.token}`
          },
          body: body.toString()
        });
        return await res.json();
      }
    };
  }
});

// src/frontends/slack-frontend.ts
var SlackFrontend;
var init_slack_frontend = __esm({
  "src/frontends/slack-frontend.ts"() {
    init_result_card();
    init_run();
    init_client();
    init_markdown();
    init_lazy_otel();
    init_task_live_updates();
    init_logger();
    init_user_facing_error();
    SlackFrontend = class {
      name = "slack";
      subs = [];
      cfg;
      // Reactions ack/done per run (inbound Slack events only)
      acked = false;
      ackRef = null;
      ackName = "eyes";
      doneName = "thumbsup";
      errorNotified = false;
      executionFailed = false;
      awaitingInput = false;
      mappedOutcome = false;
      pendingReplies = /* @__PURE__ */ new Set();
      incompleteWorkflows = /* @__PURE__ */ new Set();
      cachedTraceInfo = null;
      constructor(config) {
        this.cfg = config || {};
      }
      start(ctx) {
        const bus = ctx.eventBus;
        if (!this.cachedTraceInfo) {
          this.cachedTraceInfo = this.getTraceInfo();
        }
        if (!this.cachedTraceInfo) {
          const runTraceId = ctx?.run?.traceId;
          if (typeof runTraceId === "string" && runTraceId) {
            this.cachedTraceInfo = { traceId: runTraceId, spanId: "" };
          }
        }
        try {
          const hasClient = !!(ctx.slack || ctx.slackClient || this.cfg?.botToken || process.env.SLACK_BOT_TOKEN);
          ctx.logger.info(`[slack-frontend] started; hasClient=${hasClient} defaultChannel=unset`);
        } catch {
        }
        try {
          const payload = this.getInboundSlackPayload(ctx);
          if (payload) {
            const ev = payload.event || {};
            const ch = String(ev.channel || "-");
            const ts = String(ev.ts || ev.event_ts || "-");
            const user = String(ev.user || ev.bot_id || "-");
            const type = String(ev.type || "-");
            const thread = String(ev.thread_ts || "");
            ctx.logger.info(
              `[slack-frontend] inbound event received: type=${type} channel=${ch} ts=${ts}` + (thread ? ` thread_ts=${thread}` : "") + ` user=${user}`
            );
          }
        } catch {
        }
        const cards = new ResultCards();
        this.subs.push(
          bus.on("CheckCompleted", async (env) => {
            const ev = env && env.payload || env;
            if (currentInteraction()?.waiting?.step === ev.checkId && ev.result?.awaitingHumanInput) {
              this.awaitingInput = true;
              return;
            }
            const mapping = ctx.config?.checks?.[ev.checkId]?.interaction;
            if (mapping?.enabled && mapping.reactions && ctx.config?.slack?.reactions?.enabled !== false) {
              this.mappedOutcome = true;
              const { field: field2, map } = mapping.reactions;
              const outcome = ev.result?.output?.[field2];
              const origin = this.getInboundSlackPayload(ctx)?.event;
              if (typeof outcome === "string" && Object.hasOwn(map, outcome) && /^[a-z0-9_+-]{1,64}$/.test(map[outcome]) && !ev.result?.issues?.length && ev.result?.output?.success !== false && origin?.channel && origin.ts) {
                const request = this.getSlack(ctx)?.reactions?.add?.({
                  channel: origin.channel,
                  timestamp: origin.thread_ts || origin.ts,
                  name: map[outcome]
                });
                if (request) {
                  const pending = Promise.resolve(request).then(() => {
                  }).catch(() => ctx.logger.warn("[slack-frontend] outcome reaction failed"));
                  this.pendingReplies.add(pending);
                  void pending.finally(() => this.pendingReplies.delete(pending));
                }
              }
            }
            if (executionFailureMessage(ev.result?.issues)) this.executionFailed = true;
            if (ctx.config?.checks?.[ev.checkId]?.type === "workflow") {
              if (ev.result?.output?.success === false) this.incompleteWorkflows.add(ev.checkId);
              else this.incompleteWorkflows.delete(ev.checkId);
            }
            if (mapping?.enabled && mapping.view_from) {
              const origin = this.getInboundSlackPayload(ctx)?.event;
              const client = this.getSlack(ctx);
              if (client && origin?.channel && origin.ts) {
                const pending = cards.publish(client, origin.channel, origin.thread_ts || origin.ts, mapping, ev.result).catch(() => {
                  ctx.logger.warn("[slack-frontend] Could not deliver workflow summary");
                });
                this.pendingReplies.add(pending);
                await pending;
                this.pendingReplies.delete(pending);
                await this.maybePostExecutionFailure(ctx, ev.checkId, ev.result).catch(() => {
                });
                return;
              }
            }
            const reply = this.maybePostDirectReply(ctx, ev.checkId, ev.result).catch(() => {
            });
            if (ctx.responseCapture) this.pendingReplies.add(reply);
            await reply;
            this.pendingReplies.delete(reply);
            await this.maybePostExecutionFailure(ctx, ev.checkId, ev.result).catch(() => {
            });
          })
        );
        this.subs.push(
          bus.on("CheckErrored", async (env) => {
            const ev = env && env.payload || env;
            this.executionFailed = true;
            const message = ev?.error?.message || "Execution error";
            await this.maybePostError(ctx, "Check failed", message, ev?.checkId).catch(() => {
            });
          })
        );
        this.subs.push(
          bus.on("StateTransition", async (env) => {
            const ev = env && env.payload || env;
            if (ev && ev.to === "Completed") {
              await this.finalizeReactions(ctx).catch(() => {
              });
            } else if (ev && ev.to === "Error") {
              this.executionFailed = true;
              if (!this.errorNotified) {
                await this.maybePostError(ctx, "Run failed", "Workflow finished with errors").catch(
                  () => {
                  }
                );
              }
              await this.finalizeReactions(ctx).catch(() => {
              });
            }
          })
        );
        this.subs.push(
          bus.on("Shutdown", async (env) => {
            const ev = env && env.payload || env;
            const message = ev?.error?.message || "Fatal error";
            await this.forcePostError(ctx, "Run failed", message).catch(() => {
            });
          })
        );
        this.subs.push(
          bus.on("CheckScheduled", async () => {
            await this.ensureAcknowledgement(ctx).catch(() => {
            });
          })
        );
        this.subs.push(
          bus.on("HumanInputRequested", async (env) => {
            try {
              const ev = env && env.payload || env;
              if (!ev || typeof ev.prompt !== "string" || !ev.checkId) return;
              let channel = ev.channel;
              let threadTs = ev.threadTs;
              if (!channel || !threadTs) {
                const payload = this.getInboundSlackPayload(ctx);
                const e = payload?.event;
                const derivedTs = String(e?.thread_ts || e?.ts || e?.event_ts || "");
                const derivedCh = String(e?.channel || "");
                if (derivedCh && derivedTs) {
                  channel = channel || derivedCh;
                  threadTs = threadTs || derivedTs;
                }
              }
              if (!channel || !threadTs) return;
              const { getPromptStateManager } = await import("./prompt-state-VVJMONT3.mjs");
              const mgr = getPromptStateManager();
              const prev = mgr.getWaiting(channel, threadTs);
              const text = String(ev.prompt);
              mgr.setWaiting(channel, threadTs, {
                checkName: String(ev.checkId),
                prompt: text,
                promptMessageTs: prev?.promptMessageTs,
                promptsPosted: (prev?.promptsPosted || 0) + 1
              });
              try {
                ctx.logger.info(
                  `[slack-frontend] registered human-input waiting state for ${channel} thread=${threadTs}`
                );
              } catch {
              }
            } catch (e) {
              try {
                ctx.logger.warn(
                  `[slack-frontend] HumanInputRequested handling failed: ${e instanceof Error ? e.message : String(e)}`
                );
              } catch {
              }
            }
          })
        );
        this.subs.push(
          bus.on("SnapshotSaved", async (env) => {
            try {
              const ev = env && env.payload || env;
              const channel = String(ev?.channel || "");
              const threadTs = String(ev?.threadTs || "");
              const filePath = String(ev?.filePath || "");
              if (!channel || !threadTs || !filePath) return;
              const { getPromptStateManager } = await import("./prompt-state-VVJMONT3.mjs");
              const mgr = getPromptStateManager();
              mgr.update(channel, threadTs, { snapshotPath: filePath });
              try {
                ctx.logger.info(
                  `[slack-frontend] snapshot path attached to waiting prompt: ${filePath}`
                );
              } catch {
              }
            } catch {
            }
          })
        );
      }
      async stop() {
        for (const s of this.subs) s.unsubscribe();
        this.subs = [];
        await Promise.all(this.pendingReplies);
      }
      getSlack(ctx) {
        const injected = ctx.slack || ctx.slackClient;
        if (injected) return injected;
        try {
          const token = this.cfg?.botToken || process.env.SLACK_BOT_TOKEN;
          if (typeof token === "string" && token.trim()) {
            return new SlackClient(token.trim());
          }
        } catch {
        }
        return void 0;
      }
      getInboundSlackPayload(ctx) {
        try {
          const anyCfg = ctx.config || {};
          const slackCfg = anyCfg.slack || {};
          const endpoint = slackCfg.endpoint || "/bots/slack/support";
          const payload = ctx.webhookContext?.webhookData?.get(endpoint);
          return payload || null;
        } catch {
          return null;
        }
      }
      getInboundSlackEvent(ctx) {
        try {
          const payload = this.getInboundSlackPayload(ctx);
          const ev = payload?.event;
          const channel = String(ev?.channel || "");
          const ts = String(ev?.ts || ev?.event_ts || "");
          if (channel && ts) return { channel, ts };
        } catch {
        }
        return null;
      }
      isTelemetryEnabled(ctx) {
        try {
          const anyCfg = ctx.config || {};
          const slackCfg = anyCfg.slack || {};
          const telemetryCfg = slackCfg.telemetry ?? this.cfg?.telemetry;
          return telemetryCfg === true || telemetryCfg && typeof telemetryCfg === "object" && telemetryCfg.enabled === true;
        } catch {
          return false;
        }
      }
      isLiveTaskUpdatesMode(ctx) {
        try {
          const payload = this.getInboundSlackPayload(ctx);
          if (!payload) return false;
          const ev = payload?.event;
          if (ev?.type === "schedule_triggered" || ev?.subtype === "scheduled_reminder") return false;
          return isFrontendLiveUpdatesEnabled(ctx.config?.task_live_updates, "slack");
        } catch {
          return false;
        }
      }
      async maybePostError(ctx, title, message, checkId) {
        if (this.isLiveTaskUpdatesMode(ctx)) return;
        if (this.errorNotified) return;
        return this.postErrorToSlack(ctx, title, message, checkId);
      }
      /**
       * Post error to Slack regardless of errorNotified flag.
       * Used for fatal/shutdown errors that must always reach the user.
       */
      async forcePostError(ctx, title, message, checkId) {
        if (this.isLiveTaskUpdatesMode(ctx)) return;
        return this.postErrorToSlack(ctx, title, message, checkId);
      }
      async postErrorToSlack(ctx, title, message, checkId) {
        const slack = this.getSlack(ctx);
        if (!slack) return;
        const payload = this.getInboundSlackPayload(ctx);
        const ev = payload?.event;
        const channel = String(ev?.channel || "");
        const isScheduledReminder = ev?.subtype === "scheduled_reminder" || ev?.type === "schedule_triggered";
        const threadTs = isScheduledReminder ? String(ev?.thread_ts || "") : String(ev?.thread_ts || ev?.ts || ev?.event_ts || "");
        if (!channel || !threadTs && !isScheduledReminder) {
          try {
            ctx.logger.warn(
              `[slack-frontend] skip posting error notice: missing channel/thread (channel=${channel || "-"} thread=${threadTs || "-"})`
            );
          } catch {
          }
          return;
        }
        let text = `\u274C ${title}`;
        if (checkId) text += `
Check: ${checkId}`;
        if (message) text += `
${formatUserFacingExecutionMessage(message)}`;
        if (this.isTelemetryEnabled(ctx)) {
          const suffix = this.getExecutionReferenceSuffix();
          if (suffix) {
            text += `

${suffix}`;
          }
        }
        const formattedText = formatSlackText(text);
        const chunks = chunkText(formattedText, 4e3);
        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i];
          const postResult = await slack.chat.postMessage({
            channel,
            text: chunk,
            ...threadTs ? { thread_ts: threadTs } : {}
          });
          if (!postResult || postResult.ok === false || !postResult.ok && !postResult.ts) {
            try {
              ctx.logger.warn(
                `[slack-frontend] failed to post error notice chunk ${i + 1}/${chunks.length} to ${channel} thread=${threadTs || "top-level"} check=${checkId || "run"} error=${postResult?.error || "unknown_error"}`
              );
            } catch {
            }
            return;
          }
        }
        try {
          ctx.logger.info(
            `[slack-frontend] posted error notice (${chunks.length} chunk(s)) to ${channel} thread=${threadTs} check=${checkId || "run"}`
          );
        } catch {
        }
        this.errorNotified = true;
      }
      isExecutionFailureIssue(issue) {
        const ruleId = String(issue?.ruleId || "");
        const msg = String(issue?.message || "");
        const msgLower = msg.toLowerCase();
        return ruleId.endsWith("/error") || ruleId.includes("/execution_error") || ruleId.includes("timeout") || ruleId.includes("sandbox_runner_error") || msgLower.includes("timed out") || msg.includes("Command execution failed");
      }
      async maybePostExecutionFailure(ctx, checkId, result) {
        try {
          if (this.isLiveTaskUpdatesMode(ctx)) return;
          if (this.errorNotified) return;
          const cfg = ctx.config || {};
          const checkCfg = cfg.checks?.[checkId];
          if (!checkCfg) return;
          if (checkCfg.type === "human-input") return;
          const issues = result?.issues;
          if (!Array.isArray(issues) || issues.length === 0) return;
          const failureIssue = issues.find((issue) => this.isExecutionFailureIssue(issue));
          if (!failureIssue) return;
          if (typeof failureIssue.message === "string" && failureIssue.message.toLowerCase().includes("awaiting human input")) {
            return;
          }
          const msg = typeof failureIssue.message === "string" && failureIssue.message.trim().length > 0 ? failureIssue.message.trim() : `Execution failed (${String(failureIssue.ruleId || "unknown")})`;
          await this.maybePostError(ctx, "Check failed", msg, checkId);
        } catch {
        }
      }
      async ensureAcknowledgement(ctx) {
        if (this.acked) return;
        const ref = this.getInboundSlackEvent(ctx);
        if (!ref) return;
        const slack = this.getSlack(ctx);
        if (!slack) return;
        try {
          const payload = this.getInboundSlackPayload(ctx);
          const ev = payload?.event;
          try {
            const botId = await slack.getBotUserId?.();
            if (botId && ev?.user && String(ev.user) === String(botId)) return;
          } catch {
          }
        } catch {
        }
        try {
          const anyCfg = ctx.config || {};
          const slackCfg = anyCfg.slack || {};
          if (slackCfg?.reactions?.enabled === false) return;
          this.ackName = slackCfg?.reactions?.ack || this.ackName;
          this.doneName = slackCfg?.reactions?.done || this.doneName;
        } catch {
        }
        await slack.reactions.add({ channel: ref.channel, timestamp: ref.ts, name: this.ackName });
        try {
          ctx.logger.info(
            `[slack-frontend] added acknowledgement reaction :${this.ackName}: channel=${ref.channel} ts=${ref.ts}`
          );
        } catch {
        }
        this.acked = true;
        this.ackRef = ref;
        if (!this.cachedTraceInfo) {
          this.cachedTraceInfo = this.getTraceInfo();
        }
      }
      async finalizeReactions(ctx) {
        if (!this.acked || !this.ackRef) return;
        const slack = this.getSlack(ctx);
        if (!slack) return;
        try {
          try {
            await slack.reactions.remove({
              channel: this.ackRef.channel,
              timestamp: this.ackRef.ts,
              name: this.ackName
            });
          } catch {
          }
          if (this.mappedOutcome || this.awaitingInput || this.executionFailed || this.errorNotified || this.incompleteWorkflows.size)
            return;
          await slack.reactions.add({
            channel: this.ackRef.channel,
            timestamp: this.ackRef.ts,
            name: this.doneName
          });
          try {
            ctx.logger.info(
              `[slack-frontend] replaced acknowledgement with completion reaction :${this.doneName}: channel=${this.ackRef.channel} ts=${this.ackRef.ts}`
            );
          } catch {
          }
        } finally {
          this.acked = false;
          this.ackRef = null;
        }
      }
      /**
       * Post direct replies into the originating Slack thread when appropriate.
       * This is independent of summary messages and is intended for chat-style flows
       * (e.g., AI answers and explicit chat/notify steps).
       */
      async maybePostDirectReply(ctx, checkId, result) {
        try {
          if (this.isLiveTaskUpdatesMode(ctx)) {
            const out2 = result?.output;
            if (out2 && typeof out2._rawOutput === "string" && out2._rawOutput.trim().length > 0) {
              await this.uploadRawOutputFiles(ctx, checkId, out2._rawOutput);
            }
            return;
          }
          const cfg = ctx.config || {};
          const checkCfg = cfg.checks?.[checkId];
          if (!checkCfg) return;
          const slackRoot = cfg.slack || {};
          const showRawOutput = slackRoot.show_raw_output === true || this.cfg?.showRawOutput === true;
          const telemetryCfg = slackRoot.telemetry ?? this.cfg?.telemetry;
          const providerType = checkCfg.type || "";
          const isAi = providerType === "ai";
          const isLogChat = providerType === "log" && checkCfg.group === "chat";
          const isWorkflow = providerType === "workflow";
          if (!isAi && !isLogChat && !isWorkflow) return;
          if (checkCfg.criticality === "internal") return;
          if (isAi) {
            const schema = checkCfg.schema;
            if (typeof schema === "string") {
              const simpleSchemas = ["code-review", "markdown", "text", "plain"];
              if (!simpleSchemas.includes(schema)) return;
            }
          }
          const slack = this.getSlack(ctx);
          if (!slack) return;
          const payload = this.getInboundSlackPayload(ctx);
          const ev = payload?.event;
          const channel = String(ev?.channel || "");
          const isScheduledReminder = ev?.subtype === "scheduled_reminder" || ev?.type === "schedule_triggered";
          const threadTs = isScheduledReminder ? String(ev?.thread_ts || "") : String(ev?.thread_ts || ev?.ts || ev?.event_ts || "");
          if (!channel) {
            ctx.logger.warn(`[slack-frontend] skip posting AI reply for ${checkId}: missing channel`);
            return;
          }
          if (!threadTs && !isScheduledReminder) {
            ctx.logger.warn(
              `[slack-frontend] skip posting AI reply for ${checkId}: missing thread (channel=${channel || "-"} thread=${threadTs || "-"})`
            );
            return;
          }
          const out = result?.output;
          let text;
          if (out && typeof out.text === "string" && out.text.trim().length > 0) {
            text = out.text.trim();
          } else if (isAi && typeof checkCfg.schema === "string") {
            if (typeof result?.content === "string" && result.content.trim().length > 0) {
              text = result.content.trim();
            }
          } else if (isLogChat && typeof result?.logOutput === "string") {
            const raw = result.logOutput;
            if (raw.trim().length > 0) {
              text = raw.trim();
            }
          } else if (isAi && showRawOutput && out !== void 0) {
            try {
              text = JSON.stringify(out, null, 2);
            } catch {
              text = String(out);
            }
          }
          if (out && typeof out._rawOutput === "string" && out._rawOutput.trim().length > 0) {
            text = (text || "") + "\n\n" + out._rawOutput.trim();
          }
          if (!text) {
            const errorMessages = summarizeUserFacingIssues(result?.issues || []);
            if (errorMessages) {
              text = `:warning: Something went wrong while processing your request:
${errorMessages}`;
              this.errorNotified = true;
              ctx.logger.warn(
                `[slack-frontend] posting error fallback for ${checkId}: issue-derived error message`
              );
            }
          }
          if (!text) {
            ctx.logger.info(
              `[slack-frontend] skip posting AI reply for ${checkId}: no renderable text in check output`
            );
            return;
          }
          if (isScheduledReminder && /^\s*<tool_call(?:\s|>)/i.test(text)) {
            ctx.logger.error(`[slack-frontend] suppressed unexecuted tool call for ${checkId}`);
            return;
          }
          if (/^\[SILENT\]/i.test(text.trim())) {
            ctx.logger.info(
              `[slack-frontend] suppressing AI reply for ${checkId}: [SILENT] marker detected`
            );
            return;
          }
          const diagrams = [];
          let processedText = text;
          if (diagrams.length > 0) {
            try {
              ctx.logger.info(
                `[slack-frontend] found ${diagrams.length} mermaid diagram(s) to render for ${checkId}`
              );
            } catch {
            }
            const uploadedCount = [];
            for (let i = 0; i < diagrams.length; i++) {
              const diagram = diagrams[i];
              try {
                ctx.logger.info(`[slack-frontend] rendering mermaid diagram ${i + 1}...`);
                const pngBuffer = await renderMermaidToPng(diagram.code);
                if (pngBuffer) {
                  ctx.logger.info(
                    `[slack-frontend] rendered diagram ${i + 1}, size=${pngBuffer.length} bytes, uploading...`
                  );
                  const filename = `diagram-${i + 1}.png`;
                  const uploadResult = await slack.files.uploadV2({
                    content: pngBuffer,
                    filename,
                    channel,
                    ...threadTs ? { thread_ts: threadTs } : {},
                    title: `Diagram ${i + 1}`
                  });
                  if (uploadResult.ok) {
                    uploadedCount.push(i);
                    ctx.logger.info(`[slack-frontend] uploaded mermaid diagram ${i + 1} to ${channel}`);
                  } else {
                    ctx.logger.warn(`[slack-frontend] upload failed for diagram ${i + 1}`);
                  }
                } else {
                  ctx.logger.warn(
                    `[slack-frontend] mermaid rendering returned null for diagram ${i + 1} (mmdc failed or not installed)`
                  );
                }
              } catch (e) {
                ctx.logger.warn(
                  `[slack-frontend] failed to render/upload mermaid diagram ${i + 1}: ${e instanceof Error ? e.message : String(e)}`
                );
              }
            }
            if (uploadedCount.length > 0) {
              processedText = replaceMermaidBlocks(
                text,
                diagrams,
                (idx) => uploadedCount.includes(idx) ? "_(See diagram above)_" : "_(Diagram rendering failed)_"
              );
            }
          }
          processedText = processedText.replace(/\\n/g, "\n");
          const fileSections = extractFileSections(processedText);
          if (fileSections.length > 0) {
            const uploadedFileIndices = [];
            for (let i = 0; i < fileSections.length; i++) {
              const section = fileSections[i];
              try {
                const buffer = Buffer.from(section.content, "utf-8");
                const uploadResult = await slack.files.uploadV2({
                  content: buffer,
                  filename: section.filename,
                  channel,
                  ...threadTs ? { thread_ts: threadTs } : {},
                  title: section.filename
                });
                if (uploadResult.ok) {
                  uploadedFileIndices.push(i);
                  ctx.logger.info(`[slack-frontend] uploaded file ${section.filename} to ${channel}`);
                } else {
                  ctx.logger.warn(`[slack-frontend] upload failed for file ${section.filename}`);
                }
              } catch (e) {
                ctx.logger.warn(
                  `[slack-frontend] failed to upload file ${section.filename}: ${e instanceof Error ? e.message : String(e)}`
                );
              }
            }
            processedText = replaceFileSections(
              processedText,
              fileSections,
              (idx) => uploadedFileIndices.includes(idx) ? `_(See file: ${fileSections[idx].filename} above)_` : `_(File upload failed: ${fileSections[idx].filename})_`
            );
          }
          let decoratedText = processedText;
          const telemetryEnabled = telemetryCfg === true || telemetryCfg && typeof telemetryCfg === "object" && telemetryCfg.enabled === true;
          if (telemetryEnabled) {
            const suffix = this.getExecutionReferenceSuffix();
            if (suffix) {
              decoratedText = `${decoratedText}

${suffix}`;
            }
          }
          const formattedText = formatSlackText(decoratedText);
          const chunks = chunkText(formattedText, 4e3);
          let lastPostResult = null;
          for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            const postResult = await slack.chat.postMessage({
              channel,
              text: chunk,
              ...threadTs ? { thread_ts: threadTs } : {}
            });
            if (!postResult || postResult.ok === false || !postResult.ok && !postResult.ts) {
              ctx.logger.warn(
                `[slack-frontend] failed to post AI reply chunk ${i + 1}/${chunks.length} for ${checkId} to ${channel} thread=${threadTs || "top-level"} error=${postResult?.error || "unknown_error"}`
              );
              return;
            }
            lastPostResult = postResult;
          }
          ctx.logger.info(
            `[slack-frontend] posted AI reply (${chunks.length} chunk(s)) for ${checkId} to ${channel} thread=${threadTs || "top-level"} ts=${lastPostResult?.ts || "-"}`
          );
          if (isScheduledReminder && !this.errorNotified && !this.executionFailed && out?.success !== false) {
            ctx.responseCapture?.(processedText);
          }
        } catch (outerErr) {
          try {
            ctx.logger.warn(
              `[slack-frontend] maybePostDirectReply failed for ${checkId}: ${outerErr instanceof Error ? outerErr.message : String(outerErr)}`
            );
          } catch {
          }
        }
      }
      /**
       * Upload file sections from _rawOutput as Slack file attachments.
       * Called in live-updates mode where the text message is handled by
       * TaskLiveUpdateManager but file uploads still need the Slack API.
       */
      async uploadRawOutputFiles(ctx, checkId, rawOutput) {
        const slack = this.getSlack(ctx);
        if (!slack) return;
        const payload = this.getInboundSlackPayload(ctx);
        const ev = payload?.event;
        const channel = String(ev?.channel || "");
        const threadTs = String(ev?.thread_ts || ev?.ts || ev?.event_ts || "");
        if (!channel || !threadTs) return;
        const normalized = rawOutput.replace(/\\n/g, "\n");
        const fileSections = extractFileSections(normalized);
        if (fileSections.length === 0) return;
        ctx.logger.info(
          `[slack-frontend] uploading ${fileSections.length} file(s) from _rawOutput for ${checkId} (live-updates mode)`
        );
        for (const section of fileSections) {
          try {
            const buffer = Buffer.from(section.content, "utf-8");
            const uploadResult = await slack.files.uploadV2({
              content: buffer,
              filename: section.filename,
              channel,
              ...threadTs ? { thread_ts: threadTs } : {},
              title: section.filename
            });
            if (uploadResult.ok) {
              ctx.logger.info(`[slack-frontend] uploaded file ${section.filename} to ${channel}`);
            } else {
              ctx.logger.warn(`[slack-frontend] upload failed for file ${section.filename}`);
            }
          } catch (e) {
            ctx.logger.warn(
              `[slack-frontend] failed to upload file ${section.filename}: ${e instanceof Error ? e.message : String(e)}`
            );
          }
        }
      }
      getTraceInfo() {
        try {
          const span = trace.getSpan(context.active());
          if (!span) return null;
          const ctx = span.spanContext();
          if (!ctx || !ctx.traceId) return null;
          return { traceId: ctx.traceId, spanId: ctx.spanId };
        } catch {
          return null;
        }
      }
      getExecutionReferenceSuffix() {
        try {
          const taskId = logger.getCurrentTaskId();
          if (taskId) return `\`task_id: ${taskId}\``;
          const traceInfo = this.getTraceInfo() || this.cachedTraceInfo;
          if (traceInfo?.traceId) return `\`trace_id: ${traceInfo.traceId}\``;
          return null;
        } catch {
          return null;
        }
      }
    };
  }
});
init_slack_frontend();
export {
  SlackFrontend
};
//# sourceMappingURL=slack-frontend-6SFFYC2J.mjs.map