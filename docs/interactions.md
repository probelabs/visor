# Ask for a decision in Slack

Use an interaction when the next step depends on the person who started a request. The user can answer in the thread, click a choice, or edit a group of answers in a Slack form. Visor releases the running check while it waits. It continues the same task when the user responds. If Slack already shows a progress message, Visor edits that message into the question card. The task ID stays in the footer.

## Let the assistant decide when to ask

Add this to a Slack check that uses the built-in assistant. The same setting works on a top-level AI check with an object response schema.

```yaml
checks:
  chat:
    type: workflow
    workflow: assistant
    interaction:
      enabled: true
      timeout: 86400
      instructions: |
        Answer routine questions directly. Ask only if a human decision is missing.
        For a proposal, present the trade-offs and collect the choice and reason
        together. Return a draft in the thread. Do not publish it.
    # Keep the existing assistant args and permissions.
```

The assistant can ask for input from any active skill. No extra model call is required to choose a view. Visor extends the response schema with an optional `interaction` property and removes it from the business result. An ordinary response continues normally. A response like this pauses the task.

```json
{
  "text": "I recommend a per-project setting so existing projects keep their defaults.",
  "interaction": {
    "title": "Which scope should the draft cover?",
    "questions": [
      {"id":"scope","label":"Choose a scope","hint":"The wider scope changes defaults for every project.","type":"single_choice","options":["Project","Organization"],"allow_custom":true},
      {"id":"reason","label":"What is the deciding factor?","type":"text"}
    ]
  }
}
```

Reply `A because existing teams rely on the defaults` or choose **Answer in form**. Review the values and click **Confirm answers** or send the exact confirmation text on the card. You can also choose **Stop**. Editing the answers makes old buttons and forms stale. A casual “yes” cannot submit the form.

### Keep decisions and controls together

Visor adds the optional `interaction` property to the AI output schema before generation. The model returns the draft and questions in the same response. Slack builds the card and modal from the same `questions` array. Visor validates the fields but cannot tell whether the model omitted a decision mentioned only in prose.

Put each decision the requester owns in its own field. Use `hint` for a short explanation (up to 150 characters) and `options` for the actual choices. Mention another team's sign-off as a dependency in the draft. When the answers change the draft, show the revised wording before asking for final approval. A confirmation alone grants no permission to publish.

## Let a Slack conversation continue naturally

Set `interaction.replies` to `conversational` on the assistant or an AI check. For example, add this to your existing assistant check.

```yaml
interaction:
  enabled: true
  replies: conversational
  instructions: |
    Lead with one recommendation. Put background in evidence.
    Ask only when the answer changes the draft.
```

The requester can say “Start with project owners. Why include existing projects?” Visor resumes the same AI step with the reply in `replyText`, any selections under `answers`, the questions and the saved findings. The assistant can revise its draft, answer the question or ask for a missing decision. There is no extra parsing call. The exact word `stop` still cancels.

A button fills a choice. When all fields have values the last choice continues immediately. If only optional fields remain, use **Send answers** to skip them. Submitting a complete modal also continues immediately. **Show details** expands long notes in place. Each choice has its own row or list item.

If any field is a confirmation, the entire card keeps structured review and shows the full draft. Use a separate authorized action and verify its conditions before making external changes. Fixed `human-input` checks and existing installations with no `replies` setting retain structured behavior. The conversational shortcut is specific to Slack.

## Always ask at a specific step

Use `human-input` for a required decision. Downstream checks read `outputs.scope.answers.approach` and `outputs.scope.answers.reason`. A confirmation returns `Yes` or `No`. Branch on that value explicitly before advancing. Answering a question cannot grant a tool permission.

```yaml
checks:
  scope:
    type: human-input
    prompt: Choose a rollout
    interaction:
      enabled: true
      presentation: walk
      questions:
        - id: approach
          type: single_choice
          label: Which rollout?
          options: [Gradual, Immediate]
          allow_custom: true
        - id: reason
          type: text
          label: Why this rollout?
```

Use 1–8 questions with unique lowercase IDs starting with a letter. Fields are required by default. Types are `text`, `confirmation`, `single_choice` and `multiple_choice`. Give choice fields 1–10 distinct options. Only a single choice may allow a custom answer. Multiple selections are joined with newlines. The default presentation shows the whole group. Users can switch to one question at a time.

## Mark an outcome without asking

Add a mapping to the check that produces a verified result. For example, this uses its top-level `verdict` field. Only configured values can select an emoji. Disable any other writer for the same reaction.

```yaml
interaction:
  enabled: true
  reactions:
    field: verdict
    map:
      ready: white_check_mark
      blocked: warning
```

## Operations and boundaries

