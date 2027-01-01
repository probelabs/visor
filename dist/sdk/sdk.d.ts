import { CompletionCheckOptions, DecisionConfig, DecisionQuestion, ProbeAgentOptions } from '@probelabs/probe';
import * as node_stream from 'node:stream';
import { Readable } from 'node:stream';
import * as _octokit_rest from '@octokit/rest';

interface EventEnvelope<T = any> {
    id: string;
    version: 1;
    timestamp: string;
    runId: string;
    workflowId?: string;
    caseId?: string;
    wave?: number;
    attempt?: number;
    checkId?: string;
    traceId?: string;
    spanId?: string;
    causationId?: string;
    correlationId?: string;
    payload: T;
}
type AnyEvent = any;

type EventHandler<T = AnyEvent> = (event: T | EventEnvelope<T>) => void | Promise<void>;
interface Subscription {
    unsubscribe(): void;
}
declare class EventBus {
    private handlers;
    private anyHandlers;
    on<T = AnyEvent>(eventType: string, handler: EventHandler<T>): Subscription;
    onAny(handler: EventHandler): Subscription;
    emit(event: AnyEvent | EventEnvelope): Promise<void>;
}

interface PRDiff {
    filename: string;
    additions: number;
    deletions: number;
    changes: number;
    patch?: string;
    status: 'added' | 'removed' | 'modified' | 'renamed';
}
interface PRComment {
    id: number;
    author: string;
    body: string;
    createdAt: string;
    updatedAt: string;
}
interface PRInfo {
    number: number;
    title: string;
    body: string;
    author: string;
    authorAssociation?: string;
    base: string;
    head: string;
    files: PRDiff[];
    totalAdditions: number;
    totalDeletions: number;
    eventType?: EventTrigger;
    fullDiff?: string;
    commitDiff?: string;
    isIncremental?: boolean;
    isIssue?: boolean;
    eventContext?: Record<string, unknown>;
    comments?: PRComment[];
    labels?: string[];
}

interface SkillBundle {
    root: string;
    sha256: string;
    activate?: string;
    allow: string[];
    resources: string[];
}

declare function responseRecoveryOptions(value: unknown, canRecover?: () => boolean): {
    instruction: string;
    readOnlyTools: string[];
    canRecover: (() => boolean) | undefined;
    validate(raw: string): boolean;
} | undefined;

interface AIReviewConfig {
    maxResponseTokens?: number;
    /** Resolved by the host policy, never copied from YAML. */
    skillBundle?: SkillBundle;
    requireSkillToolSuccess?: boolean;
    apiKey?: string;
    model?: string;
    timeout?: number;
    /** Per-command limit for SSH AI tools in milliseconds. Defaults to 55,000. */
    remoteToolTimeoutMs?: number;
    maxIterations?: number;
    provider?: 'google' | 'anthropic' | 'openai' | 'bedrock' | 'mock' | 'claude-code' | 'codex';
    /** Closed Probe/Codex execution profile for ordinary governed AI work. */
    codexExecutionProfile?: 'luna-xhigh-readonly-v1' | 'luna-xhigh-isolated-writer-v1';
    /** Explicit opt-in Probe transport selected by native onboarding. */
    governedCodexTransport?: 'exec-jsonl-default-auth-v1';
    /** Absolute caller-selected Codex executable for the selected transport. */
    codexBin?: string;
    /** Caller-supplied SHA-256 (bare or sha256:-prefixed). */
    codexSha256?: string;
    /** Internal provenance selector bound by AICheckProvider from a git-checkout dependency. */
    codexWorkingDirectoryFrom?: string;
    debug?: boolean;
    tools?: Array<{
        name: string;
        [key: string]: unknown;
    }>;
    mcpServers?: Record<string, McpServerConfig>;
    enableDelegate?: boolean;
    enableTasks?: boolean;
    enableExecutePlan?: boolean;
    promptType?: string;
    systemPrompt?: string;
    customPrompt?: string;
    retry?: AIRetryConfig;
    fallback?: AIFallbackConfig;
    allowEdit?: boolean;
    allowedTools?: string[];
    disableTools?: boolean;
    allowBash?: boolean;
    bashConfig?: BashConfig;
    search_delegate_provider?: string;
    search_delegate_model?: string;
    path?: string;
    cwd?: string;
    workspacePath?: string;
    allowedFolders?: string[];
    completionPrompt?: string;
    completionCheck?: CompletionCheckOptions;
    completionIntent?: string;
    responseRecovery?: ReturnType<typeof responseRecoveryOptions>;
    /** Shared concurrency limiter for global AI call gating */
    concurrencyLimiter?: any;
    aiTimeout?: number;
    timeoutBehavior?: 'graceful' | 'negotiated';
    negotiatedTimeoutBudget?: number;
    negotiatedTimeoutMaxRequests?: number;
    negotiatedTimeoutMaxPerRequest?: number;
    gracefulStopDeadline?: number;
    /** Custom headers to include in AI provider HTTP requests (e.g., for API gateway session tracking). */
    headers?: Record<string, string>;
}
interface AIDebugInfo {
    /** The prompt sent to the AI */
    prompt: string;
    /** Raw response from the AI service */
    rawResponse: string;
    /** Provider used (google, anthropic, openai) */
    provider: string;
    /** Model used */
    model: string;
    /** API key source (for privacy, just show which env var) */
    apiKeySource: string;
    /** Processing time in milliseconds */
    processingTime: number;
    /** Prompt length in characters */
    promptLength: number;
    /** Response length in characters */
    responseLength: number;
    /** Any errors encountered */
    errors?: string[];
    /** Whether JSON parsing succeeded */
    jsonParseSuccess: boolean;
    /** Schema used for response validation */
    schema?: string;
    /** Schema name/type requested */
    schemaName?: string;
    /** Checks executed during this review */
    checksExecuted?: string[];
    /** Whether parallel execution was used */
    parallelExecution?: boolean;
    /** Timestamp when request was made */
    timestamp: string;
    /** Total API calls made */
    totalApiCalls?: number;
    /** Details about API calls made */
    apiCallDetails?: Array<{
        checkName: string;
        provider: string;
        model: string;
        processingTime: number;
        success: boolean;
    }>;
}

interface ReviewIssue {
    file: string;
    line: number;
    endLine?: number;
    ruleId: string;
    message: string;
    severity: 'info' | 'warning' | 'error' | 'critical';
    category: 'security' | 'performance' | 'style' | 'logic' | 'documentation';
    checkName?: string;
    group?: string;
    schema?: string;
    timestamp?: number;
    suggestion?: string;
    replacement?: string;
}
interface CheckResult {
    checkName: string;
    content: string;
    group: string;
    output?: unknown;
    debug?: AIDebugInfo;
    issues?: ReviewIssue[];
}
interface GroupedCheckResults {
    [groupName: string]: CheckResult[];
}
interface ReviewSummary {
    issues?: ReviewIssue[];
    debug?: AIDebugInfo;
    output?: unknown;
    content?: string;
    /** Session ID created for this check (for cleanup tracking) */
    sessionId?: string;
}

type GovernedWireMode = 'generic' | 'proof';

declare const GOVERNED_PROOF_CONTEXT_VERSION = "visor.proof-runtime-context/v1";
declare const GOVERNED_PROOF_REINSPECTION_CONTEXT_VERSION = "visor.proof-component-reinspection-context/v1";
/** Closed context used by the native component admission suffix.  It is
 * deliberately separate from the legacy one-WorkItem envelope so old
 * checkpoints cannot acquire a reviewed aggregate implicitly. */
declare const GOVERNED_PROOF_REVIEWED_COMPONENT_CONTEXT_VERSION = "visor.proof-reviewed-component-context/v1";
declare const GOVERNED_PROOF_PROJECT_CONTEXT_VERSION = "visor.proof-project-discovery-context/v1";
interface ProofComponentInvocationAuthorityV1 {
    readonly work_item_digest: string;
    readonly subject: Readonly<Record<string, unknown>>;
    readonly candidate: unknown;
    readonly admission: unknown;
    readonly work_item: unknown;
    readonly catalog_revalidation_receipt: unknown;
}
interface GovernedProofRuntimeContextClaimV1 {
    readonly claimId: string;
    readonly claim: string;
    readonly payloadFingerprint: string;
    readonly scope: Readonly<ManagedRunBindingV1['scope']>;
    readonly payload: unknown;
}
interface GovernedProofRuntimeContextV1 {
    readonly version: typeof GOVERNED_PROOF_CONTEXT_VERSION;
    readonly component: GovernedProofRuntimeContextClaimV1;
    readonly authority: GovernedProofRuntimeContextClaimV1;
}
interface GovernedProofComponentReinspectionContextV1 {
    readonly version: typeof GOVERNED_PROOF_REINSPECTION_CONTEXT_VERSION;
    readonly component_id: string;
    readonly changed_paths: readonly string[];
    readonly historical_work_item: {
        readonly claim_id: string;
        readonly payload_fingerprint: string;
    };
    readonly current_work_item: {
        readonly claim_id: string;
        readonly payload_fingerprint: string;
    };
    readonly prior_candidate: {
        readonly claim_id: string;
        readonly payload_fingerprint: string;
        readonly result_digest: string;
        readonly payload: unknown;
    };
    readonly prior_admission: {
        readonly claim_id: string;
        readonly payload_fingerprint: string;
    };
}
interface GovernedProofProjectDiscoveryContextV1 {
    readonly version: typeof GOVERNED_PROOF_PROJECT_CONTEXT_VERSION;
    readonly project: GovernedProofRuntimeContextClaimV1;
    readonly current_inventory: GovernedProofRuntimeContextClaimV1;
}
interface GovernedProofReviewedComponentContextV1 {
    readonly version: typeof GOVERNED_PROOF_REVIEWED_COMPONENT_CONTEXT_VERSION;
    readonly component: GovernedProofRuntimeContextClaimV1;
    readonly reviewed: GovernedProofRuntimeContextClaimV1;
}
type GovernedProofRuntimeContext = GovernedProofRuntimeContextV1 | GovernedProofProjectDiscoveryContextV1 | GovernedProofReviewedComponentContextV1;
/**
 * Candidate evidence remains v1 for wire compatibility; the optional context
 * fields are mandatory for the two-claim onboarding profile. Legacy one-claim
 * EXP-0208 runs intentionally continue to validate without them.
 */
interface ProofCandidateEvidenceV1 {
    readonly version: 'visor.proof-candidate-evidence/v1';
    readonly role: {
        readonly invocation: Record<string, unknown>;
        readonly invocationDigest: string;
    };
    readonly probe: {
        readonly attestation: Record<string, unknown>;
        readonly resultIdentity: Record<string, unknown>;
    };
    readonly context?: GovernedProofRuntimeContext;
    readonly contextDigest?: string;
    readonly reinspectionContext?: GovernedProofComponentReinspectionContextV1;
    readonly reinspectionContextDigest?: string;
}

type ScopePath = Array<{
    check: string;
    index: number;
}>;
/** The portable, canonical Graph-v2 runtime prefix. */
interface GraphJournalCheckpointV1 {
    readonly kind: 'visor.graph-journal-checkpoint';
    readonly version: 1;
    readonly sessionId: string;
    readonly graphSemanticDigest: string;
    readonly frontier: {
        readonly eventCount: number;
        readonly lastEventId: number;
    };
    readonly events: readonly (ClaimRuntimeEvent | InstanceRuntimeEvent)[];
    readonly integrity: {
        readonly algorithm: 'sha256';
        readonly digest: string;
    };
}

type ClaimRuntimeEvent = AttemptStartedEvent | ClaimPublishedEvent | CheckScheduledEvent | AttemptCompletedEvent | AttemptFailedEvent;
interface RuntimeEventBase {
    readonly version: 1;
    readonly eventId: number;
    readonly sessionId: string;
    readonly checkId: string;
    readonly scope: ScopePath;
    readonly attemptId: string;
    readonly fence: number;
}
interface AttemptStartedEvent extends RuntimeEventBase {
    readonly type: 'AttemptStarted';
}
interface ClaimPublishedEvent extends RuntimeEventBase {
    readonly type: 'ClaimPublished';
    readonly claimId: string;
    readonly claim: string;
    readonly payload: unknown;
    readonly payloadFingerprint: string;
    readonly producerCheckId: string;
    readonly parentClaimIds: readonly string[];
}
interface CheckScheduledEvent extends RuntimeEventBase {
    readonly type: 'CheckScheduled';
    readonly claimIds: readonly string[];
}
interface AttemptCompletedEvent extends RuntimeEventBase {
    readonly type: 'AttemptCompleted';
}
interface AttemptFailedEvent extends RuntimeEventBase {
    readonly type: 'AttemptFailed';
    readonly reason: string;
}

interface IndexedScopeSegment {
    readonly kind: 'indexed';
    readonly check: string;
    readonly index: number;
}
interface KeyedScopeSegment {
    readonly kind: 'keyed';
    readonly expansionOwnerCheck: string;
    readonly key: string;
    readonly subgraphInstanceId: string;
}
type TaggedScopeSegment = IndexedScopeSegment | KeyedScopeSegment;
type TaggedScopePath = readonly TaggedScopeSegment[];
type RootScopePath = readonly [];
type LevelOneKeyedScopePath = readonly [KeyedScopeSegment];
/** A generated instance has one keyed segment per expansion ancestor. */
type KeyedScopePath = readonly [KeyedScopeSegment, ...KeyedScopeSegment[]];
type NodeGenerationStatus = 'ready' | 'running' | 'completed' | 'failed' | 'inactive';
type CatalogRequestStatus = 'pending' | 'running' | 'completed' | 'failed';
interface ManagedRunBindingV1 {
    readonly managedRunId: string;
    readonly sessionId: string;
    readonly checkId: string;
    readonly scope: KeyedScopePath;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
    readonly attemptId: string;
    readonly fence: number;
}
type ManagedRunCleanupStatus = 'clean' | 'unverified';
type ManagedRunControllerDecision = 'completed' | 'failed';
type ManagedRunFailureCode = 'MANAGED_HANDLE_INVALID' | 'MANAGED_BINDING_MISMATCH' | 'MANAGED_START_FAILED' | 'MANAGED_STARTED_RECEIPT_INVALID' | 'MANAGED_OUTCOME_FAILED' | 'MANAGED_OUTCOME_RECEIPT_INVALID' | 'MANAGED_DEADLINE_EXCEEDED' | 'MANAGED_CANCEL_FAILED' | 'MANAGED_CANCEL_RECEIPT_INVALID' | 'MANAGED_CLOSE_FAILED' | 'MANAGED_CLEANUP_RECEIPT_INVALID' | 'MANAGED_SANDBOX_UNSUPPORTED' | 'MANAGED_DEBOUNCE_UNSUPPORTED' | 'MANAGED_FATAL_SUMMARY' | 'MANAGED_FAIL_IF' | 'MANAGED_HALT_EXECUTION' | 'MANAGED_CLAIM_VALIDATION_FAILED' | 'MANAGED_POST_PROVIDER_FAILED';
type ManagedRunAcquisitionFailureCode = 'MANAGED_HANDLE_INVALID' | 'MANAGED_BINDING_MISMATCH' | 'MANAGED_START_FAILED' | 'MANAGED_SANDBOX_UNSUPPORTED' | 'MANAGED_DEBOUNCE_UNSUPPORTED';
interface InstanceEventBase {
    readonly version: 1;
    readonly eventId: number;
    readonly sessionId: string;
    readonly scope: TaggedScopePath;
}
interface CatalogReconciliationRequestedEvent extends InstanceEventBase {
    readonly type: 'CatalogReconciliationRequested';
    readonly scope: RootScopePath;
    readonly requestId: string;
    readonly requestOrdinal: number;
    readonly expansionOwnerCheck: string;
    readonly status: 'pending';
}
interface SubgraphExpandedEvent extends InstanceEventBase {
    readonly type: 'SubgraphExpanded';
    readonly scope: KeyedScopePath;
    readonly expansionOwnerCheck: string;
    readonly graphSemanticDigest: string;
    readonly expansionSpecDigest: string;
    readonly templateDigest: string;
    readonly parentSubgraphInstanceId: string | null;
    readonly expansionOwnerNodeInstanceId?: string;
    readonly catalogClaimRef?: string;
    readonly catalogClaimId: string;
    readonly itemKey: string;
    readonly subgraphInstanceId: string;
    readonly nodeInstanceIdsByTemplateNode: Readonly<Record<string, string>>;
}
/** One authenticated aggregate record for the current Proof catalog. */
interface ProofCurrentCatalogAuthorityRecordedEvent extends InstanceEventBase {
    readonly type: 'ProofCurrentCatalogAuthorityRecorded';
    readonly scope: LevelOneKeyedScopePath;
    readonly projectSubgraphInstanceId: string;
    readonly sourceCatalogClaimId: string;
    readonly previousAuthorityId: string;
    readonly authorityId: string;
    readonly revalidationBytesBase64: string;
    readonly workItemsBytesBase64: string;
}
/** Atomic marker for the replacement suffix derived from one current Proof
 * authority. The following mutationEventCount events are part of this batch. */
