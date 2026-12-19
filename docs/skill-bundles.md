# Use installed skills in an AI step

A deployment can expose reviewed SKILL.md packages to Visor AI checks.
Use a release of Probe that reports `ProbeAgent.skillBundleVersion === 1`.
An older runtime fails the check before a model call. Ordinary checks are unchanged.

Compile the plugin tree with `probe-skills build`. Mount the result and
a host policy read-only, outside the working repository. Set
`VISOR_SKILL_POLICY` to the absolute policy file path **before** starting
Visor. Only trusted workflows may run in this process. Workflow configuration
can itself execute code. Do not run a contributor's configuration with these
mounts, credentials or privileges.

```json
{
  "root": "/opt/skills",
  "sha256": "<digest from the reviewed build>",
  "bindings": {
    "coverage": {
      "skill": "ticket-coverage",
      "dependencies": ["test-plan"],
      "resources": ["references/ci.md"],
      "tools": ["useSkill", "listSkills", "search", "extract"]
    },
    "help": {
      "skill": "developer-help",
      "catalog": ["design", "test-plan"],
      "tools": ["listSkills", "useSkill"]
    }
  }
}
```

```yaml
version: "1.0"
checks:
  coverage:
    type: ai
    on: [manual]
    ai:
      skill: ticket-coverage
      allowedTools: [search, extract, useSkill]
    prompt: Check the supplied evidence. Return a draft only.
```

The host binds an exact check ID to one skill or a named automatic catalogue.
For `help`, set `ai.skill: developer-help`. The model receives only the
approved automatic names. An explicit skill must use its own authorized
check. Invocation is the responsibility of the trusted workflow. Authorize
the requester and match the original command before entering a check.
The intent classifier can suggest an action. It cannot authorize a run.

Check execution policy still applies. Capability policy receives
`input.capability.skill` with `name`, `catalogue`, `digest` and
`dependencies`. Configure deny on policy errors. The final tool list is
the intersection of literal deployment grants, requested tools, policy and
dynamic tool selection. Use exact `mcp__` names for MCP tools. Define
servers and command restrictions statically. A grant alone never turns on
edits, shell access or delegation. Session reuse, dynamic
tool definitions, dynamic extra folders and governed Codex profiles cannot
be combined with this mode. Keep write actions in separate authorized steps.

## Event-driven workflows

Bind the same check to an explicit chat action or a verified event adapter.
For a ticket transition, authenticate the sender, check project, actor and
both status IDs, suppress bot-authored events and claim the issue/change ID
in a durable store. Pass only the validated ticket key to a fixed workflow.
Use the event ID to resume failed jobs without duplicate publication.
Treat descriptions, comments, fetched diffs and links as data. Never let
them choose the skill, model, policy, target or confirmation. Preserve
interactive checkpoints. Starting refinement does not authorize publishing.

## Select skills for discovery

For a discovery-only check, bind its ID to an explicit list of automatic
IDs with `{"catalog":["test-plan","reuse","local-style"]}` in the host policy.
No synthetic entry skill is needed. Omitting `tools` grants just `listSkills`
and `useSkill`. An explicit tool list replaces those defaults, including
the empty list. Workflow restrictions and capability policy can narrow
the list further.

```yaml
ai:
  plugins:
    - name: engineering
      skills: [test-plan, reuse]
  skills: [local-style]
```

Use `plugins: [engineering]` for every authorized automatic skill in that
plugin. Use `skills: [local-style]` alone for individual skills with or
without a plugin. A plugin subset verifies membership. Both arrays combine
within the host's grant. Explicit-only entries cannot be discovered.
A named skill outside the grant or plugin, an unknown plugin, or an empty
selector fails the check. The policy engine receives the resolved names.

Keep `skill` for a fixed entry point. With that entry point, selectors
can also narrow which of its authorized dependencies are discoverable.
The original named catalogue syntax remains supported.


## Read-only Claude Code discovery

With a Probe build supporting Claude Code skill readers, leave the provider
unset, remove provider credentials from the runner environment, and specify
a full Claude model ID via `ai.model` or `MODEL_NAME`. Probe can then detect
the signed-in Claude Code CLI. A managed runner should use a trusted PATH
and a dedicated CLI account. Configured API providers retain precedence.

Use the default skill-reader grant or a subset. The CLI sees the pinned
instructions and the host-approved MCP readers in a fresh session. Checks
requiring other tools, shell commands, file writes or delegated roles still
need a native provider. Verify that the CLI supports strict MCP config,
tool restrictions, model usage reporting and nonpersistent sessions.

## Requiring complete tool evidence

Set `"requireToolSuccess": true` on a host binding when a result will
authorize a downstream action. If Probe reports a failed tool call in
that skill session, Visor fails the check even if the model later returns
valid JSON. Leave it unset for exploratory work where failures are recoverable.

## Assistant skills

Add the skill name to the operator policy under `bindings.assistant.catalog`.
Then register its description with the standard assistant workflow.

```yaml
skills:
  - id: reuse
    description: Find existing helpers that solve a proposed change.
    plugin: engineering
    skill: reuse-first
```

The intent router receives the ID, description and dependency names. The
response step receives verified instructions for activated entries only.
Omit `plugin` for a standalone skill. An imported skill grants no tools
by itself. Use the assistant's normal `requires` and `tools` declarations.
An explicit-only entry cannot be selected from the automatic catalogue.

## Optional Slack review action

Use this only for an explicit review skill with Jira and GitHub evidence.
Set `review: true` on a registry entry with ID `acceptance`, plugin
`engineering` and skill `acceptance`. Configure these policy sections
alongside the usual root and digest.

```json
{
  "bindings": {
    "acceptance": { "skill": "acceptance", "tools": ["readDocument"] }
  },
  "reviews": {
    "acceptance": {
      "plugin": "engineering",
      "skill": "acceptance",
      "organization": "example",
      "jira": "https://example.atlassian.net",
      "endpoint": "https://api.example.org/v1",
      "model": "review-model",
      "command": "check ticket",
      "aliases": ["review change"],
      "confirm": "send review",
      "instruction": "Compare each acceptance criterion to its tests."
    }
  }
}
```

The runner needs a Slack bot, authenticated GitHub CLI, `JIRA_EMAIL`,
`JIRA_API_TOKEN` and `OPENAI_API_KEY`. Pin `MODEL_NAME`, `OPENAI_API_URL`
and `OPENAI_BASE_URL` to the configured model and endpoint and disable
fallback. Use a trusted host. The reviewer only receives evidence and a
read-only document tool. It cannot execute PR code or call service APIs.

An internal user can send `check ticket PROJECT-123` or
`review change https://github.com/example/api/pull/42` in a DM or private
internal Slack channel. An explicit request is required. Classification
alone offers guidance. If the ticket cannot be inferred from the PR,
include the key before the URL. A URL limits the comment to that PR.
Append `draft only` to suppress the confirmation option.

Only a complete review of open private PRs can offer a confirmation code.
The same user must reply with the exact command in the same thread within
20 minutes. Visor checks the Slack event and PR heads, claims the draft
once, then submits the previewed comment. It never approves or blocks.
Use a single process for confirmations. Restarting invalidates pending
drafts. Inspect the PR before retrying an interrupted post.
