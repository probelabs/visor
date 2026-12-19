/**
 * Copyright (c) ProbeLabs. All rights reserved.
 * Licensed under the Elastic License 2.0; you may not use this file except
 * in compliance with the Elastic License 2.0.
 */

import type {
  PolicyEngine,
  PolicyConfig,
  PolicyDecision,
  StepPolicyOverride,
} from '../../policy/types';
import { OpaWasmEvaluator } from './opa-wasm-evaluator';
import { OpaHttpEvaluator } from './opa-http-evaluator';
import {
  PolicyInputBuilder,
  type ActorContext,
  type RepositoryContext,
  type PullRequestContext,
} from './policy-input-builder';

/**
 * Enterprise OPA Policy Engine.
 *
 * Wraps both WASM (local) and HTTP (remote) OPA evaluators behind the
 * OSS PolicyEngine interface. All OPA input building and role resolution
 * is handled internally — the OSS call sites pass only plain types.
 */
export class OpaPolicyEngine implements PolicyEngine {
  private evaluator: OpaWasmEvaluator | OpaHttpEvaluator | null = null;
  private fallback: 'allow' | 'deny' | 'warn';
  private timeout: number;
  private config: PolicyConfig;
  private inputBuilder: PolicyInputBuilder | null = null;
  private logger: any = null;

  constructor(config: PolicyConfig) {
    this.config = config;
    this.fallback = config.fallback || 'deny';
    this.timeout = config.timeout || 5000;
  }

  async initialize(config: PolicyConfig): Promise<void> {
    // Resolve logger once at initialization
    try {
      this.logger = require('../../logger').logger;
    } catch {
      // logger not available in this context
    }

    // Build actor/repo context from environment (available at engine init time)
    const actor: ActorContext = {
      authorAssociation: process.env.VISOR_AUTHOR_ASSOCIATION,
      login: process.env.VISOR_AUTHOR_LOGIN || process.env.GITHUB_ACTOR,
      isLocalMode: !process.env.GITHUB_ACTIONS,
    };
    const repo: RepositoryContext = {
      owner: process.env.GITHUB_REPOSITORY_OWNER,
      name: process.env.GITHUB_REPOSITORY?.split('/')[1],
      branch: process.env.GITHUB_HEAD_REF,
      baseBranch: process.env.GITHUB_BASE_REF,
      event: process.env.GITHUB_EVENT_NAME,
    };
    const prNum = process.env.GITHUB_PR_NUMBER
      ? parseInt(process.env.GITHUB_PR_NUMBER, 10)
      : undefined;
    const pullRequest: PullRequestContext = {
      number: prNum !== undefined && Number.isFinite(prNum) ? prNum : undefined,
    };
    this.inputBuilder = new PolicyInputBuilder(config, actor, repo, pullRequest);

    if (config.engine === 'local') {
      if (!config.rules) {
        throw new Error('OPA local mode requires `policy.rules` path to .wasm or .rego files');
      }
      const wasm = new OpaWasmEvaluator();
      await wasm.initialize(config.rules);
      if (config.data) {
        wasm.loadData(config.data);
      }
      this.evaluator = wasm;
    } else if (config.engine === 'remote') {
      if (!config.url) {
        throw new Error('OPA remote mode requires `policy.url` pointing to OPA server');
      }
      this.evaluator = new OpaHttpEvaluator(config.url, this.timeout);
    } else {
      this.evaluator = null;
    }
  }

  /**
   * Update actor/repo/PR context (e.g., after PR info becomes available).
   * Called by the enterprise loader when engine context is enriched.
   */
  setActorContext(
    actor: ActorContext,
    repo?: RepositoryContext,
    pullRequest?: PullRequestContext
  ): void {
    this.inputBuilder = new PolicyInputBuilder(this.config, actor, repo, pullRequest);
  }

  async evaluateCheckExecution(checkId: string, checkConfig: unknown): Promise<PolicyDecision> {
    if (!this.evaluator || !this.inputBuilder) return { allowed: true };
    const cfg =
      checkConfig && typeof checkConfig === 'object'
        ? (checkConfig as Record<string, unknown>)
        : {};
    const policyOverride = cfg.policy as StepPolicyOverride | undefined;
    const input = this.inputBuilder.forCheckExecution({
      id: checkId,
      type: (cfg.type as string) || 'ai',
      group: cfg.group as string | undefined,
      tags: cfg.tags as string[] | undefined,
      criticality: cfg.criticality as string | undefined,
      sandbox: cfg.sandbox as string | undefined,
      policy: policyOverride,
    });
    return this.doEvaluate(input, this.resolveRulePath('check.execute', policyOverride?.rule));
  }