interface ProofCurrentCatalogAuthorityAppliedEvent extends InstanceEventBase {
    readonly type: 'ProofCurrentCatalogAuthorityApplied';
    readonly scope: LevelOneKeyedScopePath;
    readonly projectSubgraphInstanceId: string;
    readonly authorityId: string;
    readonly mutationEventCount: number;
    readonly mutationEventsDigest: string;
}
interface ControllerItemClaimPublishedEvent extends InstanceEventBase {
    readonly type: 'ControllerItemClaimPublished';
    readonly scope: KeyedScopePath;
    readonly expansionOwnerCheck: string;
    readonly expansionSpecDigest: string;
    readonly catalogClaimId: string;
    readonly itemKey: string;
    readonly subgraphInstanceId: string;
    readonly incarnation: number;
    readonly claimId: string;
    readonly claim: string;
    readonly payload: unknown;
    readonly payloadFingerprint: string;
    readonly parentClaimIds: readonly [string];
}
interface NodeGenerationInactivatedEvent extends InstanceEventBase {
    readonly type: 'NodeGenerationInactivated';
    readonly scope: KeyedScopePath;
    readonly subgraphInstanceId: string;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
    readonly incarnation: number;
    readonly outputClaimIds: readonly string[];
    readonly reason: 'superseded';
}
interface NodeGenerationActivatedEvent extends InstanceEventBase {
    readonly type: 'NodeGenerationActivated';
    readonly scope: KeyedScopePath;
    readonly subgraphInstanceId: string;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
    readonly templateNodeKey: string;
    readonly checkId: string;
    readonly incarnation: number;
    readonly itemFingerprint: string;
    readonly executionConfigDigest: string;
    readonly activeInputClaimIds: readonly string[];
    readonly nestedExpansionCatalogClaimRef?: string;
    readonly expansionBarrierDigest?: string;
}
interface SubgraphTombstonedEvent extends InstanceEventBase {
    readonly type: 'SubgraphTombstoned';
    readonly scope: KeyedScopePath;
    readonly expansionOwnerCheck: string;
    readonly sourceCatalogClaimId: string;
    readonly itemKey: string;
    readonly subgraphInstanceId: string;
    readonly lastIncarnation: number;
    readonly nodeGenerationIds: readonly string[];
    readonly outputClaimIds: readonly string[];
}
interface BoundAttemptEventBase extends InstanceEventBase {
    readonly checkId: string;
    readonly attemptId: string;
    readonly fence: number;
}
interface GeneratedAttemptStartedEvent extends BoundAttemptEventBase {
    readonly type: 'AttemptStarted';
    readonly scope: KeyedScopePath;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
}
interface GeneratedCheckScheduledEvent extends BoundAttemptEventBase {
    readonly type: 'CheckScheduled';
    readonly scope: KeyedScopePath;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
    readonly claimIds: readonly string[];
}
interface GeneratedClaimPublishedEvent extends BoundAttemptEventBase {
    readonly type: 'ClaimPublished';
    readonly scope: KeyedScopePath;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
    readonly claimId: string;
    readonly claim: string;
    readonly payload: unknown;
    readonly payloadFingerprint: string;
    readonly producerCheckId: string;
    readonly parentClaimIds: readonly string[];
    readonly wireMode: GovernedWireMode;
    readonly proofCandidateEvidence?: ProofCandidateEvidenceV1;
    readonly proofCandidateEvidenceFingerprint?: string;
}
interface GeneratedAttemptCompletedEvent extends BoundAttemptEventBase {
    readonly type: 'AttemptCompleted';
    readonly scope: KeyedScopePath;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
}
interface GeneratedAttemptFailedEvent extends BoundAttemptEventBase {
    readonly type: 'AttemptFailed';
    readonly scope: KeyedScopePath;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
    readonly reason: string;
}
/**
 * Explicit operator-authorized retry of one failed generated attempt.  This
 * event never rewrites the failed attempt: it records the exact failed
 * generation/input identity and only reopens that generation for a fresh
 * allocator-issued attempt.  The caller must explicitly classify the prior
 * boundary as absent, safely idempotent, or an isolated draft replay.  The
 * latter records a retained disposable writer checkout; it does not claim
 * byte convergence, approval, or absence of side effects.
 */
type GeneratedAttemptRetrySideEffects = 'absent' | 'safely_idempotent' | 'isolated_draft_replay';
interface GeneratedAttemptRetryRequestedEvent extends InstanceEventBase {
    readonly type: 'AttemptRetryRequested';
    readonly scope: KeyedScopePath;
    readonly nodeInstanceId: string;
    readonly nodeGenerationId: string;
    readonly checkId: string;
    readonly incarnation: number;
    readonly itemFingerprint: string;
    readonly executionConfigDigest: string;
    readonly activeInputClaimIds: readonly string[];
    readonly priorAttemptId: string;
    readonly priorFence: number;
    readonly priorFailureReason: string;
    readonly externalSideEffects: GeneratedAttemptRetrySideEffects;
}
interface ManagedRunEventBase extends InstanceEventBase {
    readonly scope: KeyedScopePath;
    readonly binding: ManagedRunBindingV1;
}
interface ManagedRunAcquisitionFailedEvent extends ManagedRunEventBase {
    readonly type: 'ManagedRunAcquisitionFailed';
    readonly failureCode: ManagedRunAcquisitionFailureCode;
}
interface ManagedRunAcquiredEvent extends ManagedRunEventBase {
    readonly type: 'ManagedRunAcquired';
}
interface ManagedRunStartedEvent extends ManagedRunEventBase {
    readonly type: 'ManagedRunStarted';
}
interface ManagedRunCancelRequestedEvent extends ManagedRunEventBase {
    readonly type: 'ManagedRunCancelRequested';
    readonly reason: 'deadline';
}
interface ManagedRunTerminatedEvent extends ManagedRunEventBase {
    readonly type: 'ManagedRunTerminated';
    readonly cleanupStatus: ManagedRunCleanupStatus;
    readonly controllerDecision: ManagedRunControllerDecision;
    readonly failureCode: ManagedRunFailureCode | null;
}
interface CatalogRequestAttemptStartedEvent extends BoundAttemptEventBase {
    readonly type: 'AttemptStarted';
    readonly scope: RootScopePath;
    readonly requestId: string;
}
interface CatalogRequestCheckScheduledEvent extends BoundAttemptEventBase {
    readonly type: 'CheckScheduled';
    readonly scope: RootScopePath;
    readonly requestId: string;
    readonly claimIds: readonly string[];
}
interface CatalogRequestAttemptCompletedEvent extends BoundAttemptEventBase {
    readonly type: 'AttemptCompleted';
    readonly scope: RootScopePath;
    readonly requestId: string;
    readonly catalogClaimId: string;
}
interface CatalogRequestAttemptFailedEvent extends BoundAttemptEventBase {
    readonly type: 'AttemptFailed';
    readonly scope: RootScopePath;
    readonly requestId: string;
    readonly reason: string;
}
type InstanceRuntimeEvent = CatalogReconciliationRequestedEvent | SubgraphExpandedEvent | ProofCurrentCatalogAuthorityRecordedEvent | ProofCurrentCatalogAuthorityAppliedEvent | ControllerItemClaimPublishedEvent | NodeGenerationInactivatedEvent | NodeGenerationActivatedEvent | SubgraphTombstonedEvent | GeneratedAttemptStartedEvent | GeneratedCheckScheduledEvent | GeneratedClaimPublishedEvent | GeneratedAttemptCompletedEvent | GeneratedAttemptFailedEvent | GeneratedAttemptRetryRequestedEvent | ManagedRunAcquisitionFailedEvent | ManagedRunAcquiredEvent | ManagedRunStartedEvent | ManagedRunCancelRequestedEvent | ManagedRunTerminatedEvent | CatalogRequestAttemptStartedEvent | CatalogRequestCheckScheduledEvent | CatalogRequestAttemptCompletedEvent | CatalogRequestAttemptFailedEvent;
interface CatalogSelectedItem {
    readonly key: string;
    readonly itemFingerprint: string;
}
interface CatalogRequestProjection {
    readonly requestId: string;
    readonly requestOrdinal: number;
    readonly sessionId: string;
    readonly expansionOwnerCheck: string;
    readonly status: CatalogRequestStatus;
    readonly catalogClaimId?: string;
    readonly attemptId?: string;
    readonly fence?: number;
    readonly reason?: string;
}
interface SubgraphInstanceProjection {
    readonly sessionId: string;
    readonly expansionOwnerCheck: string;
    readonly graphSemanticDigest: string;
    readonly expansionSpecDigest: string;
    readonly templateDigest: string;
    readonly itemKey: string;
    readonly subgraphInstanceId: string;
    readonly scope: KeyedScopePath;
    readonly catalogClaimId: string;
    readonly parentSubgraphInstanceId?: string;
    readonly expansionOwnerNodeInstanceId?: string;
    readonly catalogClaimRef?: string;
    readonly catalogProducerNodeGenerationId?: string;
    readonly nodeInstanceIdsByTemplateNode: Readonly<Record<string, string>>;
    readonly status: 'active' | 'tombstoned';
    readonly incarnation: number;
    readonly activeItemClaimId?: string;
    readonly tombstoneCatalogClaimId?: string;
}
interface NodeInstanceProjection {
    readonly nodeInstanceId: string;
    readonly subgraphInstanceId: string;
    readonly templateNodeKey: string;
    readonly scope: KeyedScopePath;
}
interface NodeGenerationProjection {
    readonly nodeGenerationId: string;
    readonly nodeInstanceId: string;
    readonly subgraphInstanceId: string;
    readonly templateNodeKey: string;
    readonly checkId: string;
    readonly scope: KeyedScopePath;
    readonly incarnation: number;
    readonly itemFingerprint: string;
    readonly executionConfigDigest: string;
    readonly activeInputClaimIds: readonly string[];
    readonly nestedExpansionCatalogClaimRef?: string;
    readonly expansionBarrierDigest?: string;
    readonly status: NodeGenerationStatus;
    readonly attemptId?: string;
    readonly fence?: number;
    readonly scheduled: boolean;
    readonly completedOutputClaimIds: readonly string[];
    readonly reason?: string;
}
interface InstanceClaimProjection {
    readonly claimId: string;
    readonly claim: string;
    readonly payload: unknown;
    readonly payloadFingerprint: string;
    readonly producerCheckId: string;
    readonly producerAttemptId?: string;
    readonly producerFence?: number;
    readonly controllerCatalogClaimId?: string;
    readonly parentClaimIds: readonly string[];
    readonly wireMode: GovernedWireMode;
    readonly scope: KeyedScopePath;
    readonly active: boolean;
    readonly kind: 'controller-item' | 'generated-output';
    readonly subgraphInstanceId: string;
    readonly incarnation: number;
    readonly nodeGenerationId?: string;
    readonly proofCandidateEvidence?: ProofCandidateEvidenceV1;
    readonly proofCandidateEvidenceFingerprint?: string;
}
interface ManagedRunProjection {
    readonly binding: ManagedRunBindingV1;
    readonly status: 'acquisition_failed' | 'acquired' | 'started' | 'cancel_requested' | 'terminated';
    readonly cleanupStatus?: ManagedRunCleanupStatus;
    readonly controllerDecision?: ManagedRunControllerDecision;
    readonly failureCode?: ManagedRunFailureCode;
    readonly cancellationRequested?: true;
}
interface InstanceProjection {
    readonly lastEventId: number;
    readonly requestsById: Readonly<Record<string, CatalogRequestProjection>>;
    readonly requestOrder: readonly string[];
    readonly instancesById: Readonly<Record<string, SubgraphInstanceProjection>>;
    readonly instanceIdByOwnerAndKey: Readonly<Record<string, string>>;
    readonly nodesById: Readonly<Record<string, NodeInstanceProjection>>;
    readonly generationsById: Readonly<Record<string, NodeGenerationProjection>>;
    readonly activeGenerationIdByNode: Readonly<Record<string, string>>;
    readonly claimsById: Readonly<Record<string, InstanceClaimProjection>>;
    readonly attemptBindingsById: Readonly<Record<string, string>>;
    readonly managedRunsByAttemptId: Readonly<Record<string, ManagedRunProjection>>;
    readonly currentProofCatalogAuthorityByProject: Readonly<Record<string, ProofCurrentCatalogAuthorityProjection>>;
    /** The exact authority accepted by the last sealed application. Keeping the
     * immutable projection here avoids having to scan journal events when a
     * later authority is recorded. */
    readonly appliedProofCatalogAuthorityByProject: Readonly<Record<string, ProofCurrentCatalogAuthorityProjection>>;
    /** Claim IDs admitted by the sealed application suffix. This is narrowly
     * scoped provenance for Proof WorkItems, not a claim-name based mode. */
    readonly proofApplicationClaimIds: Readonly<Record<string, true>>;
}
interface ProofCurrentCatalogAuthorityComponentProjection {
    readonly componentId: string;
    readonly subgraphInstanceId: string;
    readonly historicalItemClaimId: string;
    readonly historicalItemFingerprint: string;
    readonly currentItemFingerprint: string;
    readonly comparison: 'unchanged' | 'changed';
}
interface ProofCurrentCatalogAuthorityProjection {
    readonly projectSubgraphInstanceId: string;
    readonly sourceCatalogClaimId: string;
    readonly previousAuthorityId: string;
    readonly authorityId: string;
    readonly revalidationBytesBase64: string;
    readonly workItemsBytesBase64: string;
    readonly components: readonly ProofCurrentCatalogAuthorityComponentProjection[];
}
type ExpansionCoverageClass = 'completed_clean' | 'completed_with_findings' | 'error' | 'guardrail_blocked' | 'cancelled';
interface ExpansionCoverageProjection {
    readonly requestId: string;
    readonly expansionOwnerCheck: string;
    readonly denominator: readonly CatalogSelectedItem[];
    readonly items: readonly Readonly<{
        key: string;
        itemFingerprint: string;
        terminalClass: ExpansionCoverageClass | null;
        outcomeClaimId: string | null;
        outcomePayloadFingerprint: string | null;
    }>[];
    readonly closure: 'open' | 'closed';
    readonly disposition: 'clean' | 'findings' | 'unverifiable';
    readonly terminalItems: number;
    readonly diagnostics: readonly string[];
    readonly semanticDigest: string;
    readonly provenance: Readonly<{
        catalogClaimId?: string;
        lastEventId: number;
    }>;
}

/** Proof roles constants: request max includes bytes before execution; output max includes LF. */
declare const PROOF_ONBOARDING_STAGE_CONTEXT_VERSION = "proof.onboarding-stage-context/v1";
declare const PROOF_ONBOARDING_STAGE_SPEC_REVIEW = "spec_review";
type OnboardingStageContextV1 = Readonly<{
    version: typeof PROOF_ONBOARDING_STAGE_CONTEXT_VERSION;
    stage_id: typeof PROOF_ONBOARDING_STAGE_SPEC_REVIEW;
    prior_candidate: Record<string, unknown> | string;
    prior_admission: Record<string, unknown> | string;
    prior_admission_claim_id: string;
    prior_admission_payload_fingerprint: string;
}>;

/** Bot transport types (trimmed for Slack v1) */
type BotTransportType = 'slack' | 'telegram' | 'whatsapp' | 'teams' | string;
/** Slack file attachment metadata */
interface SlackFileAttachment {
    id: string;
    name?: string;
    mimetype?: string;
    filetype?: string;
    url_private?: string;
    permalink?: string;
    size?: number;
}
interface NormalizedMessage {
    role: 'user' | 'bot';
    text: string;
    timestamp: string;
    origin?: string;
    /** Optional user identifier (e.g., Slack user id, GitHub login) */
    user?: string;
    /** The text includes expanded attachment content beyond the user's message. */
    has_attachment_text?: boolean;
    /** File attachments from Slack messages */
    files?: SlackFileAttachment[];
}
interface ConversationContext {
    transport: BotTransportType;
    thread: {
        id: string;
        url?: string;
    };
    messages: NormalizedMessage[];
    current: NormalizedMessage;
    attributes: Record<string, string>;
}
interface TelegramConfig {
    /** Bot token from @BotFather (or TELEGRAM_BOT_TOKEN env var) */
    bot_token?: string;
    /** Polling timeout in seconds for getUpdates (default: 30) */
    polling_timeout?: number;
    /** Chat/group allowlist - numeric chat IDs that the bot responds in */
    chat_allowlist?: (string | number)[];
    /** In groups, only respond when @mentioned or replied to (default: true) */
    require_mention?: boolean;
    /** Workflow to run when a message is received */
    workflow?: string;
}
interface EmailConfig {
    /** Receive backend configuration */
    receive?: {
        /** Backend type: 'imap' (universal) or 'resend' (managed webhook) */
        type?: 'imap' | 'resend';
        /** IMAP server hostname */
        host?: string;
        /** IMAP server port (default: 993) */
        port?: number;
        /** IMAP auth credentials */
        auth?: {
            user?: string;
            pass?: string;
        };
        /** Use TLS (default: true) */
        secure?: boolean;
        /** Polling interval in seconds when IDLE not available (default: 30) */
        poll_interval?: number;
        /** IMAP folder to monitor (default: 'INBOX') */
        folder?: string;
        /** Mark processed messages as read (default: true) */
        mark_read?: boolean;
        /** Resend API key (for type: 'resend') */
        api_key?: string;
        /** Resend webhook secret for signature verification */
        webhook_secret?: string;
    };
    /** Send backend configuration */
    send?: {
        /** Backend type: 'smtp' (universal) or 'resend' (managed API) */
        type?: 'smtp' | 'resend';
        /** SMTP server hostname */
        host?: string;
        /** SMTP server port (default: 587) */
        port?: number;
        /** SMTP auth credentials */
        auth?: {
            user?: string;
            pass?: string;
        };
        /** Use TLS (default: true) */
        secure?: boolean;
        /** Default sender address (e.g., "Bot <bot@example.com>") */
        from?: string;
        /** Resend API key (for type: 'resend') */
        api_key?: string;
    };
    /** Only process emails from these senders */
    allowlist?: string[];
    /** Workflow to run when an email is received */
    workflow?: string;
}
interface WhatsAppConfig {
    /** WhatsApp Cloud API access token (or WHATSAPP_ACCESS_TOKEN env var) */
    access_token?: string;
    /** Phone Number ID from Meta Business Suite (or WHATSAPP_PHONE_NUMBER_ID env var) */
    phone_number_id?: string;
    /** Meta App Secret for webhook signature verification (or WHATSAPP_APP_SECRET env var) */
    app_secret?: string;
    /** Verify token for webhook subscription challenge (or WHATSAPP_VERIFY_TOKEN env var) */
    verify_token?: string;
    /** Graph API version (default: 'v21.0') */
    api_version?: string;
    /** Port for webhook HTTP server (default: 8443) */
    port?: number;
    /** Host for webhook HTTP server (default: '0.0.0.0') */
    host?: string;
    /** Phone number allowlist — only respond to these numbers */
    phone_allowlist?: string[];
    /** Workflow to run when a message is received */
    workflow?: string;
}
interface TeamsConfig {
    /** Azure AD App (client) ID (or TEAMS_APP_ID env var) */
    app_id?: string;
    /** Azure AD App client secret (or TEAMS_APP_PASSWORD env var) */
    app_password?: string;
    /** Azure AD Tenant ID for single-tenant apps (or TEAMS_TENANT_ID env var) */
    tenant_id?: string;
    /** Port for webhook HTTP server (default: 3978) */
    port?: number;
    /** Host for webhook HTTP server (default: '0.0.0.0') */
    host?: string;
    /** User ID allowlist — only respond to these AAD user IDs */
    user_allowlist?: string[];
    /** Workflow to run when a message is received */
    workflow?: string;
}

