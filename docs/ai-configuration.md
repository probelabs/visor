## 🤖 AI Configuration

Visor supports multiple AI providers. Configure one via environment variables.

For classification or a fixed choice, see [Decision checks](./decision-provider.md). You can switch the router independently of the model that writes the answer.

### Supported Providers

| Provider | Env Var | Example Models |
|----------|---------|----------------|
| Google Gemini | `GOOGLE_API_KEY` | `gemini-2.0-flash-exp`, `gemini-1.5-pro` |
| Anthropic Claude | `ANTHROPIC_API_KEY` | `claude-3-5-sonnet-latest`, `claude-3-opus-latest` |
| OpenAI GPT | `OPENAI_API_KEY` | `gpt-4o`, `gpt-4-turbo`, `gpt-4` |
| AWS Bedrock | AWS credentials (see below) | `anthropic.claude-sonnet-4-20250514-v1:0` (default) |

### GitHub Actions Setup
Add the provider key as a secret (Settings → Secrets → Actions), then expose it:

```yaml
steps:
  - uses: actions/checkout@v4
  - uses: probelabs/visor@v1
    env:
      GOOGLE_API_KEY: ${{ secrets.GOOGLE_API_KEY }}
      # or ANTHROPIC_API_KEY / OPENAI_API_KEY
      # For AWS Bedrock:
      # AWS_ACCESS_KEY_ID: ${{ secrets.AWS_ACCESS_KEY_ID }}
      # AWS_SECRET_ACCESS_KEY: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
      # AWS_REGION: us-east-1
```

### Local Development

```bash
# Google Gemini
export GOOGLE_API_KEY="your-api-key"
export MODEL_NAME="gemini-2.0-flash-exp"

# AWS Bedrock
export AWS_ACCESS_KEY_ID="your-access-key"
export AWS_SECRET_ACCESS_KEY="your-secret-key"
export AWS_REGION="us-east-1"
# Optional: Use specific model
export MODEL_NAME="anthropic.claude-sonnet-4-20250514-v1:0"
```

### AWS Bedrock Configuration

Bedrock supports multiple authentication methods:

1. **IAM Credentials** (recommended):
   ```bash
   export AWS_ACCESS_KEY_ID="your-access-key"
   export AWS_SECRET_ACCESS_KEY="your-secret-key"
   export AWS_REGION="us-east-1"
   ```

2. **Temporary Session Credentials**:
   ```bash
   export AWS_ACCESS_KEY_ID="your-access-key"
   export AWS_SECRET_ACCESS_KEY="your-secret-key"
   export AWS_SESSION_TOKEN="your-session-token"
   export AWS_REGION="us-east-1"
   ```

3. **API Key Authentication** (if configured):
   ```bash
   export AWS_BEDROCK_API_KEY="your-api-key"
   export AWS_BEDROCK_BASE_URL="https://your-custom-endpoint.com"  # Optional
   ```

To force Bedrock provider:
```bash
export FORCE_PROVIDER=bedrock
```

### YAML Configuration

#### Global Provider Settings

Configure a default AI provider in `.visor.yaml`:

```yaml
# Global configuration for all checks
ai_provider: bedrock  # or google, anthropic, openai
ai_model: anthropic.claude-sonnet-4-20250514-v1:0  # Optional, uses default if not specified

steps:
  security-review:
    type: ai
    prompt: "Analyze code for security vulnerabilities"
```

#### Per-Check Provider Configuration

Override the provider for specific checks:

