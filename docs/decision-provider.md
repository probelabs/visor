# Decision checks

Use `type: decision` to score a fixed set of questions against the same input. Each execution sends the input and all the questions in one request. No tools, agent session or follow-up prompts run in the check.

## Choose where the decision belongs

A decision model answers fixed questions. A generative model writes text and can use tools. Configure them independently. In a single workflow you can use a decision both before and after generation.

| Goal | Configuration | Runnable example |
| --- | --- | --- |
| Return scores or a named option in one batch | `type: decision`, with `input` and `questions` | [Check a claim against evidence](../examples/decision-check.yaml) |
| Run an AI step only for some inputs | `depends_on` and `if` on the downstream step | [Gate a draft](../examples/decision-gated-ai.yaml) |
| Classify an assistant request | [`args.router`](assistant-workflows.md#switch-classifiers) with `mode: decision`, `shadow` or `llm` | [Select an intent and skills](../examples/decision-routing.yaml) |
| Decide whether to run a second AI pass | [`ai.completion_check`](ai-configuration.md#completion-decisions-completion_check) and `ai.completion_prompt` | [Review a draft conditionally](../examples/decision-gated-ai.yaml) |
| Add criteria for an intent or skill | Assistant `args.completion_check` and [catalogue questions](assistant-workflows.md#choosing-a-model-and-checking-a-skills-work) | [Observe in shadow mode](../examples/completion-check.yaml) |

Each use has its own `decision.provider` and `decision.model`. To share settings in one YAML file, define a YAML anchor and reuse it as in the [complete example](../examples/decision-gated-ai.yaml). The router and the completion policy have separate mode switches. Enabling decision routing leaves the completion review unchanged.

## Gate an AI step

Suppose you want a draft only for internal requests. First ask whether the user requested a draft and who the audience is. In the next step read both answers with Visor's existing `if` expression.

```yaml
steps:
  triage:
    type: decision
    decision: { provider: google, model: gemini-decision-2 }
    input: &request "Draft a build update for the release channel. Build 42 is queued."
    questions:
      wants_draft:
        type: boolean
        instructions: Does the user explicitly ask for a draft?
      audience:
        type: choice
        instructions: Who would receive the update?
        options:
          team: An internal team or release channel.
          customer: A customer or public audience.
          unclear: The audience is unspecified.

  draft:
    type: ai
    depends_on: [triage]
    if: >-
      outputs.triage.answers.wants_draft.probability >= 0.8 &&
      outputs.triage.answers.audience.value == 'team'
    prompt: *request
    ai:
      provider: openai
      model: gpt-4o-mini
```

The two questions share one decision call. An internal draft at 0.80 runs, while 0.79 or an unclear audience skips generation. The author chose this threshold for the workflow. Use a separate authorization check for any action such as posting the draft.

The [full YAML](../examples/decision-gated-ai.yaml) also sets `ai.completion_check.mode: conditional`. Once the AI produces a draft, a **second** decision request evaluates the draft against all review criteria. Only this second result can skip the completion prompt. If the first gate skips generation, there is no draft to check.

For the meaning of `pass`, `fail` and `uncertain` on a completion check, see [Reading a completion outcome](ai-configuration.md#reading-a-completion-outcome). Standalone choice questions return the option IDs you define.

## Provider path

Visor calls Probe’s `decide()` once with the shared input and all questions.
Probe delegates to [Vercel AI SDK 7](https://ai-sdk.dev/docs/ai-sdk-core/decisions)
and the selected provider. For Google use `gemini-decision-2`. A Google
gateway URL must end with `/decisions`. System One endpoints end with
`/systemone`. Keep these separate from chat completion URLs.

For intent selection see [assistant routing](assistant-workflows.md#switch-classifiers).
A standalone decision step reports an error on failure by default. A workflow can handle
that failure using the usual check error policy. Probe also supports a single
explicit alternate decision provider when called programmatically. Visor
does not silently send workflow input to another decision provider.

## Try it offline

[Run the example](../examples/decision-check.yaml) to see how a workflow can flag a draft that says “tests passed” when a job is still queued.

```sh
visor test --config examples/decision-check.yaml
```

The five cases cover a queued job, a claim contradicted by a failed run, accurate reports of both failure and success, and a missing receipt. The last case verifies that the workflow issues a correction and never repeats the simulated submission. They use local fixtures and require no credentials.

## Compare a draft with evidence

Add a step after the steps that produce your draft and the relevant records. Supply only the facts needed for the comparison.

```yaml
steps:
  assess:
    type: decision
    depends_on: [draft, receipt]
    decision:
      provider: google
      model: gemini-decision-2
      timeout_ms: 10000
    input:
      draft: "{{ outputs.draft.text }}"
      evidence: "{{ outputs.receipt.result }}"
    questions:
      claims_success:
        type: boolean
        instructions: Does the draft claim the test passed?
      assessment:
        type: choice
        instructions: How does the receipt relate to the reported test outcome?
        options:
          supported: The receipt establishes the reported outcome.
          contradicted: The receipt shows a different outcome.
          insufficient: The outcome or revision cannot be established.

  flag:
    type: log
    depends_on: [assess]
    if: outputs.assess.answers.assessment.value != 'supported'
    message: "Review the draft before publishing it."
```

The check sees only what you bind to `input`. A draft alone cannot establish what happened. Use deterministic checks for facts you can compare directly, such as an exact commit SHA or an exit status. The decision model can flag inconsistencies in prose but may miss them. The `flag` step only logs a message. If a later operation needs approval, enforce it separately.

## Observe before enforcing

Use `criticality: info` on a decision check that only measures quality.
For a provider timeout, outage or invalid response, Visor records the failure
in the `visor.decision` span and returns a null output. Check for a verdict
before reading its fields. A missing verdict never means that a claim is true
or false. Configuration errors, missing bindings and cancellation still
propagate. Set `continue_on_failure: false` or omit `criticality: info` for
the normal error behavior. The call still takes time, so run a latency-sensitive
observer outside the delivery path.

Keep the evidence independent of the draft. A workflow can pass the result
of a successful lookup or write directly, after selecting only fields needed
for comparison. Match the target and operation first. A read does not prove
a write, and an earlier run does not prove a later one. Never use a receipt
copied from chat as proof. Compare times in a common zone and include both
the local weekday and UTC instant when they matter.

Use a single score for observation. Keep actions outside this step. If a
workflow needs to correct text, give it the same evidence without any tools.
Do not repeat the action to improve the wording.

## Configuration

| Provider | Example model | Default key on the Visor host |
| --- | --- | --- |
| `google` | `gemini-decision-2` | `GEMINI_API_KEY` or `GOOGLE_API_KEY` |
| `fireworks` | `accounts/fireworks/models/drex` | `FIREWORKS_API_KEY` |
| `typesafe` | `jev-1.16.0` (experimental) | `TYPESAFE_API_KEY` |

- `decision.provider` and `decision.model` are required. Switch these together to use a different decision model. For text generation or tool calls, use an [AI step](./ai-configuration.md).
- `decision.api_key_env` names an environment variable holding the key. To use a compatible proxy, also set `decision.endpoint_env` to the name of a variable holding the full HTTPS endpoint. A custom endpoint requires an explicit key variable. Keep secrets out of YAML.
- `decision.timeout_ms` defaults to 10,000 milliseconds. An earlier workflow deadline takes precedence.
- `input` accepts text, a mapping or an array. Liquid bindings can reference earlier outputs, workflow inputs and PR fields. A single binding preserves objects and arrays. Missing variables fail the step. Visor does not evaluate template syntax inside bound values a second time.
- `questions` maps stable IDs to instructions and a type. A `boolean` asks a yes/no question. A `choice` selects one of at least two named options. Keep the instructions and option descriptions static. Put untrusted text in `input`.

## Use the result

Read the answers under `outputs.assess.answers`, replacing `assess` with your step ID.

| Path | Meaning |
| --- | --- |
| `claims_success.probability` | Probability of **yes** from 0 to 1. A confident **no** has a low value. |
| `assessment.value` | ID of the selected option. |
| `assessment.probabilities` | Probability for each option ID. |
| `<question>.confidence` | Optional confidence reported by the provider. |

The step also returns `provider`, `model`, optional `reported_model` and `usage` with `input_tokens`, `output_tokens` and optional `cached_input_tokens`. By default a timeout, transport failure or malformed response fails the step. An [advisory check](#observe-before-enforcing) can return a null result instead. Reserve `insufficient` for a valid assessment of incomplete evidence.

The `visor.decision` span records the provider, model, question count, outcome, duration and available token counts. Failures include a reason code. The span omits input text, questions, answers and error messages.

For cost estimates, group usage by provider, model and routing mode. Apply the
rates on your account to each billed unit. Check how the provider meters
decisions and cached inputs before using token rates. Compare the total for
each routed request, including any extra classification or sampled comparison.
A missing usage field is unknown. Reconcile estimates with provider invoices.

## Test with a provider

In `visor test`, supply a mock under the step ID, such as `mocks.assess`. A missing decision mock fails the test by default. To exercise the decision service while keeping other fixtures in place, set the provider key on the host and run the command below. It sends the synthetic examples to the provider and can incur charges.

```sh
visor test --config examples/decision-check.yaml --no-mocks-for decision
```