interface CandidateClaimInputBase {
    readonly claimId: string;
    readonly claim: string;
    readonly payload: unknown;
    readonly payloadFingerprint: string;
    readonly producerCheckId: string;
    readonly scope: Readonly<ScopePath> | KeyedScopePath;
    readonly parentClaimIds: readonly string[];
    /** Generated claim payload wire mode; absent only on legacy root claim views. */
    readonly wireMode?: GovernedWireMode;
    /** Graph-owned governed evidence, present only for an admitted candidate claim. */
    readonly proofAdmission?: ProofCandidateEvidenceV1;
}
/** Exact, immutable candidate claim view granted to a consuming provider. */
type CandidateClaimInput = CandidateClaimInputBase & ({
    /** Root and generated claims retain their actual producer attempt authority. */
    readonly provenance?: 'attempt';
    readonly attemptId: string;
    readonly fence: number;
} | {
    /** Controller item claims are derived from an expansion and have no fake attempt. */
    readonly provenance: 'controller';
    readonly catalogClaimId: string;
    readonly incarnation: number;
    readonly attemptId?: never;
    readonly fence?: never;
});
/**
 * Execution context passed to check providers
 */
interface ExecutionContext {
    /** Declared flags for this request only. Never use a hint to grant access. */
    hints?: RequestHints;
    /** Explicit model of the AI step invoking this workflow tool, before provider fallback. */
    callerModel?: string;
    /**
     * Explicit run-scoped governed Codex transport.  This is intentionally a
     * closed selector rather than a provider/config switch: ordinary checks
     * remain on their existing Probe transport when it is absent.
     */
    governedCodexTransport?: 'exec-jsonl-default-auth-v1';
    /** Absolute caller-selected Codex executable for the governed exec transport. */
    codexBin?: string;
    /** Caller-supplied SHA-256 (bare or sha256:-prefixed); Probe revalidates it. */
    codexSha256?: string;
    /** Session information for AI session reuse */
    parentSessionId?: string;
    reuseSession?: boolean;
    /** CLI message value (from --message argument) */
    cliMessage?: string;
    /** Conversation context - unified access to user message across transports (CLI, Slack, etc.) */
    conversation?: ConversationContext;
    /**
     * Stage-local baseline of output history lengths per check name.
     * When present, providers should expose an `outputs_history_stage` object in
     * Liquid/JS contexts that slices the global history from this baseline.
     * This enables stage-scoped assertions in the YAML test runner without
     * relying on global execution history.
     */
    stageHistoryBase?: Record<string, number>;
    /** Workflow inputs - available when executing within a workflow */
    workflowInputs?: Record<string, unknown>;
    /** Custom arguments passed from on_init 'with' directive */
    args?: Record<string, unknown>;
    /** Exact declared candidate claims. No global/nearest output fallback is applied. */
    claims?: Readonly<Record<string, CandidateClaimInput>>;
    /** Journal-derived dynamic node identity; present only for generated C2 work. */
    nodeInstanceId?: string;
    /** Journal-derived active generation identity; present only for generated C2 work. */
    nodeGenerationId?: string;
    /** Exact immutable keyed scope for generated C2 work. */
    scope?: Readonly<ScopePath> | KeyedScopePath;
    /** Controller-owned, activation-time Proof component authority. It is never
     * read from authored config or a caller-provided provider option. */
    proofComponentAuthority?: ProofComponentInvocationAuthorityV1;
    /** Controller-only Proof P1 context for the exact spec-review stage. */
    proofOnboardingStageContext?: OnboardingStageContextV1;
    /** SDK hooks for human input and check completion */
    hooks?: {
        onHumanInput?: (request: HumanInputRequest) => Promise<string>;
        onPromptCaptured?: (info: {
            step: string;
            provider: string;
            prompt: string;
        }) => void;
        mockForStep?: (step: string) => unknown | undefined;
        /** Only a test runner opting out of decision mocks may run live classifications. */
        allowLiveDecisions?: boolean;
        /** Returns true if the mock for a step has been consumed (for loop termination) */
        isMockExhausted?: (step: string) => boolean;
        /** Called when a check reaches a terminal completed/errored state - useful for streaming TUI updates */
        onCheckComplete?: (info: {
            checkId: string;
            result: {
                output?: unknown;
                content?: string;
            };
            checkConfig?: {
                type?: string;
                group?: string;
                criticality?: string;
                schema?: unknown;
            };
        }) => void;
    };
    /**
     * Optional execution mode hints. The core engine does not read environment
     * variables directly; callers (CLI, test runner) can set these flags to
     * request certain behaviors without polluting core logic with test-specific
     * branches.
     */
    mode?: {
        /** true when running under the YAML test runner */
        test?: boolean;
        /** post review comments from grouped execution paths (used by tests) */
        postGroupedComments?: boolean;
        /** reset per-run guard state before grouped execution */
        resetPerRunState?: boolean;
    };
    /**
     * Absolute timestamp (ms since epoch) by which this execution must complete.
     * Set by the engine from `Date.now() + timeout` and inherited by sub-workflows
     * so nested steps know how much time the parent has left.
     */
    deadline?: number;
    /** Optional event bus for emitting integration events (e.g., HumanInputRequested) */
    eventBus?: EventBus;
    /** Optional webhook context (e.g., Slack Events API payload) */
    webhookContext?: {
        webhookData?: Map<string, unknown>;
        eventType?: string;
    };
    /**
     * Callback for capturing AI responses - used by scheduler to store previousResponse
     * for recurring reminders. The text passed is the AI response before mrkdwn formatting.
     */
    responseCapture?: (text: string) => void;
}

type RequestHints = Readonly<Record<string, boolean | undefined>>;

interface PolicyConfig {
    /** Policy engine mode */
    engine: 'local' | 'remote' | 'disabled';
    /** Path to .rego files or .wasm bundle (local mode) */
    rules?: string | string[];
    /** Path to a JSON file to load as OPA data document */
    data?: string;
    /** OPA server URL (remote mode) */
    url?: string;
    /** Default decision when policy evaluation fails */
    fallback?: 'allow' | 'deny' | 'warn';
    /** Evaluation timeout in ms (default: 5000) */
    timeout?: number;
    /** Role definitions: map role names to conditions */
    roles?: Record<string, PolicyRoleConfig>;
}
interface PolicyRoleConfig {
    /** GitHub author associations that map to this role */
    author_association?: string[];
    /** GitHub team slugs (requires GitHub API) */
    teams?: string[];
    /** Explicit GitHub usernames */
    users?: string[];
    /** Slack user IDs (e.g., ["U0123ABC"]) */
    slack_users?: string[];
    /** Email addresses for identity matching (e.g., ["alice@co.com"]) */
    emails?: string[];
    /** Slack channel IDs — role only applies when triggered from these channels */
    slack_channels?: string[];
}
interface StepPolicyOverride {
    /** Required role(s) - any of these roles suffices */
    require?: string | string[];
    /** Explicit deny for roles */
    deny?: string[];
    /** Custom OPA rule path for this step */
    rule?: string;
}

/**
 * Cache configuration for sandbox volumes
 */
interface SandboxCacheConfig {
    /** Liquid template for cache scope prefix (default: git branch) */
    prefix?: string;
    /** Fallback prefix when current prefix has no cache */
    fallback_prefix?: string;
    /** Paths inside the container to cache */
    paths: string[];
    /** Time-to-live for cache volumes (e.g., "7d", "24h") */
    ttl?: string;
    /** Maximum number of cache scopes to keep */
    max_scopes?: number;
}
/**
 * Resource limits for sandbox containers
 */
interface SandboxResourceConfig {
    /** Memory limit (e.g., "512m", "2g") */
    memory?: string;
    /** CPU limit (e.g., 1.0, 0.5) */
    cpu?: number;
}
/**
 * Additional host path to bind-mount into the sandbox
 */
interface SandboxBindPath {
    /** Host path (supports ~ prefix for home directory) */
    host: string;
    /** Container path (defaults to resolved host path) */
    container?: string;
    /** Mount as read-only (default: true) */
    read_only?: boolean;
}
/** Fixed SSH destination selected by the operator, never by workflow inputs. */
interface SshTransportConfig {
    type: 'ssh';
    /** DNS name or IP address of the remote Linux host. */
    host: string;
    /** Unprivileged account on the remote host. */
    user: string;
    /** Absolute path to the client identity on the Visor host. */
    identity_file: string;
    /** Absolute path to a pinned known_hosts file on the Visor host. */
    known_hosts_file: string;
    /**
     * SSH server port.
     * @minimum 1
     * @maximum 65535
     * @multipleOf 1
     */
    port?: number;
    /** Private parent directory on the remote host for per-run workspaces. */
    workspace_root?: string;
    /** Operator-provisioned top-level systemd user slice shared across remote workspaces. */
    resource_slice?: string;
    /** Refuse overlapping commands sharing this private workspace root. */
    exclusive?: boolean;
    /** Trusted pre-staged directory on the remote host. */
    source?: string;
    /** Copy source into each workspace (default) or mount it read-only at /seed for commands. */
    source_mode?: 'copy' | 'readonly';
}
/**
 * Configuration for a single sandbox environment
 */
interface SandboxConfig {
    /** Sandbox engine type: 'docker' (default), 'bubblewrap' (Linux namespaces), or 'seatbelt' (macOS sandbox-exec) */
    engine?: 'docker' | 'bubblewrap' | 'seatbelt';
    /** Remote execution is opt-in. SSH is supported only with Bubblewrap. */
    transport?: SshTransportConfig | {
        type: 'socket';
        path: string;
        target: string;
    };
    /** Docker image to use (e.g., "node:20-alpine") */
    image?: string;
    /** Path to Dockerfile (relative to config file or absolute) */
    dockerfile?: string;
    /** Inline Dockerfile content */
    dockerfile_inline?: string;
    /** Path to docker-compose file */
    compose?: string;
    /** Service name within the compose file */
    service?: string;
    /** Working directory inside container (default: /workspace) */
    workdir?: string;
    /** Glob patterns for host env vars to forward into sandbox */
    env_passthrough?: string[];
    /** Enable/disable network access (default: true) */
    network?: boolean;
    /** Mount repo as read-only (default: false) */
    read_only?: boolean;
    /** Resource limits */
    resources?: SandboxResourceConfig;
    /** Where visor is mounted inside container (default: /opt/visor) */
    visor_path?: string;
    /** Cache volume configuration */
    cache?: SandboxCacheConfig;
    /** Additional host paths to bind-mount into the sandbox */
    bind_paths?: SandboxBindPath[];
}
/**
 * Options for executing a command inside a sandbox
 */
interface SandboxExecOptions {
    /** Optional client-side cancellation for SSH execution */
    signal?: AbortSignal;
    /** Command to execute */
    command: string;
    /** Environment variables to set */
    env: Record<string, string>;
    /** Timeout in milliseconds */
    timeoutMs: number;
    /** Maximum output buffer size in bytes */
    maxBuffer: number;
}
/**
 * Result of a command executed inside a sandbox
 */
interface SandboxExecResult {
    /** Standard output */
    stdout: string;
    /** Standard error */
    stderr: string;
    /** Exit code of the command */
    exitCode: number;
}
/**
 * A running sandbox instance
 */
interface SandboxInstance {
    /** Sandbox name (matches key in sandboxes config) */
    name: string;
    /** Sandbox configuration */
    config: SandboxConfig;
    /** Execute a command inside the sandbox */
    exec(options: SandboxExecOptions): Promise<SandboxExecResult>;
    /** Wait for a slot before starting a time-limited or streaming producer. */
    waitForSlot?(): Promise<void>;
    /** Stream a source archive into a new directory in this sandbox. */
    importArchive?(source: node_stream.Readable, directory: string): Promise<void>;
    /** Stop and remove the sandbox container */
    stop(): Promise<void>;
}

interface AgentSkill {
    id: string;
    name: string;
    description: string;
    tags?: string[];
    examples?: string[];
    input_modes?: string[];
    output_modes?: string[];
}
interface AgentCapabilities {
    streaming?: boolean;
    push_notifications?: boolean;
    extensions?: string[];
    extended_agent_card?: boolean;
}
interface AgentCard {
    name: string;
    description?: string;
    version?: string;
    provider?: {
        organization: string;
        url?: string;
    };
    supported_interfaces?: Array<{
        url: string;
        protocol_binding?: string;
        protocol_version?: string;
    }>;
    capabilities?: AgentCapabilities;
    default_input_modes?: string[];
    default_output_modes?: string[];
    security_schemes?: Record<string, unknown>;
    security_requirements?: unknown[];
    skills?: AgentSkill[];
    icon_url?: string;
}
interface AgentProtocolAuthConfig {
    type: 'bearer' | 'api_key' | 'none';
    token_env?: string;
    header_name?: string;
    param_name?: string;
    key_env?: string;
}
interface AgentProtocolQueueConfig {
    poll_interval?: number;
    max_concurrent?: number;
    stale_claim_timeout?: number;
}
interface AgentProtocolTlsConfig {
    cert: string;
    key: string;
}
interface AgentProtocolConfig {
    enabled: boolean;
    protocol: string;
    agent_card?: string;
    agent_card_inline?: AgentCard;
    public_url?: string;
    port?: number;
    host?: string;
    tls?: AgentProtocolTlsConfig;
    auth?: AgentProtocolAuthConfig;
    default_workflow?: string;
    skill_routing?: Record<string, string>;
    task_ttl?: string;
    queue?: AgentProtocolQueueConfig;
}

/**
 * Failure condition severity levels
 */
type FailureConditionSeverity = 'error' | 'warning' | 'info';
/**
 * Simple failure condition - just an expression string
 */
type SimpleFailureCondition = string;
/**
 * Complex failure condition with additional metadata
 */
interface ComplexFailureCondition {
    /** Expression to evaluate using Function Constructor */
    condition: string;
    /** Human-readable message when condition is met */
    message?: string;
    /** Severity level of the failure */
    severity?: FailureConditionSeverity;
    /** Whether this condition should halt execution */
    halt_execution?: boolean;
}
/**
 * Failure condition - can be a simple expression string or complex object
 */
type FailureCondition = SimpleFailureCondition | ComplexFailureCondition;
/**
 * Collection of failure conditions
 */
interface FailureConditions {
    [conditionName: string]: FailureCondition;
}
/**
 * Result of failure condition evaluation
 */
interface FailureConditionResult {
    /** Name of the condition that was evaluated */
    conditionName: string;
    /** Whether the condition evaluated to true (failure) */
    failed: boolean;
    /** The expression that was evaluated */
    expression: string;
    /** Human-readable message */
    message?: string;
    /** Severity of the failure */
    severity: FailureConditionSeverity;
    /** Whether execution should halt */
    haltExecution: boolean;
    /** Error message if evaluation failed */
    error?: string;
}
/**
 * Valid check types in configuration
 */
type ConfigCheckType = 'ai' | 'decision' | 'command' | 'script' | 'http' | 'http_input' | 'http_client' | 'noop' | 'log' | 'memory' | 'github' | 'claude-code' | 'mcp' | 'human-input' | 'workflow' | 'git-checkout' | 'a2a' | 'utcp' | 'proof-admit' | 'proof-structural-inventory' | 'proof-catalog-revalidate' | 'proof-admitted-catalog' | 'governed-proof-inspect' | 'proof-project-reconcile';
/**
 * Valid event triggers for checks
 */