```yaml
# Use different providers for different checks
steps:
  security-review:
    type: ai
    ai_provider: bedrock
    ai_model: anthropic.claude-sonnet-4-20250514-v1:0
    prompt: "Analyze code for security vulnerabilities using AWS Bedrock"

  performance-review:
    type: ai
    ai_provider: google
    ai_model: gemini-2.0-flash-exp
    prompt: "Analyze code for performance issues using Gemini"

  style-review:
    type: ai
    ai:
      provider: openai
      model: gpt-4-turbo
    prompt: "Review code style and best practices"

#### Prompt Controls (Probe promptType, customPrompt, and persona)

Visor exposes Probe’s prompt controls to adjust the agent’s behavior for a given step. Use underscore names only.

Accepted keys
- Under `ai:`
  - `prompt_type`: string — Probe persona/family, e.g., `engineer`, `code-review`, `architect`.
  - `system_prompt`: string — Baseline/system prompt prepended by the SDK (preferred).
  - `custom_prompt`: string — Alias for `system_prompt` (deprecated, use `system_prompt` instead).
- At the check level (aliases if you prefer not to nest):
  - `ai_prompt_type`: string
  - `ai_system_prompt`: string (preferred)
  - `ai_custom_prompt`: string (deprecated alias for `ai_system_prompt`)
  - `ai_persona`: string — optional hint we prepend as a first line: `Persona: <value>`.

Examples

```yaml
steps:
  engineer-review:
    type: ai
    ai:
      provider: anthropic
      model: claude-3-5-sonnet-latest
      prompt_type: engineer
      system_prompt: |
        You are a specialist in analyzing security vulnerabilities.
        Focus on injection, authn/z, crypto, and data exposure.
    schema: code-review
    prompt: |
      Review the following changes.

  quick-architect-check:
    type: ai
    ai_prompt_type: architect     # check-level alias
    ai_system_prompt: "Favor modular boundaries and low coupling."
    prompt: "Assess high-level design risks in the diff"
```

Notes
- If `prompt_type` is omitted and a `schema` is provided, Visor defaults to `code-review`.
- `ai_persona` is a lightweight hint added as a first line; prefer `prompt_type` when integrating with Probe personas.

#### Response length per generation

Use `ai.max_response_tokens` to give an AI step a positive integer output budget.
For example, a longer review can have room to explain its findings.

```yaml
steps:
  review:
    type: ai
    prompt: Review this change and explain the findings.
    ai:
      max_response_tokens: 65536
```

Each model call gets its own allowance, including the completion review.
A Liquid expression such as `"{{ inputs.review_tokens }}"` must resolve to a positive integer.
A step override takes priority over Probe's `MAX_RESPONSE_TOKENS` environment
variable. Omit the override to inherit the agent's existing budget.
When reusing a session, the override ends with the step. Provider limits
still apply, and reasoning tokens may count toward the budget.
This setting leaves tool result sizes, decision calls and iteration counts unchanged.

#### Tool Iteration Limits (ProbeAgent max_iterations)

Use `max_iterations` to control how many tool loops ProbeAgent can execute before it stops.

Accepted keys
- Under `ai:`
  - `max_iterations`: number — Maximum tool iterations for ProbeAgent.
- At the check level (alias)
  - `ai_max_iterations`: number

Example

```yaml
steps:
  explore-code:
    type: ai
    ai:
      provider: google
      model: gemini-2.5-pro
      max_iterations: 40
    prompt: "Investigate the issue and gather evidence from code."
```

#### Timeout Behavior and Negotiated Timeout

Control how AI agents handle timeouts, including observer-based negotiated extensions for long-running agents with sub-workflow tools.

Accepted keys (under `ai:`):
- `ai_timeout`: Probe-level soft timeout in milliseconds (separate from Visor's hard `timeout`)
- `timeout_behavior`: `'graceful'` (default) or `'negotiated'`
- `negotiated_timeout_budget`: Total extra time the observer can grant (ms)
- `negotiated_timeout_max_requests`: Max extension requests before hard stop
- `negotiated_timeout_max_per_request`: Max time per extension (ms)
- `graceful_stop_deadline`: Wind-down window for sub-agents after stop (ms)

```yaml
steps:
  long-running-agent:
    type: ai
    prompt: "Perform deep analysis using sub-workflow tools"
    ai:
      timeout: 300000                          # Visor hard kill (5 min)
      ai_timeout: 60000                        # Probe soft timeout (1 min)
      timeout_behavior: negotiated             # Use observer LLM
      negotiated_timeout_budget: 120000        # 2 min total extra time
      negotiated_timeout_max_requests: 3       # Max 3 extensions
      negotiated_timeout_max_per_request: 60000  # Max 1 min each
      graceful_stop_deadline: 5000             # 5s wind-down for sub-agents
