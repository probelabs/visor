export declare const configSchema: {
    readonly $schema: "http://json-schema.org/draft-07/schema#";
    readonly $ref: "#/definitions/VisorConfigSchema";
    readonly definitions: {
        readonly VisorConfigSchema: {
            readonly type: "object";
            readonly additionalProperties: false;
            readonly properties: {
                readonly hooks: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                };
                readonly hints: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/RequestHintName";
                    };
                    readonly description: "Recognize these standalone !name tokens on the current user message. Disabled by default.";
                };
                readonly plugins: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/PluginSource";
                    };
                    readonly description: "Plugin sources are honored only in the trusted host configuration.";
                };
                readonly version: {
                    readonly type: "string";
                    readonly description: "Configuration version";
                };
                readonly extends: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }];
                    readonly description: "Extends from other configurations - can be file path, HTTP(S) URL, or \"default\"";
                };
                readonly include: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }];
                    readonly description: "Alias for extends - include from other configurations (backward compatibility)";
                };
                readonly tools: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CCustomToolDefinition%3E";
                    readonly description: "Custom tool definitions that can be used in MCP blocks";
                };
                readonly imports: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Import workflow definitions from external files or URLs";
                };
                readonly inputs: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/WorkflowInput";
                    };
                    readonly description: "Workflow inputs (for standalone reusable workflows)";
                };
                readonly outputs: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/WorkflowOutput";
                    };
                    readonly description: "Workflow outputs (for standalone reusable workflows)";
                };
                readonly steps: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CCheckConfig%3E";
                    readonly description: "Step configurations (recommended)";
                };
                readonly checks: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CCheckConfig%3E";
                    readonly description: "Check configurations (legacy, use 'steps' instead) - always populated after normalization";
                };
                readonly claim_types: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CClaimTypeConfig%3E";
                    readonly description: "Exact versioned candidate-claim schemas. Presence activates Graph v2 C1 semantics.";
                };
                readonly subgraphs: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CSubgraphConfig%3E";
                    readonly description: "Named one-level templates used by C2 keyed expansion declarations.";
                };
                readonly output: {
                    readonly $ref: "#/definitions/OutputConfig";
                    readonly description: "Output configuration (optional - defaults provided)";
                };
                readonly http_server: {
                    readonly $ref: "#/definitions/HttpServerConfig";
                    readonly description: "HTTP server configuration for receiving webhooks";
                };
                readonly memory: {
                    readonly $ref: "#/definitions/MemoryConfig";
                    readonly description: "Memory storage configuration";
                };
                readonly env: {
                    readonly $ref: "#/definitions/EnvConfig";
                    readonly description: "Global environment variables";
                };
                readonly ai_model: {
                    readonly type: "string";
                    readonly description: "Global AI model setting";
                };
                readonly ai_provider: {
                    readonly type: "string";
                    readonly description: "Global AI provider setting";
                };
                readonly ai_mcp_servers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CMcpServerConfig%3E";
                    readonly description: "Global MCP servers configuration for AI checks";
                };
                readonly max_parallelism: {
                    readonly type: "number";
                    readonly description: "Maximum number of checks to run in parallel (default: 3)";
                };
                readonly max_ai_concurrency: {
                    readonly type: "number";
                    readonly description: "Maximum total concurrent AI API calls across all checks (default: unlimited). When set, creates a shared concurrency limiter that gates every LLM request across all ProbeAgent instances in this run.";
                };
                readonly fail_fast: {
                    readonly type: "boolean";
                    readonly description: "Stop execution when any check fails (default: false)";
                };
                readonly fail_if: {
                    readonly type: "string";
                    readonly description: "Simple global fail condition - fails if expression evaluates to true";
                };
                readonly failure_conditions: {
                    readonly $ref: "#/definitions/FailureConditions";
                    readonly description: "Global failure conditions - optional (deprecated, use fail_if)";
                };
                readonly tag_filter: {
                    readonly $ref: "#/definitions/TagFilter";
                    readonly description: "Tag filter for selective check execution";
                };
                readonly routing: {
                    readonly $ref: "#/definitions/RoutingDefaults";
                    readonly description: "Optional routing defaults for retry/goto/run policies";
                };
                readonly limits: {
                    readonly $ref: "#/definitions/LimitsConfig";
                    readonly description: "Global execution limits";
                };
                readonly frontends: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                        readonly properties: {
                            readonly name: {
                                readonly type: "string";
                                readonly description: "Frontend name, e.g., 'ndjson-sink', 'github'";
                            };
                            readonly config: {
                                readonly description: "Frontend-specific configuration";
                            };
                        };
                        readonly required: readonly ["name"];
                        readonly additionalProperties: false;
                    };
                    readonly description: "Optional integrations: event-driven frontends (e.g., ndjson-sink, github)";
                };
                readonly workspace: {
                    readonly $ref: "#/definitions/WorkspaceConfig";
                    readonly description: "Workspace isolation configuration for sandboxed execution";
                };
                readonly sandbox: {
                    readonly type: "string";
                    readonly description: "Workspace-level default sandbox name (all checks use this unless overridden)";
                };
                readonly sandboxes: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CSandboxConfig%3E";
                    readonly description: "Named sandbox environment definitions";
                };
                readonly sandbox_defaults: {
                    readonly $ref: "#/definitions/SandboxDefaults";
                    readonly description: "Workspace-level sandbox defaults (env allowlist, etc.)";
                };
                readonly slack: {
                    readonly $ref: "#/definitions/SlackConfig";
                    readonly description: "Slack configuration";
                };
                readonly telegram: {
                    readonly $ref: "#/definitions/TelegramConfig";
                    readonly description: "Telegram bot configuration";
                };
                readonly email: {
                    readonly $ref: "#/definitions/EmailConfig";
                    readonly description: "Email integration configuration";
                };
                readonly whatsapp: {
                    readonly $ref: "#/definitions/WhatsAppConfig";
                    readonly description: "WhatsApp bot configuration";
                };
                readonly teams: {
                    readonly $ref: "#/definitions/TeamsConfig";
                    readonly description: "Microsoft Teams bot configuration";
                };
                readonly scheduler: {
                    readonly $ref: "#/definitions/SchedulerConfig";
                    readonly description: "Scheduler configuration for scheduled workflow execution";
                };
                readonly policy: {
                    readonly $ref: "#/definitions/PolicyConfig";
                    readonly description: "Enterprise policy engine configuration";
                };
                readonly agent_protocol: {
                    readonly $ref: "#/definitions/AgentProtocolConfig";
                    readonly description: "Agent protocol (A2A) server configuration";
                };
                readonly task_tracking: {
                    readonly type: "boolean";
                    readonly description: "Enable cross-frontend task tracking (default: false). When true, all workflow executions (CLI, Slack, TUI, Scheduler) are recorded in a shared SQLite TaskStore visible via `visor tasks`.";
                };
                readonly graceful_restart: {
                    readonly $ref: "#/definitions/GracefulRestartConfig";
                    readonly description: "Graceful restart configuration";
                };
                readonly task_evaluate: {
                    readonly anyOf: readonly [{
                        readonly type: "boolean";
                    }, {
                        readonly $ref: "#/definitions/TaskEvaluateConfig";
                    }];
                    readonly description: "Automatically evaluate completed tasks using an LLM judge. Requires task_tracking to be enabled. Runs asynchronously after task completion. Set to `true` for defaults, or provide an object to configure.";
                };
                readonly task_live_updates: {
                    readonly anyOf: readonly [{
                        readonly type: "boolean";
                    }, {
                        readonly $ref: "#/definitions/TaskLiveUpdatesConfig";
                    }];
                    readonly description: "Live progress updates for long-running tracked tasks on supported frontends.";
                };
            };
            readonly required: readonly ["version"];
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,unknown>': {
            readonly type: "object";
            readonly additionalProperties: {};
        };
        readonly RequestHintName: {
            readonly type: "string";
            readonly pattern: "^(?!constructor$)[a-z][a-z0-9_-]{0,31}$";
        };
        readonly PluginSource: {
            readonly type: "object";
            readonly properties: {
                readonly name: {
                    readonly type: "string";
                };
                readonly source: {
                    readonly type: "string";
                };
                readonly ref: {
                    readonly type: "string";
                };
                readonly path: {
                    readonly type: "string";
                };
                readonly inventory: {
                    readonly type: "string";
                };
                readonly refresh_interval: {
                    readonly type: "string";
                    readonly description: "Follow a trusted Git branch instead of pinning a digest, e.g. 5m.";
                };
                readonly cache_strategy: {
                    readonly type: "string";
                    readonly enum: readonly ["background", "fresh", "cache-only"];
                    readonly description: "On use, refresh expired entries asynchronously, require a remote check, or stay offline.";
                };
                readonly sha256: {
                    readonly type: "string";
                };
                readonly skills: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Skills authorized for the assistant.";
                };
            };
            readonly required: readonly ["name", "source"];
            readonly additionalProperties: false;
            readonly description: "A trusted Git distribution or local directory containing skills.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,CustomToolDefinition>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/CustomToolDefinition";
            };
        };
        readonly CustomToolDefinition: {
            readonly type: "object";
            readonly properties: {
                readonly type: {
                    readonly type: "string";
                    readonly enum: readonly ["command", "api", "workflow", "http_client", "utcp"];
                    readonly description: "Tool implementation type (defaults to 'command')";
                };
                readonly name: {
                    readonly type: "string";
                    readonly description: "Tool name - used to reference the tool in MCP blocks";
                };
                readonly description: {
                    readonly type: "string";
                    readonly description: "Description of what the tool does";
                };
                readonly inputSchema: {
                    readonly type: "object";
                    readonly properties: {
                        readonly type: {
                            readonly type: "string";
                            readonly const: "object";
                        };
                        readonly properties: {
                            readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                        };
                        readonly required: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly additionalProperties: {
                            readonly type: "boolean";
                        };
                    };
                    readonly required: readonly ["type"];
                    readonly additionalProperties: false;
                    readonly description: "Input schema for the tool (JSON Schema format)";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly exec: {
                    readonly type: "string";
                    readonly description: "Command to execute - supports Liquid template (required for type: 'command')";
                };
                readonly stdin: {
                    readonly type: "string";
                    readonly description: "Optional stdin input - supports Liquid template";
                };
                readonly transform: {
                    readonly type: "string";
                    readonly description: "Transform the raw output - supports Liquid template";
                };
                readonly transform_js: {
                    readonly type: "string";
                    readonly description: "Transform the output using JavaScript - alternative to transform";
                };
                readonly cwd: {
                    readonly type: "string";
                    readonly description: "Working directory for command execution";
                };
                readonly env: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Environment variables for the command";
                };
                readonly timeout: {
                    readonly type: "number";
                    readonly description: "Timeout in milliseconds";
                };
                readonly parseJson: {
                    readonly type: "boolean";
                    readonly description: "Whether to parse output as JSON automatically";
                };
                readonly outputSchema: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Expected output schema for validation";
                };
                readonly spec: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    }];
                    readonly description: "OpenAPI specification path/URL or inline object (required for type: 'api')";
                };
                readonly overlays: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly anyOf: readonly [{
                                readonly type: "string";
                            }, {
                                readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                            }];
                        };
                    }];
                    readonly description: "Overlay path/URL, inline object, or a mixed array applied in order";
                };
                readonly targetUrl: {
                    readonly type: "string";
                    readonly description: "Override API base URL instead of OpenAPI servers";
                };
                readonly target_url: {
                    readonly type: "string";
                    readonly description: "Alias for targetUrl (snake_case)";
                };
                readonly whitelist: {
                    readonly anyOf: readonly [{
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }, {
                        readonly type: "string";
                    }];
                    readonly description: "Include only operations matching these glob patterns (operationId or METHOD:/path)";
                };
                readonly blacklist: {
                    readonly anyOf: readonly [{
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }, {
                        readonly type: "string";
                    }];
                    readonly description: "Exclude operations matching these glob patterns (ignored when whitelist is set)";
                };
                readonly headers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Extra headers added to all API requests";
                };
                readonly disableXMcp: {
                    readonly type: "boolean";
                    readonly description: "Disable X-MCP: 1 request header";
                };
                readonly disable_x_mcp: {
                    readonly type: "boolean";
                    readonly description: "Alias for disableXMcp (snake_case)";
                };
                readonly apiKey: {
                    readonly type: "string";
                    readonly description: "API key fallback credential used by security schemes";
                };
                readonly api_key: {
                    readonly type: "string";
                    readonly description: "Alias for apiKey (snake_case)";
                };
                readonly securitySchemeName: {
                    readonly type: "string";
                    readonly description: "Preferred security scheme name (optional hint)";
                };
                readonly security_scheme_name: {
                    readonly type: "string";
                    readonly description: "Alias for securitySchemeName (snake_case)";
                };
                readonly securityCredentials: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Credentials by OpenAPI security scheme name";
                };
                readonly security_credentials: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Alias for securityCredentials (snake_case)";
                };
                readonly namePrefix: {
                    readonly type: "string";
                    readonly description: "Optional prefix prepended to generated operation tool names";
                };
                readonly name_prefix: {
                    readonly type: "string";
                    readonly description: "Alias for namePrefix (snake_case)";
                };
                readonly requestTimeoutMs: {
                    readonly type: "number";
                    readonly description: "Request timeout in milliseconds for API calls";
                };
                readonly request_timeout_ms: {
                    readonly type: "number";
                    readonly description: "Alias for requestTimeoutMs (snake_case)";
                };
                readonly base_url: {
                    readonly type: "string";
                    readonly description: "Base URL for HTTP client tools";
                };
                readonly auth: {
                    readonly type: "object";
                    readonly properties: {
                        readonly type: {
                            readonly type: "string";
                        };
                        readonly token: {
                            readonly type: "string";
                        };
                    };
                    readonly required: readonly ["type"];
                    readonly additionalProperties: {};
                    readonly description: "Authentication config for HTTP client tools";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly rate_limit: {
                    readonly $ref: "#/definitions/RateLimitConfig";
                    readonly description: "Rate limiting configuration for HTTP/API tools";
                };
                readonly __utcpManual: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    }];
                    readonly description: "UTCP manual source (URL, file path, or inline call template)";
                };
                readonly __utcpToolName: {
                    readonly type: "string";
                    readonly description: "Resolved UTCP tool name from discovery";
                };
                readonly __utcpVariables: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "UTCP variables for authentication";
                };
                readonly __utcpPlugins: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "UTCP plugins to load (default: ['http'])";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow ID (registry lookup) or file path (for type: 'workflow')";
                };
                readonly inputs: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/WorkflowInput";
                    };
                    readonly description: "Inline workflow inputs (for type: 'workflow' with inline steps)";
                };
                readonly outputs: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/WorkflowOutput";
                    };
                    readonly description: "Inline workflow outputs (for type: 'workflow' with inline steps)";
                };
                readonly steps: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CCheckConfig%3E";
                    readonly description: "Inline workflow steps (for type: 'workflow' with inline definition)";
                };
            };
            readonly required: readonly ["name"];
            readonly additionalProperties: false;
            readonly description: "Custom tool definition for use in MCP blocks";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,string>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly type: "string";
            };
        };
        readonly RateLimitConfig: {
            readonly type: "object";
            readonly properties: {
                readonly key: {
                    readonly type: "string";
                    readonly description: "Shared bucket name; defaults to URL origin";
                };
                readonly requests: {
                    readonly type: "number";
                    readonly description: "Max requests per window";
                };
                readonly per: {
                    readonly type: "string";
                    readonly enum: readonly ["second", "minute", "hour"];
                    readonly description: "Time window unit";
                };
                readonly max_retries: {
                    readonly type: "number";
                    readonly description: "Max retries on 429 (default: 3)";
                };
                readonly backoff: {
                    readonly type: "string";
                    readonly enum: readonly ["fixed", "exponential"];
                    readonly description: "Backoff strategy (default: exponential)";
                };
                readonly initial_delay_ms: {
                    readonly type: "number";
                    readonly description: "Base delay for backoff in ms (default: 1000)";
                };
            };
            readonly required: readonly ["requests", "per"];
            readonly additionalProperties: false;
            readonly description: "Rate limit configuration for HTTP/API requests.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly WorkflowInput: {
            readonly type: "object";
            readonly properties: {
                readonly name: {
                    readonly type: "string";
                    readonly description: "Input parameter name";
                };
                readonly schema: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "JSON Schema for the input";
                };
                readonly required: {
                    readonly type: "boolean";
                    readonly description: "Whether this input is required";
                };
                readonly default: {
                    readonly description: "Default value if not provided";
                };
                readonly description: {
                    readonly type: "string";
                    readonly description: "Human-readable description";
                };
            };
            readonly required: readonly ["name"];
            readonly additionalProperties: false;
            readonly description: "Workflow input definition for standalone reusable workflows";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly WorkflowOutput: {
            readonly type: "object";
            readonly properties: {
                readonly name: {
                    readonly type: "string";
                    readonly description: "Output name";
                };
                readonly description: {
                    readonly type: "string";
                    readonly description: "Human-readable description";
                };
                readonly value: {
                    readonly type: "string";
                    readonly description: "Value using Liquid template syntax (references step outputs)";
                };
                readonly value_js: {
                    readonly type: "string";
                    readonly description: "Value using JavaScript expression (alternative to value)";
                };
            };
            readonly required: readonly ["name"];
            readonly additionalProperties: false;
            readonly description: "Workflow output definition for standalone reusable workflows";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,CheckConfig>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/CheckConfig";
            };
        };
        readonly CheckConfig: {
            readonly type: "object";
            readonly properties: {
                readonly interaction: {
                    readonly $ref: "#/definitions/InteractionConfig";
                    readonly description: "Optional interactive checkpoint or result marker.";
                };
                readonly type: {
                    readonly $ref: "#/definitions/ConfigCheckType";
                    readonly description: "Type of check to perform (defaults to 'ai' if not specified)";
                };
                readonly decision: {
                    readonly $ref: "#/definitions/DecisionConfig";
                    readonly description: "Native decision model settings. Secrets are referenced by environment variable name.";
                };
                readonly input: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    }, {
                        readonly type: "array";
                        readonly items: {};
                    }];
                    readonly description: "Shared decision input. Only these fields are included in the model request.";
                };
                readonly questions: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CDecisionQuestion%3E";
                    readonly description: "Named, independent decisions to evaluate together.";
                };
                readonly prompt: {
                    readonly type: "string";
                    readonly description: "AI prompt for the check - can be inline string or file path (auto-detected) - required for AI checks";
                };
                readonly appendPrompt: {
                    readonly type: "string";
                    readonly description: "Additional prompt to append when extending configurations - merged with parent prompt";
                };
                readonly exec: {
                    readonly type: "string";
                    readonly description: "Command execution with Liquid template support - required for command checks";
                };
                readonly stdin: {
                    readonly type: "string";
                    readonly description: "Stdin input for tools with Liquid template support - optional for tool checks";
                };
                readonly url: {
                    readonly type: "string";
                    readonly description: "HTTP URL - required for http output checks";
                };
                readonly body: {
                    readonly type: "string";
                    readonly description: "HTTP body template (Liquid) - required for http output checks";
                };
                readonly method: {
                    readonly type: "string";
                    readonly description: "HTTP method (defaults to POST)";
                };
                readonly headers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "HTTP headers";
                };
                readonly rate_limit: {
                    readonly $ref: "#/definitions/RateLimitConfig";
                    readonly description: "Rate limiting configuration for http_client checks";
                };
                readonly endpoint: {
                    readonly type: "string";
                    readonly description: "HTTP endpoint path - required for http_input checks";
                };
                readonly transform: {
                    readonly type: "string";
                    readonly description: "Transform template for http_input data (Liquid) - optional";
                };
                readonly transform_js: {
                    readonly type: "string";
                    readonly description: "Transform using JavaScript expressions (evaluated in secure sandbox) - optional";
                };
                readonly content: {
                    readonly type: "string";
                    readonly description: "Script content to execute for script checks";
                };
                readonly tools: {
                    readonly type: "array";
                    readonly items: {
                        readonly anyOf: readonly [{
                            readonly type: "string";
                        }, {
                            readonly type: "object";
                            readonly properties: {
                                readonly workflow: {
                                    readonly type: "string";
                                };
                                readonly args: {
                                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                                };
                            };
                            readonly required: readonly ["workflow"];
                            readonly additionalProperties: false;
                        }];
                    };
                    readonly description: "Tool names to expose inside script checks (string names or workflow references)";
                };
                readonly tools_js: {
                    readonly type: "string";
                    readonly description: "JavaScript expression to dynamically compute tools for script checks";
                };
                readonly mcp_servers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CMcpServerConfig%3E";
                    readonly description: "MCP servers whose tools are exposed inside script checks";
                };
                readonly enable_fetch: {
                    readonly type: "boolean";
                    readonly description: "Enable fetch() function in script checks (default: false)";
                };
                readonly enable_bash: {
                    readonly type: "boolean";
                    readonly description: "Enable bash() function in script checks (default: false)";
                };
                readonly schedule: {
                    readonly type: "string";
                    readonly description: "Cron schedule expression (e.g., \"0 2 * * *\") - optional for any check type";
                };
                readonly focus: {
                    readonly type: "string";
                    readonly description: "Focus area for the check (security/performance/style/architecture/all) - optional";
                };
                readonly command: {
                    readonly type: "string";
                    readonly description: "Command that triggers this check (e.g., \"review\", \"security-scan\") - optional";
                };
                readonly on: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/EventTrigger";
                    };
                    readonly description: "Events that trigger this check (defaults to ['manual'] if not specified)";
                };
                readonly triggers: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "File patterns that trigger this check (optional)";
                };
                readonly ai: {
                    readonly $ref: "#/definitions/AIProviderConfig";
                    readonly description: "AI provider configuration (optional)";
                };
                readonly ai_model: {
                    readonly type: "string";
                    readonly description: "AI model to use for this check - overrides global setting";
                };
                readonly ai_provider: {
                    readonly type: "string";
                    readonly description: "AI provider to use for this check - overrides global setting";
                };
                readonly ai_persona: {
                    readonly type: "string";
                    readonly description: "Optional persona hint, prepended to the prompt as 'Persona: <value>'";
                };
                readonly ai_prompt_type: {
                    readonly type: "string";
                    readonly description: "Probe promptType for this check (underscore style)";
                };
                readonly ai_max_iterations: {
                    readonly type: "number";
                    readonly description: "Maximum tool iterations for ProbeAgent (underscore style)";
                };
                readonly ai_system_prompt: {
                    readonly type: "string";
                    readonly description: "System prompt for this check (underscore style)";
                };
                readonly ai_custom_prompt: {
                    readonly type: "string";
                    readonly description: "Legacy customPrompt (underscore style) — deprecated, use ai_system_prompt";
                };
                readonly ai_mcp_servers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CMcpServerConfig%3E";
                    readonly description: "MCP servers for this AI check - overrides global setting";
                };
                readonly ai_mcp_servers_js: {
                    readonly type: "string";
                    readonly description: "JavaScript expression to dynamically compute MCP servers for this AI check. Expression has access to: outputs, inputs, pr, files, env, memory Must return an object mapping server names to McpServerConfig objects.\n\nExample: ``` const servers = {}; const tags = outputs['route-intent']?.tags || []; if (tags.includes('jira')) {   servers.jira = {     command: \"npx\",     args: [\"-y\", \"@aashari/mcp-server-atlassian-jira\"],     env: { ATLASSIAN_SITE_NAME: \"mysite\" }   }; } return servers; ```";
                };
                readonly ai_custom_tools: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "List of custom tool names to expose to this AI check via ephemeral SSE MCP server";
                };
                readonly ai_custom_tools_js: {
                    readonly type: "string";
                    readonly description: "JavaScript expression to dynamically compute custom tools for this AI check. Expression has access to: outputs, inputs, pr, files, env, memory Must return an array of tool names (strings) or WorkflowToolReference objects ({ workflow: string, args?: Record<string, unknown> })\n\nExample: ``` const tools = []; if (outputs['route-intent'].intent === 'engineer') {   tools.push({ workflow: 'engineer', args: { projects: ['tyk'] } }); } return tools; ```";
                };
                readonly ai_bash_config_js: {
                    readonly type: "string";
                    readonly description: "JavaScript expression to dynamically compute bash configuration for this AI check. Expression has access to: outputs, inputs, pr, files, env, memory Must return a BashConfig object with allow/deny arrays.\n\nExample: ``` return outputs['build-config']?.bash_config ?? {}; ```";
                };
                readonly claude_code: {
                    readonly $ref: "#/definitions/ClaudeCodeConfig";
                    readonly description: "Claude Code configuration (for claude-code type checks)";
                };
                readonly env: {
                    readonly $ref: "#/definitions/EnvConfig";
                    readonly description: "Environment variables for this check";
                };
                readonly timeout: {
                    readonly type: "number";
                    readonly description: "Timeout in milliseconds for command execution (default: 60000, i.e., 60 seconds)";
                };
                readonly depends_on: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }];
                    readonly description: "Check IDs that this check depends on (optional). Accepts single string or array.";
                };
                readonly emits: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/ClaimEmissionConfig";
                    };
                    readonly description: "Candidate claims emitted from this check's raw terminal output.";
                    readonly minItems: 1;
                };
                readonly consumes: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/ClaimConsumptionConfig";
                    };
                    readonly description: "Exact candidate claims required before this check may run.";
                    readonly minItems: 1;
                };
                readonly expand: {
                    readonly $ref: "#/definitions/ExpansionConfig";
                    readonly description: "Optional C2 keyed expansion owned by this root check.";
                };
                readonly wait_for_expansion: {
                    readonly $ref: "#/definitions/WaitForExpansionConfig";
                    readonly description: "Optional bounded completion barrier for a nested expansion.";
                };
                readonly group: {
                    readonly type: "string";
                    readonly description: "Group name for comment separation (e.g., \"code-review\", \"pr-overview\") - optional";
                };
                readonly resource_group: {
                    readonly type: "string";
                    readonly minLength: 1;
                    readonly maxLength: 64;
                    readonly pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$";
                    readonly description: "Static Graph-v2 generated-attempt resource group; at most one runs at a time.";
                };
                readonly schema: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    }];
                    readonly description: "Schema type for template rendering (e.g., \"code-review\", \"markdown\") or inline JSON schema object - optional";
                };
                readonly output_schema: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Optional JSON Schema to validate the produced output. If omitted and `schema` is an object, the engine will treat that object as the output_schema for validation purposes while still using string schemas (e.g., 'code-review') for template selection.";
                };
                readonly template: {
                    readonly $ref: "#/definitions/CustomTemplateConfig";
                    readonly description: "Custom template configuration - optional";
                };
                readonly if: {
                    readonly type: "string";
                    readonly description: "Condition to determine if check should run - runs if expression evaluates to true";
                };
                readonly reuse_ai_session: {
                    readonly type: readonly ["string", "boolean"];
                    readonly description: "Check name to reuse AI session from, or true to use first dependency (only works with depends_on)";
                };
                readonly session_mode: {
                    readonly type: "string";
                    readonly enum: readonly ["clone", "append"];
                    readonly description: "How to reuse AI session: 'clone' (default, copy history) or 'append' (share history)";
                };
                readonly fail_if: {
                    readonly type: "string";
                    readonly description: "Simple fail condition - fails check if expression evaluates to true";
                };
                readonly failure_conditions: {
                    readonly $ref: "#/definitions/FailureConditions";
                    readonly description: "Check-specific failure conditions - optional (deprecated, use fail_if)";
                };
                readonly tags: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Tags for categorizing and filtering checks (e.g., [\"local\", \"fast\", \"security\"])";
                };
                readonly debounce: {
                    readonly type: "number";
                    readonly description: "Debounce window in milliseconds. When set, multiple invocations of this step (across concurrent engine instances) within the window are coalesced — only the last invocation actually executes after the window expires. Useful for steps that should run once after a burst of triggers settles.\n\nThe debounce key defaults to the step's fully-qualified check ID. Use `debounce_key` to group different steps under the same debounce.";
                };
                readonly debounce_key: {
                    readonly type: "string";
                    readonly description: "Custom debounce key. Steps sharing the same key share the same debounce window.";
                };
                readonly criticality: {
                    readonly type: "string";
                    readonly enum: readonly ["external", "internal", "policy", "info"];
                    readonly description: "Operational criticality of this step. Drives default safety policies (contracts, retries, loop budgets) at load time. Behavior can still be overridden explicitly per step via on_*, fail_if, assume/guarantee, etc.\n\n- 'external': interacts with external systems (side effects). Highest safety.\n- 'internal': modifies CI/config/state but not prod. High safety.\n- 'policy': organizational checks (linting, style, doc). Moderate safety.\n- 'info': informational checks. Lowest safety.";
                };
                readonly continue_on_failure: {
                    readonly type: "boolean";
                    readonly description: "Allow dependents to run even if this step fails. Defaults to false (dependents are gated when this step fails). Similar to GitHub Actions' continue-on-error.";
                };
                readonly forEach: {
                    readonly type: "boolean";
                    readonly description: "Process output as array and run dependent checks for each item";
                };
                readonly fanout: {
                    readonly type: "string";
                    readonly enum: readonly ["map", "reduce"];
                    readonly description: "Control scheduling behavior when this check is triggered via routing (run/goto) from a forEach scope.\n- 'map': schedule once per item (fan-out) using item scopes.\n- 'reduce': schedule a single run at the parent scope (aggregation). If unset, the current default is a single run (reduce) for backward compatibility.";
                };
                readonly reduce: {
                    readonly type: "boolean";
                    readonly description: "Alias for fanout: 'reduce'";
                };
                readonly on_init: {
                    readonly $ref: "#/definitions/OnInitConfig";
                    readonly description: "Init routing configuration for this check (runs before execution/preprocessing)";
                };
                readonly on_fail: {
                    readonly $ref: "#/definitions/OnFailConfig";
                    readonly description: "Failure routing configuration for this check (retry/goto/run)";
                };
                readonly on_success: {
                    readonly $ref: "#/definitions/OnSuccessConfig";
                    readonly description: "Success routing configuration for this check (post-actions and optional goto)";
                };
                readonly on_finish: {
                    readonly $ref: "#/definitions/OnFinishConfig";
                    readonly description: "Finish routing configuration for forEach checks (runs after ALL iterations complete)";
                };
                readonly assume: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }];
                    readonly description: "Preconditions that must hold before executing the check. If any expression evaluates to false, the check is skipped (skipReason='assume').";
                };
                readonly guarantee: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }];
                    readonly description: "Postconditions that should hold after executing the check. Expressions are evaluated against the produced result/output; violations are recorded as error issues with ruleId \"contract/guarantee_failed\".";
                };
                readonly max_runs: {
                    readonly type: "number";
                    readonly description: "Hard cap on how many times this check may execute within a single engine run. Overrides global limits.max_runs_per_check. Set to 0 or negative to disable for this step.";
                };
                readonly message: {
                    readonly type: "string";
                    readonly description: "Message template for log checks";
                };
                readonly instructions: {
                    readonly type: "string";
                };
                readonly invocation: {
                    readonly type: "object";
                    readonly additionalProperties: false;
                    readonly required: readonly ["role_id", "stance", "subject", "output_schema_id", "output_schema"];
                    readonly properties: {
                        readonly role_id: {
                            readonly type: "string";
                        };
                        readonly stance: {
                            readonly type: "string";
                            readonly enum: readonly ["owner", "external-review"];
                        };
                        readonly subject: {
                            readonly anyOf: readonly [{
                                readonly type: "object";
                                readonly additionalProperties: false;
                                readonly required: readonly ["kind", "id", "fingerprint"];
                                readonly properties: {
                                    readonly kind: {
                                        readonly type: "string";
                                        readonly enum: readonly ["project", "requirement"];
                                    };
                                    readonly id: {
                                        readonly type: "string";
                                    };
                                    readonly fingerprint: {
                                        readonly type: "string";
                                        readonly pattern: "^sha256:[0-9a-f]{64}$";
                                    };
                                };
                            }, {
                                readonly type: "object";
                                readonly additionalProperties: false;
                                readonly required: readonly ["kind"];
                                readonly properties: {
                                    readonly kind: {
                                        readonly const: "component";
                                    };
                                };
                            }];
                        };
                        readonly output_schema_id: {
                            readonly type: "string";
                        };
                        readonly output_schema: {
                            readonly type: "string";
                        };
                    };
                };
                readonly invocation_digest: {
                    readonly type: "string";
                    readonly pattern: "^sha256:[0-9a-f]{64}$";
                };
                readonly result_schema: {
                    readonly type: "string";
                };
                readonly profile: {
                    readonly type: "string";
                    readonly const: "luna-xhigh-readonly-v1";
                };
                readonly level: {
                    readonly type: "string";
                    readonly enum: readonly ["debug", "info", "warn", "error"];
                    readonly description: "Log level for log checks";
                };
                readonly include_pr_context: {
                    readonly type: "boolean";
                    readonly description: "Include PR context in log output";
                };
                readonly include_dependencies: {
                    readonly type: "boolean";
                    readonly description: "Include dependency summaries in log output";
                };
                readonly include_metadata: {
                    readonly type: "boolean";
                    readonly description: "Include execution metadata in log output";
                };
                readonly output_format: {
                    readonly type: "string";
                    readonly enum: readonly ["json", "text"];
                    readonly description: "Output parsing hint for command provider (optional) When set to 'json', command stdout is expected to be JSON. When 'text', treat as plain text. Note: command provider attempts JSON parsing heuristically; this flag mainly suppresses schema warnings and may be used by providers to alter parsing behavior in the future.";
                };
                readonly operation: {
                    readonly type: "string";
                    readonly enum: readonly ["get", "set", "append", "increment", "delete", "clear", "list"];
                    readonly description: "Memory operation to perform. Use `type: 'script'` for custom JavaScript.";
                };
                readonly key: {
                    readonly type: "string";
                    readonly description: "Key for memory operation";
                };
                readonly value: {
                    readonly description: "Value for set/append operations";
                };
                readonly value_js: {
                    readonly type: "string";
                    readonly description: "JavaScript expression to compute value dynamically";
                };
                readonly namespace: {
                    readonly type: "string";
                    readonly description: "Override namespace for this check";
                };
                readonly op: {
                    readonly type: "string";
                    readonly description: "GitHub operation to perform (e.g., 'labels.add', 'labels.remove', 'comment.create')";
                };
                readonly values: {
                    readonly anyOf: readonly [{
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }, {
                        readonly type: "string";
                    }];
                    readonly description: "Values for GitHub operations (can be array or single value)";
                };
                readonly transport: {
                    readonly type: "string";
                    readonly enum: readonly ["stdio", "sse", "http"];
                    readonly description: "Transport type for MCP: stdio (default), sse (legacy), or http (streamable HTTP)";
                };
                readonly methodArgs: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Arguments to pass to the MCP method (supports Liquid templates)";
                };
                readonly argsTransform: {
                    readonly type: "string";
                    readonly description: "Transform template for method arguments (Liquid)";
                };
                readonly sessionId: {
                    readonly type: "string";
                    readonly description: "Session ID for HTTP transport (optional, server may generate one)";
                };
                readonly command_args: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Command arguments (for stdio transport in MCP checks)";
                };
                readonly workingDirectory: {
                    readonly type: "string";
                    readonly description: "Working directory (for stdio transport in MCP checks)";
                };
                readonly manual: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    }];
                    readonly description: "UTCP manual source: URL string, file path, or inline call template object";
                };
                readonly variables: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "UTCP variables for manual authentication/configuration";
                };
                readonly plugins: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "UTCP plugins to load (default: ['http'])";
                };
                readonly placeholder: {
                    readonly type: "string";
                    readonly description: "Placeholder text to show in input field";
                };
                readonly allow_empty: {
                    readonly type: "boolean";
                    readonly description: "Allow empty input (default: false)";
                };
                readonly multiline: {
                    readonly type: "boolean";
                    readonly description: "Support multiline input (default: false)";
                };
                readonly default: {
                    readonly type: "string";
                    readonly description: "Default value if timeout occurs or empty input when allow_empty is true";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow ID or path to workflow file";
                };
                readonly args: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Arguments/inputs for the workflow";
                };
                readonly overrides: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CPartial%3Cinterface-src_types_config.ts-22237-39847-src_types_config.ts-0-73286%3E%3E";
                    readonly description: "Override specific step configurations in the workflow";
                };
                readonly output_mapping: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Map workflow outputs to check outputs";
                };
                readonly workflow_inputs: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Alias for args - workflow inputs (backward compatibility)";
                };
                readonly config: {
                    readonly type: "string";
                    readonly description: "Config file path - alternative to workflow ID (loads a Visor config file as workflow)";
                };
                readonly workflow_overrides: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CPartial%3Cinterface-src_types_config.ts-22237-39847-src_types_config.ts-0-73286%3E%3E";
                    readonly description: "Alias for overrides - workflow step overrides (backward compatibility)";
                };
                readonly ref: {
                    readonly type: "string";
                    readonly description: "Git reference to checkout (branch, tag, commit SHA) - supports templates";
                };
                readonly repository: {
                    readonly type: "string";
                    readonly description: "Repository URL or owner/repo format (defaults to current repository)";
                };
                readonly token: {
                    readonly type: "string";
                    readonly description: "GitHub token for private repositories (defaults to GITHUB_TOKEN env)";
                };
                readonly fetch_depth: {
                    readonly type: "number";
                    readonly description: "Number of commits to fetch (0 for full history, default: 1)";
                };
                readonly refresh_interval: {
                    readonly type: "string";
                    readonly description: "Serve the cached branch and refresh it in the background, e.g. 5m.";
                };
                readonly cache_strategy: {
                    readonly type: "string";
                    readonly enum: readonly ["background", "fresh", "cache-only"];
                    readonly description: "On use, refresh expired entries asynchronously, require a remote check, or stay offline.";
                };
                readonly fetch_tags: {
                    readonly type: "boolean";
                    readonly description: "Whether to fetch tags (default: false)";
                };
                readonly submodules: {
                    readonly anyOf: readonly [{
                        readonly type: "boolean";
                    }, {
                        readonly type: "string";
                        readonly const: "recursive";
                    }];
                    readonly description: "Checkout submodules: false, true, or 'recursive'";
                };
                readonly working_directory: {
                    readonly type: "string";
                    readonly description: "Working directory for the checkout (defaults to temp directory)";
                };
                readonly use_worktree: {
                    readonly type: "boolean";
                    readonly description: "Use git worktree for efficient parallel checkouts (default: true)";
                };
                readonly clean: {
                    readonly type: "boolean";
                    readonly description: "Clean the working directory before checkout (default: true)";
                };
                readonly sparse_checkout: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Sparse checkout paths - only checkout specific directories/files";
                };
                readonly lfs: {
                    readonly type: "boolean";
                    readonly description: "Enable Git LFS (Large File Storage)";
                };
                readonly clone_timeout_ms: {
                    readonly type: "number";
                    readonly description: "Timeout in ms for cloning the bare repository (default: 300000 = 5 min)";
                };
                readonly cleanup_on_failure: {
                    readonly type: "boolean";
                    readonly description: "Clean up worktree on failure (default: true)";
                };
                readonly persist_worktree: {
                    readonly type: "boolean";
                    readonly description: "Keep worktree after workflow completion (default: false)";
                };
                readonly sandbox: {
                    readonly type: "string";
                    readonly description: "Sandbox name to use for this check (overrides workspace-level default)";
                };
                readonly require_sandbox: {
                    readonly type: "boolean";
                    readonly description: "Require an explicitly configured sandbox for this check and prohibit host fallback.";
                };
                readonly sandbox_checkout: {
                    readonly type: "string";
                    readonly description: "Import a direct git-checkout dependency into /workspace/<step id> before remote execution.";
                };
                readonly sandbox_checkpoint: {
                    readonly type: "object";
                    readonly properties: {
                        readonly source: {
                            readonly type: "string";
                        };
                        readonly files: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly ttl: {
                            readonly type: "number";
                        };
                        readonly version: {
                            readonly type: "string";
                        };
                    };
                    readonly required: readonly ["source", "files", "version"];
                    readonly additionalProperties: false;
                    readonly description: "Optional named text artifacts on a remote step after checkout.";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly policy: {
                    readonly $ref: "#/definitions/StepPolicyOverride";
                    readonly description: "Per-step policy override (enterprise)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Configuration for a single check";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly InteractionConfig: {
            readonly type: "object";
            readonly properties: {
                readonly replies: {
                    readonly type: "string";
                    readonly enum: readonly ["structured", "conversational"];
                    readonly description: "Slack AI replies. Structured collection remains the default for existing checks.";
                };
                readonly enabled: {
                    readonly type: "boolean";
                };
                readonly view_from: {
                    readonly type: "string";
                    readonly description: "Read a named layout from the completed step output, e.g. output.view.";
                };
                readonly allowed_views: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                        readonly enum: readonly ["progress", "result", "findings", "evidence"];
                    };
                };
                readonly update: {
                    readonly type: "string";
                    readonly enum: readonly ["current", "new"];
                };
                readonly on: {
                    readonly type: "string";
                    readonly const: "completed";
                };
                readonly fallback: {
                    readonly type: "string";
                    readonly const: "text";
                };
                readonly timeout: {
                    readonly type: "number";
                    readonly description: "Idle time allowed for the checkpoint, in seconds.";
                };
                readonly presentation: {
                    readonly type: "string";
                    readonly enum: readonly ["summary", "walk"];
                };
                readonly questions: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/InteractionQuestion";
                    };
                };
                readonly allow_accept_suggestion: {
                    readonly type: "boolean";
                    readonly description: "Allow suggestions declared in static questions, never agent-supplied values.";
                };
                readonly details_from: {
                    readonly type: "string";
                    readonly description: "Read evidence from a dependency declared on this check.";
                };
                readonly unattended: {
                    readonly type: "string";
                    readonly const: "return_needs_input";
                    readonly description: "Return a structured needs_input result for unattended runs.";
                };
                readonly instructions: {
                    readonly type: "string";
                    readonly description: "Additional instructions for AI-generated questions only.";
                };
                readonly reactions: {
                    readonly type: "object";
                    readonly properties: {
                        readonly field: {
                            readonly type: "string";
                        };
                        readonly map: {
                            readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                        };
                    };
                    readonly required: readonly ["field", "map"];
                    readonly additionalProperties: false;
                    readonly description: "Optional mapping from a verified output field to a reaction on the initiating message.";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
            };
            readonly required: readonly ["enabled"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly InteractionQuestion: {
            readonly type: "object";
            readonly properties: {
                readonly hint: {
                    readonly type: "string";
                    readonly description: "Short plain-text context shown with this question in the card and form.";
                };
                readonly id: {
                    readonly type: "string";
                };
                readonly type: {
                    readonly type: "string";
                    readonly enum: readonly ["single_choice", "multiple_choice", "text", "confirmation"];
                };
                readonly label: {
                    readonly type: "string";
                };
                readonly required: {
                    readonly type: "boolean";
                };
                readonly options: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly allow_custom: {
                    readonly type: "boolean";
                };
                readonly depends_on: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "IDs of earlier answers which invalidate this answer when changed.";
                };
                readonly suggestion: {
                    readonly type: "string";
                    readonly description: "Only configured text fields can offer an authored suggestion.";
                };
            };
            readonly required: readonly ["id", "type", "label"];
            readonly additionalProperties: false;
            readonly description: "One field in a human checkpoint";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly ConfigCheckType: {
            readonly type: "string";
            readonly enum: readonly ["ai", "decision", "command", "script", "http", "http_input", "http_client", "noop", "log", "memory", "github", "claude-code", "mcp", "human-input", "workflow", "git-checkout", "a2a", "utcp", "proof-admit", "proof-structural-inventory", "proof-catalog-revalidate", "proof-admitted-catalog", "governed-proof-inspect", "proof-project-reconcile"];
            readonly description: "Valid check types in configuration";
        };
        readonly DecisionConfig: {
            readonly type: "object";
            readonly properties: {
                readonly provider: {
                    readonly type: "string";
                    readonly enum: readonly ["google", "fireworks", "typesafe"];
                };
                readonly model: {
                    readonly type: "string";
                };
                readonly endpoint_env: {
                    readonly type: "string";
                    readonly description: "Name of a host environment variable containing the full decision endpoint.";
                };
                readonly api_key_env: {
                    readonly type: "string";
                };
                readonly timeout_ms: {
                    readonly type: "number";
                };
            };
            readonly required: readonly ["provider", "model"];
            readonly additionalProperties: false;
            readonly description: "Typed, single-call decisions. Requires Node.js 22.12 or newer at execution time.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,DecisionQuestion>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/DecisionQuestion";
            };
        };
        readonly DecisionQuestion: {
            readonly type: "object";
            readonly properties: {
                readonly type: {
                    readonly type: "string";
                    readonly enum: readonly ["boolean", "choice"];
                };
                readonly instructions: {
                    readonly type: "string";
                };
                readonly options: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                };
            };
            readonly required: readonly ["type", "instructions"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,McpServerConfig>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/McpServerConfig";
            };
        };
        readonly McpServerConfig: {
            readonly type: "object";
            readonly properties: {
                readonly command: {
                    readonly type: "string";
                    readonly description: "Command to execute (presence indicates stdio server)";
                };
                readonly args: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Arguments to pass to the command";
                };
                readonly env: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Environment variables for the MCP server";
                };
                readonly url: {
                    readonly type: "string";
                    readonly description: "URL endpoint (presence indicates external server)";
                };
                readonly transport: {
                    readonly type: "string";
                    readonly enum: readonly ["stdio", "sse", "http"];
                    readonly description: "Transport type";
                };
                readonly headers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "HTTP headers for SSE/HTTP transport (e.g. Authorization)";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow ID or path (presence indicates workflow tool)";
                };
                readonly inputs: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Inputs to pass to workflow";
                };
                readonly description: {
                    readonly type: "string";
                    readonly description: "Tool description for AI";
                };
                readonly allowedMethods: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Whitelist specific methods from this MCP server (supports wildcards like \"search_*\")";
                };
                readonly blockedMethods: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Block specific methods from this MCP server (supports wildcards like \"*_delete\")";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Unified MCP server/tool entry - type detected by which properties are present\n\nDetection logic (priority order): 1. Has `command` → stdio MCP server (external process) 2. Has `url` → SSE/HTTP MCP server (external endpoint) 3. Has `workflow` → workflow tool reference 4. Empty `{}` or just key → auto-detect from `tools:` section";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly EventTrigger: {
            readonly type: "string";
            readonly enum: readonly ["pr_opened", "pr_updated", "pr_closed", "issue_opened", "issue_comment", "manual", "schedule", "webhook_received", "slack_message", "telegram_message", "email_message", "whatsapp_message", "teams_message"];
            readonly description: "Valid event triggers for checks";
        };
        readonly AIProviderConfig: {
            readonly type: "object";
            readonly properties: {
                readonly intent_router: {
                    readonly type: "boolean";
                    readonly description: "Use the intent-router workflow's optional decision classifier before this LLM step.";
                };
                readonly skill: {
                    readonly type: "string";
                    readonly description: "Activate a pinned skill authorized for this check by VISOR_SKILL_POLICY.";
                };
                readonly skills: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Discover these automatic skills within the host grant, including standalone skills.";
                };
                readonly plugins: {
                    readonly type: "array";
                    readonly items: {
                        readonly anyOf: readonly [{
                            readonly type: "string";
                        }, {
                            readonly type: "object";
                            readonly properties: {
                                readonly name: {
                                    readonly type: "string";
                                };
                                readonly skills: {
                                    readonly type: "array";
                                    readonly items: {
                                        readonly type: "string";
                                    };
                                };
                            };
                            readonly required: readonly ["name", "skills"];
                            readonly additionalProperties: false;
                        }];
                    };
                    readonly description: "Discover authorized plugin skills, optionally selecting a subset by name.";
                };
                readonly provider: {
                    readonly type: "string";
                    readonly enum: readonly ["google", "anthropic", "openai", "bedrock", "mock"];
                    readonly description: "AI provider to use";
                };
                readonly model: {
                    readonly type: "string";
                    readonly description: "Model name to use";
                };
                readonly codex_execution_profile: {
                    readonly type: "string";
                    readonly enum: readonly ["luna-xhigh-readonly-v1", "luna-xhigh-isolated-writer-v1"];
                    readonly description: "Closed execution profile for ordinary governed Luna workers.";
                };
                readonly codex_working_directory_from: {
                    readonly type: "string";
                    readonly minLength: 1;
                    readonly description: "Exact dependency check id whose successful git-checkout output supplies the isolated writer worktree.";
                };
                readonly apiKey: {
                    readonly type: "string";
                    readonly description: "API key (usually from environment variables)";
                };
                readonly timeout: {
                    readonly type: "number";
                    readonly description: "Request timeout in milliseconds";
                };
                readonly max_iterations: {
                    readonly type: "number";
                    readonly description: "Maximum tool iterations for ProbeAgent";
                };
                readonly max_response_tokens: {
                    readonly type: readonly ["number", "string"];
                    readonly description: "Maximum generated tokens per agent turn. Supports Liquid expressions.";
                };
                readonly debug: {
                    readonly type: "boolean";
                    readonly description: "Enable debug mode";
                };
                readonly prompt_type: {
                    readonly type: "string";
                    readonly description: "Probe promptType to use (e.g., engineer, code-review, architect)";
                };
                readonly system_prompt: {
                    readonly type: "string";
                    readonly description: "System prompt (baseline preamble). Replaces legacy custom_prompt.";
                };
                readonly custom_prompt: {
                    readonly type: "string";
                    readonly description: "Probe customPrompt (baseline/system prompt) — deprecated, use system_prompt";
                };
                readonly skip_code_context: {
                    readonly type: "boolean";
                    readonly description: "Skip adding code context (diffs, files, PR info) to the prompt";
                };
                readonly skip_slack_context: {
                    readonly type: "boolean";
                    readonly description: "Skip adding Slack conversation context to the prompt (when running under Slack)";
                };
                readonly skip_transport_context: {
                    readonly type: "boolean";
                    readonly description: "Skip adding transport-specific context (e.g., GitHub PR/issue XML, Slack conversation XML) to the prompt. When true, this behaves like setting both skip_code_context and skip_slack_context to true, unless those are explicitly overridden.";
                };
                readonly mcpServers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CMcpServerConfig%3E";
                    readonly description: "MCP servers configuration";
                };
                readonly enableDelegate: {
                    readonly type: "boolean";
                    readonly description: "Enable the delegate tool for task distribution to subagents";
                };
                readonly enableTasks: {
                    readonly type: "boolean";
                    readonly description: "Enable task management for tracking multi-goal requests";
                };
                readonly retry: {
                    readonly $ref: "#/definitions/AIRetryConfig";
                    readonly description: "Retry configuration for this provider";
                };
                readonly fallback: {
                    readonly $ref: "#/definitions/AIFallbackConfig";
                    readonly description: "Fallback configuration for provider failures";
                };
                readonly allowEdit: {
                    readonly type: "boolean";
                    readonly description: "Enable Edit and Create tools for file modification (disabled by default for security)";
                };
                readonly allowedTools: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Filter allowed tools - supports whitelist, exclusion (!prefix), or raw AI mode (empty array)";
                };
                readonly remoteToolTimeoutMs: {
                    readonly type: "number";
                    readonly description: "Per-command limit for SSH AI tools in milliseconds. Defaults to 55,000.";
                    readonly minimum: 1;
                    readonly maximum: 1500000;
                    readonly multipleOf: 1;
                };
                readonly disableTools: {
                    readonly type: "boolean";
                    readonly description: "Disable all tools for raw AI mode (alternative to allowedTools: [])";
                };
                readonly allowBash: {
                    readonly type: "boolean";
                    readonly description: "Enable bash command execution (shorthand for bashConfig.enabled)";
                };
                readonly search_delegate_provider: {
                    readonly type: "string";
                    readonly description: "Override provider for search delegate sub-agents (e.g., 'google' for cheaper search)";
                };
                readonly search_delegate_model: {
                    readonly type: "string";
                    readonly description: "Override model for search delegate sub-agents (e.g., 'gemini-2.0-flash')";
                };
                readonly bashConfig: {
                    readonly $ref: "#/definitions/BashConfig";
                    readonly description: "Advanced bash command execution configuration";
                };
                readonly completion_prompt: {
                    readonly type: "string";
                    readonly description: "Completion prompt for post-completion validation/review (runs after attempt_completion)";
                };
                readonly completion_check: {
                    readonly $ref: "#/definitions/CompletionCheckConfig";
                    readonly description: "Omit to keep the existing completion prompt behavior.";
                };
                readonly assistant_completion_check: {
                    readonly type: "boolean";
                    readonly description: "Bind the built-in assistant's trusted completion policy and selected questions.";
                };
                readonly response_recovery: {
                    readonly anyOf: readonly [{
                        readonly type: "object";
                        readonly properties: {
                            readonly mode: {
                                readonly type: "string";
                                readonly const: "text";
                            };
                            readonly required_sections: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "string";
                                };
                            };
                            readonly read_only_tools: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "string";
                                };
                            };
                        };
                        readonly additionalProperties: false;
                        readonly patternProperties: {
                            readonly '^x-': {};
                        };
                    }, {
                        readonly type: "string";
                    }];
                    readonly description: "Contract for bounded assistant response recovery. Only name side-effect-free reads.";
                };
                readonly enable_scheduler: {
                    readonly type: "boolean";
                    readonly description: "Enable the schedule tool for scheduling workflow executions (requires scheduler configuration)";
                };
                readonly enableExecutePlan: {
                    readonly type: "boolean";
                    readonly description: "Enable the execute_plan DSL orchestration tool (replaces analyze_all when enabled)";
                };
                readonly ai_timeout: {
                    readonly type: "number";
                    readonly description: "Probe-level timeout in milliseconds for graceful wind-down (maxOperationTimeout). When set, Probe injects \"TIME LIMIT REACHED\" and gives bonus steps before hard abort. Defaults to (timeout - 90s) when not explicitly set. The main `timeout` field controls Visor's external hard kill (always active).";
                };
                readonly timeout_behavior: {
                    readonly type: "string";
                    readonly enum: readonly ["graceful", "negotiated"];
                    readonly description: "Timeout behavior: 'graceful' (default) injects wind-down message; 'negotiated' uses observer LLM to decide extensions";
                };
                readonly negotiated_timeout_budget: {
                    readonly type: "number";
                    readonly description: "Total extra time budget in ms for negotiated timeout extensions";
                };
                readonly negotiated_timeout_max_requests: {
                    readonly type: "number";
                    readonly description: "Maximum number of extension requests for negotiated timeout";
                };
                readonly negotiated_timeout_max_per_request: {
                    readonly type: "number";
                    readonly description: "Maximum time in ms per individual extension request";
                };
                readonly graceful_stop_deadline: {
                    readonly type: "number";
                    readonly description: "Wind-down deadline in ms for sub-agents after graceful stop is triggered";
                };
                readonly headers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Custom headers to include in AI provider HTTP requests (e.g., for API gateway session tracking). Values support env var resolution (e.g., \"${MY_VAR}\") and the special placeholder \"${OTEL_TRACE_ID}\" for the current OTEL trace ID.";
                };
            };
            readonly additionalProperties: false;
            readonly description: "AI provider configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AIRetryConfig: {
            readonly type: "object";
            readonly properties: {
                readonly maxRetries: {
                    readonly type: "number";
                    readonly description: "Maximum retry attempts (0-50)";
                };
                readonly initialDelay: {
                    readonly type: "number";
                    readonly description: "Initial delay in milliseconds (0-60000)";
                };
                readonly maxDelay: {
                    readonly type: "number";
                    readonly description: "Maximum delay cap in milliseconds (0-300000)";
                };
                readonly backoffFactor: {
                    readonly type: "number";
                    readonly description: "Exponential backoff multiplier (1-10)";
                };
                readonly retryableErrors: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Custom error patterns to retry on";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Retry configuration for AI provider calls";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AIFallbackConfig: {
            readonly type: "object";
            readonly properties: {
                readonly strategy: {
                    readonly type: "string";
                    readonly enum: readonly ["same-model", "same-provider", "any", "custom"];
                    readonly description: "Fallback strategy: 'same-model', 'same-provider', 'any', or 'custom'";
                };
                readonly providers: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/AIFallbackProviderConfig";
                    };
                    readonly description: "Array of fallback provider configurations";
                };
                readonly maxTotalAttempts: {
                    readonly type: "number";
                    readonly description: "Maximum total attempts across all providers";
                };
                readonly auto: {
                    readonly type: "boolean";
                    readonly description: "Enable automatic fallback using available environment variables";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Fallback configuration for AI providers";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AIFallbackProviderConfig: {
            readonly type: "object";
            readonly properties: {
                readonly provider: {
                    readonly type: "string";
                    readonly enum: readonly ["google", "anthropic", "openai", "bedrock"];
                    readonly description: "AI provider to use";
                };
                readonly model: {
                    readonly type: "string";
                    readonly description: "Model name to use";
                };
                readonly apiKey: {
                    readonly type: "string";
                    readonly description: "API key for this provider";
                };
                readonly maxRetries: {
                    readonly type: "number";
                    readonly description: "Per-provider retry override";
                };
                readonly region: {
                    readonly type: "string";
                    readonly description: "AWS region (for Bedrock)";
                };
                readonly accessKeyId: {
                    readonly type: "string";
                    readonly description: "AWS access key ID (for Bedrock)";
                };
                readonly secretAccessKey: {
                    readonly type: "string";
                    readonly description: "AWS secret access key (for Bedrock)";
                };
            };
            readonly required: readonly ["provider", "model"];
            readonly additionalProperties: false;
            readonly description: "Fallback provider configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly BashConfig: {
            readonly type: "object";
            readonly properties: {
                readonly allow: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Array of permitted command patterns (e.g., ['ls', 'git status'])";
                };
                readonly deny: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Array of blocked command patterns (e.g., ['rm -rf', 'sudo'])";
                };
                readonly disableDefaultAllow: {
                    readonly type: "boolean";
                    readonly description: "Disable default safe command list (use with caution)";
                };
                readonly disableDefaultDeny: {
                    readonly type: "boolean";
                    readonly description: "Disable default dangerous command blocklist (use with extreme caution)";
                };
                readonly timeout: {
                    readonly type: "number";
                    readonly description: "Execution timeout in milliseconds";
                };
                readonly workingDirectory: {
                    readonly type: "string";
                    readonly description: "Default working directory for command execution";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Bash command execution configuration for ProbeAgent Note: Use 'allowBash: true' in AIProviderConfig to enable bash execution";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly CompletionCheckConfig: {
            readonly type: "object";
            readonly properties: {
                readonly mode: {
                    readonly type: "string";
                    readonly enum: readonly ["always", "shadow", "conditional"];
                };
                readonly decision: {
                    readonly $ref: "#/definitions/DecisionConfig";
                };
                readonly questions: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                };
                readonly request: {
                    readonly type: "string";
                    readonly description: "Explicit user request. Never default to the fully assembled AI prompt.";
                };
                readonly evidence: {
                    readonly type: "string";
                    readonly description: "Explicit, sanitized evidence for the decision.";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Optional decision before the existing completion prompt.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly ClaudeCodeConfig: {
            readonly type: "object";
            readonly properties: {
                readonly allowedTools: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "List of allowed tools for Claude Code to use";
                };
                readonly maxTurns: {
                    readonly type: "number";
                    readonly description: "Maximum number of turns in conversation";
                };
                readonly systemPrompt: {
                    readonly type: "string";
                    readonly description: "System prompt for Claude Code";
                };
                readonly mcpServers: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CMcpServerConfig%3E";
                    readonly description: "MCP servers configuration";
                };
                readonly subagent: {
                    readonly type: "string";
                    readonly description: "Path to subagent script";
                };
                readonly enableDelegate: {
                    readonly type: "boolean";
                    readonly description: "Enable the delegate tool for task distribution to subagents";
                };
                readonly hooks: {
                    readonly type: "object";
                    readonly properties: {
                        readonly onStart: {
                            readonly type: "string";
                            readonly description: "Called when check starts";
                        };
                        readonly onEnd: {
                            readonly type: "string";
                            readonly description: "Called when check ends";
                        };
                        readonly onError: {
                            readonly type: "string";
                            readonly description: "Called when check encounters an error";
                        };
                    };
                    readonly additionalProperties: false;
                    readonly description: "Event hooks for lifecycle management";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
            };
            readonly additionalProperties: false;
            readonly description: "Claude Code configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly EnvConfig: {
            readonly type: "object";
            readonly additionalProperties: {
                readonly type: readonly ["string", "number", "boolean"];
            };
            readonly description: "Environment variable reference configuration";
        };
        readonly ClaimEmissionConfig: {
            readonly type: "object";
            readonly properties: {
                readonly claim: {
                    readonly type: "string";
                };
                readonly from: {
                    readonly type: "string";
                    readonly const: "output";
                };
            };
            readonly required: readonly ["claim", "from"];
            readonly additionalProperties: false;
            readonly description: "Publish the raw terminal provider output as an exact claim type/version.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly ClaimConsumptionConfig: {
            readonly type: "object";
            readonly properties: {
                readonly claim: {
                    readonly type: "string";
                };
                readonly cardinality: {
                    readonly type: "string";
                    readonly const: "one";
                    readonly description: "C1 root declarations require this explicitly; C2 templates default it to one.";
                };
                readonly as: {
                    readonly type: "string";
                    readonly description: "Immutable provider-context binding used by generated template checks.";
                };
            };
            readonly required: readonly ["claim"];
            readonly additionalProperties: false;
            readonly description: "Require one active candidate claim of an exact type/version.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly ExpansionConfig: {
            readonly type: "object";
            readonly properties: {
                readonly claim: {
                    readonly type: "string";
                    readonly description: "Catalog claim emitted by this same root check.";
                };
                readonly template: {
                    readonly type: "string";
                    readonly description: "Named subgraph template to instantiate for every keyed catalog item.";
                };
                readonly items_pointer: {
                    readonly type: "string";
                    readonly description: "RFC 6901 pointer from the catalog payload to its item array.";
                };
                readonly key_pointer: {
                    readonly type: "string";
                    readonly description: "RFC 6901 pointer, relative to one item, to its stable key.";
                };
                readonly item_claim: {
                    readonly type: "string";
                    readonly description: "Claim published by the controller for one schema-valid item.";
                };
                readonly coverage: {
                    readonly type: "object";
                    readonly properties: {
                        readonly outcome_claim: {
                            readonly type: "string";
                            readonly description: "Claim emitted exactly once by the template's terminal sink operation.";
                        };
                        readonly class_pointer: {
                            readonly type: "string";
                            readonly description: "RFC 6901 pointer from the outcome payload to its terminal class.";
                        };
                    };
                    readonly required: readonly ["outcome_claim", "class_pointer"];
                    readonly additionalProperties: false;
                    readonly description: "Optional deterministic terminal coverage projection for the selected catalog.";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
            };
            readonly required: readonly ["claim", "template", "items_pointer", "key_pointer", "item_claim"];
            readonly additionalProperties: false;
            readonly description: "Compile one terminal catalog claim into stable keyed template instances.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly WaitForExpansionConfig: {
            readonly type: "object";
            readonly properties: {
                readonly owner: {
                    readonly type: "string";
                    readonly description: "Sibling node in this template that owns the depth-2 expansion.";
                };
                readonly terminal_node: {
                    readonly type: "string";
                    readonly description: "Terminal node key in the owner's child template.";
                };
            };
            readonly required: readonly ["owner", "terminal_node"];
            readonly additionalProperties: false;
            readonly description: "Hold one parent-template node open until the terminal node of every current child instance produced by a sibling expansion has completed. This is deliberately limited to one sibling expansion owner and one child terminal node; it is not a general fan-in/cardinality declaration.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly CustomTemplateConfig: {
            readonly type: "object";
            readonly properties: {
                readonly file: {
                    readonly type: "string";
                    readonly description: "Path to custom template file (relative to config file or absolute)";
                };
                readonly content: {
                    readonly type: "string";
                    readonly description: "Raw template content as string";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Custom template configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly FailureConditions: {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/FailureCondition";
            };
            readonly description: "Collection of failure conditions";
        };
        readonly FailureCondition: {
            readonly anyOf: readonly [{
                readonly $ref: "#/definitions/SimpleFailureCondition";
            }, {
                readonly $ref: "#/definitions/ComplexFailureCondition";
            }];
            readonly description: "Failure condition - can be a simple expression string or complex object";
        };
        readonly SimpleFailureCondition: {
            readonly type: "string";
            readonly description: "Simple failure condition - just an expression string";
        };
        readonly ComplexFailureCondition: {
            readonly type: "object";
            readonly properties: {
                readonly condition: {
                    readonly type: "string";
                    readonly description: "Expression to evaluate using Function Constructor";
                };
                readonly message: {
                    readonly type: "string";
                    readonly description: "Human-readable message when condition is met";
                };
                readonly severity: {
                    readonly $ref: "#/definitions/FailureConditionSeverity";
                    readonly description: "Severity level of the failure";
                };
                readonly halt_execution: {
                    readonly type: "boolean";
                    readonly description: "Whether this condition should halt execution";
                };
            };
            readonly required: readonly ["condition"];
            readonly additionalProperties: false;
            readonly description: "Complex failure condition with additional metadata";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly FailureConditionSeverity: {
            readonly type: "string";
            readonly enum: readonly ["error", "warning", "info"];
            readonly description: "Failure condition severity levels";
        };
        readonly OnInitConfig: {
            readonly type: "object";
            readonly properties: {
                readonly run: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/OnInitRunItem";
                    };
                    readonly description: "Items to run before this check executes";
                };
                readonly run_js: {
                    readonly type: "string";
                    readonly description: "Dynamic init items: JS expression returning OnInitRunItem[]";
                };
                readonly transitions: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/TransitionRule";
                    };
                    readonly description: "Declarative transitions (optional, for advanced use cases)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Init routing configuration per check Runs BEFORE the check executes (preprocessing/setup)";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly OnInitRunItem: {
            readonly anyOf: readonly [{
                readonly $ref: "#/definitions/OnInitToolInvocation";
            }, {
                readonly $ref: "#/definitions/OnInitStepInvocation";
            }, {
                readonly $ref: "#/definitions/OnInitWorkflowInvocation";
            }, {
                readonly type: "string";
            }];
            readonly description: "Unified on_init run item - can be tool, step, workflow, or plain string";
        };
        readonly OnInitToolInvocation: {
            readonly type: "object";
            readonly properties: {
                readonly tool: {
                    readonly type: "string";
                    readonly description: "Tool name (must exist in tools: section)";
                };
                readonly with: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Arguments to pass to the tool (Liquid templates supported)";
                };
                readonly as: {
                    readonly type: "string";
                    readonly description: "Custom output name (defaults to tool name)";
                };
            };
            readonly required: readonly ["tool"];
            readonly additionalProperties: false;
            readonly description: "Invoke a custom tool (from tools: section)";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly OnInitStepInvocation: {
            readonly type: "object";
            readonly properties: {
                readonly step: {
                    readonly type: "string";
                    readonly description: "Step name (must exist in steps: section)";
                };
                readonly with: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Arguments to pass to the step (Liquid templates supported)";
                };
                readonly as: {
                    readonly type: "string";
                    readonly description: "Custom output name (defaults to step name)";
                };
            };
            readonly required: readonly ["step"];
            readonly additionalProperties: false;
            readonly description: "Invoke a helper step (regular check)";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly OnInitWorkflowInvocation: {
            readonly type: "object";
            readonly properties: {
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow ID or path";
                };
                readonly with: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Workflow inputs (Liquid templates supported)";
                };
                readonly as: {
                    readonly type: "string";
                    readonly description: "Custom output name (defaults to workflow name)";
                };
                readonly overrides: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CPartial%3Cinterface-src_types_config.ts-22237-39847-src_types_config.ts-0-73286%3E%3E";
                    readonly description: "Step overrides";
                };
                readonly output_mapping: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                    readonly description: "Output mapping";
                };
            };
            readonly required: readonly ["workflow"];
            readonly additionalProperties: false;
            readonly description: "Invoke a reusable workflow";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,Partial<interface-src_types_config.ts-22237-39847-src_types_config.ts-0-73286>>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/Partial%3Cinterface-src_types_config.ts-22237-39847-src_types_config.ts-0-73286%3E";
            };
        };
        readonly 'Partial<interface-src_types_config.ts-22237-39847-src_types_config.ts-0-73286>': {
            readonly type: "object";
            readonly additionalProperties: false;
        };
        readonly TransitionRule: {
            readonly type: "object";
            readonly properties: {
                readonly when: {
                    readonly type: "string";
                    readonly description: "JavaScript expression evaluated in the same sandbox as goto_js; truthy enables the rule.";
                };
                readonly to: {
                    readonly type: readonly ["string", "null"];
                    readonly description: "Target step ID, or null to explicitly prevent goto.";
                };
                readonly goto_event: {
                    readonly $ref: "#/definitions/EventTrigger";
                    readonly description: "Optional event override when performing goto.";
                };
            };
            readonly required: readonly ["when"];
            readonly additionalProperties: false;
            readonly description: "Declarative transition rule for on_* blocks.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly OnFailConfig: {
            readonly type: "object";
            readonly properties: {
                readonly retry: {
                    readonly $ref: "#/definitions/RetryPolicy";
                    readonly description: "Retry policy";
                };
                readonly run: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Remediation steps to run before reattempt";
                };
                readonly goto: {
                    readonly type: "string";
                    readonly description: "Jump back to an ancestor step (by id)";
                };
                readonly goto_event: {
                    readonly $ref: "#/definitions/EventTrigger";
                    readonly description: "Simulate a different event when performing goto (e.g., 'pr_updated')";
                };
                readonly goto_js: {
                    readonly type: "string";
                    readonly description: "Dynamic goto: JS expression returning step id or null";
                };
                readonly run_js: {
                    readonly type: "string";
                    readonly description: "Dynamic remediation list: JS expression returning string[]";
                };
                readonly transitions: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/TransitionRule";
                    };
                    readonly description: "Declarative transitions. Evaluated in order; first matching rule wins. If a rule's `to` is null, no goto occurs. When omitted or none match, the engine falls back to goto_js/goto for backward compatibility.";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Failure routing configuration per check";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly RetryPolicy: {
            readonly type: "object";
            readonly properties: {
                readonly max: {
                    readonly type: "number";
                    readonly description: "Maximum retry attempts (excluding the first attempt)";
                };
                readonly backoff: {
                    readonly $ref: "#/definitions/BackoffPolicy";
                    readonly description: "Backoff policy";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Retry policy for a step";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly BackoffPolicy: {
            readonly type: "object";
            readonly properties: {
                readonly mode: {
                    readonly type: "string";
                    readonly enum: readonly ["fixed", "exponential"];
                    readonly description: "Backoff mode";
                };
                readonly delay_ms: {
                    readonly type: "number";
                    readonly description: "Initial delay in milliseconds";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Backoff policy for retries";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly OnSuccessConfig: {
            readonly type: "object";
            readonly properties: {
                readonly run: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/OnSuccessRunItem";
                    };
                    readonly description: "Post-success steps to run - can be step names or rich invocations with arguments";
                };
                readonly goto: {
                    readonly type: "string";
                    readonly description: "Optional jump back to ancestor step (by id)";
                };
                readonly goto_event: {
                    readonly $ref: "#/definitions/EventTrigger";
                    readonly description: "Simulate a different event when performing goto (e.g., 'pr_updated')";
                };
                readonly goto_js: {
                    readonly type: "string";
                    readonly description: "Dynamic goto: JS expression returning step id or null";
                };
                readonly run_js: {
                    readonly type: "string";
                    readonly description: "Dynamic post-success steps: JS expression returning string[]";
                };
                readonly transitions: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/TransitionRule";
                    };
                    readonly description: "Declarative transitions (see OnFailConfig.transitions).";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Success routing configuration per check";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly OnSuccessRunItem: {
            readonly anyOf: readonly [{
                readonly type: "string";
            }, {
                readonly $ref: "#/definitions/OnInitStepInvocation";
            }, {
                readonly $ref: "#/definitions/OnInitWorkflowInvocation";
            }];
            readonly description: "Success routing run item - can be step name, step with args, or workflow with args";
        };
        readonly OnFinishConfig: {
            readonly type: "object";
            readonly properties: {
                readonly run: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Post-finish steps to run";
                };
                readonly goto: {
                    readonly type: "string";
                    readonly description: "Optional jump back to ancestor step (by id)";
                };
                readonly goto_event: {
                    readonly $ref: "#/definitions/EventTrigger";
                    readonly description: "Simulate a different event when performing goto (e.g., 'pr_updated')";
                };
                readonly goto_js: {
                    readonly type: "string";
                    readonly description: "Dynamic goto: JS expression returning step id or null";
                };
                readonly run_js: {
                    readonly type: "string";
                    readonly description: "Dynamic post-finish steps: JS expression returning string[]";
                };
                readonly transitions: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/TransitionRule";
                    };
                    readonly description: "Declarative transitions (see OnFailConfig.transitions).";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Finish routing configuration for forEach checks Runs once after ALL iterations of forEach and ALL dependent checks complete";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly StepPolicyOverride: {
            readonly type: "object";
            readonly properties: {
                readonly require: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }];
                    readonly description: "Required role(s) - any of these roles suffices";
                };
                readonly deny: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Explicit deny for roles";
                };
                readonly rule: {
                    readonly type: "string";
                    readonly description: "Custom OPA rule path for this step";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,ClaimTypeConfig>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/ClaimTypeConfig";
            };
        };
        readonly ClaimTypeConfig: {
            readonly type: "object";
            readonly properties: {
                readonly schema: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "JSON Schema used for strict candidate publication validation.";
                };
            };
            readonly required: readonly ["schema"];
            readonly additionalProperties: false;
            readonly description: "A schema-bound candidate claim declaration.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,SubgraphConfig>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/SubgraphConfig";
            };
        };
        readonly SubgraphConfig: {
            readonly type: "object";
            readonly properties: {
                readonly input: {
                    readonly $ref: "#/definitions/SubgraphInputConfig";
                };
                readonly checks: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CCheckConfig%3E";
                };
            };
            readonly required: readonly ["input", "checks"];
            readonly additionalProperties: false;
            readonly description: "A statically compiled, one-level generated subgraph template.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SubgraphInputConfig: {
            readonly type: "object";
            readonly properties: {
                readonly name: {
                    readonly type: "string";
                };
                readonly claim: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["name", "claim"];
            readonly additionalProperties: false;
            readonly description: "One externally supplied claim binding for a generated subgraph template.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly OutputConfig: {
            readonly type: "object";
            readonly properties: {
                readonly pr_comment: {
                    readonly $ref: "#/definitions/PrCommentOutput";
                    readonly description: "PR comment configuration";
                };
                readonly file_comment: {
                    readonly $ref: "#/definitions/FileCommentOutput";
                    readonly description: "File comment configuration (optional)";
                };
                readonly github_checks: {
                    readonly $ref: "#/definitions/GitHubCheckOutput";
                    readonly description: "GitHub check runs configuration (optional)";
                };
                readonly suppressionEnabled: {
                    readonly type: "boolean";
                    readonly description: "Whether to enable issue suppression via visor-disable comments (default: true)";
                };
            };
            readonly required: readonly ["pr_comment"];
            readonly additionalProperties: false;
            readonly description: "Output configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly PrCommentOutput: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Whether PR comments are enabled";
                };
                readonly format: {
                    readonly $ref: "#/definitions/ConfigOutputFormat";
                    readonly description: "Format of the output";
                };
                readonly group_by: {
                    readonly $ref: "#/definitions/GroupByOption";
                    readonly description: "How to group the results";
                };
                readonly collapse: {
                    readonly type: "boolean";
                    readonly description: "Whether to collapse sections by default";
                };
                readonly debug: {
                    readonly $ref: "#/definitions/DebugConfig";
                    readonly description: "Debug mode configuration (optional)";
                };
            };
            readonly required: readonly ["format", "group_by", "collapse"];
            readonly additionalProperties: false;
            readonly description: "PR comment output configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly ConfigOutputFormat: {
            readonly type: "string";
            readonly enum: readonly ["table", "json", "markdown", "sarif"];
            readonly description: "Valid output formats";
        };
        readonly GroupByOption: {
            readonly type: "string";
            readonly enum: readonly ["check", "file", "severity", "group"];
            readonly description: "Valid grouping options";
        };
        readonly DebugConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable debug mode";
                };
                readonly includePrompts: {
                    readonly type: "boolean";
                    readonly description: "Include AI prompts in debug output";
                };
                readonly includeRawResponses: {
                    readonly type: "boolean";
                    readonly description: "Include raw AI responses in debug output";
                };
                readonly includeTiming: {
                    readonly type: "boolean";
                    readonly description: "Include timing information";
                };
                readonly includeProviderInfo: {
                    readonly type: "boolean";
                    readonly description: "Include provider information";
                };
            };
            readonly required: readonly ["enabled", "includePrompts", "includeRawResponses", "includeTiming", "includeProviderInfo"];
            readonly additionalProperties: false;
            readonly description: "Debug mode configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly FileCommentOutput: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Whether file comments are enabled";
                };
                readonly inline: {
                    readonly type: "boolean";
                    readonly description: "Whether to show inline comments";
                };
            };
            readonly required: readonly ["enabled", "inline"];
            readonly additionalProperties: false;
            readonly description: "File comment output configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly GitHubCheckOutput: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Whether GitHub check runs are enabled";
                };
                readonly per_check: {
                    readonly type: "boolean";
                    readonly description: "Whether to create individual check runs per configured check";
                };
                readonly name_prefix: {
                    readonly type: "string";
                    readonly description: "Custom name prefix for check runs";
                };
            };
            readonly required: readonly ["enabled", "per_check"];
            readonly additionalProperties: false;
            readonly description: "GitHub Check Runs output configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly HttpServerConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Whether HTTP server is enabled";
                };
                readonly port: {
                    readonly type: "number";
                    readonly description: "Port to listen on";
                };
                readonly host: {
                    readonly type: "string";
                    readonly description: "Host/IP to bind to (defaults to 0.0.0.0)";
                };
                readonly tls: {
                    readonly $ref: "#/definitions/TlsConfig";
                    readonly description: "TLS/SSL configuration for HTTPS";
                };
                readonly auth: {
                    readonly $ref: "#/definitions/HttpAuthConfig";
                    readonly description: "Authentication configuration";
                };
                readonly endpoints: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/HttpEndpointConfig";
                    };
                    readonly description: "HTTP endpoints configuration";
                };
            };
            readonly required: readonly ["enabled", "port"];
            readonly additionalProperties: false;
            readonly description: "HTTP server configuration for receiving webhooks";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly TlsConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable TLS/HTTPS";
                };
                readonly cert: {
                    readonly type: "string";
                    readonly description: "Path to TLS certificate file or certificate content";
                };
                readonly key: {
                    readonly type: "string";
                    readonly description: "Path to TLS key file or key content";
                };
                readonly ca: {
                    readonly type: "string";
                    readonly description: "Path to CA certificate file or CA content (optional)";
                };
                readonly rejectUnauthorized: {
                    readonly type: "boolean";
                    readonly description: "Reject unauthorized connections (default: true)";
                };
            };
            readonly required: readonly ["enabled"];
            readonly additionalProperties: false;
            readonly description: "TLS/SSL configuration for HTTPS server";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly HttpAuthConfig: {
            readonly type: "object";
            readonly properties: {
                readonly type: {
                    readonly type: "string";
                    readonly enum: readonly ["bearer_token", "hmac", "basic", "none"];
                    readonly description: "Authentication type";
                };
                readonly secret: {
                    readonly type: "string";
                    readonly description: "Secret or token for authentication";
                };
                readonly username: {
                    readonly type: "string";
                    readonly description: "Username for basic auth";
                };
                readonly password: {
                    readonly type: "string";
                    readonly description: "Password for basic auth";
                };
            };
            readonly required: readonly ["type"];
            readonly additionalProperties: false;
            readonly description: "HTTP server authentication configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly HttpEndpointConfig: {
            readonly type: "object";
            readonly properties: {
                readonly path: {
                    readonly type: "string";
                    readonly description: "Path for the webhook endpoint";
                };
                readonly transform: {
                    readonly type: "string";
                    readonly description: "Optional transform template (Liquid) for the received data";
                };
                readonly name: {
                    readonly type: "string";
                    readonly description: "Optional name/ID for this endpoint";
                };
            };
            readonly required: readonly ["path"];
            readonly additionalProperties: false;
            readonly description: "HTTP server endpoint configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly MemoryConfig: {
            readonly type: "object";
            readonly properties: {
                readonly storage: {
                    readonly type: "string";
                    readonly enum: readonly ["memory", "file"];
                    readonly description: "Storage mode: \"memory\" (in-memory, default) or \"file\" (persistent)";
                };
                readonly format: {
                    readonly type: "string";
                    readonly enum: readonly ["json", "csv"];
                    readonly description: "Storage format (only for file storage, default: json)";
                };
                readonly file: {
                    readonly type: "string";
                    readonly description: "File path (required if storage: file)";
                };
                readonly namespace: {
                    readonly type: "string";
                    readonly description: "Default namespace (default: \"default\")";
                };
                readonly auto_load: {
                    readonly type: "boolean";
                    readonly description: "Auto-load on startup (default: true if storage: file)";
                };
                readonly auto_save: {
                    readonly type: "boolean";
                    readonly description: "Auto-save after operations (default: true if storage: file)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Memory storage configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly TagFilter: {
            readonly type: "object";
            readonly properties: {
                readonly include: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Tags that checks must have to be included (ANY match)";
                };
                readonly exclude: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Tags that will exclude checks if present (ANY match)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Tag filter configuration for selective check execution";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly RoutingDefaults: {
            readonly type: "object";
            readonly properties: {
                readonly max_loops: {
                    readonly type: "number";
                    readonly description: "Per-scope cap on routing transitions (success + failure)";
                };
                readonly defaults: {
                    readonly type: "object";
                    readonly properties: {
                        readonly on_fail: {
                            readonly $ref: "#/definitions/OnFailConfig";
                        };
                    };
                    readonly additionalProperties: false;
                    readonly description: "Default policies applied to checks (step-level overrides take precedence)";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
            };
            readonly additionalProperties: false;
            readonly description: "Global routing defaults";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly LimitsConfig: {
            readonly type: "object";
            readonly properties: {
                readonly max_runs_per_check: {
                    readonly type: "number";
                    readonly description: "Maximum number of executions per check within a single engine run. Applies to each distinct scope independently for forEach item executions. Set to 0 or negative to disable. Default: 50.";
                };
                readonly max_workflow_depth: {
                    readonly type: "number";
                    readonly description: "Maximum nesting depth for workflows executed by the state machine engine. Nested workflows are invoked by the workflow provider; this limit prevents accidental infinite recursion. Default: 3.";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Global engine limits";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly WorkspaceConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable workspace isolation (default: true when config present)";
                };
                readonly base_path: {
                    readonly type: "string";
                    readonly description: "Base path for workspaces (default: /tmp/visor-workspaces)";
                };
                readonly name: {
                    readonly type: "string";
                    readonly description: "Workspace directory name (defaults to session id)";
                };
                readonly main_project_name: {
                    readonly type: "string";
                    readonly description: "Main project folder name inside the workspace (defaults to original directory name)";
                };
                readonly cleanup_on_exit: {
                    readonly type: "boolean";
                    readonly description: "Clean up workspace on exit (default: true)";
                };
                readonly include_main_project: {
                    readonly type: "boolean";
                    readonly description: "Include main project worktree in AI allowed folders (default: false)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Workspace isolation configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,SandboxConfig>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/SandboxConfig";
            };
        };
        readonly SandboxConfig: {
            readonly type: "object";
            readonly properties: {
                readonly engine: {
                    readonly type: "string";
                    readonly enum: readonly ["docker", "bubblewrap", "seatbelt"];
                    readonly description: "Sandbox engine type: 'docker' (default), 'bubblewrap' (Linux namespaces), or 'seatbelt' (macOS sandbox-exec)";
                };
                readonly transport: {
                    readonly anyOf: readonly [{
                        readonly $ref: "#/definitions/SshTransportConfig";
                    }, {
                        readonly type: "object";
                        readonly properties: {
                            readonly type: {
                                readonly type: "string";
                                readonly const: "socket";
                            };
                            readonly path: {
                                readonly type: "string";
                            };
                            readonly target: {
                                readonly type: "string";
                            };
                        };
                        readonly required: readonly ["type", "path", "target"];
                        readonly additionalProperties: false;
                        readonly patternProperties: {
                            readonly '^x-': {};
                        };
                    }];
                    readonly description: "Remote execution is opt-in. SSH is supported only with Bubblewrap.";
                };
                readonly image: {
                    readonly type: "string";
                    readonly description: "Docker image to use (e.g., \"node:20-alpine\")";
                };
                readonly dockerfile: {
                    readonly type: "string";
                    readonly description: "Path to Dockerfile (relative to config file or absolute)";
                };
                readonly dockerfile_inline: {
                    readonly type: "string";
                    readonly description: "Inline Dockerfile content";
                };
                readonly compose: {
                    readonly type: "string";
                    readonly description: "Path to docker-compose file";
                };
                readonly service: {
                    readonly type: "string";
                    readonly description: "Service name within the compose file";
                };
                readonly workdir: {
                    readonly type: "string";
                    readonly description: "Working directory inside container (default: /workspace)";
                };
                readonly env_passthrough: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Glob patterns for host env vars to forward into sandbox";
                };
                readonly network: {
                    readonly type: "boolean";
                    readonly description: "Enable/disable network access (default: true)";
                };
                readonly read_only: {
                    readonly type: "boolean";
                    readonly description: "Mount repo as read-only (default: false)";
                };
                readonly resources: {
                    readonly $ref: "#/definitions/SandboxResourceConfig";
                    readonly description: "Resource limits";
                };
                readonly visor_path: {
                    readonly type: "string";
                    readonly description: "Where visor is mounted inside container (default: /opt/visor)";
                };
                readonly cache: {
                    readonly $ref: "#/definitions/SandboxCacheConfig";
                    readonly description: "Cache volume configuration";
                };
                readonly bind_paths: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/SandboxBindPath";
                    };
                    readonly description: "Additional host paths to bind-mount into the sandbox";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Configuration for a single sandbox environment";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SshTransportConfig: {
            readonly type: "object";
            readonly properties: {
                readonly type: {
                    readonly type: "string";
                    readonly const: "ssh";
                };
                readonly host: {
                    readonly type: "string";
                    readonly description: "DNS name or IP address of the remote Linux host.";
                };
                readonly user: {
                    readonly type: "string";
                    readonly description: "Unprivileged account on the remote host.";
                };
                readonly identity_file: {
                    readonly type: "string";
                    readonly description: "Absolute path to the client identity on the Visor host.";
                };
                readonly known_hosts_file: {
                    readonly type: "string";
                    readonly description: "Absolute path to a pinned known_hosts file on the Visor host.";
                };
                readonly port: {
                    readonly type: "number";
                    readonly description: "SSH server port.";
                    readonly minimum: 1;
                    readonly maximum: 65535;
                    readonly multipleOf: 1;
                };
                readonly workspace_root: {
                    readonly type: "string";
                    readonly description: "Private parent directory on the remote host for per-run workspaces.";
                };
                readonly resource_slice: {
                    readonly type: "string";
                    readonly description: "Operator-provisioned top-level systemd user slice shared across remote workspaces.";
                };
                readonly exclusive: {
                    readonly type: "boolean";
                    readonly description: "Refuse overlapping commands sharing this private workspace root.";
                };
                readonly source: {
                    readonly type: "string";
                    readonly description: "Trusted pre-staged directory on the remote host.";
                };
                readonly source_mode: {
                    readonly type: "string";
                    readonly enum: readonly ["copy", "readonly"];
                    readonly description: "Copy source into each workspace (default) or mount it read-only at /seed for commands.";
                };
            };
            readonly required: readonly ["type", "host", "user", "identity_file", "known_hosts_file"];
            readonly additionalProperties: false;
            readonly description: "Fixed SSH destination selected by the operator, never by workflow inputs.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SandboxResourceConfig: {
            readonly type: "object";
            readonly properties: {
                readonly memory: {
                    readonly type: "string";
                    readonly description: "Memory limit (e.g., \"512m\", \"2g\")";
                };
                readonly cpu: {
                    readonly type: "number";
                    readonly description: "CPU limit (e.g., 1.0, 0.5)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Resource limits for sandbox containers";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SandboxCacheConfig: {
            readonly type: "object";
            readonly properties: {
                readonly prefix: {
                    readonly type: "string";
                    readonly description: "Liquid template for cache scope prefix (default: git branch)";
                };
                readonly fallback_prefix: {
                    readonly type: "string";
                    readonly description: "Fallback prefix when current prefix has no cache";
                };
                readonly paths: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Paths inside the container to cache";
                };
                readonly ttl: {
                    readonly type: "string";
                    readonly description: "Time-to-live for cache volumes (e.g., \"7d\", \"24h\")";
                };
                readonly max_scopes: {
                    readonly type: "number";
                    readonly description: "Maximum number of cache scopes to keep";
                };
            };
            readonly required: readonly ["paths"];
            readonly additionalProperties: false;
            readonly description: "Cache configuration for sandbox volumes";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SandboxBindPath: {
            readonly type: "object";
            readonly properties: {
                readonly host: {
                    readonly type: "string";
                    readonly description: "Host path (supports ~ prefix for home directory)";
                };
                readonly container: {
                    readonly type: "string";
                    readonly description: "Container path (defaults to resolved host path)";
                };
                readonly read_only: {
                    readonly type: "boolean";
                    readonly description: "Mount as read-only (default: true)";
                };
            };
            readonly required: readonly ["host"];
            readonly additionalProperties: false;
            readonly description: "Additional host path to bind-mount into the sandbox";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SandboxDefaults: {
            readonly type: "object";
            readonly properties: {
                readonly env_passthrough: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Base env var patterns for all sandboxes (replaces hardcoded defaults when set)";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SlackConfig: {
            readonly type: "object";
            readonly properties: {
                readonly version: {
                    readonly type: "string";
                    readonly description: "Slack API version";
                };
                readonly mentions: {
                    readonly type: "string";
                    readonly description: "Mention handling: 'all', 'direct', etc.";
                };
                readonly threads: {
                    readonly type: "string";
                    readonly description: "Thread handling: 'required', 'optional', etc.";
                };
                readonly allow_bot_messages: {
                    readonly type: "boolean";
                    readonly description: "Allow bot_message events to trigger runs (default: false)";
                };
                readonly show_raw_output: {
                    readonly type: "boolean";
                    readonly description: "Show raw output in Slack responses";
                };
                readonly telemetry: {
                    readonly $ref: "#/definitions/SlackTelemetryConfig";
                    readonly description: "Append telemetry identifiers to Slack replies.";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Slack configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SlackTelemetryConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable telemetry ID suffix in Slack messages";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly TelegramConfig: {
            readonly type: "object";
            readonly properties: {
                readonly bot_token: {
                    readonly type: "string";
                    readonly description: "Bot token from";
                };
                readonly polling_timeout: {
                    readonly type: "number";
                    readonly description: "Polling timeout in seconds for getUpdates (default: 30)";
                };
                readonly chat_allowlist: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: readonly ["string", "number"];
                    };
                    readonly description: "Chat/group allowlist - numeric chat IDs that the bot responds in";
                };
                readonly require_mention: {
                    readonly type: "boolean";
                    readonly description: "In groups, only respond when";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow to run when a message is received";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly EmailConfig: {
            readonly type: "object";
            readonly properties: {
                readonly receive: {
                    readonly type: "object";
                    readonly properties: {
                        readonly type: {
                            readonly type: "string";
                            readonly enum: readonly ["imap", "resend"];
                            readonly description: "Backend type: 'imap' (universal) or 'resend' (managed webhook)";
                        };
                        readonly host: {
                            readonly type: "string";
                            readonly description: "IMAP server hostname";
                        };
                        readonly port: {
                            readonly type: "number";
                            readonly description: "IMAP server port (default: 993)";
                        };
                        readonly auth: {
                            readonly type: "object";
                            readonly properties: {
                                readonly user: {
                                    readonly type: "string";
                                };
                                readonly pass: {
                                    readonly type: "string";
                                };
                            };
                            readonly additionalProperties: false;
                            readonly description: "IMAP auth credentials";
                            readonly patternProperties: {
                                readonly '^x-': {};
                            };
                        };
                        readonly secure: {
                            readonly type: "boolean";
                            readonly description: "Use TLS (default: true)";
                        };
                        readonly poll_interval: {
                            readonly type: "number";
                            readonly description: "Polling interval in seconds when IDLE not available (default: 30)";
                        };
                        readonly folder: {
                            readonly type: "string";
                            readonly description: "IMAP folder to monitor (default: 'INBOX')";
                        };
                        readonly mark_read: {
                            readonly type: "boolean";
                            readonly description: "Mark processed messages as read (default: true)";
                        };
                        readonly api_key: {
                            readonly type: "string";
                            readonly description: "Resend API key (for type: 'resend')";
                        };
                        readonly webhook_secret: {
                            readonly type: "string";
                            readonly description: "Resend webhook secret for signature verification";
                        };
                    };
                    readonly additionalProperties: false;
                    readonly description: "Receive backend configuration";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly send: {
                    readonly type: "object";
                    readonly properties: {
                        readonly type: {
                            readonly type: "string";
                            readonly enum: readonly ["smtp", "resend"];
                            readonly description: "Backend type: 'smtp' (universal) or 'resend' (managed API)";
                        };
                        readonly host: {
                            readonly type: "string";
                            readonly description: "SMTP server hostname";
                        };
                        readonly port: {
                            readonly type: "number";
                            readonly description: "SMTP server port (default: 587)";
                        };
                        readonly auth: {
                            readonly type: "object";
                            readonly properties: {
                                readonly user: {
                                    readonly type: "string";
                                };
                                readonly pass: {
                                    readonly type: "string";
                                };
                            };
                            readonly additionalProperties: false;
                            readonly description: "SMTP auth credentials";
                            readonly patternProperties: {
                                readonly '^x-': {};
                            };
                        };
                        readonly secure: {
                            readonly type: "boolean";
                            readonly description: "Use TLS (default: true)";
                        };
                        readonly from: {
                            readonly type: "string";
                            readonly description: "Default sender address (e.g., \"Bot <bot@example.com>\")";
                        };
                        readonly api_key: {
                            readonly type: "string";
                            readonly description: "Resend API key (for type: 'resend')";
                        };
                    };
                    readonly additionalProperties: false;
                    readonly description: "Send backend configuration";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly allowlist: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Only process emails from these senders";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow to run when an email is received";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly WhatsAppConfig: {
            readonly type: "object";
            readonly properties: {
                readonly access_token: {
                    readonly type: "string";
                    readonly description: "WhatsApp Cloud API access token (or WHATSAPP_ACCESS_TOKEN env var)";
                };
                readonly phone_number_id: {
                    readonly type: "string";
                    readonly description: "Phone Number ID from Meta Business Suite (or WHATSAPP_PHONE_NUMBER_ID env var)";
                };
                readonly app_secret: {
                    readonly type: "string";
                    readonly description: "Meta App Secret for webhook signature verification (or WHATSAPP_APP_SECRET env var)";
                };
                readonly verify_token: {
                    readonly type: "string";
                    readonly description: "Verify token for webhook subscription challenge (or WHATSAPP_VERIFY_TOKEN env var)";
                };
                readonly api_version: {
                    readonly type: "string";
                    readonly description: "Graph API version (default: 'v21.0')";
                };
                readonly port: {
                    readonly type: "number";
                    readonly description: "Port for webhook HTTP server (default: 8443)";
                };
                readonly host: {
                    readonly type: "string";
                    readonly description: "Host for webhook HTTP server (default: '0.0.0.0')";
                };
                readonly phone_allowlist: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Phone number allowlist — only respond to these numbers";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow to run when a message is received";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly TeamsConfig: {
            readonly type: "object";
            readonly properties: {
                readonly app_id: {
                    readonly type: "string";
                    readonly description: "Azure AD App (client) ID (or TEAMS_APP_ID env var)";
                };
                readonly app_password: {
                    readonly type: "string";
                    readonly description: "Azure AD App client secret (or TEAMS_APP_PASSWORD env var)";
                };
                readonly tenant_id: {
                    readonly type: "string";
                    readonly description: "Azure AD Tenant ID for single-tenant apps (or TEAMS_TENANT_ID env var)";
                };
                readonly port: {
                    readonly type: "number";
                    readonly description: "Port for webhook HTTP server (default: 3978)";
                };
                readonly host: {
                    readonly type: "string";
                    readonly description: "Host for webhook HTTP server (default: '0.0.0.0')";
                };
                readonly user_allowlist: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "User ID allowlist — only respond to these AAD user IDs";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow to run when a message is received";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SchedulerConfig: {
            readonly type: "object";
            readonly properties: {
                readonly pause_after_failures: {
                    readonly type: "number";
                    readonly description: "Pause recurring schedules after this many consecutive failures. Default 3, 0 keeps future runs active.";
                };
                readonly recover_missed_ticks: {
                    readonly type: "boolean";
                    readonly description: "Recover missed cron ticks while running, coalescing overlapping callbacks per job. Default false.";
                };
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable/disable the scheduler (default: true)";
                };
                readonly storage: {
                    readonly type: "object";
                    readonly properties: {
                        readonly path: {
                            readonly type: "string";
                            readonly description: "Path to schedules JSON file (legacy, triggers auto-migration)";
                        };
                        readonly driver: {
                            readonly type: "string";
                            readonly enum: readonly ["sqlite", "postgresql", "mysql", "mssql"];
                            readonly description: "Database driver (default: 'sqlite')";
                        };
                        readonly connection: {
                            readonly $ref: "#/definitions/SchedulerStorageConnectionConfig";
                            readonly description: "Database connection configuration";
                        };
                    };
                    readonly additionalProperties: false;
                    readonly description: "Storage configuration";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly ha: {
                    readonly $ref: "#/definitions/SchedulerHAConfig";
                    readonly description: "High-availability configuration for multi-node deployments";
                };
                readonly limits: {
                    readonly $ref: "#/definitions/SchedulerLimitsConfig";
                    readonly description: "Limits for dynamic schedules";
                };
                readonly default_timezone: {
                    readonly type: "string";
                    readonly description: "Default timezone (IANA format, e.g., \"America/New_York\")";
                };
                readonly check_interval_ms: {
                    readonly type: "number";
                    readonly description: "Check interval in milliseconds (default: 60000)";
                };
                readonly permissions: {
                    readonly $ref: "#/definitions/SchedulerPermissionsConfig";
                    readonly description: "Permissions for dynamic schedule creation (via AI tool)";
                };
                readonly cron: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CStaticCronJob%3E";
                    readonly description: "Static cron jobs defined in configuration (always executed)";
                };
                readonly on_message: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CSlackMessageTrigger%3E";
                    readonly description: "Slack message triggers for reactive workflow execution";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Scheduler configuration for workflow scheduling";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SchedulerStorageConnectionConfig: {
            readonly type: "object";
            readonly properties: {
                readonly filename: {
                    readonly type: "string";
                    readonly description: "SQLite database file path (default: '.visor/schedules.db')";
                };
                readonly host: {
                    readonly type: "string";
                    readonly description: "Database host (PostgreSQL/MySQL/MSSQL)";
                };
                readonly port: {
                    readonly type: "number";
                    readonly description: "Database port (PostgreSQL/MySQL/MSSQL)";
                };
                readonly database: {
                    readonly type: "string";
                    readonly description: "Database name (PostgreSQL/MySQL/MSSQL)";
                };
                readonly user: {
                    readonly type: "string";
                    readonly description: "Database user (PostgreSQL/MySQL/MSSQL)";
                };
                readonly password: {
                    readonly type: "string";
                    readonly description: "Database password (PostgreSQL/MySQL/MSSQL)";
                };
                readonly ssl: {
                    readonly anyOf: readonly [{
                        readonly type: "boolean";
                    }, {
                        readonly $ref: "#/definitions/SchedulerSslConfig";
                    }];
                    readonly description: "SSL/TLS configuration (PostgreSQL/MySQL/MSSQL)";
                };
                readonly connection_string: {
                    readonly type: "string";
                    readonly description: "Connection string URL (e.g., postgresql://user:pass@host/db)";
                };
                readonly pool: {
                    readonly type: "object";
                    readonly properties: {
                        readonly min: {
                            readonly type: "number";
                        };
                        readonly max: {
                            readonly type: "number";
                        };
                    };
                    readonly additionalProperties: false;
                    readonly description: "Connection pool configuration";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
            };
            readonly additionalProperties: false;
            readonly description: "Scheduler storage connection configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SchedulerSslConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable SSL (default: true when SslConfig object is provided)";
                };
                readonly reject_unauthorized: {
                    readonly type: "boolean";
                    readonly description: "Reject unauthorized certificates (default: true)";
                };
                readonly ca: {
                    readonly type: "string";
                    readonly description: "Path to CA certificate PEM file";
                };
                readonly cert: {
                    readonly type: "string";
                    readonly description: "Path to client certificate PEM file";
                };
                readonly key: {
                    readonly type: "string";
                    readonly description: "Path to client key PEM file";
                };
            };
            readonly additionalProperties: false;
            readonly description: "SSL/TLS configuration for scheduler database connections";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SchedulerHAConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable distributed locking for multi-node deployments (default: false)";
                };
                readonly node_id: {
                    readonly type: "string";
                    readonly description: "Unique node identifier (default: hostname-pid)";
                };
                readonly lock_ttl: {
                    readonly type: "number";
                    readonly description: "Lock time-to-live in seconds (default: 60)";
                };
                readonly heartbeat_interval: {
                    readonly type: "number";
                    readonly description: "Heartbeat interval for lock renewal in seconds (default: 15)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Scheduler high-availability configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SchedulerLimitsConfig: {
            readonly type: "object";
            readonly properties: {
                readonly max_per_user: {
                    readonly type: "number";
                    readonly description: "Maximum schedules per user (default: 25)";
                };
                readonly max_recurring_per_user: {
                    readonly type: "number";
                    readonly description: "Maximum recurring schedules per user (default: 10)";
                };
                readonly max_global: {
                    readonly type: "number";
                    readonly description: "Maximum total schedules (default: 1000)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Scheduler limits configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly SchedulerPermissionsConfig: {
            readonly type: "object";
            readonly properties: {
                readonly allow_personal: {
                    readonly type: "boolean";
                    readonly description: "Allow personal schedules (via DM or CLI)";
                };
                readonly allow_channel: {
                    readonly type: "boolean";
                    readonly description: "Allow channel schedules (in Slack channels)";
                };
                readonly allow_dm: {
                    readonly type: "boolean";
                    readonly description: "Allow DM schedules (to specific users)";
                };
                readonly allowed_workflows: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "List of allowed workflow patterns (glob-style, e.g., \"report-*\")";
                };
                readonly denied_workflows: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "List of denied workflow patterns";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Scheduler permissions for dynamic schedule creation";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,StaticCronJob>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/StaticCronJob";
            };
        };
        readonly StaticCronJob: {
            readonly type: "object";
            readonly properties: {
                readonly ask_slack_user: {
                    readonly type: "string";
                    readonly description: "Static Slack user ID for decisions during this named workflow. Requires Slack Socket Mode.";
                };
                readonly schedule: {
                    readonly type: "string";
                    readonly description: "Cron expression (e.g., \"0 9 * * 1\" for every Monday at 9am)";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow/check ID to run. Omit to treat inputs.text as a user message through the full pipeline.";
                };
                readonly inputs: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Optional workflow inputs";
                };
                readonly output: {
                    readonly type: "object";
                    readonly properties: {
                        readonly type: {
                            readonly type: "string";
                            readonly enum: readonly ["slack", "github", "webhook", "none"];
                            readonly description: "Output type: slack, github, webhook, or none";
                        };
                        readonly target: {
                            readonly type: "string";
                            readonly description: "Target (channel name, repo, URL)";
                        };
                        readonly thread_id: {
                            readonly type: "string";
                            readonly description: "Thread ID for threaded outputs";
                        };
                    };
                    readonly required: readonly ["type"];
                    readonly additionalProperties: false;
                    readonly description: "Output destination configuration";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly description: {
                    readonly type: "string";
                    readonly description: "Description for logging/display";
                };
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable/disable this job (default: true)";
                };
                readonly timezone: {
                    readonly type: "string";
                    readonly description: "Timezone for schedule (default: UTC or scheduler default)";
                };
            };
            readonly required: readonly ["schedule"];
            readonly additionalProperties: false;
            readonly description: "Static cron job defined in YAML configuration These are always executed by the scheduler daemon";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,SlackMessageTrigger>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/SlackMessageTrigger";
            };
        };
        readonly SlackMessageTrigger: {
            readonly type: "object";
            readonly properties: {
                readonly channels: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Channel IDs to monitor (supports wildcard suffix, e.g., \"CENG*\")";
                };
                readonly from: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Only trigger on messages from these user IDs";
                };
                readonly from_bots: {
                    readonly type: "boolean";
                    readonly description: "Allow bot messages to trigger (default: false)";
                };
                readonly contains: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Keyword match - any keyword triggers (case-insensitive OR)";
                };
                readonly match: {
                    readonly type: "string";
                    readonly description: "Regex pattern to match against message text";
                };
                readonly threads: {
                    readonly type: "string";
                    readonly enum: readonly ["root_only", "thread_only", "any"];
                    readonly description: "Thread scope filter (default: 'any')";
                };
                readonly workflow: {
                    readonly type: "string";
                    readonly description: "Workflow/check ID to execute";
                };
                readonly inputs: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                    readonly description: "Optional workflow inputs";
                };
                readonly output: {
                    readonly type: "object";
                    readonly properties: {
                        readonly type: {
                            readonly type: "string";
                            readonly enum: readonly ["slack", "github", "webhook", "none"];
                            readonly description: "Output type: slack, github, webhook, or none";
                        };
                        readonly target: {
                            readonly type: "string";
                            readonly description: "Target (channel name, repo, URL)";
                        };
                        readonly thread_id: {
                            readonly type: "string";
                            readonly description: "Thread ID for threaded outputs";
                        };
                    };
                    readonly required: readonly ["type"];
                    readonly additionalProperties: false;
                    readonly description: "Output destination configuration";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly description: {
                    readonly type: "string";
                    readonly description: "Description for logging/display";
                };
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable/disable this trigger (default: true)";
                };
            };
            readonly required: readonly ["workflow"];
            readonly additionalProperties: false;
            readonly description: "Slack message trigger for reactive workflow execution Triggers workflows based on Slack messages matching configured filters";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly PolicyConfig: {
            readonly type: "object";
            readonly properties: {
                readonly engine: {
                    readonly type: "string";
                    readonly enum: readonly ["local", "remote", "disabled"];
                    readonly description: "Policy engine mode";
                };
                readonly rules: {
                    readonly anyOf: readonly [{
                        readonly type: "string";
                    }, {
                        readonly type: "array";
                        readonly items: {
                            readonly type: "string";
                        };
                    }];
                    readonly description: "Path to .rego files or .wasm bundle (local mode)";
                };
                readonly data: {
                    readonly type: "string";
                    readonly description: "Path to a JSON file to load as OPA data document";
                };
                readonly url: {
                    readonly type: "string";
                    readonly description: "OPA server URL (remote mode)";
                };
                readonly fallback: {
                    readonly type: "string";
                    readonly enum: readonly ["allow", "deny", "warn"];
                    readonly description: "Default decision when policy evaluation fails";
                };
                readonly timeout: {
                    readonly type: "number";
                    readonly description: "Evaluation timeout in ms (default: 5000)";
                };
                readonly roles: {
                    readonly $ref: "#/definitions/Record%3Cstring%2CPolicyRoleConfig%3E";
                    readonly description: "Role definitions: map role names to conditions";
                };
            };
            readonly required: readonly ["engine"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly 'Record<string,PolicyRoleConfig>': {
            readonly type: "object";
            readonly additionalProperties: {
                readonly $ref: "#/definitions/PolicyRoleConfig";
            };
        };
        readonly PolicyRoleConfig: {
            readonly type: "object";
            readonly properties: {
                readonly author_association: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "GitHub author associations that map to this role";
                };
                readonly teams: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "GitHub team slugs (requires GitHub API)";
                };
                readonly users: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Explicit GitHub usernames";
                };
                readonly slack_users: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Slack user IDs (e.g., [\"U0123ABC\"])";
                };
                readonly emails: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Email addresses for identity matching (e.g., [\"alice@co.com\"])";
                };
                readonly slack_channels: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                    readonly description: "Slack channel IDs — role only applies when triggered from these channels";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AgentProtocolConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                };
                readonly protocol: {
                    readonly type: "string";
                };
                readonly agent_card: {
                    readonly type: "string";
                };
                readonly agent_card_inline: {
                    readonly $ref: "#/definitions/AgentCard";
                };
                readonly public_url: {
                    readonly type: "string";
                };
                readonly port: {
                    readonly type: "number";
                };
                readonly host: {
                    readonly type: "string";
                };
                readonly tls: {
                    readonly $ref: "#/definitions/AgentProtocolTlsConfig";
                };
                readonly auth: {
                    readonly $ref: "#/definitions/AgentProtocolAuthConfig";
                };
                readonly default_workflow: {
                    readonly type: "string";
                };
                readonly skill_routing: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cstring%3E";
                };
                readonly task_ttl: {
                    readonly type: "string";
                };
                readonly queue: {
                    readonly $ref: "#/definitions/AgentProtocolQueueConfig";
                };
            };
            readonly required: readonly ["enabled", "protocol"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AgentCard: {
            readonly type: "object";
            readonly properties: {
                readonly name: {
                    readonly type: "string";
                };
                readonly description: {
                    readonly type: "string";
                };
                readonly version: {
                    readonly type: "string";
                };
                readonly provider: {
                    readonly type: "object";
                    readonly properties: {
                        readonly organization: {
                            readonly type: "string";
                        };
                        readonly url: {
                            readonly type: "string";
                        };
                    };
                    readonly required: readonly ["organization"];
                    readonly additionalProperties: false;
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
                readonly supported_interfaces: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                        readonly properties: {
                            readonly url: {
                                readonly type: "string";
                            };
                            readonly protocol_binding: {
                                readonly type: "string";
                            };
                            readonly protocol_version: {
                                readonly type: "string";
                            };
                        };
                        readonly required: readonly ["url"];
                        readonly additionalProperties: false;
                    };
                };
                readonly capabilities: {
                    readonly $ref: "#/definitions/AgentCapabilities";
                };
                readonly default_input_modes: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly default_output_modes: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly security_schemes: {
                    readonly $ref: "#/definitions/Record%3Cstring%2Cunknown%3E";
                };
                readonly security_requirements: {
                    readonly type: "array";
                    readonly items: {};
                };
                readonly skills: {
                    readonly type: "array";
                    readonly items: {
                        readonly $ref: "#/definitions/AgentSkill";
                    };
                };
                readonly icon_url: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["name"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AgentCapabilities: {
            readonly type: "object";
            readonly properties: {
                readonly streaming: {
                    readonly type: "boolean";
                };
                readonly push_notifications: {
                    readonly type: "boolean";
                };
                readonly extensions: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly extended_agent_card: {
                    readonly type: "boolean";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AgentSkill: {
            readonly type: "object";
            readonly properties: {
                readonly id: {
                    readonly type: "string";
                };
                readonly name: {
                    readonly type: "string";
                };
                readonly description: {
                    readonly type: "string";
                };
                readonly tags: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly examples: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly input_modes: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
                readonly output_modes: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "string";
                    };
                };
            };
            readonly required: readonly ["id", "name", "description"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AgentProtocolTlsConfig: {
            readonly type: "object";
            readonly properties: {
                readonly cert: {
                    readonly type: "string";
                };
                readonly key: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["cert", "key"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AgentProtocolAuthConfig: {
            readonly type: "object";
            readonly properties: {
                readonly type: {
                    readonly type: "string";
                    readonly enum: readonly ["bearer", "api_key", "none"];
                };
                readonly token_env: {
                    readonly type: "string";
                };
                readonly header_name: {
                    readonly type: "string";
                };
                readonly param_name: {
                    readonly type: "string";
                };
                readonly key_env: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["type"];
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly AgentProtocolQueueConfig: {
            readonly type: "object";
            readonly properties: {
                readonly poll_interval: {
                    readonly type: "number";
                };
                readonly max_concurrent: {
                    readonly type: "number";
                };
                readonly stale_claim_timeout: {
                    readonly type: "number";
                };
            };
            readonly additionalProperties: false;
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly GracefulRestartConfig: {
            readonly type: "object";
            readonly properties: {
                readonly drain_timeout_ms: {
                    readonly type: "number";
                    readonly description: "Max time in ms to wait for in-flight work to complete. 0 = unlimited (default).";
                };
                readonly child_ready_timeout_ms: {
                    readonly type: "number";
                    readonly description: "Max time in ms to wait for the new child process to become ready. Default: 15000.";
                };
                readonly notify_users: {
                    readonly type: "boolean";
                    readonly description: "Send \"restarting\" messages to active conversations. Default: true.";
                };
                readonly restart_command: {
                    readonly type: "string";
                    readonly description: "Override the command used to spawn the new process. If not set, auto-detects: npx re-invokes npx, direct execution re-spawns same binary.";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Graceful restart configuration";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly TaskEvaluateConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable auto-evaluation (default: true when config object is present)";
                };
                readonly model: {
                    readonly type: "string";
                    readonly description: "LLM model to use for evaluation (e.g. \"gemini-2.5-flash\", \"claude-sonnet-4-5\")";
                };
                readonly provider: {
                    readonly type: "string";
                    readonly description: "AI provider: google, openai, anthropic";
                };
                readonly prompt: {
                    readonly type: "string";
                    readonly description: "Custom system prompt for the evaluator (overrides the default evaluation prompt)";
                };
            };
            readonly additionalProperties: false;
            readonly description: "Configuration for automatic task evaluation via LLM judge.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
        readonly TaskLiveUpdatesConfig: {
            readonly type: "object";
            readonly properties: {
                readonly enabled: {
                    readonly type: "boolean";
                    readonly description: "Enable live task progress updates (default: true when config object is present)";
                };
                readonly interval_seconds: {
                    readonly type: "number";
                    readonly description: "Update interval in seconds (default: 10)";
                };
                readonly model: {
                    readonly type: "string";
                    readonly description: "LLM model to use for progress summarization";
                };
                readonly provider: {
                    readonly type: "string";
                    readonly description: "AI provider to use for progress summarization";
                };
                readonly prompt: {
                    readonly type: "string";
                    readonly description: "Custom system prompt for the progress summarizer";
                };
                readonly initial_message: {
                    readonly type: "string";
                    readonly description: "Immediate placeholder text posted before the first summary is generated";
                };
                readonly max_trace_chars: {
                    readonly type: "number";
                    readonly description: "Maximum serialized trace characters passed into the summarizer (default: 12000)";
                };
                readonly frontends: {
                    readonly type: "object";
                    readonly properties: {
                        readonly slack: {
                            readonly type: "object";
                            readonly properties: {
                                readonly enabled: {
                                    readonly type: "boolean";
                                };
                            };
                            readonly additionalProperties: false;
                            readonly patternProperties: {
                                readonly '^x-': {};
                            };
                        };
                        readonly telegram: {
                            readonly type: "object";
                            readonly properties: {
                                readonly enabled: {
                                    readonly type: "boolean";
                                };
                            };
                            readonly additionalProperties: false;
                            readonly patternProperties: {
                                readonly '^x-': {};
                            };
                        };
                        readonly teams: {
                            readonly type: "object";
                            readonly properties: {
                                readonly enabled: {
                                    readonly type: "boolean";
                                };
                            };
                            readonly additionalProperties: false;
                            readonly patternProperties: {
                                readonly '^x-': {};
                            };
                        };
                        readonly whatsapp: {
                            readonly type: "object";
                            readonly properties: {
                                readonly enabled: {
                                    readonly type: "boolean";
                                };
                            };
                            readonly additionalProperties: false;
                            readonly patternProperties: {
                                readonly '^x-': {};
                            };
                        };
                    };
                    readonly additionalProperties: false;
                    readonly description: "Per-frontend enablement overrides";
                    readonly patternProperties: {
                        readonly '^x-': {};
                    };
                };
            };
            readonly additionalProperties: false;
            readonly description: "Live task progress updates for supported interactive frontends.\n\nWhen enabled, Visor posts a \"working on it\" placeholder and periodically updates the same message using a cheap internal LLM summary of the current execution trace. The final answer replaces that same message.";
            readonly patternProperties: {
                readonly '^x-': {};
            };
        };
    };
};
export default configSchema;
//# sourceMappingURL=config-schema.d.ts.map