type EventTrigger = 'pr_opened' | 'pr_updated' | 'pr_closed' | 'issue_opened' | 'issue_comment' | 'manual' | 'schedule' | 'webhook_received' | 'slack_message' | 'telegram_message' | 'email_message' | 'whatsapp_message' | 'teams_message';
/**
 * Valid output formats
 */
type ConfigOutputFormat = 'table' | 'json' | 'markdown' | 'sarif';
/**
 * Tag filter configuration for selective check execution
 */
interface TagFilter {
    /** Tags that checks must have to be included (ANY match) */
    include?: string[];
    /** Tags that will exclude checks if present (ANY match) */
    exclude?: string[];
}
/**
 * Valid grouping options
 */
type GroupByOption = 'check' | 'file' | 'severity' | 'group';
/**
 * Environment variable reference configuration
 */
interface EnvConfig {
    [key: string]: string | number | boolean;
}
/**
 * Retry configuration for AI provider calls
 */
interface AIRetryConfig {
    /** Maximum retry attempts (0-50) */
    maxRetries?: number;
    /** Initial delay in milliseconds (0-60000) */
    initialDelay?: number;
    /** Maximum delay cap in milliseconds (0-300000) */
    maxDelay?: number;
    /** Exponential backoff multiplier (1-10) */
    backoffFactor?: number;
    /** Custom error patterns to retry on */
    retryableErrors?: string[];
}
/**
 * Fallback provider configuration
 */
interface AIFallbackProviderConfig {
    /** AI provider to use */
    provider: 'google' | 'anthropic' | 'openai' | 'bedrock';
    /** Model name to use */
    model: string;
    /** API key for this provider */
    apiKey?: string;
    /** Per-provider retry override */
    maxRetries?: number;
    /** AWS region (for Bedrock) */
    region?: string;
    /** AWS access key ID (for Bedrock) */
    accessKeyId?: string;
    /** AWS secret access key (for Bedrock) */
    secretAccessKey?: string;
}
/**
 * Fallback configuration for AI providers
 */
interface AIFallbackConfig {
    /** Fallback strategy: 'same-model', 'same-provider', 'any', or 'custom' */
    strategy?: 'same-model' | 'same-provider' | 'any' | 'custom';
    /** Array of fallback provider configurations */
    providers?: AIFallbackProviderConfig[];
    /** Maximum total attempts across all providers */
    maxTotalAttempts?: number;
    /** Enable automatic fallback using available environment variables */
    auto?: boolean;
}
/**
 * Bash command execution configuration for ProbeAgent
 * Note: Use 'allowBash: true' in AIProviderConfig to enable bash execution
 */
interface BashConfig {
    /** Array of permitted command patterns (e.g., ['ls', 'git status']) */
    allow?: string[];
    /** Array of blocked command patterns (e.g., ['rm -rf', 'sudo']) */
    deny?: string[];
    /** Disable default safe command list (use with caution) */
    disableDefaultAllow?: boolean;
    /** Disable default dangerous command blocklist (use with extreme caution) */
    disableDefaultDeny?: boolean;
    /** Execution timeout in milliseconds */
    timeout?: number;
    /** Default working directory for command execution */
    workingDirectory?: string;
}
/** Optional decision before the existing completion prompt. */
interface CompletionCheckConfig {
    mode?: 'always' | 'shadow' | 'conditional';
    decision?: DecisionConfig;
    questions?: Record<string, string>;
    /** Explicit user request. Never default to the fully assembled AI prompt. */
    request?: string;
    /** Explicit, sanitized evidence for the decision. */
    evidence?: string;
}
/**
 * AI provider configuration
 */
interface AIProviderConfig {
    /** Use the intent-router workflow's optional decision classifier before this LLM step. */
    intent_router?: boolean;
    /** Activate a pinned skill authorized for this check by VISOR_SKILL_POLICY. */
    skill?: string;
    /** Discover these automatic skills within the host grant, including standalone skills. */
    skills?: string[];
    /** Discover authorized plugin skills, optionally selecting a subset by name. */
    plugins?: Array<string | {
        name: string;
        skills: string[];
    }>;
    /** AI provider to use */
    provider?: 'google' | 'anthropic' | 'openai' | 'bedrock' | 'mock';
    /** Model name to use */
    model?: string;
    /** Closed execution profile for ordinary governed Luna workers. */
    codex_execution_profile?: 'luna-xhigh-readonly-v1' | 'luna-xhigh-isolated-writer-v1';
    /** Exact dependency check id that produced the isolated writer worktree. */
    codex_working_directory_from?: string;
    /** API key (usually from environment variables) */
    apiKey?: string;
    /** Request timeout in milliseconds */
    timeout?: number;
    /** Maximum tool iterations for ProbeAgent */
    max_iterations?: number;
    /** Maximum generated tokens per agent turn. Supports Liquid expressions. */
    max_response_tokens?: number | string;
    /** Enable debug mode */
    debug?: boolean;
    /** Probe promptType to use (e.g., engineer, code-review, architect) */
    prompt_type?: string;
    /** System prompt (baseline preamble). Replaces legacy custom_prompt. */
    system_prompt?: string;
    /** Probe customPrompt (baseline/system prompt) — deprecated, use system_prompt */
    custom_prompt?: string;
    /** Skip adding code context (diffs, files, PR info) to the prompt */
    skip_code_context?: boolean;
    /** Skip adding Slack conversation context to the prompt (when running under Slack) */
    skip_slack_context?: boolean;
    /**
     * Skip adding transport-specific context (e.g., GitHub PR/issue XML, Slack
     * conversation XML) to the prompt. When true, this behaves like setting both
     * skip_code_context and skip_slack_context to true, unless those are
     * explicitly overridden.
     */
    skip_transport_context?: boolean;
    /** MCP servers configuration */
    mcpServers?: Record<string, McpServerConfig>;
    /** Enable the delegate tool for task distribution to subagents */
    enableDelegate?: boolean;
    /** Enable task management for tracking multi-goal requests */
    enableTasks?: boolean;
    /** Retry configuration for this provider */
    retry?: AIRetryConfig;
    /** Fallback configuration for provider failures */
    fallback?: AIFallbackConfig;
    /** Enable Edit and Create tools for file modification (disabled by default for security) */
    allowEdit?: boolean;
    /** Filter allowed tools - supports whitelist, exclusion (!prefix), or raw AI mode (empty array) */
    allowedTools?: string[];
    /**
     * Per-command limit for SSH AI tools in milliseconds. Defaults to 55,000.
     * @minimum 1
     * @maximum 1500000
     * @multipleOf 1
     */
    remoteToolTimeoutMs?: number;
    /** Disable all tools for raw AI mode (alternative to allowedTools: []) */
    disableTools?: boolean;
    /** Enable bash command execution (shorthand for bashConfig.enabled) */
    allowBash?: boolean;
    /** Override provider for search delegate sub-agents (e.g., 'google' for cheaper search) */
    search_delegate_provider?: string;
    /** Override model for search delegate sub-agents (e.g., 'gemini-2.0-flash') */
    search_delegate_model?: string;
    /** Advanced bash command execution configuration */
    bashConfig?: BashConfig;
    /** Completion prompt for post-completion validation/review (runs after attempt_completion) */
    completion_prompt?: string;
    /** Omit to keep the existing completion prompt behavior. */
    completion_check?: CompletionCheckConfig;
    /** Bind the built-in assistant's trusted completion policy and selected questions. */
    assistant_completion_check?: boolean;
    /** Contract for bounded assistant response recovery. Only name side-effect-free reads. */
    response_recovery?: {
        mode?: 'text';
        required_sections?: string[];
        read_only_tools?: string[];
    } | string;
    /** Enable the schedule tool for scheduling workflow executions (requires scheduler configuration) */
    enable_scheduler?: boolean;
    /** Enable the execute_plan DSL orchestration tool (replaces analyze_all when enabled) */
    enableExecutePlan?: boolean;
    /**
     * Probe-level timeout in milliseconds for graceful wind-down (maxOperationTimeout).
     * When set, Probe injects "TIME LIMIT REACHED" and gives bonus steps before hard abort.
     * Defaults to (timeout - 90s) when not explicitly set.
     * The main `timeout` field controls Visor's external hard kill (always active).
     */
    ai_timeout?: number;
    /** Timeout behavior: 'graceful' (default) injects wind-down message; 'negotiated' uses observer LLM to decide extensions */
    timeout_behavior?: 'graceful' | 'negotiated';
    /** Total extra time budget in ms for negotiated timeout extensions */
    negotiated_timeout_budget?: number;
    /** Maximum number of extension requests for negotiated timeout */
    negotiated_timeout_max_requests?: number;
    /** Maximum time in ms per individual extension request */
    negotiated_timeout_max_per_request?: number;
    /** Wind-down deadline in ms for sub-agents after graceful stop is triggered */
    graceful_stop_deadline?: number;
    /** Custom headers to include in AI provider HTTP requests (e.g., for API gateway session tracking). Values support env var resolution (e.g., "${MY_VAR}") and the special placeholder "${OTEL_TRACE_ID}" for the current OTEL trace ID. */
    headers?: Record<string, string>;
}
/**
 * Unified MCP server/tool entry - type detected by which properties are present
 *
 * Detection logic (priority order):
 * 1. Has `command` → stdio MCP server (external process)
 * 2. Has `url` → SSE/HTTP MCP server (external endpoint)
 * 3. Has `workflow` → workflow tool reference
 * 4. Empty `{}` or just key → auto-detect from `tools:` section
 */
interface McpServerConfig {
    /** Command to execute (presence indicates stdio server) */
    command?: string;
    /** Arguments to pass to the command */
    args?: string[];
    /** Environment variables for the MCP server */
    env?: Record<string, string>;
    /** URL endpoint (presence indicates external server) */
    url?: string;
    /** Transport type */
    transport?: 'stdio' | 'sse' | 'http';
    /** HTTP headers for SSE/HTTP transport (e.g. Authorization) */
    headers?: Record<string, string>;
    /** Workflow ID or path (presence indicates workflow tool) */
    workflow?: string;
    /** Inputs to pass to workflow */
    inputs?: Record<string, unknown>;
    /** Tool description for AI */
    description?: string;
    /** Whitelist specific methods from this MCP server (supports wildcards like "search_*") */
    allowedMethods?: string[];
    /** Block specific methods from this MCP server (supports wildcards like "*_delete") */
    blockedMethods?: string[];
}
/**
 * Claude Code configuration
 */
interface ClaudeCodeConfig {
    /** List of allowed tools for Claude Code to use */
    allowedTools?: string[];
    /** Maximum number of turns in conversation */
    maxTurns?: number;
    /** System prompt for Claude Code */
    systemPrompt?: string;
    /** MCP servers configuration */
    mcpServers?: Record<string, McpServerConfig>;
    /** Path to subagent script */
    subagent?: string;
    /** Enable the delegate tool for task distribution to subagents */
    enableDelegate?: boolean;
    /** Event hooks for lifecycle management */
    hooks?: {
        /** Called when check starts */
        onStart?: string;
        /** Called when check ends */
        onEnd?: string;
        /** Called when check encounters an error */
        onError?: string;
    };
}
/**
 * Rate limit configuration for HTTP/API requests.
 */
interface RateLimitConfig {
    /** Shared bucket name; defaults to URL origin */
    key?: string;
    /** Max requests per window */
    requests: number;
    /** Time window unit */
    per: 'second' | 'minute' | 'hour';
    /** Max retries on 429 (default: 3) */
    max_retries?: number;
    /** Backoff strategy (default: exponential) */
    backoff?: 'fixed' | 'exponential';
    /** Base delay for backoff in ms (default: 1000) */
    initial_delay_ms?: number;
}
/** A schema-bound candidate claim declaration. */
interface ClaimTypeConfig {
    /** JSON Schema used for strict candidate publication validation. */
    schema: Record<string, unknown>;
}
/** Publish the raw terminal provider output as an exact claim type/version. */
interface ClaimEmissionConfig {
    claim: string;
    from: 'output';
}
/** Require one active candidate claim of an exact type/version. */
interface ClaimConsumptionConfig {
    claim: string;
    /** C1 root declarations require this explicitly; C2 templates default it to one. */
    cardinality?: 'one';
    /** Immutable provider-context binding used by generated template checks. */
    as?: string;
}
/** Compile one terminal catalog claim into stable keyed template instances. */
interface ExpansionConfig {
    /** Catalog claim emitted by this same root check. */
    claim: string;
    /** Named subgraph template to instantiate for every keyed catalog item. */
    template: string;
    /** RFC 6901 pointer from the catalog payload to its item array. */
    items_pointer: string;
    /** RFC 6901 pointer, relative to one item, to its stable key. */
    key_pointer: string;
    /** Claim published by the controller for one schema-valid item. */
    item_claim: string;
    /** Optional deterministic terminal coverage projection for the selected catalog. */
    coverage?: {
        /** Claim emitted exactly once by the template's terminal sink operation. */
        outcome_claim: string;
        /** RFC 6901 pointer from the outcome payload to its terminal class. */
        class_pointer: string;
    };
}
/**
 * Hold one parent-template node open until the terminal node of every
 * current child instance produced by a sibling expansion has completed.
 * This is deliberately limited to one sibling expansion owner and one child
 * terminal node; it is not a general fan-in/cardinality declaration.
 */
interface WaitForExpansionConfig {
    /** Sibling node in this template that owns the depth-2 expansion. */
    owner: string;
    /** Terminal node key in the owner's child template. */
    terminal_node: string;
}
/** One externally supplied claim binding for a generated subgraph template. */
interface SubgraphInputConfig {
    name: string;
    claim: string;
}
/** A statically compiled, one-level generated subgraph template. */
interface SubgraphConfig {
    input: SubgraphInputConfig;
    checks: Record<string, CheckConfig>;
}
/**
 * One field in a human checkpoint
 */