```

**Important**: The observer works in minute granularity. Use values ≥ 60000ms (1 min) for budget fields.

See [Timeouts: Negotiated Timeout](./timeouts.md#negotiated-timeout) for full details on the observer flow and `graceful_stop` MCP tool.

#### AWS Bedrock Specific Configuration

Complete example for Bedrock with all options:

```yaml
version: "1.0"

# Global Bedrock settings
ai_provider: bedrock
ai_model: anthropic.claude-sonnet-4-20250514-v1:0

# Environment variables can be referenced
env:
  AWS_REGION: us-east-1
  # AWS credentials should be set as environment variables, not in config

steps:
  comprehensive-review:
    type: ai
    ai_provider: bedrock
    prompt: |
      Perform a comprehensive code review including:
      - Security vulnerabilities
      - Performance optimizations
      - Code quality and best practices
      - Architectural concerns
    schema: code-review  # Use structured output format

  custom-bedrock-model:
    type: ai
    ai:
      provider: bedrock
      model: anthropic.claude-3-opus-20240229  # Use a different Bedrock model
      timeout: 120000  # 2 minute timeout for complex analysis
    prompt: "Perform deep architectural analysis"

output:
  pr_comment:
    format: markdown
    group_by: check
    collapse: true
```

### Advanced AI Configuration

#### Transport Context Controls (GitHub, Slack, etc.)

By default, Visor automatically adds transport‑specific context to AI prompts:

- **GitHub**: PR / issue metadata + diffs (as XML `<context>...</context>`).
- **Slack**: Slack conversation context (as XML `<slack_context>...</slack_context>`).

You can control this per step with three flags under `ai:`:

```yaml
steps:
  slack-chat:
    type: ai
    prompt: "Chat with the user"
    ai:
      # Turn off ALL automatic transport context (GitHub + Slack)
      skip_transport_context: true

  github-only:
    type: ai
    prompt: "Review PR using GitHub context only"
    ai:
      skip_slack_context: true        # never add Slack context
      # keep code context on (default)

  slack-only:
    type: ai
    prompt: "Answer based on this Slack thread"
    ai:
      skip_code_context: true         # no PR/issue XML
      # keep Slack context on (default)