  async evaluateToolInvocation(
    serverName: string,
    methodName: string,
    transport?: string
  ): Promise<PolicyDecision> {
    if (!this.evaluator || !this.inputBuilder) return { allowed: true };
    const input = this.inputBuilder.forToolInvocation(serverName, methodName, transport);
    return this.doEvaluate(input, 'visor/tool/invoke');
  }

  async evaluateCapabilities(
    checkId: string,
    capabilities: {
      skill?: { name: string; catalogue: boolean; digest: string; dependencies: string[] };
      allowEdit?: boolean;
      allowBash?: boolean;
      allowedTools?: string[];
    }
  ): Promise<PolicyDecision> {
    if (!this.evaluator || !this.inputBuilder) return { allowed: true };
    const input = this.inputBuilder.forCapabilityResolve(checkId, capabilities);
    return this.doEvaluate(input, 'visor/capability/resolve');
  }

  async shutdown(): Promise<void> {
    if (this.evaluator && 'shutdown' in this.evaluator) {
      await this.evaluator.shutdown();
    }
    this.evaluator = null;
    this.inputBuilder = null;
  }

  private resolveRulePath(defaultScope: string, override?: string): string {
    if (override) {
      return override.startsWith('visor/') ? override : `visor/${override}`;
    }
    return `visor/${defaultScope.replace(/\./g, '/')}`;
  }

  private async doEvaluate(input: object, rulePath: string): Promise<PolicyDecision> {
    try {
      this.logger?.debug(`[PolicyEngine] Evaluating ${rulePath}`, JSON.stringify(input));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('policy evaluation timeout')), this.timeout);
      });
      try {
        const result = await Promise.race([this.rawEvaluate(input, rulePath), timeoutPromise]);
        const decision = this.parseDecision(result);
        // In warn mode, override denied decisions to allowed but flag as warn
        if (!decision.allowed && this.fallback === 'warn') {
          decision.allowed = true;
          decision.warn = true;
          decision.reason = `audit: ${decision.reason || 'policy denied'}`;
        }
        this.logger?.debug(
          `[PolicyEngine] Decision for ${rulePath}: allowed=${decision.allowed}, warn=${decision.warn || false}, reason=${decision.reason || 'none'}`
        );
        return decision;
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger?.warn(`[PolicyEngine] Evaluation failed for ${rulePath}: ${msg}`);
      return {
        allowed: this.fallback === 'allow' || this.fallback === 'warn',
        warn: this.fallback === 'warn' ? true : undefined,
        reason: `policy evaluation failed, fallback=${this.fallback}`,
      };
    }
  }

  private async rawEvaluate(input: object, rulePath: string): Promise<any> {
    if (this.evaluator instanceof OpaWasmEvaluator) {
      const result = await this.evaluator.evaluate(input);
      // WASM compiled with `-e visor` entrypoint returns the full visor package tree.
      // Navigate to the specific rule subtree using rulePath segments.
      // e.g., 'visor/check/execute' → result.check.execute
      return this.navigateWasmResult(result, rulePath);
    }
    return (this.evaluator as OpaHttpEvaluator).evaluate(input, rulePath);
  }

  /**
   * Navigate nested OPA WASM result tree to reach the specific rule's output.
   * The WASM entrypoint `-e visor` means the result root IS the visor package,
   * so we strip the `visor/` prefix and walk the remaining segments.
   */
  private navigateWasmResult(result: any, rulePath: string): any {
    if (!result || typeof result !== 'object') return result;
    // Strip the 'visor/' prefix (matches our compilation entrypoint)
    const segments = rulePath.replace(/^visor\//, '').split('/');
    let current = result;
    for (const seg of segments) {
      if (current && typeof current === 'object' && seg in current) {
        current = current[seg];
      } else {
        return undefined; // path not found in result tree
      }
    }
    return current;
  }

  private parseDecision(result: any): PolicyDecision {
    if (result === undefined || result === null) {
      return {
        allowed: this.fallback === 'allow' || this.fallback === 'warn',
        warn: this.fallback === 'warn' ? true : undefined,
        reason: this.fallback === 'warn' ? 'audit: no policy result' : 'no policy result',
      };
    }

    const allowed = result.allowed !== false;
    const decision: PolicyDecision = {
      allowed,
      reason: result.reason,
    };

    if (result.capabilities) {
      decision.capabilities = result.capabilities;
    }

    return decision;
  }
}