interface InteractionQuestion {
    /** Short plain-text context shown with this question in the card and form. */
    hint?: string;
    id: string;
    type: 'single_choice' | 'multiple_choice' | 'text' | 'confirmation';
    label: string;
    required?: boolean;
    options?: string[];
    allow_custom?: boolean;
    /** IDs of earlier answers which invalidate this answer when changed. */
    depends_on?: string[];
    /** Only configured text fields can offer an authored suggestion. */
    suggestion?: string;
}
interface InteractionConfig {
    /** Slack AI replies. Structured collection remains the default for existing checks. */
    replies?: 'structured' | 'conversational';
    enabled: boolean;
    /** Read a named layout from the completed step output, e.g. output.view. */
    view_from?: string;
    allowed_views?: ('progress' | 'result' | 'findings' | 'evidence')[];
    update?: 'current' | 'new';
    on?: 'completed';
    fallback?: 'text';
    /** Idle time allowed for the checkpoint, in seconds. */
    timeout?: number;
    presentation?: 'summary' | 'walk';
    questions?: InteractionQuestion[];
    /** Allow suggestions declared in static questions, never agent-supplied values. */
    allow_accept_suggestion?: boolean;
    /** Read evidence from a dependency declared on this check. */
    details_from?: string;
    /** Return a structured needs_input result for unattended runs. */
    unattended?: 'return_needs_input';
    /** Additional instructions for AI-generated questions only. */
    instructions?: string;
    /** Optional mapping from a verified output field to a reaction on the initiating message. */
    reactions?: {
        field: string;
        map: Record<string, string>;
    };
}
/** Configuration for a single check */
interface CheckConfig {
    /** Optional interactive checkpoint or result marker. */
    interaction?: InteractionConfig;
    /** Type of check to perform (defaults to 'ai' if not specified) */
    type?: ConfigCheckType;
    /** Native decision model settings. Secrets are referenced by environment variable name. */
    decision?: DecisionConfig;
    /** Shared decision input. Only these fields are included in the model request. */
    input?: string | Record<string, unknown> | unknown[];
    /** Named, independent decisions to evaluate together. */
    questions?: Record<string, DecisionQuestion>;
    /** AI prompt for the check - can be inline string or file path (auto-detected) - required for AI checks */
    prompt?: string;
    /** Additional prompt to append when extending configurations - merged with parent prompt */
    appendPrompt?: string;
    /** Command execution with Liquid template support - required for command checks */
    exec?: string;
    /** Stdin input for tools with Liquid template support - optional for tool checks */
    stdin?: string;
    /** HTTP URL - required for http output checks */
    url?: string;
    /** HTTP body template (Liquid) - required for http output checks */
    body?: string;
    /** HTTP method (defaults to POST) */
    method?: string;
    /** HTTP headers */
    headers?: Record<string, string>;
    /** Rate limiting configuration for http_client checks */
    rate_limit?: RateLimitConfig;
    /** HTTP endpoint path - required for http_input checks */
    endpoint?: string;
    /** Transform template for http_input data (Liquid) - optional */
    transform?: string;
    /** Transform using JavaScript expressions (evaluated in secure sandbox) - optional */
    transform_js?: string;
    /** Script content to execute for script checks */
    content?: string;
    /** Tool names to expose inside script checks (string names or workflow references) */
    tools?: Array<string | {
        workflow: string;
        args?: Record<string, unknown>;
    }>;
    /** JavaScript expression to dynamically compute tools for script checks */
    tools_js?: string;
    /** MCP servers whose tools are exposed inside script checks */
    mcp_servers?: Record<string, McpServerConfig>;
    /** Enable fetch() function in script checks (default: false) */
    enable_fetch?: boolean;
    /** Enable bash() function in script checks (default: false) */
    enable_bash?: boolean;
    /** Cron schedule expression (e.g., "0 2 * * *") - optional for any check type */
    schedule?: string;
    /** Focus area for the check (security/performance/style/architecture/all) - optional */
    focus?: string;
    /** Command that triggers this check (e.g., "review", "security-scan") - optional */
    command?: string;
    /** Events that trigger this check (defaults to ['manual'] if not specified) */
    on?: EventTrigger[];
    /** File patterns that trigger this check (optional) */
    triggers?: string[];
    /** AI provider configuration (optional) */
    ai?: AIProviderConfig;
    /** AI model to use for this check - overrides global setting */
    ai_model?: string;
    /** AI provider to use for this check - overrides global setting */
    ai_provider?: 'google' | 'anthropic' | 'openai' | 'bedrock' | 'mock' | string;
    /** Optional persona hint, prepended to the prompt as 'Persona: <value>' */
    ai_persona?: string;
    /** Probe promptType for this check (underscore style) */
    ai_prompt_type?: string;
    /** Maximum tool iterations for ProbeAgent (underscore style) */
    ai_max_iterations?: number;
    /** System prompt for this check (underscore style) */
    ai_system_prompt?: string;
    /** Legacy customPrompt (underscore style) — deprecated, use ai_system_prompt */
    ai_custom_prompt?: string;
    /** MCP servers for this AI check - overrides global setting */
    ai_mcp_servers?: Record<string, McpServerConfig>;
    /**
     * JavaScript expression to dynamically compute MCP servers for this AI check.
     * Expression has access to: outputs, inputs, pr, files, env, memory
     * Must return an object mapping server names to McpServerConfig objects.
     *
     * Example:
     * ```
     * const servers = {};
     * const tags = outputs['route-intent']?.tags || [];
     * if (tags.includes('jira')) {
     *   servers.jira = {
     *     command: "npx",
     *     args: ["-y", "@aashari/mcp-server-atlassian-jira"],
     *     env: { ATLASSIAN_SITE_NAME: "mysite" }
     *   };
     * }
     * return servers;
     * ```
     */
    ai_mcp_servers_js?: string;
    /** List of custom tool names to expose to this AI check via ephemeral SSE MCP server */
    ai_custom_tools?: string[];
    /**
     * JavaScript expression to dynamically compute custom tools for this AI check.
     * Expression has access to: outputs, inputs, pr, files, env, memory
     * Must return an array of tool names (strings) or WorkflowToolReference objects
     * ({ workflow: string, args?: Record<string, unknown> })
     *
     * Example:
     * ```
     * const tools = [];
     * if (outputs['route-intent'].intent === 'engineer') {
     *   tools.push({ workflow: 'engineer', args: { projects: ['tyk'] } });
     * }
     * return tools;
     * ```
     */
    ai_custom_tools_js?: string;
    /**
     * JavaScript expression to dynamically compute bash configuration for this AI check.
     * Expression has access to: outputs, inputs, pr, files, env, memory
     * Must return a BashConfig object with allow/deny arrays.
     *
     * Example:
     * ```
     * return outputs['build-config']?.bash_config ?? {};
     * ```
     */
    ai_bash_config_js?: string;
    /** Claude Code configuration (for claude-code type checks) */
    claude_code?: ClaudeCodeConfig;
    /** Environment variables for this check */
    env?: EnvConfig;
    /** Timeout in milliseconds for command execution (default: 60000, i.e., 60 seconds) */
    timeout?: number;
    /** Check IDs that this check depends on (optional). Accepts single string or array. */
    depends_on?: string | string[];
    /**
     * Candidate claims emitted from this check's raw terminal output.
     * @minItems 1
     */
    emits?: ClaimEmissionConfig[];
    /**
     * Exact candidate claims required before this check may run.
     * @minItems 1
     */
    consumes?: ClaimConsumptionConfig[];
    /** Optional C2 keyed expansion owned by this root check. */
    expand?: ExpansionConfig;
    /** Optional bounded completion barrier for a nested expansion. */
    wait_for_expansion?: WaitForExpansionConfig;
    /** Group name for comment separation (e.g., "code-review", "pr-overview") - optional */
    group?: string;
    /** Static Graph-v2 generated-attempt resource group; at most one runs at a time. */
    resource_group?: string;
    /** Schema type for template rendering (e.g., "code-review", "markdown") or inline JSON schema object - optional */
    schema?: string | Record<string, unknown>;
    /**
     * Optional JSON Schema to validate the produced output. If omitted and
     * `schema` is an object, the engine will treat that object as the
     * output_schema for validation purposes while still using string schemas
     * (e.g., 'code-review') for template selection.
     */
    output_schema?: Record<string, unknown>;
    /** Custom template configuration - optional */
    template?: CustomTemplateConfig;
    /** Condition to determine if check should run - runs if expression evaluates to true */
    if?: string;
    /** Check name to reuse AI session from, or true to use first dependency (only works with depends_on) */
    reuse_ai_session?: string | boolean;
    /** How to reuse AI session: 'clone' (default, copy history) or 'append' (share history) */
    session_mode?: 'clone' | 'append';
    /** Simple fail condition - fails check if expression evaluates to true */
    fail_if?: string;
    /** Check-specific failure conditions - optional (deprecated, use fail_if) */
    failure_conditions?: FailureConditions;
    /** Tags for categorizing and filtering checks (e.g., ["local", "fast", "security"]) */
    tags?: string[];
    /**
     * Debounce window in milliseconds. When set, multiple invocations of this
     * step (across concurrent engine instances) within the window are coalesced
     * — only the last invocation actually executes after the window expires.
     * Useful for steps that should run once after a burst of triggers settles.
     *
     * The debounce key defaults to the step's fully-qualified check ID.
     * Use `debounce_key` to group different steps under the same debounce.
     */
    debounce?: number;
    /** Custom debounce key. Steps sharing the same key share the same debounce window. */
    debounce_key?: string;
    /**
     * Operational criticality of this step. Drives default safety policies
     * (contracts, retries, loop budgets) at load time. Behavior can still be
     * overridden explicitly per step via on_*, fail_if, assume/guarantee, etc.
     *
     * - 'external': interacts with external systems (side effects). Highest safety.
     * - 'internal': modifies CI/config/state but not prod. High safety.
     * - 'policy': organizational checks (linting, style, doc). Moderate safety.
     * - 'info': informational checks. Lowest safety.
     */
    criticality?: 'external' | 'internal' | 'policy' | 'info';
    /**
     * Allow dependents to run even if this step fails.
     * Defaults to false (dependents are gated when this step fails).
     * Similar to GitHub Actions' continue-on-error.
     */
    continue_on_failure?: boolean;
    /** Process output as array and run dependent checks for each item */
    forEach?: boolean;
    /**
     * Control scheduling behavior when this check is triggered via routing (run/goto)
     * from a forEach scope.
     * - 'map': schedule once per item (fan-out) using item scopes.
     * - 'reduce': schedule a single run at the parent scope (aggregation).
     * If unset, the current default is a single run (reduce) for backward compatibility.
     */
    fanout?: 'map' | 'reduce';
    /** Alias for fanout: 'reduce' */
    reduce?: boolean;
    /** Init routing configuration for this check (runs before execution/preprocessing) */
    on_init?: OnInitConfig;
    /** Failure routing configuration for this check (retry/goto/run) */
    on_fail?: OnFailConfig;
    /** Success routing configuration for this check (post-actions and optional goto) */
    on_success?: OnSuccessConfig;
    /** Finish routing configuration for forEach checks (runs after ALL iterations complete) */
    on_finish?: OnFinishConfig;
    /**
     * Preconditions that must hold before executing the check. If any expression
     * evaluates to false, the check is skipped (skipReason='assume').
     */
    assume?: string | string[];
    /**
     * Postconditions that should hold after executing the check. Expressions are
     * evaluated against the produced result/output; violations are recorded as
     * error issues with ruleId "contract/guarantee_failed".
     */
    guarantee?: string | string[];
    /**
     * Hard cap on how many times this check may execute within a single engine run.
     * Overrides global limits.max_runs_per_check. Set to 0 or negative to disable for this step.
     */
    max_runs?: number;
    /**
     * Log provider specific options (optional, only used when type === 'log').
     * Declared here to ensure JSON Schema allows these keys and Ajv does not warn.
     */
    /** Message template for log checks */
    message?: string;
    /** Closed governed Proof inspection invocation fields. */
    instructions?: string;
    invocation?: Record<string, unknown>;
    invocation_digest?: string;
    result_schema?: string;
    profile?: string;
    /** Log level for log checks */
    level?: 'debug' | 'info' | 'warn' | 'error';
    /** Include PR context in log output */
    include_pr_context?: boolean;
    /** Include dependency summaries in log output */
    include_dependencies?: boolean;
    /** Include execution metadata in log output */
    include_metadata?: boolean;
    /**
     * Output parsing hint for command provider (optional)
     * When set to 'json', command stdout is expected to be JSON. When 'text', treat as plain text.
     * Note: command provider attempts JSON parsing heuristically; this flag mainly suppresses schema warnings
     * and may be used by providers to alter parsing behavior in the future.
     */
    output_format?: 'json' | 'text';
    /**
     * Memory provider specific options (optional, only used when type === 'memory').
     */
    /** Memory operation to perform */
    /** Memory operation to perform. Use `type: 'script'` for custom JavaScript. */
    operation?: 'get' | 'set' | 'append' | 'increment' | 'delete' | 'clear' | 'list';
    /** Key for memory operation */
    key?: string;
    /** Value for set/append operations */
    value?: unknown;
    /** JavaScript expression to compute value dynamically */
    value_js?: string;
    /** Override namespace for this check */
    namespace?: string;
    /**
     * GitHub provider specific options (optional, only used when type === 'github').
     */
    /** GitHub operation to perform (e.g., 'labels.add', 'labels.remove', 'comment.create') */
    op?: string;
    /** Values for GitHub operations (can be array or single value) */
    values?: string[] | string;
    /**
     * MCP provider specific options (optional, only used when type === 'mcp').
     */
    /** Transport type for MCP: stdio (default), sse (legacy), or http (streamable HTTP) */
    transport?: 'stdio' | 'sse' | 'http';
    /** Arguments to pass to the MCP method (supports Liquid templates) */
    methodArgs?: Record<string, unknown>;
    /** Transform template for method arguments (Liquid) */
    argsTransform?: string;
    /** Session ID for HTTP transport (optional, server may generate one) */
    sessionId?: string;
    /** Command arguments (for stdio transport in MCP checks) */
    command_args?: string[];
    /** Working directory (for stdio transport in MCP checks) */
    workingDirectory?: string;
    /**
     * UTCP provider specific options (optional, only used when type === 'utcp').
     */
    /** UTCP manual source: URL string, file path, or inline call template object */
    manual?: string | Record<string, unknown>;
    /** UTCP variables for manual authentication/configuration */
    variables?: Record<string, string>;
    /** UTCP plugins to load (default: ['http']) */
    plugins?: string[];
    /**
     * Human input provider specific options (optional, only used when type === 'human-input').
     */
    /** Placeholder text to show in input field */
    placeholder?: string;
    /** Allow empty input (default: false) */
    allow_empty?: boolean;
    /** Support multiline input (default: false) */
    multiline?: boolean;
    /** Default value if timeout occurs or empty input when allow_empty is true */
    default?: string;
    /**
     * Workflow provider specific options (optional, only used when type === 'workflow').
     */
    /** Workflow ID or path to workflow file */
    workflow?: string;
    /** Arguments/inputs for the workflow */
    args?: Record<string, unknown>;
    /** Override specific step configurations in the workflow */
    overrides?: Record<string, Partial<CheckConfig>>;
    /** Map workflow outputs to check outputs */
    output_mapping?: Record<string, string>;
    /** Alias for args - workflow inputs (backward compatibility) */
    workflow_inputs?: Record<string, unknown>;
    /** Config file path - alternative to workflow ID (loads a Visor config file as workflow) */
    config?: string;
    /** Alias for overrides - workflow step overrides (backward compatibility) */
    workflow_overrides?: Record<string, Partial<CheckConfig>>;
    /**
     * Git-checkout provider specific options (optional, only used when type === 'git-checkout').
     */
    /** Git reference to checkout (branch, tag, commit SHA) - supports templates */
    ref?: string;
    /** Repository URL or owner/repo format (defaults to current repository) */
    repository?: string;
    /** GitHub token for private repositories (defaults to GITHUB_TOKEN env) */
    token?: string;
    /** Number of commits to fetch (0 for full history, default: 1) */
    fetch_depth?: number;
    /** Serve the cached branch and refresh it in the background, e.g. 5m. */
    refresh_interval?: string;
    /** On use, refresh expired entries asynchronously, require a remote check, or stay offline. */
    cache_strategy?: 'background' | 'fresh' | 'cache-only';
    /** Whether to fetch tags (default: false) */
    fetch_tags?: boolean;
    /** Checkout submodules: false, true, or 'recursive' */
    submodules?: boolean | 'recursive';
    /** Working directory for the checkout (defaults to temp directory) */
    working_directory?: string;
    /** Use git worktree for efficient parallel checkouts (default: true) */
    use_worktree?: boolean;
    /** Clean the working directory before checkout (default: true) */
    clean?: boolean;
    /** Sparse checkout paths - only checkout specific directories/files */
    sparse_checkout?: string[];
    /** Enable Git LFS (Large File Storage) */
    lfs?: boolean;
    /** Timeout in ms for cloning the bare repository (default: 300000 = 5 min) */
    clone_timeout_ms?: number;
    /** Clean up worktree on failure (default: true) */
    cleanup_on_failure?: boolean;
    /** Keep worktree after workflow completion (default: false) */
    persist_worktree?: boolean;
    /** Sandbox name to use for this check (overrides workspace-level default) */
    sandbox?: string;
    /** Require an explicitly configured sandbox for this check and prohibit host fallback. */
    require_sandbox?: boolean;
    /** Import a direct git-checkout dependency into /workspace/<step id> before remote execution. */
    sandbox_checkout?: string;
    /** Optional named text artifacts on a remote step after checkout. */
    sandbox_checkpoint?: {
        source: string;
        files: string[];
        ttl?: number;
        version: string;
    };
    /** Per-step policy override (enterprise) */
    policy?: StepPolicyOverride;
}
/**
 * Backoff policy for retries
 */
interface BackoffPolicy {
    /** Backoff mode */
    mode?: 'fixed' | 'exponential';
    /** Initial delay in milliseconds */
    delay_ms?: number;
}
/**
 * Retry policy for a step
 */
interface RetryPolicy {
    /** Maximum retry attempts (excluding the first attempt) */
    max?: number;
    /** Backoff policy */
    backoff?: BackoffPolicy;
}
/**
 * Failure routing configuration per check
 */
interface OnFailConfig {
    /** Retry policy */
    retry?: RetryPolicy;
    /** Remediation steps to run before reattempt */
    run?: string[];
    /** Jump back to an ancestor step (by id) */
    goto?: string;
    /** Simulate a different event when performing goto (e.g., 'pr_updated') */
    goto_event?: EventTrigger;
    /** Dynamic goto: JS expression returning step id or null */
    goto_js?: string;
    /** Dynamic remediation list: JS expression returning string[] */
    run_js?: string;
    /**
     * Declarative transitions. Evaluated in order; first matching rule wins.
     * If a rule's `to` is null, no goto occurs. When omitted or none match,
     * the engine falls back to goto_js/goto for backward compatibility.
     */
    transitions?: TransitionRule[];
}
/**
 * Success routing run item - can be step name, step with args, or workflow with args
 */
type OnSuccessRunItem = string | OnInitStepInvocation | OnInitWorkflowInvocation;
/**
 * Success routing configuration per check
 */
interface OnSuccessConfig {
    /** Post-success steps to run - can be step names or rich invocations with arguments */
    run?: OnSuccessRunItem[];
    /** Optional jump back to ancestor step (by id) */
    goto?: string;
    /** Simulate a different event when performing goto (e.g., 'pr_updated') */
    goto_event?: EventTrigger;
    /** Dynamic goto: JS expression returning step id or null */
    goto_js?: string;
    /** Dynamic post-success steps: JS expression returning string[] */
    run_js?: string;
    /** Declarative transitions (see OnFailConfig.transitions). */
    transitions?: TransitionRule[];
}
/**
 * Finish routing configuration for forEach checks
 * Runs once after ALL iterations of forEach and ALL dependent checks complete
 */
interface OnFinishConfig {
    /** Post-finish steps to run */
    run?: string[];
    /** Optional jump back to ancestor step (by id) */
    goto?: string;
    /** Simulate a different event when performing goto (e.g., 'pr_updated') */
    goto_event?: EventTrigger;
    /** Dynamic goto: JS expression returning step id or null */
    goto_js?: string;
    /** Dynamic post-finish steps: JS expression returning string[] */
    run_js?: string;
    /** Declarative transitions (see OnFailConfig.transitions). */
    transitions?: TransitionRule[];
}
/**
 * Init routing configuration per check
 * Runs BEFORE the check executes (preprocessing/setup)
 */
interface OnInitConfig {
    /** Items to run before this check executes */
    run?: OnInitRunItem[];
    /** Dynamic init items: JS expression returning OnInitRunItem[] */
    run_js?: string;
    /** Declarative transitions (optional, for advanced use cases) */
    transitions?: TransitionRule[];
}
/**
 * Unified on_init run item - can be tool, step, workflow, or plain string
 */