```

Semantics:

- `skip_code_context: true`
  - Skip GitHub PR/issue XML context (diffs, metadata).
- `skip_slack_context: true`
  - Skip Slack `<slack_context>` XML.
- `skip_transport_context: true`
  - High‑level switch:
    - Behaves like setting both `skip_code_context` and `skip_slack_context` to `true`,
      **unless** those are explicitly overridden on the same step.

Even when transport XML is disabled, the **structured conversation object** is still available
in Liquid templates:

```liquid
{% if conversation %}
  Transport: {{ conversation.transport }}  {# 'slack', 'github', ... #}
  Thread: {{ conversation.thread.id }}
  {% for m in conversation.messages %}
    {{ m.user }} ({{ m.role }}): {{ m.text }}
  {% endfor %}
{% endif %}
```

- For Slack:
  - `conversation.transport == 'slack'`
  - Also available via `slack.conversation`.
- For GitHub (PR/issue + comments):
  - `conversation.transport == 'github'`
  - Exposed via a normalized GitHub conversation builder.

Use these flags when you want full manual control over context, or to keep prompts lean in
chat‑style flows.

#### File Editing (`allowEdit`)

Enable Edit and Create tools to allow AI agents to modify files directly. This feature is disabled by default for security and requires explicit opt-in.

```yaml
steps:
  auto-fix-security:
    type: ai
    prompt: "Fix the security vulnerabilities found in the code"
    ai:
      provider: anthropic
      model: claude-3-opus-latest
      allowEdit: true  # Enable Edit and Create tools

  read-only-review:
    type: ai
    prompt: "Review code for security issues"
    ai:
      provider: google
      allowEdit: false  # Disable editing (default)
```

**When to enable editing:**
- Automated fix workflows where the AI should apply changes
- Code refactoring tasks
- Auto-formatting or style correction
- When working in a sandboxed or test environment

**When to disable editing:**
- Review-only workflows (default behavior)
- Production environments without proper safeguards
- When you want to review suggested changes before applying them

**Security Note:** Edit tools respect existing `allowedFolders` configuration and perform exact string matching to prevent unintended modifications. Always review changes before merging.

#### Tool Filtering (`allowedTools`, `disableTools`)

Control which tools the AI agent can access during execution. This feature supports three filtering modes for fine-grained control over agent capabilities.

**Filtering Modes:**

1. **Allow All Tools (default)**: No filtering applied, agent has access to all available tools
2. **Whitelist Mode**: Specify exact tools the agent can use (e.g., `['Read', 'Grep']`)
3. **Exclusion Mode**: Block specific tools using `!` prefix (e.g., `['!Edit', '!Write']`)
4. **Raw AI Mode**: Disable all tools for pure conversational interactions

```yaml
steps:
  # Whitelist specific tools only
  restricted-analysis:
    type: ai
    prompt: "Analyze the codebase structure"
    ai:
      provider: anthropic
      allowedTools: ['Read', 'Grep', 'Glob']  # Only these tools allowed

  # Exclude specific tools
  safe-review:
    type: ai
    prompt: "Review code without making changes"
    ai:
      provider: google
      allowedTools: ['!Edit', '!Write', '!Delete']  # Block modification tools

  # Raw AI mode - no tools
  conversational:
    type: ai
    prompt: "Explain the architecture"
    ai:
      provider: openai
      disableTools: true  # Pure conversation, no tool access

  # Alternative raw AI mode
  conversational-alt:
    type: ai
    prompt: "Explain the architecture"
    ai:
      provider: anthropic
      allowedTools: []  # Empty array also disables all tools
```

**MCP Tool Filtering:**

Filter external Model Context Protocol tools using the `mcp__` prefix pattern:

```yaml
steps:
  mcp-filtered:
    type: ai
    prompt: "Search the codebase"
    ai:
      provider: anthropic
      allowedTools: ['mcp__code-search__*']  # Allow all code-search MCP tools
      mcpServers:
        code-search:
          command: "npx"
          args: ["-y", "@modelcontextprotocol/server-code-search"]
```

**When to use tool filtering:**
- Restrict agent capabilities for security-sensitive tasks
- Prevent unintended file modifications
- Create specialized agents with limited toolsets
- Testing and debugging specific tool interactions
- Compliance requirements that limit agent autonomy

**Security Note:** Tool filtering is enforced at runtime through system message filtering. Always combine with other security measures like `allowedFolders` for defense in depth.

#### Task Delegation (`enableDelegate`)

Enable the delegate tool to allow AI agents to break down complex tasks and distribute them to specialized subagents for parallel processing. This feature is available when using Probe as the AI provider (Google Gemini, Anthropic Claude, OpenAI GPT, AWS Bedrock).

```yaml
steps:
  comprehensive-security-audit:
    type: ai
    prompt: |
      Perform a comprehensive security audit including:
      - SQL injection vulnerabilities
      - XSS attack vectors
      - Authentication bypass risks
      - Authorization flaws
      - Cryptographic weaknesses
    ai:
      provider: anthropic
      model: claude-3-opus-latest
      enableDelegate: true  # Enable task delegation to subagents

  focused-sql-injection-check:
    type: ai
    prompt: "Check for SQL injection vulnerabilities"
    ai:
      provider: google
      enableDelegate: false  # Disable delegation for focused check
```

**When to enable delegation:**
- Complex multi-step analysis requiring different expertise areas (e.g., security + performance + architecture)
- Large codebases where parallel processing speeds up review
- Comprehensive audits that benefit from specialized subagents

**When to disable delegation:**
- Simple, focused checks (e.g., "check for SQL injection")
- Time-sensitive reviews where speed is critical
- Resource-constrained environments
- Default behavior (delegation is disabled by default)

**Note:** Task delegation increases execution time and token usage, but can provide more thorough analysis for complex tasks.

#### Bash Command Execution (`allowBash` / `bashConfig`)

Enable secure bash command execution for AI agents to run read-only commands and analyze system state. This feature is disabled by default for security and requires explicit opt-in.

**Simple Configuration:**

Use `allowBash: true` for basic bash command execution with default safe commands:

```yaml
steps:
  # Simple: Enable bash with default safe commands
  git-status-analysis:
    type: ai
    prompt: "Analyze the project structure and git status"
    ai:
      provider: anthropic
      model: claude-3-opus-latest
      allowBash: true  # Simple one-line enable
```

**Advanced Configuration:**

Use `bashConfig` for fine-grained control over bash command execution:

```yaml
steps:
  # Advanced: Custom allow/deny lists
  custom-bash-config:
    type: ai
    prompt: "Run custom analysis commands"
    ai:
      provider: google
      allowBash: true  # Enable bash execution
      bashConfig:
        allow: ['npm test', 'npm run lint']  # Additional allowed commands
        deny: ['npm install']  # Additional blocked commands
        timeout: 30000  # 30 second timeout per command
        workingDirectory: './src'  # Default working directory

  # Advanced: Disable default filters (expert mode)
  advanced-bash:
    type: ai
    prompt: "Run advanced system commands"
    ai:
      provider: anthropic
      allowBash: true
      bashConfig:
        disableDefaultAllow: true  # Disable default safe command list
        disableDefaultDeny: false  # Keep default dangerous command blocklist
        allow: ['specific-command-1', 'specific-command-2']
```

**Configuration Options:**

- **`allowBash`** (boolean): Simple toggle to enable bash command execution. Default: `false`
- **`allow`** (string[]): Additional permitted command patterns (e.g., `['ls', 'git status']`)
- **`deny`** (string[]): Additional blocked command patterns (e.g., `['rm -rf', 'sudo']`)
- **`disableDefaultAllow`** (boolean): Disable default safe command list (~235 commands). Default: `false`
- **`disableDefaultDeny`** (boolean): Disable default dangerous command blocklist (~191 patterns). Default: `false`
- **`timeout`** (number): Execution timeout in milliseconds. Default: varies by ProbeAgent
- **`workingDirectory`** (string): Base directory for command execution

**Default Security:**

ProbeAgent includes comprehensive security by default:
- **Safe Commands** (~235): Read-only operations like `ls`, `cat`, `git status`, `npm list`, `grep`
- **Blocked Commands** (~191): Dangerous operations like `rm -rf`, `sudo`, `npm install`, `curl`, system modifications

**When to enable bash commands:**
- System state analysis (git status, file listings, environment info)
- Running read-only diagnostic commands
- Executing test suites or linters
- Analyzing build outputs or logs

**When to keep bash disabled (default):**
- Security-sensitive environments
- Untrusted AI prompts or inputs
- Code review without system access needs
- Compliance requirements that prohibit command execution

**Security Best Practices:**
1. Always use the default allow/deny lists unless you have specific requirements
2. Set reasonable timeouts to prevent long-running commands
3. Use `workingDirectory` to restrict command execution scope
4. Audit command patterns in your allow list regularly
5. Test configuration in a safe environment first
6. Review AI-generated commands before enabling in production

**Example: Git Status Analysis**

```yaml
steps:
  git-status-review:
    type: ai
    prompt: |
      Analyze the current git status and provide insights:
      - Check for uncommitted changes
      - Review branch state
      - Identify any potential issues
    ai:
      provider: anthropic
      allowBash: true  # Simple enable
      bashConfig:
        allow: ['git log --oneline']  # Add custom git command
        workingDirectory: '.'
```

**Security Note:** Bash command execution respects existing security boundaries and permissions. Commands run with the same privileges as the Visor process. Always review and test bash configurations before deploying to production environments.

#### Dynamic Bash Configuration (`ai_bash_config_js`)

Use `ai_bash_config_js` to dynamically compute bash command permissions at runtime based on dependency outputs. This mirrors the `ai_mcp_servers_js` pattern and is useful for skill-based systems where different active skills need different bash command access.

```yaml
checks:
  build-config:
    type: script
    content: |
      // Collect allowed commands from active skills
      return {
        bash_config: {
          allow: ['git:log:*', 'git:diff:*'],
          deny: ['git:push:--force']
        }
      };

  generate-response:
    type: ai
    depends_on: [build-config]
    prompt: "Help the user with their request"
    ai:
      allowBash: true
      bashConfig:
        allow: ['gh:*']  # Static baseline
    ai_bash_config_js: |
      return outputs['build-config']?.bash_config ?? {};
```

The expression has access to the same context as other `_js` fields: `outputs`, `inputs`, `pr`, `files`, `env`, `memory`. It must return an object with optional `allow` and `deny` string arrays.

**Merge behavior:** Dynamic arrays are appended to static `bashConfig` arrays. This means:
- Static `bashConfig` sets the baseline permissions
- `ai_bash_config_js` extends with additional patterns from active skills
- The AI agent's internal precedence (deny > allow) handles conflicts

If `ai_bash_config_js` returns allow or deny patterns, `allowBash` is automatically set to `true`.

#### Retry Configuration (`retry`)

Configure automatic retries for AI provider calls when transient errors occur:

```yaml
steps:
  resilient-review:
    type: ai
    prompt: "Analyze code for security vulnerabilities"
    ai:
      provider: anthropic
      retry:
        maxRetries: 3           # Maximum retry attempts (0-50)
        initialDelay: 1000      # Initial delay in ms (0-60000)
        maxDelay: 30000         # Maximum delay cap in ms (0-300000)
        backoffFactor: 2        # Exponential backoff multiplier (1-10)
        retryableErrors:        # Custom error patterns to retry on
          - "rate limit"
          - "timeout"
```

**Configuration Options:**

- **`maxRetries`** (number): Maximum retry attempts. Default varies by provider.
- **`initialDelay`** (number): Initial delay between retries in milliseconds.
- **`maxDelay`** (number): Maximum delay cap to prevent excessive waits.
- **`backoffFactor`** (number): Multiplier for exponential backoff between retries.
- **`retryableErrors`** (string[]): Custom error message patterns that should trigger retries.

#### Fallback Configuration (`fallback`)

Configure fallback providers when the primary AI provider fails:

```yaml
steps:
  fault-tolerant-review:
    type: ai
    prompt: "Review code for quality issues"
    ai:
      provider: anthropic
      model: claude-3-5-sonnet-latest
      fallback:
        strategy: custom        # 'same-model', 'same-provider', 'any', or 'custom'
        maxTotalAttempts: 5     # Maximum attempts across all providers
        auto: true              # Auto-detect fallbacks from available env vars
        providers:              # Custom fallback chain
          - provider: openai
            model: gpt-4o
          - provider: google
            model: gemini-2.0-flash-exp
```

**Configuration Options:**

- **`strategy`** (string): Fallback strategy:
  - `same-model`: Retry with the same model
  - `same-provider`: Try different models from the same provider
  - `any`: Try any available provider
  - `custom`: Use the specified providers list
- **`providers`** (array): Array of fallback provider configurations
- **`maxTotalAttempts`** (number): Maximum total attempts across all providers
- **`auto`** (boolean): Automatically detect and use fallback providers from environment variables

#### Completion Prompt (`completion_prompt`)

Probe runs this check in the same conversation before returning the answer.
Both `ai.model` and `ai.completion_prompt` support Liquid templates using
workflow inputs, dependency outputs and environment variables. An empty
rendered prompt disables the check for that call. See [skill and child workflow
settings](assistant-workflows.md#choosing-a-model-and-checking-a-skills-work)
for an example. Use trusted configuration for these settings.

Example of a review after the primary task:

```yaml
steps:
  validated-review:
    type: ai
    prompt: "Analyze the codebase for security issues"
    ai:
      provider: anthropic
      completion_prompt: |
        Review your analysis above. Verify that:
        1. All findings have specific file and line references
        2. Severity levels are appropriate
        3. Recommendations are actionable
        If any issues are found, revise your response.
```

**When to use completion prompts:**
- Validate AI output meets quality standards
- Self-review for accuracy and completeness
- Ensure proper formatting of responses

#### Per-request models

Declare [request hints](request-hints.md) in the root configuration to let users
choose between configured models. Use Liquid in `ai.model` for a standalone
step or set `response_model` in the assistant workflow's arguments.
See the [offline example](../examples/request-hints.yaml).

#### Completion decisions (`completion_check`)

Use a decision to evaluate a draft before the existing `completion_prompt`
review. Start in `shadow` mode and compare the verdict with edits made by the
reviewer. The [assistant example](../examples/completion-check.yaml) runs
offline with `visor test --config examples/completion-check.yaml`.

| Mode | What happens to the draft |
| --- | --- |
| Omitted or `always` | Run the existing review. No decision request is made. |
| `shadow` | Run the review as usual. Score the draft independently, without waiting for the decision before delivery. |
| `conditional` | Skip the review only if every criterion clearly passes. Uncertainty, missing context, timeouts and errors keep the review. |

Use [a decision step before generation](decision-provider.md#gate-an-ai-step) to skip an entire AI step. Use [this complete example](../examples/decision-gated-ai.yaml) to see both checks together. The assistant workflow takes `args.completion_check`, binds its own question and lets intents and skills [add review criteria](../examples/completion-check.yaml). A standard AI step uses `ai.completion_check`.

For a standard AI check, bind the current user request explicitly. Optional
evidence should contain only facts approved for the decision provider.

```yaml
ai:
  completion_prompt: Compare the update with the build receipt and correct any discrepancies.
  completion_check:
    mode: shadow
    request: "{{ inputs.question }}"
    evidence: "{{ outputs.receipt.state }}"
    decision:
      provider: google
      model: gemini-decision-2
      timeout_ms: 3000
    questions:
      status: Does the draft describe the build status accurately?
```

Only `request` and `evidence` support Liquid in this block. The decision
provider sees the draft, those fields and the questions. Visor never defaults
to sending the expanded prompt or tool history. A missing or blank request
keeps the review. An empty completion prompt disables both checks.

Configure at least one baseline question for `shadow` or `conditional`. Use
stable IDs starting with a letter and containing up to 64 letters, digits,
underscores, periods or hyphens. The merged policy allows 32 questions, each
up to 1,024 UTF-8 bytes. Keep evidence within 8,192 bytes and the combined
request, draft and evidence within 32,768 bytes. See the
[decision provider settings](decision-provider.md#configuration) for
`endpoint_env` and `api_key_env`. Use host environment variable names only.

#### Reading a completion outcome

`uncertain` means the checker cannot confidently settle a question. For example, a draft says a build passed, but the request gives no result. The model can select `uncertain` because it lacks evidence. Probe also records `uncertain` when the selected answer has a probability below 0.90 or the provider reports confidence below 0.90. This applies to both pass and fail. The threshold is fixed and independent of the router's `skill_threshold` and the workflow's `if` condition.

| Scored criteria | Overall `outcome` | What `conditional` does |
| --- | --- | --- |
| All pass at or above the threshold | `pass` | Skip the completion prompt |
| At least one confident fail, even with another uncertain score | `fail` | Run the review |
| A pass at 0.88 and no confident failure | `uncertain` | Run the review |
| The model explicitly reports missing context and no criterion confidently fails | `uncertain` | Run the review |

An incomplete generation, blank draft or missing request can produce `uncertain` without any scores. The SDK reports oversized input, sensitive patterns and provider errors separately as `oversize`, `sensitive` and `error`. None of these outcomes can skip the review. In `conditional` mode Probe highlights failed or uncertain criteria in the review prompt when scores exist. In `shadow` mode the result cannot change the review prompt or the answer.

Count `visor.completion` once per reported assessment. Group by `intent`, `mode`, `outcome` and `review` to compare the classifier with actual reviewer behavior. A `changed` result records a text difference, including possible whitespace edits. Inspect representative changes before switching from shadow to conditional. Use `visor.completion.criterion` only for per-question breakdowns.

The `visor.completion` span records the decision and review outcomes,
durations and available token counts. Each assessed question produces a
`visor.completion.criterion` span with its ID, outcome and probability.
These spans omit prompts, drafts, question text and evidence. A shadow
result can arrive after delivery. A verdict never grants tool permissions
or authorizes a write.

### Fallback Behavior

If no key is configured, Visor falls back to fast, heuristic checks (simple patterns, basic style/perf). For best results, set a provider.

### MCP (Tools) Support
See [mcp.md](./mcp.md) for adding MCP servers (Probe, Jira, Filesystem, etc.).

### Dynamic JavaScript Expressions (`_js` fields)

Several configuration fields support dynamic JavaScript expressions that are evaluated at runtime. These are useful in multi-step workflows where earlier steps produce configuration that later steps consume.

All `_js` expression fields share the same execution context:
- **`outputs`** — results from dependency steps (via `depends_on`)
- **`inputs`** — workflow inputs
- **`pr`** — PR metadata (`number`, `title`, `author`, `branch`, `base`)
- **`files`** — changed files (`filename`, `status`, `additions`, `deletions`)
- **`env`** — safe subset of environment variables (secrets are excluded)
- **`memory`** — memory accessor (if configured)

Expressions are wrapped in a function body — use `return` to return the result. The `log()` function is available for debugging.

#### `ai_mcp_servers_js`

Dynamically compute which MCP servers to connect to. Must return an object mapping server names to server configurations.

```yaml
checks:
  build-config:
    type: script
    content: |
      return {
        mcp_servers: {
          jira: { command: 'uvx', args: ['mcp-atlassian'] },
          github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] }
        }
      };

  assistant:
    type: ai
    depends_on: [build-config]
    prompt: "Help the user"
    ai_mcp_servers_js: |
      return outputs['build-config']?.mcp_servers ?? {};
