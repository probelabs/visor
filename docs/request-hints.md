# Request hints

A hint lets someone choose a workflow preference for one message. Put it
anywhere as a separate word. For example, `/review 42 !fast !beta` selects
two flags and passes `/review 42` to normal command and intent handling.
The next message starts with no flags.

## Declare names in the root config

```yaml
version: "1.0"
hints: [fast, beta]
steps:
  preview:
    type: script
    if: "hints.beta === true"
    content: |
      return { layout: 'preview', compact: hints.fast === true };
  respond:
    type: ai
    ai:
      provider: openai
      model: "{% if hints.fast %}quick-model{% else %}standard-model{% endif %}"
    prompt: |
      {% if hints.beta %}Start with a short summary.{% endif %}
      {{ conversation.current.text }}
```

Replace the model IDs with ones your provider supports. Visor gives the names
no built-in meaning. A hint does nothing until a workflow uses it.

- Declare lowercase names of 1–32 characters. Start with a letter and use
  letters, digits, underscores or hyphens. `constructor` is reserved.
- Separate flags from other words with whitespace. Names are case-insensitive
  on input. Repeated flags count once. Unknown flags stay in the message.
- Use inline code to discuss a hint literally. The parser skips backtick code,
  quoted examples, Slack links and block quotes. Attached punctuation makes a token
  literal too. A message containing only flags stays literal.
- There are no arguments or inline overrides.
- Only the current user message supplies flags. Previous turns, bot messages and
  messages with expanded attachment text cannot set them. Chat history is never
  scanned for flags. The raw transport event stays available unchanged.

| Input with the config above | Active flags | `conversation.current.text` |
|---|---|---|
| `!FAST !beta Explain this` | fast, beta | `Explain this` |
| `<@UBOT> !fast /review 42` | fast | `<@UBOT> /review 42` |
| `/review 42 !fast` | fast | `/review 42` |
| `Please !fast explain this` | fast | `Please explain this` |
| ``What does `!fast` mean?`` | none | ``What does `!fast` mean?`` |
| `!other !fast hello` | fast | `!other hello` |

## Use a hint in a workflow

The same flags are available to nested workflow steps for the duration of this
run. Use `hints.fast` in Liquid, `hints.fast === true` in JavaScript or
`hints['new-ui']` for a hyphenated name. Declared flags default to `false`.
Use flags in step `if`, `assume` and `guarantee` expressions, script steps,
workflow argument expressions and templates, decision inputs, AI prompts and `ai.model`.

For the [built-in assistant](assistant-workflows.md#assistant), pass
`response_model` to choose the default answer model. A skill model takes
precedence, followed by an intent model, then this request default. An empty
default leaves the deployment selection unchanged. `router_model` controls
classification independently.

```yaml
# Under an assistant workflow step
args:
  question: "{{ conversation.current.text }}"
  response_model: "{% if hints.fast %}quick-model{% endif %}"
  routing_instructions:
    expression: "hints.beta ? 'Prefer the preview help topic when relevant.' : ''"
  intents:
    - id: chat
      description: General questions
```

### Apply the same choice to Code Explorer

Set the model once on the assistant as above. To use it for project routing,
code exploration, and delegated searches, add one input to the Code Explorer
skill alongside your project settings.

```yaml
- extends: "visor://skills/code-explorer.yaml"
  tools:
    code-explorer:
      inputs:
        inherit_model: true
        # Keep your existing projects, docs_repo and architecture here.
```

The built-in `code-talk` workflow takes the model from the calling step.
When selected, it also sets `ai.search_delegate_model` for this invocation,
which takes precedence over `PROBE_SEARCH_DELEGATE_MODEL`. If the caller
has no explicit model or inheritance is off (the default), both settings
keep their existing defaults. This does not change the intent classifier,
live status summaries or the provider. Use compatible models on both sides.

### Reuse a selection in a workflow tool

In a workflow called as a tool by an AI step, `caller.model` in the
child's `ai.model` template is the calling step's configured model after
template evaluation. It excludes provider defaults and fallback attempts.
The child opts in explicitly. Use this when both steps share a provider.
Neither model-supplied tool arguments nor the hint text set `caller.model`.

```yaml
ai:
  model: "{{ caller.model | default: 'standard-model' }}"
```

For example, save this at the repo root. The parent chooses the route once.
The [summary workflow](../examples/workflows/hint-summary.yaml) inherits it.
Use model IDs supported by your configured provider.

```yaml
version: "1.0"
hints: [fast]
imports:
  - examples/workflows/hint-summary.yaml
steps:
  respond:
    type: ai
    ai:
      model: "{% if hints.fast %}quick-model{% else %}standard-model{% endif %}"
    ai_custom_tools:
      - workflow: hint-summary
    prompt: "Use hint-summary to summarize this note. {{ conversation.current.text }}"
```

Run the [offline tool test](../tests/unit/providers/request-hint-workflow.test.ts)
with `npx jest --runInBand --runTestsByPath tests/unit/providers/request-hint-workflow.test.ts`.
It checks both model selections at the provider boundary without calling an external model.

Hints are user input. Anyone can type `!beta`. Check permissions independently
before exposing restricted features. Keep model IDs and provider credentials in
trusted configuration. Choose explicitly which steps may incur higher costs.

## Try it offline

The [runnable example](../examples/request-hints.yaml) tests combined flags,
a literal mention with prior thread history, and specialist model precedence.
Its model calls are mocked.

```sh
visor test --config examples/request-hints.yaml
```