type OnInitRunItem = OnInitToolInvocation | OnInitStepInvocation | OnInitWorkflowInvocation | string;
/**
 * Invoke a custom tool (from tools: section)
 */
interface OnInitToolInvocation {
    /** Tool name (must exist in tools: section) */
    tool: string;
    /** Arguments to pass to the tool (Liquid templates supported) */
    with?: Record<string, unknown>;
    /** Custom output name (defaults to tool name) */
    as?: string;
}
/**
 * Invoke a helper step (regular check)
 */
interface OnInitStepInvocation {
    /** Step name (must exist in steps: section) */
    step: string;
    /** Arguments to pass to the step (Liquid templates supported) */
    with?: Record<string, unknown>;
    /** Custom output name (defaults to step name) */
    as?: string;
}
/**
 * Invoke a reusable workflow
 */
interface OnInitWorkflowInvocation {
    /** Workflow ID or path */
    workflow: string;
    /** Workflow inputs (Liquid templates supported) */
    with?: Record<string, unknown>;
    /** Custom output name (defaults to workflow name) */
    as?: string;
    /** Step overrides */
    overrides?: Record<string, Partial<CheckConfig>>;
    /** Output mapping */
    output_mapping?: Record<string, string>;
}
/**
 * Declarative transition rule for on_* blocks.
 */
interface TransitionRule {
    /** JavaScript expression evaluated in the same sandbox as goto_js; truthy enables the rule. */
    when: string;
    /** Target step ID, or null to explicitly prevent goto. */
    to?: string | null;
    /** Optional event override when performing goto. */
    goto_event?: EventTrigger;
}
/**
 * Global routing defaults
 */
interface RoutingDefaults {
    /** Per-scope cap on routing transitions (success + failure) */
    max_loops?: number;
    /** Default policies applied to checks (step-level overrides take precedence) */
    defaults?: {
        on_fail?: OnFailConfig;
    };
}
/**
 * Global engine limits
 */
interface LimitsConfig {
    /**
     * Maximum number of executions per check within a single engine run.
     * Applies to each distinct scope independently for forEach item executions.
     * Set to 0 or negative to disable. Default: 50.
     */
    max_runs_per_check?: number;
    /**
     * Maximum nesting depth for workflows executed by the state machine engine.
     * Nested workflows are invoked by the workflow provider; this limit prevents
     * accidental infinite recursion. Default: 3.
     */
    max_workflow_depth?: number;
}
/**
 * Custom template configuration
 */
interface CustomTemplateConfig {
    /** Path to custom template file (relative to config file or absolute) */
    file?: string;
    /** Raw template content as string */
    content?: string;
}
/**
 * Debug mode configuration
 */
interface DebugConfig {
    /** Enable debug mode */
    enabled: boolean;
    /** Include AI prompts in debug output */
    includePrompts: boolean;
    /** Include raw AI responses in debug output */
    includeRawResponses: boolean;
    /** Include timing information */
    includeTiming: boolean;
    /** Include provider information */
    includeProviderInfo: boolean;
}
/**
 * PR comment output configuration
 */
interface PrCommentOutput {
    /** Whether PR comments are enabled */
    enabled?: boolean;
    /** Format of the output */
    format: ConfigOutputFormat;
    /** How to group the results */
    group_by: GroupByOption;
    /** Whether to collapse sections by default */
    collapse: boolean;
    /** Debug mode configuration (optional) */
    debug?: DebugConfig;
}
/**
 * File comment output configuration
 */
interface FileCommentOutput {
    /** Whether file comments are enabled */
    enabled: boolean;
    /** Whether to show inline comments */
    inline: boolean;
}
/**
 * GitHub Check Runs output configuration
 */
interface GitHubCheckOutput {
    /** Whether GitHub check runs are enabled */
    enabled: boolean;
    /** Whether to create individual check runs per configured check */
    per_check: boolean;
    /** Custom name prefix for check runs */
    name_prefix?: string;
}
/**
 * Output configuration
 */
interface OutputConfig {
    /** PR comment configuration */
    pr_comment: PrCommentOutput;
    /** File comment configuration (optional) */
    file_comment?: FileCommentOutput;
    /** GitHub check runs configuration (optional) */
    github_checks?: GitHubCheckOutput;
    /** Whether to enable issue suppression via visor-disable comments (default: true) */
    suppressionEnabled?: boolean;
}
/**
 * HTTP server authentication configuration
 */
interface HttpAuthConfig {
    /** Authentication type */
    type: 'bearer_token' | 'hmac' | 'basic' | 'none';
    /** Secret or token for authentication */
    secret?: string;
    /** Username for basic auth */
    username?: string;
    /** Password for basic auth */
    password?: string;
}
/**
 * HTTP server endpoint configuration
 */
interface HttpEndpointConfig {
    /** Path for the webhook endpoint */
    path: string;
    /** Optional transform template (Liquid) for the received data */
    transform?: string;
    /** Optional name/ID for this endpoint */
    name?: string;
}
/**
 * TLS/SSL configuration for HTTPS server
 */
interface TlsConfig {
    /** Enable TLS/HTTPS */
    enabled: boolean;
    /** Path to TLS certificate file or certificate content */
    cert?: string;
    /** Path to TLS key file or key content */
    key?: string;
    /** Path to CA certificate file or CA content (optional) */
    ca?: string;
    /** Reject unauthorized connections (default: true) */
    rejectUnauthorized?: boolean;
}
/**
 * HTTP server configuration for receiving webhooks
 */
interface HttpServerConfig {
    /** Whether HTTP server is enabled */
    enabled: boolean;
    /** Port to listen on */
    port: number;
    /** Host/IP to bind to (defaults to 0.0.0.0) */
    host?: string;
    /** TLS/SSL configuration for HTTPS */
    tls?: TlsConfig;
    /** Authentication configuration */
    auth?: HttpAuthConfig;
    /** HTTP endpoints configuration */
    endpoints?: HttpEndpointConfig[];
}
/**
 * Memory storage configuration
 */
interface MemoryConfig {
    /** Storage mode: "memory" (in-memory, default) or "file" (persistent) */
    storage?: 'memory' | 'file';
    /** Storage format (only for file storage, default: json) */
    format?: 'json' | 'csv';
    /** File path (required if storage: file) */
    file?: string;
    /** Default namespace (default: "default") */
    namespace?: string;
    /** Auto-load on startup (default: true if storage: file) */
    auto_load?: boolean;
    /** Auto-save after operations (default: true if storage: file) */
    auto_save?: boolean;
}
/**
 * Human input request passed to hooks
 */
interface HumanInputRequest {
    /** Check ID requesting input */
    checkId: string;
    /** Prompt to display to user */
    prompt: string;
    /** Placeholder text (optional) */
    placeholder?: string;
    /** Whether empty input is allowed */
    allowEmpty: boolean;
    /** Whether multiline input is supported */
    multiline: boolean;
    /** Timeout in milliseconds (optional) */
    timeout?: number;
    /** Default value if timeout or empty (optional) */
    default?: string;
}
/**
 * Hooks for runtime integration (SDK mode)
 */
interface VisorHooks {
    /** Called when human input is required */
    onHumanInput?: (request: HumanInputRequest) => Promise<string>;
}
/**
 * Custom tool definition for use in MCP blocks
 */
interface CustomToolDefinition {
    /** Tool implementation type (defaults to 'command') */
    type?: 'command' | 'api' | 'workflow' | 'http_client' | 'utcp';
    /** Tool name - used to reference the tool in MCP blocks */
    name: string;
    /** Description of what the tool does */
    description?: string;
    /** Input schema for the tool (JSON Schema format) */
    inputSchema?: {
        type: 'object';
        properties?: Record<string, unknown>;
        required?: string[];
        additionalProperties?: boolean;
    };
    /** Command to execute - supports Liquid template (required for type: 'command') */
    exec?: string;
    /** Optional stdin input - supports Liquid template */
    stdin?: string;
    /** Transform the raw output - supports Liquid template */
    transform?: string;
    /** Transform the output using JavaScript - alternative to transform */
    transform_js?: string;
    /** Working directory for command execution */
    cwd?: string;
    /** Environment variables for the command */
    env?: Record<string, string>;
    /** Timeout in milliseconds */
    timeout?: number;
    /** Whether to parse output as JSON automatically */
    parseJson?: boolean;
    /** Expected output schema for validation */
    outputSchema?: Record<string, unknown>;
    /** OpenAPI specification path/URL or inline object (required for type: 'api') */
    spec?: string | Record<string, unknown>;
    /** Overlay path/URL, inline object, or a mixed array applied in order */
    overlays?: string | Record<string, unknown> | Array<string | Record<string, unknown>>;
    /** Override API base URL instead of OpenAPI servers */
    targetUrl?: string;
    /** Alias for targetUrl (snake_case) */
    target_url?: string;
    /** Include only operations matching these glob patterns (operationId or METHOD:/path) */
    whitelist?: string[] | string;
    /** Exclude operations matching these glob patterns (ignored when whitelist is set) */
    blacklist?: string[] | string;
    /** Extra headers added to all API requests */
    headers?: Record<string, string>;
    /** Disable X-MCP: 1 request header */
    disableXMcp?: boolean;
    /** Alias for disableXMcp (snake_case) */
    disable_x_mcp?: boolean;
    /** API key fallback credential used by security schemes */
    apiKey?: string;
    /** Alias for apiKey (snake_case) */
    api_key?: string;
    /** Preferred security scheme name (optional hint) */
    securitySchemeName?: string;
    /** Alias for securitySchemeName (snake_case) */
    security_scheme_name?: string;
    /** Credentials by OpenAPI security scheme name */
    securityCredentials?: Record<string, string>;
    /** Alias for securityCredentials (snake_case) */
    security_credentials?: Record<string, string>;
    /** Optional prefix prepended to generated operation tool names */
    namePrefix?: string;
    /** Alias for namePrefix (snake_case) */
    name_prefix?: string;
    /** Request timeout in milliseconds for API calls */
    requestTimeoutMs?: number;
    /** Alias for requestTimeoutMs (snake_case) */
    request_timeout_ms?: number;
    /** Base URL for HTTP client tools */
    base_url?: string;
    /** Authentication config for HTTP client tools */
    auth?: {
        type: string;
        token?: string;
        [key: string]: unknown;
    };
    /** Rate limiting configuration for HTTP/API tools */
    rate_limit?: RateLimitConfig;
    /** UTCP manual source (URL, file path, or inline call template) */
    __utcpManual?: string | Record<string, unknown>;
    /** Resolved UTCP tool name from discovery */
    __utcpToolName?: string;
    /** UTCP variables for authentication */
    __utcpVariables?: Record<string, string>;
    /** UTCP plugins to load (default: ['http']) */
    __utcpPlugins?: string[];
    /** Workflow ID (registry lookup) or file path (for type: 'workflow') */
    workflow?: string;
    /** Inline workflow inputs (for type: 'workflow' with inline steps) */
    inputs?: WorkflowInput[];
    /** Inline workflow outputs (for type: 'workflow' with inline steps) */
    outputs?: WorkflowOutput[];
    /** Inline workflow steps (for type: 'workflow' with inline definition) */
    steps?: Record<string, CheckConfig>;
}
/**
 * Workflow input definition for standalone reusable workflows
 */
interface WorkflowInput {
    /** Input parameter name */
    name: string;
    /** JSON Schema for the input */
    schema?: Record<string, unknown>;
    /** Whether this input is required */
    required?: boolean;
    /** Default value if not provided */
    default?: unknown;
    /** Human-readable description */
    description?: string;
}
/**
 * Workflow output definition for standalone reusable workflows
 */
interface WorkflowOutput {
    /** Output name */
    name: string;
    /** Human-readable description */
    description?: string;
    /** Value using Liquid template syntax (references step outputs) */
    value?: string;
    /** Value using JavaScript expression (alternative to value) */
    value_js?: string;
}
interface SandboxDefaults {
    /** Base env var patterns for all sandboxes (replaces hardcoded defaults when set) */
    env_passthrough?: string[];
}
/**
 * Slack message trigger for reactive workflow execution
 * Triggers workflows based on Slack messages matching configured filters
 */
interface SlackMessageTrigger {
    /** Channel IDs to monitor (supports wildcard suffix, e.g., "CENG*") */
    channels?: string[];
    /** Only trigger on messages from these user IDs */
    from?: string[];
    /** Allow bot messages to trigger (default: false) */
    from_bots?: boolean;
    /** Keyword match - any keyword triggers (case-insensitive OR) */
    contains?: string[];
    /** Regex pattern to match against message text */
    match?: string;
    /** Thread scope filter (default: 'any') */
    threads?: 'root_only' | 'thread_only' | 'any';
    /** Workflow/check ID to execute */
    workflow: string;
    /** Optional workflow inputs */
    inputs?: Record<string, unknown>;
    /** Output destination configuration */
    output?: {
        /** Output type: slack, github, webhook, or none */
        type: 'slack' | 'github' | 'webhook' | 'none';
        /** Target (channel name, repo, URL) */
        target?: string;
        /** Thread ID for threaded outputs */
        thread_id?: string;
    };
    /** Description for logging/display */
    description?: string;
    /** Enable/disable this trigger (default: true) */
    enabled?: boolean;
}
/**
 * Static cron job defined in YAML configuration
 * These are always executed by the scheduler daemon
 */
interface StaticCronJob {
    /** Static Slack user ID for decisions during this named workflow. Requires Slack Socket Mode. */
    ask_slack_user?: string;
    /** Cron expression (e.g., "0 9 * * 1" for every Monday at 9am) */
    schedule: string;
    /** Workflow/check ID to run. Omit to treat inputs.text as a user message through the full pipeline. */
    workflow?: string;
    /** Optional workflow inputs */
    inputs?: Record<string, unknown>;
    /** Output destination configuration */
    output?: {
        /** Output type: slack, github, webhook, or none */
        type: 'slack' | 'github' | 'webhook' | 'none';
        /** Target (channel name, repo, URL) */
        target?: string;
        /** Thread ID for threaded outputs */
        thread_id?: string;
    };
    /** Description for logging/display */
    description?: string;
    /** Enable/disable this job (default: true) */
    enabled?: boolean;
    /** Timezone for schedule (default: UTC or scheduler default) */
    timezone?: string;
}
/**
 * Scheduler limits configuration
 */
interface SchedulerLimitsConfig {
    /** Maximum schedules per user (default: 25) */
    max_per_user?: number;
    /** Maximum recurring schedules per user (default: 10) */
    max_recurring_per_user?: number;
    /** Maximum total schedules (default: 1000) */
    max_global?: number;
}
/**
 * Scheduler permissions for dynamic schedule creation
 */
interface SchedulerPermissionsConfig {
    /** Allow personal schedules (via DM or CLI) */
    allow_personal?: boolean;
    /** Allow channel schedules (in Slack channels) */
    allow_channel?: boolean;
    /** Allow DM schedules (to specific users) */
    allow_dm?: boolean;
    /** List of allowed workflow patterns (glob-style, e.g., "report-*") */
    allowed_workflows?: string[];
    /** List of denied workflow patterns */
    denied_workflows?: string[];
}
/**
 * SSL/TLS configuration for scheduler database connections
 */
interface SchedulerSslConfig {
    /** Enable SSL (default: true when SslConfig object is provided) */
    enabled?: boolean;
    /** Reject unauthorized certificates (default: true) */
    reject_unauthorized?: boolean;
    /** Path to CA certificate PEM file */
    ca?: string;
    /** Path to client certificate PEM file */
    cert?: string;
    /** Path to client key PEM file */
    key?: string;
}
/**
 * Scheduler storage connection configuration
 */
interface SchedulerStorageConnectionConfig {
    /** SQLite database file path (default: '.visor/schedules.db') */
    filename?: string;
    /** Database host (PostgreSQL/MySQL/MSSQL) */
    host?: string;
    /** Database port (PostgreSQL/MySQL/MSSQL) */
    port?: number;
    /** Database name (PostgreSQL/MySQL/MSSQL) */
    database?: string;
    /** Database user (PostgreSQL/MySQL/MSSQL) */
    user?: string;
    /** Database password (PostgreSQL/MySQL/MSSQL) */
    password?: string;
    /** SSL/TLS configuration (PostgreSQL/MySQL/MSSQL) */
    ssl?: boolean | SchedulerSslConfig;
    /** Connection string URL (e.g., postgresql://user:pass@host/db) */
    connection_string?: string;
    /** Connection pool configuration */
    pool?: {
        min?: number;
        max?: number;
    };
}
/**
 * Scheduler high-availability configuration
 */
interface SchedulerHAConfig {
    /** Enable distributed locking for multi-node deployments (default: false) */
    enabled?: boolean;
    /** Unique node identifier (default: hostname-pid) */
    node_id?: string;
    /** Lock time-to-live in seconds (default: 60) */
    lock_ttl?: number;
    /** Heartbeat interval for lock renewal in seconds (default: 15) */
    heartbeat_interval?: number;
}
/**
 * Scheduler configuration for workflow scheduling
 */