```

Each server config can be:
- **Stdio MCP server**: `{ command, args, env }`
- **SSE/HTTP MCP server**: `{ url, transport }`
- **Workflow tool**: `{ workflow, inputs }`
- **Built-in tool**: `{ tool: 'schedule' }`
- **UTCP tools**: `{ type: 'utcp', manual: '...', variables: {...} }` — discovers and exposes all tools from a UTCP manual

Dynamic servers are merged with any static `ai_mcp_servers` configuration.

#### `ai_custom_tools_js`

Dynamically compute which custom tools to expose. Must return an array of tool names (strings) or workflow tool references.

```yaml
checks:
  route:
    type: script
    content: |
      return { intent: 'engineer' };

  assistant:
    type: ai
    depends_on: [route]
    prompt: "Help the user"
    ai_custom_tools_js: |
      const tools = [];
      if (outputs['route'].intent === 'engineer') {
        tools.push({ workflow: 'engineer', args: { projects: ['my-repo'] } });
      }
      return tools;
```

Dynamic tools are merged with any static `ai_custom_tools` configuration (duplicates by name are skipped).

#### `ai_bash_config_js`

Dynamically compute bash command permissions. Must return an object with optional `allow` and `deny` string arrays.

```yaml
checks:
  build-config:
    type: script
    content: |
      return {
        bash_config: {
          allow: ['git:log:*', 'npm:test'],
          deny: ['git:push:--force']
        }
      };

  assistant:
    type: ai
    depends_on: [build-config]
    prompt: "Help the user"
    ai:
      allowBash: true
      bashConfig:
        allow: ['gh:*']  # Static baseline
    ai_bash_config_js: |
      return outputs['build-config']?.bash_config ?? {};
