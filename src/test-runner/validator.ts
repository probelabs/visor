import Ajv, { ErrorObject } from 'ajv';
import addFormats from 'ajv-formats';

// Lightweight JSON Schema for the tests DSL. The goal is helpful errors,
// not full semantic validation.
const schema: any = {
  $id: 'https://visor/probe/tests-dsl.schema.json',
  type: 'object',
  // Allow co-locating a full Visor config in the same YAML by tolerating
  // extra top-level keys like 'steps'/'checks'/'slack'/'frontends'. We still validate only the
  // 'tests' block structure here.
  additionalProperties: false,
  properties: {
    version: { type: 'string' },
    extends: {
      oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    },
    include: {
      oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    },
    imports: {
      oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    },
    // Optional: co-located config (ignored by tests DSL validator)
    steps: { type: 'object' },
    checks: { type: 'object' },
    tools: { type: 'object' },
    output: { type: 'object' },
    hooks: { type: 'object' },
    hints: { type: 'array', items: { type: 'string' } },
    slack: { type: 'object' },
    frontends: { type: 'array' },
    workspace: { type: 'object' },
    scheduler: { type: 'object' },
    agent_protocol: { type: 'object' },
    sandboxes: { type: 'object' },
    sandbox: { type: 'string' },
    // Workflow definition fields (for workflow files with co-located tests)
    id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    inputs: { type: 'array' },
    outputs: { type: 'array' },
    ai_mcp_servers: { type: 'object' },
    ai_provider: { type: 'string' },
    ai_model: { type: 'string' },
    tests: {
      type: 'object',
      additionalProperties: false,
      required: ['cases'],
      properties: {
        defaults: {
          type: 'object',
          additionalProperties: false,
          properties: {
            strict: { type: 'boolean' },
            ai_provider: { type: 'string' },
            fail_on_unexpected_calls: { type: 'boolean' },
            ai_include_code_context: { type: 'boolean' },
            // Enable specific frontends during tests, e.g., ['github']
            frontends: {
              type: 'array',
              items: {
                oneOf: [
                  { type: 'string' },
                  {
                    type: 'object',
                    additionalProperties: true,
                    properties: { name: { type: 'string' } },
                    required: ['name'],
                  },
                ],
              },
            },
            tags: {
              oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
            },
            exclude_tags: {
              oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
            },
            github_recorder: {
              type: 'object',
              additionalProperties: false,
              properties: {
                error_code: { type: 'number' },
                timeout_ms: { type: 'number' },
              },
            },
            macros: {
              type: 'object',
              additionalProperties: { $ref: '#/$defs/expectBlock' },
            },
            llm_judge: {
              type: 'object',
              additionalProperties: false,
              properties: {
                model: { type: 'string' },
                provider: { type: 'string' },
                apiKey: { type: 'string' },
                baseURL: { type: 'string' },
              },
            },
            max_parallel: { type: 'number' },
          },
        },
        hooks: { $ref: '#/$defs/suiteHooks' },
        fixtures: { type: 'array' },
        cases: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/testCase' },
        },
      },
    },
  },
  required: ['tests'],
  $defs: {
    hookDef: {
      type: 'object',
      additionalProperties: false,
      properties: {
        exec: { type: 'string' },
        timeout: { type: 'number' },
      },
      required: ['exec'],
    },
    suiteHooks: {
      type: 'object',
      additionalProperties: false,
      properties: {
        before_all: { $ref: '#/$defs/hookDef' },
        after_all: { $ref: '#/$defs/hookDef' },
        before_each: { $ref: '#/$defs/hookDef' },
        after_each: { $ref: '#/$defs/hookDef' },
      },
    },
    caseHooks: {
      type: 'object',
      additionalProperties: false,
      properties: {
        before: { $ref: '#/$defs/hookDef' },
        after: { $ref: '#/$defs/hookDef' },
      },
    },
    fixtureRef: {
      oneOf: [
        { type: 'string' },
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            builtin: { type: 'string' },
            overrides: { type: 'object' },
          },
          required: ['builtin'],
        },
      ],
    },
    testCase: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        skip: { type: 'boolean' },
        requires: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
        },
        strict: { type: 'boolean' },
        ai_include_code_context: { type: 'boolean' },
        tags: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
        },
        exclude_tags: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
        },
        github_recorder: {
          type: 'object',
          additionalProperties: false,
          properties: {
            error_code: { type: 'number' },
            timeout_ms: { type: 'number' },
          },
        },
        event: {
          type: 'string',
          enum: [
            'manual',
            'pr_opened',
            'pr_updated',
            'pr_closed',
            'issue_opened',
            'issue_comment',
            'slack_message',
          ],
        },
        fixture: { $ref: '#/$defs/fixtureRef' },
        // Inline Slack message payload for slack_message events
        slack_message: {
          type: 'object',
          additionalProperties: true,
          properties: {
            channel: { type: 'string' },
            user: { type: 'string' },
            text: { type: 'string' },
            ts: { type: 'string' },
            thread_ts: { type: 'string' },
            is_bot: { type: 'boolean' },
          },
        },
        env: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
        mocks: {
          type: 'object',
          additionalProperties: {
            oneOf: [{ type: 'string' }, { type: 'array' }, { type: 'object' }],
          },
        },
        // Workflow testing: input values to pass to the workflow
        workflow_input: { type: 'object' },
        hooks: { $ref: '#/$defs/caseHooks' },
        expect: { $ref: '#/$defs/expectBlock' },
        slack_scenario: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['expect'],
            oneOf: ['mention', 'click', 'reply', 'submit', 'restart'].map(key => ({
              required: [key],
            })),
            properties: {
              mention: { type: 'string', minLength: 1 },
              click: { type: 'string', minLength: 1 },
              reply: { type: 'string', minLength: 1 },
              restart: { const: true },
              submit: {
                type: 'object',
                additionalProperties: {
                  oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                },
              },
              expect: {
                type: 'object',
                minProperties: 1,
                additionalProperties: false,
                properties: {
                  state: { type: 'string' },
                  text: { type: 'string', minLength: 1 },
                  result: { type: 'string', minLength: 1 },
                  ...Object.fromEntries(
                    ['buttons', 'fields', 'added', 'removed'].map(k => [
                      k,
                      {
                        type: 'array',
                        items: { type: 'string' },
                        minItems: k === 'buttons' ? 1 : 0,
                      },
                    ])
                  ),
                },
              },
            },
          },
        },
        // Flow cases
        flow: {
          type: 'array',
          items: { $ref: '#/$defs/flowStage' },
        },
        // Conversation sugar — auto-expanded to flow
        conversation: {
          oneOf: [
            { type: 'array', items: { $ref: '#/$defs/conversationTurn' } },
            {
              type: 'object',
              properties: {
                transport: { type: 'string' },
                thread_id: { type: 'string' },
                fixture: { type: 'string' },
                routing: { type: 'object' },
                turns: { type: 'array', items: { $ref: '#/$defs/conversationTurn' } },
              },
            },
          ],
        },
      },
      required: ['name'],
      anyOf: [
        { required: ['slack_scenario'] },
        { required: ['event'] },
        { required: ['flow'] },
        { required: ['conversation'] },
      ],
    },
    flowStage: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        tags: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
        },
        exclude_tags: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
        },
        github_recorder: {
          type: 'object',
          additionalProperties: false,
          properties: {
            error_code: { type: 'number' },
            timeout_ms: { type: 'number' },
          },
        },
        event: {
          type: 'string',
          enum: [
            'manual',
            'pr_opened',
            'pr_updated',
            'pr_closed',
            'issue_opened',
            'issue_comment',
            'slack_message',
          ],
        },
        fixture: { $ref: '#/$defs/fixtureRef' },
        // Inline Slack message payload for slack_message events
        slack_message: {
          type: 'object',
          additionalProperties: true,
          properties: {
            channel: { type: 'string' },
            user: { type: 'string' },
            text: { type: 'string' },
            ts: { type: 'string' },
            thread_ts: { type: 'string' },
            is_bot: { type: 'boolean' },
          },
        },
        env: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
        routing: {
          type: 'object',
          additionalProperties: false,
          properties: {
            max_loops: { type: 'number' },
          },
        },
        mocks: {
          type: 'object',
          additionalProperties: {
            oneOf: [{ type: 'string' }, { type: 'array' }, { type: 'object' }],
          },
        },
        execution_context: {
          type: 'object',
          description:
            'Execution context to inject (e.g., conversation for CLI --message simulation)',
          additionalProperties: true,
        },
        expect: { $ref: '#/$defs/expectBlock' },
      },
      required: ['event'],
    },
    conversationTurn: {
      type: 'object',
      additionalProperties: false,
      properties: {
        role: { type: 'string', enum: ['user', 'assistant'] },
        text: { type: 'string' },
        user: { type: 'string' },
        background: { type: 'boolean' },
        delay_ms: { type: 'number' },
        mocks: {
          type: 'object',
          additionalProperties: {
            oneOf: [{ type: 'string' }, { type: 'array' }, { type: 'object' }],
          },
        },
        expect: { $ref: '#/$defs/expectBlock' },
      },
      required: ['role', 'text'],
    },
    countExpectation: {
      type: 'object',
      additionalProperties: false,
      properties: {
        exactly: { type: 'number' },
        at_least: { type: 'number' },
        at_most: { type: 'number' },
      },
      // Mutual exclusion is enforced at runtime; schema ensures they are numeric if present.
    },
    callsExpectation: {
      type: 'object',
      additionalProperties: false,
      properties: {
        step: { type: 'string', minLength: 1 },
        logical_step: { type: 'string', minLength: 1 },
        provider: { type: 'string' },
        op: { type: 'string' },
        args: { type: 'object' },
        exactly: { type: 'number' },
        at_least: { type: 'number' },
        at_most: { type: 'number' },
      },
      // A step-count call must select either the exact execution key or the
      // logical id of generated rows. Provider calls intentionally have no
      // step selector and remain valid for backwards compatibility.
      anyOf: [
        {
          required: ['provider'],
          not: { anyOf: [{ required: ['step'] }, { required: ['logical_step'] }] },
        },
        {
          required: ['step'],
          not: { required: ['logical_step'] },
        },
        {
          required: ['logical_step'],
          not: { required: ['step'] },
        },
      ],
    },
    promptsExpectation: {
      type: 'object',
      additionalProperties: false,
      properties: {
        step: { type: 'string' },
        index: {
          oneOf: [{ type: 'number' }, { enum: ['first', 'last'] }],
        },
        contains: {
          type: 'array',
          items: { type: 'string' },
        },
        not_contains: {
          type: 'array',
          items: { type: 'string' },
        },
        matches: { type: 'string' },
        where: {
          type: 'object',
          additionalProperties: false,
          properties: {
            contains: { type: 'array', items: { type: 'string' } },
            not_contains: { type: 'array', items: { type: 'string' } },
            matches: { type: 'string' },
          },
        },
      },
      required: ['step'],
    },
    outputsExpectation: {
      type: 'object',
      additionalProperties: false,
      properties: {
        step: { type: 'string' },
        index: {
          oneOf: [{ type: 'number' }, { enum: ['first', 'last'] }],
        },
        turn: {},
        path: { type: 'string' },
        equals: {},
        equalsDeep: {},
        matches: { type: 'string' },
        gt: { type: 'number' },
        gte: { type: 'number' },
        lt: { type: 'number' },
        lte: { type: 'number' },
        where: {
          type: 'object',
          additionalProperties: false,
          properties: {
            path: { type: 'string' },
            equals: {},
            matches: { type: 'string' },
          },
          required: ['path'],
        },
        contains_unordered: { type: 'array' },
      },
      required: ['step', 'path'],
    },
    // Workflow output expectation: like outputsExpectation but without step (tests workflow-level outputs)
    workflowOutputExpectation: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string' },
        equals: {},
        equalsDeep: {},
        matches: { type: 'string' },
        gt: { type: 'number' },
        gte: { type: 'number' },
        lt: { type: 'number' },
        lte: { type: 'number' },
        contains: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
        },
        not_contains: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
        },
        where: {
          type: 'object',
          additionalProperties: false,
          properties: {
            path: { type: 'string' },
            equals: {},
            matches: { type: 'string' },
          },
          required: ['path'],
        },
        contains_unordered: { type: 'array' },
      },
      required: ['path'],
    },
    expectBlock: {
      type: 'object',
      additionalProperties: false,
      properties: {
        use: { type: 'array', items: { type: 'string' } },
        calls: { type: 'array', items: { $ref: '#/$defs/callsExpectation' } },
        prompts: { type: 'array', items: { $ref: '#/$defs/promptsExpectation' } },
        outputs: { type: 'array', items: { $ref: '#/$defs/outputsExpectation' } },
        // Workflow testing: assert on workflow-level outputs (defined in workflow's outputs: section)
        workflow_output: { type: 'array', items: { $ref: '#/$defs/workflowOutputExpectation' } },
        no_calls: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              step: { type: 'string' },
              provider: { type: 'string' },
              op: { type: 'string' },
            },
          },
        },
        fail: {
          type: 'object',
          additionalProperties: false,
          properties: { message_contains: { type: 'string' } },
        },
        strict_violation: {
          type: 'object',
          additionalProperties: false,
          properties: { for_step: { type: 'string' }, message_contains: { type: 'string' } },
        },
        llm_judge: {
          type: 'array',
          items: {
            type: 'object',
            required: ['prompt'],
            properties: {
              step: { type: 'string' },
              path: { type: 'string' },
              index: {},
              turn: {},
              workflow_output: { type: 'boolean' },
              prompt: { type: 'string' },
              model: { type: 'string' },
              schema: {},
              assert: { type: 'object' },
            },
          },
        },
      },
    },
  },
};