interface SchedulerConfig {
    /** Pause recurring schedules after this many consecutive failures. Default 3, 0 keeps future runs active. */
    pause_after_failures?: number;
    /** Recover missed cron ticks while running, coalescing overlapping callbacks per job. Default false. */
    recover_missed_ticks?: boolean;
    /** Enable/disable the scheduler (default: true) */
    enabled?: boolean;
    /** Storage configuration */
    storage?: {
        /** Path to schedules JSON file (legacy, triggers auto-migration) */
        path?: string;
        /** Database driver (default: 'sqlite') */
        driver?: 'sqlite' | 'postgresql' | 'mysql' | 'mssql';
        /** Database connection configuration */
        connection?: SchedulerStorageConnectionConfig;
    };
    /** High-availability configuration for multi-node deployments */
    ha?: SchedulerHAConfig;
    /** Limits for dynamic schedules */
    limits?: SchedulerLimitsConfig;
    /** Default timezone (IANA format, e.g., "America/New_York") */
    default_timezone?: string;
    /** Check interval in milliseconds (default: 60000) */
    check_interval_ms?: number;
    /** Permissions for dynamic schedule creation (via AI tool) */
    permissions?: SchedulerPermissionsConfig;
    /** Static cron jobs defined in configuration (always executed) */
    cron?: Record<string, StaticCronJob>;
    /** Slack message triggers for reactive workflow execution */
    on_message?: Record<string, SlackMessageTrigger>;
}
/**
 * Graceful restart configuration
 */
interface GracefulRestartConfig {
    /** Max time in ms to wait for in-flight work to complete. 0 = unlimited (default). */
    drain_timeout_ms?: number;
    /** Max time in ms to wait for the new child process to become ready. Default: 15000. */
    child_ready_timeout_ms?: number;
    /** Send "restarting" messages to active conversations. Default: true. */
    notify_users?: boolean;
    /** Override the command used to spawn the new process.
     *  If not set, auto-detects: npx re-invokes npx, direct execution re-spawns same binary. */
    restart_command?: string;
}
/** A trusted Git distribution or local directory containing skills. */
interface PluginSource {
    name: string;
    source: string;
    ref?: string;
    path?: string;
    inventory?: string;
    /** Follow a trusted Git branch instead of pinning a digest, e.g. 5m. */
    refresh_interval?: string;
    /** On use, refresh expired entries asynchronously, require a remote check, or stay offline. */
    cache_strategy?: 'background' | 'fresh' | 'cache-only';
    sha256?: string;
    /** Skills authorized for the assistant. */
    skills?: string[];
}
/** @pattern ^(?!constructor$)[a-z][a-z0-9_-]{0,31}$ */
type RequestHintName = string;
/**
 * Main Visor configuration
 */
interface VisorConfig {
    /** Recognize these standalone !name tokens on the current user message. Disabled by default. */
    hints?: RequestHintName[];
    /** Plugin sources are honored only in the trusted host configuration. */
    plugins?: PluginSource[];
    /** Configuration version */
    version: string;
    /** Extends from other configurations - can be file path, HTTP(S) URL, or "default" */
    extends?: string | string[];
    /** Alias for extends - include from other configurations (backward compatibility) */
    include?: string | string[];
    /** Custom tool definitions that can be used in MCP blocks */
    tools?: Record<string, CustomToolDefinition>;
    /** Import workflow definitions from external files or URLs */
    imports?: string[];
    /** Workflow inputs (for standalone reusable workflows) */
    inputs?: WorkflowInput[];
    /** Workflow outputs (for standalone reusable workflows) */
    outputs?: WorkflowOutput[];
    /** Step configurations (recommended) */
    steps?: Record<string, CheckConfig>;
    /** Check configurations (legacy, use 'steps' instead) - always populated after normalization */
    checks?: Record<string, CheckConfig>;
    /** Exact versioned candidate-claim schemas. Presence activates Graph v2 C1 semantics. */
    claim_types?: Record<string, ClaimTypeConfig>;
    /** Named one-level templates used by C2 keyed expansion declarations. */
    subgraphs?: Record<string, SubgraphConfig>;
    /** Output configuration (optional - defaults provided) */
    output?: OutputConfig;
    /** HTTP server configuration for receiving webhooks */
    http_server?: HttpServerConfig;
    /** Memory storage configuration */
    memory?: MemoryConfig;
    /** Runtime hooks for SDK integration */
    hooks?: VisorHooks;
    /** Global environment variables */
    env?: EnvConfig;
    /** Global AI model setting */
    ai_model?: string;
    /** Global AI provider setting */
    ai_provider?: 'google' | 'anthropic' | 'openai' | 'bedrock' | 'mock' | 'claude-code' | string;
    /** Global MCP servers configuration for AI checks */
    ai_mcp_servers?: Record<string, McpServerConfig>;
    /** Maximum number of checks to run in parallel (default: 3) */
    max_parallelism?: number;
    /** Maximum total concurrent AI API calls across all checks (default: unlimited).
     *  When set, creates a shared concurrency limiter that gates every LLM request
     *  across all ProbeAgent instances in this run. */
    max_ai_concurrency?: number;
    /** Stop execution when any check fails (default: false) */
    fail_fast?: boolean;
    /** Simple global fail condition - fails if expression evaluates to true */
    fail_if?: string;
    /** Global failure conditions - optional (deprecated, use fail_if) */
    failure_conditions?: FailureConditions;
    /** Tag filter for selective check execution */
    tag_filter?: TagFilter;
    /** Optional routing defaults for retry/goto/run policies */
    routing?: RoutingDefaults;
    /** Global execution limits */
    limits?: LimitsConfig;
    /** Optional integrations: event-driven frontends (e.g., ndjson-sink, github) */
    frontends?: Array<{
        /** Frontend name, e.g., 'ndjson-sink', 'github' */
        name: string;
        /** Frontend-specific configuration */
        config?: unknown;
    }>;
    /** Workspace isolation configuration for sandboxed execution */
    workspace?: WorkspaceConfig;
    /** Workspace-level default sandbox name (all checks use this unless overridden) */
    sandbox?: string;
    /** Named sandbox environment definitions */
    sandboxes?: Record<string, SandboxConfig>;
    /** Workspace-level sandbox defaults (env allowlist, etc.) */
    sandbox_defaults?: SandboxDefaults;
    /** Slack configuration */
    slack?: SlackConfig;
    /** Telegram bot configuration */
    telegram?: TelegramConfig;
    /** Email integration configuration */
    email?: EmailConfig;
    /** WhatsApp bot configuration */
    whatsapp?: WhatsAppConfig;
    /** Microsoft Teams bot configuration */
    teams?: TeamsConfig;
    /** Scheduler configuration for scheduled workflow execution */
    scheduler?: SchedulerConfig;
    /** Enterprise policy engine configuration */
    policy?: PolicyConfig;
    /** Agent protocol (A2A) server configuration */
    agent_protocol?: AgentProtocolConfig;
    /** Enable cross-frontend task tracking (default: false).
     *  When true, all workflow executions (CLI, Slack, TUI, Scheduler) are recorded
     *  in a shared SQLite TaskStore visible via `visor tasks`. */
    task_tracking?: boolean;
    /** Graceful restart configuration */
    graceful_restart?: GracefulRestartConfig;
    /** Automatically evaluate completed tasks using an LLM judge.
     *  Requires task_tracking to be enabled. Runs asynchronously after task completion.
     *  Set to `true` for defaults, or provide an object to configure. */
    task_evaluate?: boolean | TaskEvaluateConfig;
    /** Live progress updates for long-running tracked tasks on supported frontends. */
    task_live_updates?: boolean | TaskLiveUpdatesConfig;
}
/**
 * Configuration for automatic task evaluation via LLM judge.
 */
interface TaskEvaluateConfig {
    /** Enable auto-evaluation (default: true when config object is present) */
    enabled?: boolean;
    /** LLM model to use for evaluation (e.g. "gemini-2.5-flash", "claude-sonnet-4-5") */
    model?: string;
    /** AI provider: google, openai, anthropic */
    provider?: string;
    /** Custom system prompt for the evaluator (overrides the default evaluation prompt) */
    prompt?: string;
}
/**
 * Live task progress updates for supported interactive frontends.
 *
 * When enabled, Visor posts a "working on it" placeholder and periodically
 * updates the same message using a cheap internal LLM summary of the current
 * execution trace. The final answer replaces that same message.
 */
interface TaskLiveUpdatesConfig {
    /** Enable live task progress updates (default: true when config object is present) */
    enabled?: boolean;
    /** Update interval in seconds (default: 10) */
    interval_seconds?: number;
    /** LLM model to use for progress summarization */
    model?: string;
    /** AI provider to use for progress summarization */
    provider?: string;
    /** Custom system prompt for the progress summarizer */
    prompt?: string;
    /** Immediate placeholder text posted before the first summary is generated */
    initial_message?: string;
    /** Maximum serialized trace characters passed into the summarizer (default: 12000) */
    max_trace_chars?: number;
    /** Per-frontend enablement overrides */
    frontends?: {
        slack?: {
            enabled?: boolean;
        };
        telegram?: {
            enabled?: boolean;
        };
        teams?: {
            enabled?: boolean;
        };
        whatsapp?: {
            enabled?: boolean;
        };
    };
}
/**
 * Workspace isolation configuration
 */
interface WorkspaceConfig {
    /** Enable workspace isolation (default: true when config present) */
    enabled?: boolean;
    /** Base path for workspaces (default: /tmp/visor-workspaces) */
    base_path?: string;
    /** Workspace directory name (defaults to session id) */
    name?: string;
    /** Main project folder name inside the workspace (defaults to original directory name) */
    main_project_name?: string;
    /** Clean up workspace on exit (default: true) */
    cleanup_on_exit?: boolean;
    /** Include main project worktree in AI allowed folders (default: false) */
    include_main_project?: boolean;
}
/**
 * Slack configuration
 */
interface SlackConfig {
    /** Slack API version */
    version?: string;
    /** Mention handling: 'all', 'direct', etc. */
    mentions?: string;
    /** Thread handling: 'required', 'optional', etc. */
    threads?: string;
    /** Allow bot_message events to trigger runs (default: false) */
    allow_bot_messages?: boolean;
    /** Show raw output in Slack responses */
    show_raw_output?: boolean;
    /**
     * Append telemetry identifiers to Slack replies.
     */
    telemetry?: SlackTelemetryConfig;
}
interface SlackTelemetryConfig {
    /** Enable telemetry ID suffix in Slack messages */
    enabled?: boolean;
}

/**
 * Statistics for a single check execution
 */
interface CheckExecutionStats {
    checkName: string;
    /**
     * Logical check id for a generated execution row. This is intentionally
     * optional: legacy/top-level rows continue to be identified by checkName.
     */
    logicalCheckName?: string;
    totalRuns: number;
    successfulRuns: number;
    failedRuns: number;
    skippedRuns: number;
    skipped: boolean;
    skipReason?: 'if_condition' | 'fail_fast' | 'dependency_failed' | 'forEach_empty' | 'assume' | 'policy_denied';
    skipCondition?: string;
    totalDuration: number;
    providerDurationMs?: number;
    perIterationDuration?: number[];
    issuesFound: number;
    issuesBySeverity: {
        critical: number;
        error: number;
        warning: number;
        info: number;
    };
    outputsProduced?: number;
    errorMessage?: string;
    forEachPreview?: string[];
}
/**
 * A failure that is still unresolved at the terminal execution frontier.
 *
 * This is deliberately distinct from failedRuns: routing may legitimately
 * record an earlier failed attempt before the same check succeeds.
 */
interface ExecutionFailureDiagnostic {
    checkName: string;
    kind: 'exception' | 'execution' | 'dependency';
    message: string;
    ruleId?: string;
    skipReason?: CheckExecutionStats['skipReason'];
    scope?: Array<{
        check: string;
        index: number;
    }>;
}
/**
 * Overall execution statistics for all checks
 */
interface ExecutionStatistics {
    totalChecksConfigured: number;
    totalExecutions: number;
    successfulExecutions: number;
    failedExecutions: number;
    skippedChecks: number;
    totalDuration: number;
    checks: CheckExecutionStats[];
    /** Failures still present in the final per-check execution state. */
    unresolvedFailures?: ExecutionFailureDiagnostic[];
}
/**
 * Result of executing checks, including both the grouped results and execution statistics
 */
interface ExecutionResult {
    results: GroupedCheckResults;
    statistics: ExecutionStatistics;
}
/**
 * Options for executing checks
 */
interface CheckExecutionOptions {
    checks: string[];
    workingDirectory?: string;
    showDetails?: boolean;
    timeout?: number;
    maxParallelism?: number;
    failFast?: boolean;
    outputFormat?: string;
    config?: VisorConfig;
    debug?: boolean;
    tagFilter?: TagFilter;
    webhookContext?: {
        webhookData: Map<string, unknown>;
    };
    githubChecks?: {
        enabled: boolean;
        octokit?: _octokit_rest.Octokit;
        owner?: string;
        repo?: string;
        headSha?: string;
        prNumber?: number;
    };
}

interface QuestionSet {
    title: string;
    questions: InteractionQuestion[];
    evidence?: string;
}

interface GitFileChange {
    filename: string;
    status: 'added' | 'removed' | 'modified' | 'renamed';
    additions: number;
    deletions: number;
    changes: number;
    content?: string;
    patch?: string;
    truncated?: boolean;
}
interface GitRepositoryInfo {
    title: string;
    body: string;
    author: string;
    base: string;
    head: string;
    files: GitFileChange[];
    totalAdditions: number;
    totalDeletions: number;
    isGitRepository: boolean;
    workingDirectory: string;
    /** Which change set `files` holds: the working tree vs HEAD, or the branch vs its base. */
    diffSource?: 'uncommitted' | 'branch';
}

interface AnalysisResult {
    needs_input?: {
        step: string;
        form: QuestionSet;
        summary?: string;
    };
    repositoryInfo: GitRepositoryInfo;
    reviewSummary: ReviewSummary;
    executionTime: number;
    timestamp: string;
    checksExecuted: string[];
    executionStatistics?: ExecutionStatistics;
    debug?: DebugInfo;
    failureConditions?: FailureConditionResult[];
    isCodeReview?: boolean;
}
interface DebugInfo {
    provider?: string;
    model?: string;
    processingTime?: number;
    parallelExecution?: boolean;
    checksExecuted?: string[];
    totalApiCalls?: number;
    apiCallDetails?: Array<{
        checkName: string;
        provider: string;
        model: string;
        processingTime: number;
        success: boolean;
    }>;
}

/**
 * Journal-derived decision for one ready generated node.  The gate may only
 * choose whether this exact generation is dispatched or left at the ready
 * frontier; it cannot replace any graph authority.
 */
type GeneratedDispatchGateDecision = 'dispatch' | 'defer';
type GeneratedDispatchGate = (generation: NodeGenerationProjection) => GeneratedDispatchGateDecision | void | Promise<GeneratedDispatchGateDecision | void>;

/**
 * HTTP Server for Live Debug Visualization
 *
 * Provides HTTP endpoints for polling OpenTelemetry spans,
 * enabling live visualization of visor execution via simple HTTP requests.
 *
 * Milestone 4: Live Streaming Server (Updated to HTTP polling)
 */
interface ProcessedSpan {
    traceId: string;
    spanId: string;
    parentSpanId?: string;
    name: string;
    startTime: [number, number];
    endTime: [number, number];
    duration: number;
    attributes: Record<string, any>;
    events: Array<{
        name: string;
        time: [number, number];
        timestamp?: string;
        attributes?: Record<string, any>;
    }>;
    status: 'ok' | 'error';
}
/**
 * HTTP server for polling OTEL spans to debug visualizer UI
 */
declare class DebugVisualizerServer {
    private httpServer;
    private port;
    private isRunning;
    private config;
    private spans;
    private results;
    private startExecutionPromise;
    private startExecutionResolver;
    private startExecutionTimeout;
    private executionState;
    private pausePromise;
    private pauseResolver;
    /**
     * Start the HTTP server
     */
    start(port?: number): Promise<void>;
    /**
     * Stop the HTTP server
     */
    stop(): Promise<void>;
    /**
     * Wait for the user to click "Start Execution" in the UI
     */
    waitForStartSignal(): Promise<void>;
    /**
     * Clear spans for a new run (but keep server alive).
     * Note: Does NOT reset executionState - that's managed by waitForStartSignal/api/start.
     */
    clearSpans(): void;
    /**
     * Full reset - clear spans AND reset execution state to idle.
     * Called by /api/reset when user wants to start fresh.
     */
    reset(): void;
    /**
     * Store a span for HTTP polling clients
     */
    emitSpan(span: ProcessedSpan): void;
    /**
     * Set the configuration to be sent to clients
     */
    setConfig(config: any): void;
    /**
     * Set the execution results to be sent to clients
     */
    setResults(results: any): void;
    /**
     * Handle HTTP requests (serve UI and API endpoints)
     */
    private handleHttpRequest;
    /**
     * Serve the UI HTML file
     */
    private serveUI;
    /**
     * Check if server is running
     */
    isServerRunning(): boolean;
    /**
     * Get server port
     */
    getPort(): number;
    /**
     * Get span count
     */
    getSpanCount(): number;
    /** Return current execution state */
    getExecutionState(): 'idle' | 'running' | 'paused' | 'stopped';
    /** Await while paused; returns immediately if not paused */
    waitWhilePaused(): Promise<void>;
}