```

Dynamic arrays are appended to static `bashConfig`. If dynamic config provides any allow/deny patterns, `allowBash` is automatically enabled.

### Bounded recovery for assistant responses

Set the optional `response_recovery` input on a trusted `assistant` workflow or under
`ai` on a check with a JSON `text` field. This is off by default.

```yaml
response_recovery:
  required_sections: ["Status:", "Summary:"]
  read_only_tools: [catalog_lookup]
```

For ordinary chat, use `response_recovery: { mode: text }` instead of specifying
headings. An answer must contain nonempty text. The same exact-name allowlist
applies in this mode. A missing tool name alone never authorizes a write.
The correction uses completed tool results. It cannot restart a task, rerun a
partially dispatched batch or grant access to a tool outside this turn. If the
first request has no tool name and no tool started, the correction must complete
one allowlisted read before the answer can be accepted. With read recovery enabled
on AI SDK v3 models, Probe waits for a clean stream end before dispatching a
batch. A missing name during the final flush discards the entire pending batch.

Probe can request one correction from the last completed tool results.
If a correction with read access also lacks a tool name and no new tool ran,
Probe makes one final request with tools disabled, using the original results.
This requires existing evidence. The same output validation still applies. An incomplete
answer or a tool request when tools were disabled gets a text-only correction.
Only a missing function name can allow a new read. Omit `read_only_tools` to
disable reads as well. Only list trusted, side-effect-free tools by exact name.
Never pass this configuration from messages or model output. Section checks
verify format. Validate the evidence separately before acting on the result.
