# Ask for a decision in Slack

Use an interaction when the next step depends on the person who started a request. The user can answer in the thread, click a choice, or edit a group of answers in a Slack form. Visor releases the running check while it waits. After confirmation it continues the same task.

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
      {"id":"scope","label":"Choose a scope","type":"single_choice","options":["Project","Organization"],"allow_custom":true},
      {"id":"reason","label":"What is the deciding factor?","type":"text"}
    ]
  }
}
```

Reply `A because existing teams rely on the defaults` or choose **Answer in form**. Review the values and click **Confirm answers** or send the exact confirmation text on the card. You can also choose **Stop**. Editing the answers makes old buttons and forms stale. A casual “yes” cannot submit the form.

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

- Use Slack Socket Mode with interactivity enabled, thread events, message editing and a persistent SQLite task store. Reactions also require Slack reaction permissions. These cards are for human Slack requests. Existing text-only workflows without the setting are unchanged.
- A pending request belongs to one workspace, user, channel and thread. One question group can wait for that person in a thread. Timeout is in seconds, default 86400, maximum 604800. The expiry sweep runs once per minute.
- Checkpoints persist the original request, successful top-level outputs, selected assistant route, decision summary and answers. Protect the task database. Avoid placing secrets in outputs or questions. The checkpoint limit is 1 MiB. Workspace files and processes are outside the checkpoint.
- Resume reuses completed top-level outputs and re-enters the asking step. For the assistant it rebuilds tools and passes previous decisions back to the model. Keep work before an AI question read-only or idempotent. Separate irreversible actions into downstream checks. Do not put parallel questions or iterated dependencies before a pause.
- A changed workflow configuration invalidates the pending continuation. Submitted work is claimed once. If a process dies during execution, check the task and its effects before starting again. Visor does not automatically replay interrupted actions.
- OpenTelemetry spans named `visor.interaction` record the outcome, surface and elapsed time when available. These span attributes exclude request text and answers.
