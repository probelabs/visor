import { CheckProvider } from './check-provider.interface';
import { DecisionCheckProvider } from './decision-check-provider';
import { AICheckProvider } from './ai-check-provider';
import { HttpCheckProvider } from './http-check-provider';
import { HttpInputProvider } from './http-input-provider';
import { HttpClientProvider } from './http-client-provider';
import { NoopCheckProvider } from './noop-check-provider';
import { LogCheckProvider } from './log-check-provider';
import { GitHubOpsProvider } from './github-ops-provider';
import { ClaudeCodeCheckProvider } from './claude-code-check-provider';
import { CommandCheckProvider } from './command-check-provider';
import { MemoryCheckProvider } from './memory-check-provider';
import { McpCheckProvider } from './mcp-check-provider';
import { HumanInputCheckProvider } from './human-input-check-provider';
import { ScriptCheckProvider } from './script-check-provider';
import { WorkflowCheckProvider } from './workflow-check-provider';
import { GitCheckoutProvider } from './git-checkout-provider';
import { A2ACheckProvider } from './a2a-check-provider';
import { UtcpCheckProvider } from './utcp-check-provider';
import { CustomToolDefinition } from '../types/config';
import {
  ProofAdmitCheckProvider,
  PROOF_ADMIT_PROVIDER_NAME,
  createProofAdmitProviderFromCapability,
} from './proof-admit-check-provider';
import {
  GovernedProofInspectCheckProvider,
  GOVERNED_PROOF_INSPECT_PROVIDER_NAME,
  createGovernedProofInspectProviderFromCapability,
} from './governed-proof-inspect-check-provider';
import { ProofAdmittedCatalogCheckProvider, createProofAdmittedCatalogProviderFromCapability } from './proof-admitted-catalog-check-provider';
import { PROOF_ADMITTED_CATALOG_PROVIDER_TYPE } from '../state-machine/graph/instance-plan';
import {
  ProofCatalogRevalidationCheckProvider,
  ProofStructuralInventoryCheckProvider,
  createProofCatalogRevalidationProviderFromCapability,
  createProofStructuralInventoryProviderFromCapability,
} from './proof-catalog-check-providers';
import {
  PROOF_CATALOG_REVALIDATION_PROVIDER_TYPE,
  PROOF_STRUCTURAL_INVENTORY_PROVIDER_TYPE,
} from '../state-machine/graph/instance-plan';
import {
  ProofProjectReconcileCheckProvider,
  PROOF_PROJECT_RECONCILE_PROVIDER_TYPE,
  createProofProjectReconcileProviderFromCapability,
} from './proof-project-reconcile-check-provider';

const RESERVED_PROOF_PROVIDER_NAMES: ReadonlySet<string> = new Set([
  PROOF_ADMIT_PROVIDER_NAME,
  GOVERNED_PROOF_INSPECT_PROVIDER_NAME,
  PROOF_ADMITTED_CATALOG_PROVIDER_TYPE,
  PROOF_STRUCTURAL_INVENTORY_PROVIDER_TYPE,
  PROOF_CATALOG_REVALIDATION_PROVIDER_TYPE,
  PROOF_PROJECT_RECONCILE_PROVIDER_TYPE,
]);

/**
 * Registry for managing check providers
 */
export class CheckProviderRegistry {
  private providers: Map<string, CheckProvider> = new Map();
  private static instance: CheckProviderRegistry;
  private customTools?: Record<string, CustomToolDefinition>;
  private proofAdmissionBootstrapped = false;
  private proofAdmissionAccessed = false;

  private constructor() {
    // Register default providers
    this.registerDefaultProviders();
  }

  /**
   * Get singleton instance
   */
  static getInstance(): CheckProviderRegistry {
    if (!CheckProviderRegistry.instance) {
      CheckProviderRegistry.instance = new CheckProviderRegistry();
    }
    return CheckProviderRegistry.instance;
  }