declare const GOVERNED_GRAPH_TERMINAL_RECEIPT_SCHEMA = "visor.governed-graph-terminal-receipt/v1";
/** Multi-component extension; v1 remains the wire shape for one-component callers. */
declare const GOVERNED_GRAPH_MULTI_TERMINAL_RECEIPT_SCHEMA = "visor.governed-graph-terminal-receipt/v2";
interface GovernedGraphTerminalReceipt {
    readonly version: typeof GOVERNED_GRAPH_TERMINAL_RECEIPT_SCHEMA;
    readonly status: 'passed' | 'failed';
    readonly sourceConfigSha256: string;
    readonly sessionId: string;
    readonly graphSemanticDigest: string;
    readonly componentCount: number;
    readonly nodes: Readonly<Record<'inspect' | 'proof_admit' | 'verify', {
        terminalCount: number;
        status: 'completed' | 'failed' | 'nonterminal' | 'absent';
    }>>;
    readonly attestation: Readonly<{
        version: string;
        profileId: string;
        dispatch: {
            source: string;
            tool: string;
        };
        eventCount: number;
        usage: {
            status: 'unavailable' | 'observed';
        };
    }> | null;
    readonly candidateClaimId: string | null;
    readonly admittedReceiptClaimId: string | null;
    readonly verifyInputClaimIds: readonly string[];
    readonly providerCleanupStatus: 'clean' | 'unclean';
    readonly managedUncleanTerminalCount: number;
    readonly activeChildren: number;
    readonly activeResources: number;
    readonly memoryStatus: 'clean' | 'failed';
    readonly projectionReplayEqual: boolean;
    readonly failureCode: string | null;
    readonly exitStatus: 0 | 1;
}
interface GovernedGraphComponentTerminalReceiptEntry {
    readonly componentKey: string;
    readonly scope: readonly unknown[];
    readonly workItemClaimId: string;
    readonly candidateClaimId: string;
    readonly admittedReceiptClaimId: string | null;
    readonly generation: Readonly<Record<'inspect' | 'proof_admit' | 'verify', {
        generationId: string | null;
        status: 'completed' | 'failed' | 'nonterminal' | 'absent';
    }>>;
    readonly verifyInputClaimIds: readonly string[];
    readonly attestation: GovernedGraphTerminalReceipt['attestation'];
    readonly status: 'passed' | 'failed';
    readonly cleanupStatus: 'clean';
}
interface GovernedGraphDiscoveryTerminalReceiptEntry {
    readonly candidateClaimId: string;
    readonly admittedReceiptClaimId: string;
    readonly verifyInputClaimIds: readonly string[];
    readonly structuralInventoryClaimId: string;
    readonly catalogRevalidationClaimId: string;
    readonly projectReconciliationClaimId: string;
    readonly projectReconciliationInputClaimIds: readonly string[];
    readonly attestation: GovernedGraphTerminalReceipt['attestation'];
    readonly status: 'completed';
}
interface GovernedGraphMultiTerminalReceipt {
    readonly version: typeof GOVERNED_GRAPH_MULTI_TERMINAL_RECEIPT_SCHEMA;
    readonly status: 'passed' | 'failed';
    readonly sourceConfigSha256: string;
    readonly sessionId: string;
    readonly graphSemanticDigest: string;
    readonly componentCount: number;
    readonly nodes: GovernedGraphTerminalReceipt['nodes'];
    readonly discovery: GovernedGraphDiscoveryTerminalReceiptEntry;
    readonly components: readonly GovernedGraphComponentTerminalReceiptEntry[];
    readonly providerCleanupStatus: 'clean' | 'unclean';
    readonly managedUncleanTerminalCount: number;
    readonly activeChildren: number;
    readonly activeResources: number;
    readonly memoryStatus: 'clean' | 'failed';
    readonly projectionReplayEqual: boolean;
    readonly failureCode: string | null;
    readonly exitStatus: 0 | 1;
}
type GovernedGraphTerminalReceiptDraft = Omit<GovernedGraphTerminalReceipt, 'status' | 'memoryStatus' | 'exitStatus'>;
type GovernedGraphMultiTerminalReceiptDraft = Omit<GovernedGraphMultiTerminalReceipt, 'status' | 'memoryStatus' | 'exitStatus'>;
type GovernedGraphAnyTerminalReceipt = GovernedGraphTerminalReceipt | GovernedGraphMultiTerminalReceipt;
type GovernedGraphAnyTerminalReceiptDraft = GovernedGraphTerminalReceiptDraft | GovernedGraphMultiTerminalReceiptDraft;

interface GraphCheckpointContinuationInput {
    checkpoint: unknown;
    expansionOwnerCheck: string;
    config: VisorConfig;
    prInfo: PRInfo;
    debug?: boolean;
    maxParallelism?: number;
    failFast?: boolean;
}
interface GraphCheckpointContinuationResult {
    requestId: string;
    result: ExecutionResult;
    checkpoint: GraphJournalCheckpointV1;
}
interface GraphCheckpointResumeInput {
    checkpoint: unknown;
    config: VisorConfig;
    prInfo: PRInfo;
    generatedDispatchGate?: GeneratedDispatchGate;
    debug?: boolean;
    maxParallelism?: number;
    failFast?: boolean;
    /** Explicit CLI/runtime timeout override; omitted preserves authored/default behavior. */
    timeout?: number;
}
type GraphCheckpointResumeResult = Omit<GraphCheckpointContinuationResult, 'requestId'>;
interface GraphCheckpointRetryInput extends GraphCheckpointResumeInput {
    /** Exact failed generated node-generation IDs selected by the operator. */
    retryGenerationIds: readonly string[];
    /** External side effects were checked before reopening the generation. */
    externalSideEffects: GeneratedAttemptRetrySideEffects;
    /** Persist the retry prefix before resumed dispatch is allowed to start. */
    onRetryCheckpoint: (checkpoint: GraphJournalCheckpointV1) => void | Promise<void>;
}
interface GraphCheckpointRetryResult extends GraphCheckpointResumeResult {
    /** The immutable old checkpoint prefix plus retry transition events, before dispatch. */
    retryCheckpoint: GraphJournalCheckpointV1;
}
interface ProofCurrentCatalogCheckpointInput {
    checkpoint: unknown;
    projectSubgraphInstanceId: string;
    /** Exact Proof CanonicalJSON bytes returned by Proof revalidation. */
    revalidationBytes: string | Uint8Array;
    /** Exact Proof CanonicalJSON bytes returned by Proof work-items materialization. */
    workItemsBytes: string | Uint8Array;
    config: VisorConfig;
    prInfo: PRInfo;
    debug?: boolean;
    maxParallelism?: number;
    failFast?: boolean;
}
interface ProofCurrentCatalogCheckpointResult {
    authorityId: string;
    mutationEventCount: number;
    result: ExecutionResult;
    checkpoint: GraphJournalCheckpointV1;
}
/**
 * State machine-based execution engine
 *
 * Production-ready state machine implementation with full observability support.
 * M4: Includes OTEL telemetry and debug visualizer event streaming.
 */
declare class StateMachineExecutionEngine {
    private workingDirectory;
    private executionContext?;
    private debugServer?;
    private _lastContext?;
    private _lastRunner?;
    constructor(workingDirectory?: string, octokit?: _octokit_rest.Octokit, debugServer?: DebugVisualizerServer);
    /**
     * Execute checks using the state machine engine
     *
     * Converts CheckExecutionOptions -> executeGroupedChecks() -> AnalysisResult
     */
    executeChecks(options: CheckExecutionOptions): Promise<AnalysisResult>;
    /**
     * Get execution context (used by state machine to propagate hooks)
     */
    protected getExecutionContext(): ExecutionContext | undefined;
    /**
     * Set execution context for external callers
     */
    setExecutionContext(context: ExecutionContext | undefined): void;
    /**
     * Reset per-run state (no-op for state machine engine)
     *
     * The state machine engine is stateless per-run by design.
     * Each execution creates a fresh journal and context.
     * This method exists only for backward compatibility with test framework.
     *
     * @deprecated This is a no-op. State machine engine doesn't maintain per-run state.
     */
    resetPerRunState(): void;
    /**
     * Execute grouped checks using the state machine engine
     *
     * M4: Production-ready with full telemetry and debug server support
     */
    executeGroupedChecks(prInfo: PRInfo, checks: string[], timeout?: number, config?: VisorConfig, outputFormat?: string, debug?: boolean, maxParallelism?: number, failFast?: boolean, tagFilter?: TagFilter, generatedDispatchGate?: GeneratedDispatchGate): Promise<ExecutionResult>;
    private executeGroupedChecksInternal;
    /**
     * Build the engine context for state machine execution
     */
    private buildEngineContext;
    /**
     * Reconcile one compiled catalog owner from a quiescent Graph-v2 checkpoint.
     * This operation intentionally has no legacy snapshot or runner-state path.
     */
    continueGraphCheckpoint(input: GraphCheckpointContinuationInput): Promise<GraphCheckpointContinuationResult>;
    /** Restore and dispatch a ready-only checkpoint without appending a request
     * or Proof authority event. The journal owns all checkpoint validation. */
    resumeGraphCheckpoint(input: GraphCheckpointResumeInput): Promise<GraphCheckpointResumeResult>;
    /**
     * Explicitly reopen selected failed generated leaves, then use the normal
     * ready-frontier runner in a fresh engine process.  No failed author or
     * arbitrary generation is inferred; the journal validates the exact IDs and
     * side-effect confirmation before any provider dispatch.
     */
    retryGraphCheckpoint(input: GraphCheckpointRetryInput): Promise<GraphCheckpointRetryResult>;
    /**
     * Continue a quiescent Proof-backed graph checkpoint with exact Proof
     * outputs.  The private bootstrap restores and validates the checkpoint,
     * records the supplied bytes, and applies the journal-owned replacement
     * batch before the runner or any provider is visible.  Only the changed
     * component generations released by that batch are dispatched.
     */
    continueProofCurrentCatalogCheckpoint(input: ProofCurrentCatalogCheckpointInput): Promise<ProofCurrentCatalogCheckpointResult>;
    /**
     * Export the last Graph-v2 run through the public engine boundary.
     *
     * ExecutionJournal deliberately keeps its low-level export primitive
     * available to the state machine and tests.  The public engine contract is
     * stricter: it re-validates the exported prefix through the same restore
     * path, which enforces graph authority, replay, allocator, and quiescence
     * checks before callers are allowed to persist it.
     */
    exportGraphCheckpoint(): GraphJournalCheckpointV1;
    /**
     * Validate and canonicalize an imported checkpoint before any provider or
     * run service is initialized. This is intentionally separate from
     * continueGraphCheckpoint so CLI/SDK callers can fail closed early.
     */
    validateGraphCheckpoint(input: unknown, config: VisorConfig): GraphJournalCheckpointV1;
    /** Queue a compiled catalog owner on the currently active runner/journal. */
    requestCatalogReconciliation(ownerCheck: string): CatalogReconciliationRequestedEvent;
    getInstanceProjection(): InstanceProjection;
    replayInstanceProjection(): InstanceProjection;
    /** Narrow, read-only terminal receipt projection; never exposes the journal. */
    getGovernedGraphTerminalReceiptDraft(sourceConfigSha256: string): GovernedGraphAnyTerminalReceiptDraft;
    /** Read the deterministic request-bound expansion coverage projection. */
    getExpansionCoverageProjection(requestId: string): ExpansionCoverageProjection;
    getExpansionCoverageRequestIds(ownerCheck?: string): readonly string[];
    replayExpansionCoverageProjection(requestId: string): ExpansionCoverageProjection;
    /**
     * Get output history snapshot for test framework compatibility
     * Extracts output history from the journal
     */
    getOutputHistorySnapshot(): Record<string, unknown[]>;
    private outputHistoryFor;
    /**
     * Save a JSON snapshot of the last run's state and journal to a file (experimental).
     * Does not include secrets. Intended for debugging and future resume support.
     */
    saveSnapshotToFile(filePath: string): Promise<void>;
    /**
     * Load a snapshot JSON from file and return it. Resume support can build on this.
     */
    loadSnapshotFromFile<T = unknown>(filePath: string): Promise<T>;
    /**
     * Filter checks by tag filter
     */
    private filterChecksByTags;
    /**
     * Create an error result in AnalysisResult format
     */
    private createErrorResult;
    /**
     * Convert GroupedCheckResults to ReviewSummary
     * Aggregates all check results into a single ReviewSummary
     */
    private convertGroupedResultsToReviewSummary;
    private webhookContextHasConversation;
    /**
     * Evaluate failure conditions for a check result
     *
     * This method provides backward compatibility with the legacy engine by
     * delegating to the FailureConditionEvaluator.
     *
     * @param checkName - The name of the check being evaluated
     * @param reviewSummary - The review summary containing check results
     * @param config - The Visor configuration containing failure conditions
     * @param previousOutputs - Optional previous check outputs for cross-check conditions
     * @param authorAssociation - Optional GitHub author association for permission checks
     * @returns Array of failure condition evaluation results
     */
    evaluateFailureConditions(checkName: string, reviewSummary: ReviewSummary, config: VisorConfig, previousOutputs?: Record<string, ReviewSummary>, authorAssociation?: string): Promise<FailureConditionResult[]>;
    /**
     * Get repository status
     * @returns Repository status information
     */
    getRepositoryStatus(): Promise<{
        isGitRepository: boolean;
        branch?: string;
        hasChanges: boolean;
        filesChanged?: number;
    }>;
    /**
     * Check if current directory is a git repository
     * @returns True if git repository, false otherwise
     */
    isGitRepository(): Promise<boolean>;
    /**
     * Get list of available check types
     * @returns Array of check type names
     */
    static getAvailableCheckTypes(): string[];
    /**
     * Validate check types and return valid/invalid lists
     * @param checks - Array of check type names to validate
     * @returns Object with valid and invalid check types
     */
    static validateCheckTypes(checks: string[]): {
        valid: string[];
        invalid: string[];
    };
    /**
     * Format the status column for execution statistics
     * Used by execution-statistics-formatting tests
     */
    private formatStatusColumn;
    /**
     * Format the details column for execution statistics
     * Used by execution-statistics-formatting tests
     */
    private formatDetailsColumn;
    /**
     * Truncate a string to a maximum length
     * Used by formatDetailsColumn
     */
    private truncate;
}

declare class SshSandbox implements SandboxInstance {
    readonly name: string;
    readonly config: SandboxConfig;
    private readonly target;
    private readonly dir;
    private readonly scope;
    private ready?;
    private stopped;
    private pending;
    constructor(name: string, config: SandboxConfig);
    private connect;
    private checkIdentity;
    /** Aggregate cgroup v2 counters. Sampling never creates a workspace. */
    sampleResources(): Promise<{
        cpuUsec: number;
        memoryBytes: number;
        tasks: number;
    }>;
    private checkSource;
    private prepare;
    private setupNamespace;
    /** Import one uncompressed source snapshot before running workspace commands. */
    importArchive(source: Readable, directory: string): Promise<void>;
    exec(options: SandboxExecOptions): Promise<SandboxExecResult>;
    stop(): Promise<void>;
}

declare function connectRemoteTools(sandbox: Pick<SandboxInstance, 'exec'>, config: AIReviewConfig, options: ProbeAgentOptions): Promise<{
    verifyProvider: (agent: unknown) => void;
    verify(agent: unknown): void;
    close(): Promise<void>;
}>;

interface VisorOptions {
    cwd?: string;
    debug?: boolean;
    maxParallelism?: number;
    failFast?: boolean;
    tagFilter?: TagFilter;
}
interface RunOptions extends VisorOptions {
    config?: VisorConfig;
    configPath?: string;
    checks?: string[];
    timeoutMs?: number;
    output?: {
        format?: 'table' | 'json' | 'markdown' | 'sarif';
    };
    /** Strict mode: treat config warnings (like unknown keys) as errors (default: false) */
    strictValidation?: boolean;
    /** Execution context for providers (CLI message, hooks, etc.) */
    executionContext?: ExecutionContext;
}
/**
 * Load and validate a Visor config.
 * @param configOrPath - Config object, file path, or omit to discover defaults
 * @param options - Validation options
 * @returns Validated config with defaults applied
 */
declare function loadConfig(configOrPath?: string | Partial<VisorConfig>, options?: {
    strict?: boolean;
}): Promise<VisorConfig>;
/** Expand check IDs by including their dependencies (shallow->deep). */
declare function resolveChecks(checkIds: string[], config: VisorConfig | undefined): string[];
/**
 * Run Visor checks programmatically. Returns the same AnalysisResult shape used by the CLI.
 * Thin wrapper around CheckExecutionEngine.executeChecks.
 */
declare function runChecks(opts?: RunOptions): Promise<AnalysisResult>;

export { type ExecutionContext, type ExpansionCoverageProjection, type GeneratedDispatchGate, type GeneratedDispatchGateDecision, type GovernedGraphAnyTerminalReceipt, type GovernedGraphAnyTerminalReceiptDraft, type GovernedGraphComponentTerminalReceiptEntry, type GovernedGraphDiscoveryTerminalReceiptEntry, type GovernedGraphMultiTerminalReceipt, type GovernedGraphMultiTerminalReceiptDraft, type GovernedGraphTerminalReceipt, type GovernedGraphTerminalReceiptDraft, type GraphCheckpointContinuationInput, type GraphCheckpointContinuationResult, type GraphCheckpointResumeInput, type GraphCheckpointResumeResult, type GraphJournalCheckpointV1, type HumanInputRequest, type InstanceClaimProjection, type InstanceProjection, type ProofCurrentCatalogCheckpointInput, type ProofCurrentCatalogCheckpointResult, type RunOptions, type SandboxConfig, type SandboxExecOptions, type SandboxExecResult, SshSandbox, StateMachineExecutionEngine, type TagFilter, type VisorConfig, type VisorOptions, connectRemoteTools, loadConfig, resolveChecks, runChecks };