const ajv = new Ajv({ allErrors: true, allowUnionTypes: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

function toYamlPath(instancePath: string): string {
  if (!instancePath) return 'tests';
  // Ajv instancePath starts with '/'
  const parts = instancePath
    .split('/')
    .slice(1)
    .map(p => (p.match(/^\d+$/) ? `[${p}]` : `.${p}`));
  let out = parts.join('');
  if (out.startsWith('.')) out = out.slice(1);
  // Heuristic: put root under tests for nicer messages
  if (!out.startsWith('tests')) out = `tests.${out}`;
  return out;
}

function levenshtein(a: string, b: string): number {
  const m = a.length,
    n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

const knownKeys = new Set([
  // top-level
  'version',
  'extends',
  'tests',
  'tools',
  'workspace',
  // tests
  'tests.defaults',
  'tests.fixtures',
  'tests.cases',
  // defaults
  'tests.defaults.strict',
  'tests.defaults.ai_provider',
  'tests.defaults.github_recorder',
  'tests.defaults.macros',
  'tests.defaults.fail_on_unexpected_calls',
  'tests.defaults.llm_judge',
  // case
  'name',
  'description',
  'skip',
  'requires',
  'strict',
  'event',
  'fixture',
  'env',
  'routing',
  'mocks',
  'workflow_input',
  'expect',
  'flow',
  'conversation',
  // expect
  'expect.use',
  'expect.calls',
  'expect.prompts',
  'expect.outputs',
  'expect.workflow_output',
  'expect.no_calls',
  'expect.fail',
  'expect.strict_violation',
  'expect.llm_judge',
  // calls
  'step',
  'logical_step',
  'provider',
  'op',
  'exactly',
  'at_least',
  'at_most',
  'args',
  // prompts/outputs
  'index',
  'contains',
  'not_contains',
  'matches',
  'path',
  'equals',
  'equalsDeep',
  'where',
  'contains_unordered',
  // numeric comparisons
  'gt',
  'gte',
  'lt',
  'lte',
  // routing
  'max_loops',
]);

function hintForAdditionalProperty(err: ErrorObject): string | undefined {
  if (err.keyword !== 'additionalProperties') return undefined;
  const prop = (err.params as any)?.additionalProperty;
  if (!prop || typeof prop !== 'string') return undefined;
  // find nearest known key suffix match
  let best: { key: string; dist: number } | null = null;
  for (const k of knownKeys) {
    const dist = levenshtein(prop, k.includes('.') ? k.split('.').pop()! : k);
    if (dist <= 3 && (!best || dist < best.dist)) best = { key: k, dist };
  }
  if (best) return `Did you mean "${best.key}"?`;
  return undefined;
}

function formatError(e: ErrorObject): string {
  const path = toYamlPath(e.instancePath || '');
  const p = (e.params as any) || {};

  // Tailored messages for common Ajv keywords to make guidance concrete
  switch (e.keyword) {
    case 'additionalProperties': {
      const prop = typeof p.additionalProperty === 'string' ? p.additionalProperty : undefined;
      let msg = prop
        ? `${path}: unknown field "${prop}" is not allowed`
        : `${path}: contains unknown field(s)`;
      const hint = hintForAdditionalProperty(e);
      if (hint) msg += ` (${hint})`;
      // Small curated allow-list for frequent nodes to reduce guesswork
      if (path.endsWith('expect')) {
        msg += ` (allowed: use, calls, prompts, outputs, workflow_output, no_calls, fail, strict_violation, llm_judge)`;
      } else if (path.endsWith('env')) {
        msg += ` (values must be strings)`;
      } else if (path.endsWith('tests')) {
        msg += ` (allowed: defaults, fixtures, cases)`;
      }
      return msg;
    }
    case 'required': {
      if (typeof p.missingProperty === 'string') {
        return `${path}: missing required property "${p.missingProperty}"`;
      }
      return `${path}: missing required property`;
    }
    case 'type': {
      const expected = p.type ? String(p.type) : 'valid type';
      return `${path}: expected ${expected}`;
    }
    case 'enum': {
      const allowed = Array.isArray(p.allowedValues) ? p.allowedValues.join(', ') : undefined;
      return allowed ? `${path}: ${e.message} (allowed: ${allowed})` : `${path}: ${e.message}`;
    }
    default: {
      // Fallback to Ajv's message with path and any available hint
      let msg = `${path}: ${e.message}`;
      const hint = hintForAdditionalProperty(e);
      if (hint) msg += ` (${hint})`;
      return msg;
    }
  }
}

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

export function validateTestsDoc(doc: unknown): ValidationResult {
  try {
    const ok = validate(doc);
    if (ok) return { ok: true };
    const errs = (validate.errors || []).map(formatError);
    return { ok: false, errors: errs };
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }
}
