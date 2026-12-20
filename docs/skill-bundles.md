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

## Assistant plugins in YAML

Point `VISOR_SKILL_POLICY` at the absolute path of your trusted Visor YAML
before starting the runner. Only this file can grant plugins. Imports,
workflow arguments and check-level environment values cannot change the
source. Keep that file outside untrusted checkouts.

Declare the source once at the top level. This example uses two plugins.

```yaml
plugins:
  - name: engineering
    source: https://github.com/example/team-skills.git
    ref: dist
    path: plugins/engineering
    sha256: "<reviewed bundle digest>"
    skills: [reuse-first]
  - name: writing
    source: ./local/writing
    skills: [copy-edit]
```

A source can be an HTTPS or SSH Git URL, an absolute directory, a directory
relative to the YAML file, or a local file URL. Point it at a folder with
`skills/<name>/SKILL.md` or a distribution containing named plugin folders.
Use `path` to select a subdirectory and optional `inventory` for a
source-relative capability file.

For Git, supply a full commit SHA in `ref` or pin a branch or tag with
`sha256`. A digest selects an immutable cache entry. To update it, review
and replace the digest. Local sources are rechecked when loaded. Private
GitHub HTTPS fetches use a repository-scoped GitHub App token or an
operator-provided GitHub token. SSH uses the host's agent and known hosts.
Visor fetches only when needed and retries failed installs on the next use.

To follow a trusted publishing branch, replace the digest with
`refresh_interval: 5m` and set `ref` to the branch name. Only do this if
the branch's publishers may update the assistant's instructions. The
loader verifies the inventory and configured skills before publishing a
new immutable bundle. Existing runs keep their digest. A commit or digest
pin never advances automatically.

The [Git cache strategies](providers/git-checkout.md#refresh-a-branch-on-use)
also apply to branch plugins. The default background check runs on the
first access after expiry. Set `cache_strategy: fresh` to wait for a check,
or `cache_strategy: cache-only` to require a populated offline cache.

Register the assistant skills with the normal intent router.

```yaml
skills:
  - id: reuse
    description: Find an existing helper for a proposed change.
    plugin: engineering
    skill: reuse-first
  - id: proofread
    description: Proofread a draft.
    plugin: writing
    skill: copy-edit
    require_slash: true
```

When the assistant activates a named plugin skill it loads its instructions
from the trusted deployment grant. A router match, intent default or
dependency is enough. This also works for plugin entries marked
`disable-model-invocation`. Probe still excludes those entries from autonomous
discovery. Instructions cannot grant tools.

Set `require_slash: true` on a skill to require a leading `/copy-edit` or
`/writing:copy-edit` in the current user message, optionally after a Slack
mention. The router, intent defaults, always-on selection and bare names
cannot activate it. A dependency on a blocked skill fails closed.

Ordinary skills also accept leading commands. For clients that intercept
slash commands, qualified names and names with a hyphen or underscore
work without the slash. Use the qualified name for ambiguous commands.

Set `isolated: true` on a skill to limit a routed request to the selected
isolated skills and their declared dependencies. This omits unrelated
suggestions, always-on skills and standalone MCP servers. Use this for
read-only stages that must not inherit general chat tools.

Workflow input expressions can inspect `requestedSkill`, the leading command
from the current user message without the slash. It is empty for ordinary
prose and bot messages. A qualified command keeps its plugin prefix.
The assistant still checks the host grant and plugin ownership. An explicit
command uses its declared dependencies and always-on skills. Router
suggestions and intent defaults cannot expand its tool access.