  /**
   * Register default built-in providers
   */
  private registerDefaultProviders(): void {
    // Register all built-in providers
    this.register(new AICheckProvider());
    this.register(new DecisionCheckProvider());
    this.register(new CommandCheckProvider());
    this.register(new ScriptCheckProvider());
    this.register(new HttpCheckProvider());
    this.register(new HttpInputProvider());
    this.register(new HttpClientProvider());
    this.register(new NoopCheckProvider());
    this.register(new LogCheckProvider());
    this.register(new MemoryCheckProvider());
    this.register(new GitHubOpsProvider());
    this.register(new HumanInputCheckProvider());
    this.register(new WorkflowCheckProvider());
    this.register(new GitCheckoutProvider());
    this.register(new A2ACheckProvider());
    // Reserved EXP-0205 provider. It is installed by the registry itself and
    // cannot be replaced through the public register/unregister API.
    this.registerBuiltIn(new ProofAdmitCheckProvider());
    this.registerBuiltIn(new GovernedProofInspectCheckProvider());
    // Discovery egress is a reserved deterministic provider. It may only run
    // in the compiled admission suffix and cannot be replaced by a custom
    // provider through the public registry.
    this.registerBuiltIn(new ProofAdmittedCatalogCheckProvider());
    this.registerBuiltIn(new ProofStructuralInventoryCheckProvider());
    this.registerBuiltIn(new ProofCatalogRevalidationCheckProvider());
    this.registerBuiltIn(new ProofProjectReconcileCheckProvider());

    // Try to register UtcpCheckProvider - it may fail if dependencies are missing
    try {
      this.register(new UtcpCheckProvider());
    } catch (error) {
      console.error(
        `Warning: Failed to register UtcpCheckProvider: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`
      );
    }

    // Try to register ClaudeCodeCheckProvider - it may fail if dependencies are missing
    try {
      this.register(new ClaudeCodeCheckProvider());
    } catch (error) {
      console.error(
        `Warning: Failed to register ClaudeCodeCheckProvider: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`
      );
    }

    // Try to register McpCheckProvider - it may fail if dependencies are missing
    try {
      const mcpProvider = new McpCheckProvider();
      // Set custom tools if available
      if (this.customTools) {
        mcpProvider.setCustomTools(this.customTools);
      }
      this.register(mcpProvider);
    } catch (error) {
      console.error(
        `Warning: Failed to register McpCheckProvider: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`
      );
    }
  }

  private registerBuiltIn(provider: CheckProvider): void {
    const name = provider.getName();
    if (this.providers.has(name)) {
      throw new Error(`Provider '${name}' is already registered`);
    }
    this.providers.set(name, provider);
  }

  /** Install the reserved Proof provider once from a controller-owned opaque capability. */
  bootstrapProofAdmission(capability: object): void {
    if (this.proofAdmissionBootstrapped) throw new Error('Proof admission bootstrap already completed');
    if (this.proofAdmissionAccessed) throw new Error('Proof admission bootstrap must precede provider access');
    const current = this.providers.get(PROOF_ADMIT_PROVIDER_NAME);
    if (!(current instanceof ProofAdmitCheckProvider)) throw new Error('Proof admission provider registry state is invalid');
    this.providers.set(PROOF_ADMIT_PROVIDER_NAME, createProofAdmitProviderFromCapability(capability));
    this.providers.set(PROOF_STRUCTURAL_INVENTORY_PROVIDER_TYPE, createProofStructuralInventoryProviderFromCapability(capability));
    this.providers.set(PROOF_CATALOG_REVALIDATION_PROVIDER_TYPE, createProofCatalogRevalidationProviderFromCapability(capability));
    this.providers.set(PROOF_ADMITTED_CATALOG_PROVIDER_TYPE, createProofAdmittedCatalogProviderFromCapability(capability));
    this.providers.set(GOVERNED_PROOF_INSPECT_PROVIDER_NAME, createGovernedProofInspectProviderFromCapability(capability));
    this.providers.set(PROOF_PROJECT_RECONCILE_PROVIDER_TYPE, createProofProjectReconcileProviderFromCapability(capability));
    this.proofAdmissionBootstrapped = true;
  }

  /**
   * Register a check provider
   */
  register(provider: CheckProvider): void {
    const name = provider.getName();
    if (RESERVED_PROOF_PROVIDER_NAMES.has(name)) {
      throw new Error(`Provider '${name}' is reserved and cannot be registered publicly`);
    }
    if (this.providers.has(name)) {
      throw new Error(`Provider '${name}' is already registered`);
    }
    this.providers.set(name, provider);
    // Only log provider registration in debug mode to avoid contaminating output
    if (process.env.VISOR_DEBUG === 'true') {
      console.error(`Registered check provider: ${name}`);
    }
  }