- Use Slack Socket Mode with interactivity enabled, thread events, message editing and a persistent SQLite task store. Reactions also require Slack reaction permissions. For automated decisions configure a recipient as described below. Existing text-only workflows without the setting are unchanged.
- A pending request belongs to one workspace, user, channel and thread. One question group can wait for that person in a thread. Timeout is in seconds, default 86400, maximum 604800. The expiry sweep runs once per minute.
- Checkpoints persist the original request, successful top-level outputs, selected assistant route, decision summary and answers. Protect the task database. Avoid placing secrets in outputs or questions. The checkpoint limit is 1 MiB. Workspace files and processes are outside the checkpoint.
- Resume reuses completed top-level outputs and re-enters the asking step. For the assistant it rebuilds tools and passes previous decisions back to the model. Keep work before an AI question read-only or idempotent. Separate irreversible actions into downstream checks. Do not put parallel questions or iterated dependencies before a pause.
- A changed workflow configuration invalidates the pending continuation. Submitted work is claimed once. If a process dies during execution, check the task and its effects before starting again. Visor does not automatically replay interrupted actions.
- OpenTelemetry spans named `visor.interaction` record the outcome, surface and elapsed time when available. These span attributes exclude request text and answers.

## Make a decision easier to answer

Use a short label and a stable ID for each field. People can answer in the thread, choose a button or open a prefilled form. Long choices appear in full above lettered buttons. Type `why?` to expand the evidence. Use one line per field to answer out of order, for example `scope: B` and `reason: Different teams have different budgets`. A custom option uses `scope: Other: only new projects`. A multiple choice answer uses comma-separated labels. A confirmation requires an explicit selection or a named field such as `approve: No`. Structured mode always requires final review.

```yaml
checks:
  decide:
    type: human-input
    depends_on: [investigate]
    prompt: Choose a rollout
    interaction:
      enabled: true
      presentation: walk
      details_from: investigate.evidence
      allow_accept_suggestion: true
      questions:
        - id: scope
          label: Where should the setting apply?
          type: single_choice
          options: [Project, Organization]
          allow_custom: true
        - id: reason
          label: Why?
          type: text
          depends_on: [scope]
          suggestion: "{{ outputs.investigate.summary }}"
```

Changing a prior selection clears dependent answers. The user can accept a suggested text answer before review. Suggestions are opt-in and cannot approve a confirmation. For a caller without Slack, set `interaction.unattended: return_needs_input` on the step. Inspect `result.needs_input` from `executeChecks` for the step, form and optional summary. Execution stops before downstream work. The caller owns delivery and follow-up. This setting by itself does not notify anyone or schedule another run.

## Present a result independently

A script or a schema-checked AI step can return an object such as
`{"view":"progress","summary":"Running tests","completed":2,"total":5}`.
Attach this to the step. Use the same YAML mapping on subsequent steps to edit one status in the originating Slack thread.

```yaml
interaction:
  enabled: true
  view_from: output.view
  allowed_views: [progress, result, evidence, findings]
  on: completed
  update: current
  fallback: text
```

Use `summary` or `text` for the message. Supply up to eight strings in `findings` for a findings view or `evidence` for a result or evidence view. Use `update: new` for separate messages. Unknown layouts, malformed values and contract errors produce a neutral fallback. The sender controls layout names and destination. Model output cannot create actions or choose a recipient. Use a separate presentation step if the workflow also has a mandatory human gate.

## Carry selected files between remote jobs

On a remote step depending directly on both a managed checkout and its sandbox preparation, select named files at the sandbox root. The example assumes that the earlier prepare step has `sandbox_checkout: source`.

```yaml
depends_on: [source, prepare]
sandbox: code
require_sandbox: true
sandbox_checkpoint:
  source: source
  version: build-tools-v1
  ttl: 86400
  files: [draft.md, changes.patch]
```

A successful step may leave a short draft or a plain-text patch. Reopen it in a fresh offline sandbox using the same Slack workspace, channel, thread, user, repository, revision, workflow configuration and toolchain version. Review any patch before applying it. Visor never applies it or resumes running processes. Use a new thread for a different topic. Send `forget workspace` in the original thread to forget your saved files there. This leaves the Slack conversation and pending answers intact.

- Permit only reviewed root filenames with the extensions md, txt, patch or diff. The limit is eight UTF-8 files of 32 KiB each. Keep secrets out of these files. Basic content checks cannot identify every secret.
- Files reside in the task database. Set its access, backup and retention policy accordingly. Each successful save renews the idle timeout up to 24 hours with a 72-hour absolute lifetime. At most 100 workspaces per team and 256 overall are retained per database.
- One writer can use a workspace at once. A conflicting edit must retry. A missing or expired workspace starts clean. A different revision or corrupted record stops restoration. After a worker failure, the last successful save remains available.
- The Linux worker needs the standard shell, GNU stat, head and base64. Workloads without a Slack interaction context remain ephemeral.

## A scheduled workflow needs a decision

Use a named check and set the recipient in the static job configuration. This is opt-in. For example, route a draft decision to one operator.

```yaml
scheduler:
  enabled: true
  cron:
    weekly:
      schedule: "0 9 * * 1"
      workflow: scope
      ask_slack_user: U12345678
checks:
  scope:
    type: human-input
    on: [schedule]
    prompt: Which group should receive the weekly draft?
    interaction:
      enabled: true
      timeout: 3600
      questions:
        - id: audience
          label: Audience
          type: single_choice
          options: [Contributors, Operators]
```

Replace the ID with a member of the connected workspace. To make the question conditional, use an interactive AI check instead of `human-input`. With an answer, the same task continues. Until then later ticks for that job skip execution. An expired or stopped question cancels that run. A future tick can start a new run. Use the configured output destination for the final result. Keep private decision data out of public outputs.

Use the Slack runner with SQLite tracking and permission to open a DM and read the recipient's profile. Bot accounts, deleted accounts, wrong workspaces and disallowed destinations fail closed. Changes to the scheduled job invalidate old submissions. Restart after changing scheduled job configuration. A user-created reminder cannot pick an arbitrary recipient. Model output cannot select a new recipient.

## Ask me when a personal schedule runs

In a private Slack DM with the assistant, try “Every Monday at 9am ask me which team the draft is for, wait for my reply, then draft the update here.” The schedule tool uses the following arguments.

```json
{"action":"create","cron":"0 9 * * 1","reminder_text":"Ask me which team the draft is for. Wait for my reply, then draft the update here.","ask_me":true}
```

The host needs a Slack task store and an interaction-enabled AI check or assistant as above. Use `run_at` for a one-time question. Ordinary reminders are unchanged. The model decides whether to ask. For a mandatory decision, use a configured `human-input` check.

Questions and answers stay in the creator's DM. The bot verifies the account and destination again before continuing the same task. An unanswered question skips later ticks for that job. Stop cancels the current run. A recurring schedule keeps its next occurrence. Use `get` to check `ask_me`. To change the setting on a DM reminder, use `update` with the complete reminder text and `ask_me`. Edits invalidate outstanding answers. A deliberate test fire can also ask a question without consuming the schedule.

## Hosting and delivery

Socket Mode remains the default. Hosts that already receive Slack HTTP events can instead construct `SlackSocketRunner` with `httpSigningSecret` in its options, set the SQLite task store, and start the runner. Supply `handleSignedRequest(headers, rawBody, respond)` with the original UTF-8 body. End the HTTP response inside `respond(status, body)`, serializing an optional body as JSON. Keep the process alive until the returned promise settles. Send both JSON events and form-encoded interactivity requests to the same host. The runner checks the Slack signature on the original bytes. It opens no HTTP listener and needs no app-level socket token in this mode. Do not also dispatch those requests through the general webhook pipeline.

The Teams webhook runner uses the same decision schema and task store. The Bot Framework adapter authenticates activities before dispatch. Users can select choices on an Adaptive Card or reply using the field names. After reviewing, submit the confirmation on the latest card. For a channel, reply in the original thread. The bot must be able to send and update messages. Use one pending form per person and conversation thread. The Teams adapter was tested locally with simulated delivery. Test the registered bot in your tenant before enabling it for a team.

## Measuring decisions

`visor.interaction` spans expose a bounded outcome and surface. Group by `interaction.outcome` to compare delivery failures, cancellations, expirations and successful continuations. For accepted decisions, `interaction.wait_ms` measures elapsed time from question creation. On updated and resumed events, `interaction.duration_ms` measures the first card update and total continuation time respectively. A resume can end in another question. Count final tasks separately. The equivalent instruments are `visor.interaction.total`, `visor.interaction.wait_ms` and `visor.interaction.duration_ms`. No answer values or user IDs are metric labels.

Pending cards survive restart. Submitted work is claimed once. A lost delivery with no message ID or an interrupted claim before dispatch is marked failed after a two-minute grace period on a maintenance sweep. Check any prior effects manually before retrying. Do not automatically repeat a write whose outcome is unknown.

## Test a question without a Slack account

Run `visor test --config examples/interactions/rollout.tests.yaml`. The [example](../examples/interactions/rollout.tests.yaml) exercises a button, a restart, a thread reply, a modal, confirmation, cancellation and two different outcome reactions. The [scenario reference](testing/dsl-reference.md#slack-interaction-scenarios) lists each supported assertion.