  /**
   * Unregister a check provider
   */
  unregister(name: string): void {
    if (RESERVED_PROOF_PROVIDER_NAMES.has(name)) {
      throw new Error(`Provider '${name}' is reserved and cannot be unregistered`);
    }
    if (!this.providers.has(name)) {
      throw new Error(`Provider '${name}' not found`);
    }
    this.providers.delete(name);
    // Send provider unregistration messages to stderr to avoid contaminating JSON output
    console.error(`Unregistered check provider: ${name}`);
  }

  /**
   * Get a provider by name
   */
  getProvider(name: string): CheckProvider | undefined {
    if (RESERVED_PROOF_PROVIDER_NAMES.has(name)) this.proofAdmissionAccessed = true;
    return this.providers.get(name);
  }

  /**
   * Get provider or throw if not found
   */
  getProviderOrThrow(name: string): CheckProvider {
    if (RESERVED_PROOF_PROVIDER_NAMES.has(name)) this.proofAdmissionAccessed = true;
    const provider = this.providers.get(name);
    if (!provider) {
      throw new Error(
        `Check provider '${name}' not found. Available providers: ${this.getAvailableProviders().join(', ')}`
      );
    }
    return provider;
  }

  /**
   * Check if a provider exists
   */
  hasProvider(name: string): boolean {
    if (RESERVED_PROOF_PROVIDER_NAMES.has(name)) this.proofAdmissionAccessed = true;
    return this.providers.has(name);
  }

  /**
   * Get all registered provider names
   */
  getAvailableProviders(): string[] {
    // Enumerating provider names exposes whether a reserved Proof provider is
    // available, so it is an acquisition boundary for one-shot bootstrap too.
    if (Array.from(RESERVED_PROOF_PROVIDER_NAMES).some(name => this.providers.has(name))) this.proofAdmissionAccessed = true;
    return Array.from(this.providers.keys());
  }

  /**
   * Get all providers
   */
  getAllProviders(): CheckProvider[] {
    // Returning the provider objects is an acquisition boundary, including
    // callers such as getActiveProviders() and listProviders().
    if (Array.from(RESERVED_PROOF_PROVIDER_NAMES).some(name => this.providers.has(name))) this.proofAdmissionAccessed = true;
    return Array.from(this.providers.values());
  }

  /**
   * Set custom tools that can be used by the MCP provider
   */
  setCustomTools(tools: Record<string, CustomToolDefinition>): void {
    this.customTools = tools;

    // Update MCP provider if already registered
    const mcpProvider = this.providers.get('mcp') as McpCheckProvider | undefined;
    if (mcpProvider) {
      mcpProvider.setCustomTools(tools);
    }
  }

  /**
   * Get providers that are currently available (have required dependencies)
   */
  async getActiveProviders(): Promise<CheckProvider[]> {
    const providers = this.getAllProviders();
    const activeProviders: CheckProvider[] = [];

    for (const provider of providers) {
      if (await provider.isAvailable()) {
        activeProviders.push(provider);
      }
    }

    return activeProviders;
  }

  /**
   * List provider information
   */
  async listProviders(): Promise<
    Array<{
      name: string;
      description: string;
      available: boolean;
      requirements: string[];
    }>
  > {
    const providers = this.getAllProviders();
    const info = [];

    for (const provider of providers) {
      info.push({
        name: provider.getName(),
        description: provider.getDescription(),
        available: await provider.isAvailable(),
        requirements: provider.getRequirements(),
      });
    }

    return info;
  }

  /**
   * Reset registry (mainly for testing)
   */
  reset(): void {
    this.providers.clear();
    this.proofAdmissionBootstrapped = false;
    this.proofAdmissionAccessed = false;
    this.registerDefaultProviders();
  }

  /**
   * Clear singleton instance (for testing)
   */
  static clearInstance(): void {
    CheckProviderRegistry.instance = undefined!;
  }
}
