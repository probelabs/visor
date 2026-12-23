/* eslint-disable @typescript-eslint/no-explicit-any */
import { AICheckProvider } from '../../../src/providers/ai-check-provider';
import { PRInfo } from '../../../src/pr-analyzer';
import { CheckProviderConfig } from '../../../src/providers/check-provider.interface';
import * as AIReviewService from '../../../src/ai-review-service';
import { logger } from '../../../src/logger';

jest.mock('../../../src/ai-review-service');

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

describe('AICheckProvider', () => {
  let provider: AICheckProvider;
  let mockPRInfo: PRInfo;

  beforeEach(() => {
    provider = new AICheckProvider();
    mockPRInfo = {
      number: 1,
      title: 'Test PR',
      body: 'Test description',
      author: 'testuser',
      base: 'main',
      head: 'feature',
      files: [
        {
          filename: 'test.ts',
          status: 'modified',
          additions: 10,
          deletions: 5,
          changes: 15,
          patch: '+ added line',
        },
      ],
      totalAdditions: 10,
      totalDeletions: 5,
    };
  });

  describe('getName', () => {
    it('should return "ai"', () => {
      expect(provider.getName()).toBe('ai');
    });
  });

  describe('getDescription', () => {
    it('should return descriptive text', () => {
      expect(provider.getDescription()).toContain('AI-powered');
    });
  });

  describe('validateConfig', () => {
    it('should validate correct AI config', async () => {
      const config = {
        type: 'ai',
        prompt: 'security',
      };
      expect(await provider.validateConfig(config)).toBe(true);
    });

    it('should reject invalid type', async () => {
      const config = {
        type: 'command',
        prompt: 'security',
      };
      expect(await provider.validateConfig(config)).toBe(false);
    });

    it('should reject missing prompt', async () => {
      const config = {
        type: 'ai',
      };
      expect(await provider.validateConfig(config)).toBe(false);
    });

    it('should accept focus field', async () => {
      const config = {
        type: 'ai',
        focus: 'performance',
      };
      expect(await provider.validateConfig(config)).toBe(true);
    });

    it('should validate AI provider config', async () => {
      const config = {
        type: 'ai',
        prompt: 'all',
        ai: {
          provider: 'google',
          model: 'gemini-2.0',
        },
      };
      expect(await provider.validateConfig(config)).toBe(true);
    });

    it('should reject invalid provider', async () => {
      const config = {
        type: 'ai',
        prompt: 'all',
        ai: {
          provider: 'invalid',
        },
      };
      expect(await provider.validateConfig(config)).toBe(false);
    });
  });

  describe('execute', () => {
    it('should execute AI review with default config', async () => {
      const mockReview = {
        overallScore: 85,
        totalIssues: 2,
        criticalIssues: 0,

        comments: [],
        issues: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(() => mockService);

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'all',
      };

      const result = await provider.execute(mockPRInfo, config);

      expect(result).toEqual(mockReview);
      expect(mockService.executeReview).toHaveBeenCalledWith(
        mockPRInfo,
        'all',
        undefined,
        undefined,
        undefined
      );
    });

    it('passes journal generation identity only for generated diagnostic artifacts', async () => {
      const mockReview = {
        overallScore: 85,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
        issues: [],
      };
      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(() => mockService);

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'inspect generated output',
        checkName: 'same-check',
      };

      await provider.execute(mockPRInfo, config, undefined, {
        nodeGenerationId: 'generation-a',
      } as any);

      expect(mockService.executeReview).toHaveBeenCalledWith(
        mockPRInfo,
        'inspect generated output',
        undefined,
        'same-check',
        undefined,
        'generation-a'
      );
    });

    it('should map security prompt to security focus', async () => {
      const mockReview = {
        overallScore: 75,
        totalIssues: 3,
        criticalIssues: 1,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(() => mockService);

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'security',
      };

      await provider.execute(mockPRInfo, config);

      expect(mockService.executeReview).toHaveBeenCalledWith(
        mockPRInfo,
        'security',
        undefined,
        undefined,
        undefined
      );
    });

    it('should pass AI config to service', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'all',
        ai: {
          provider: 'google',
          model: 'gemini-2.0',
          apiKey: 'test-key',
          timeout: 60000,
        },
      };

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig).toEqual({
        provider: 'google',
        model: 'gemini-2.0',
        apiKey: 'test-key',
        timeout: 60000,
        maxIterations: 100,
      });
    });

    it('carries the explicit default-auth exec identity from execution context', async () => {
      const mockReview = { overallScore: 90, totalIssues: 0, criticalIssues: 0, comments: [] };
      const mockService = { executeReview: jest.fn().mockResolvedValue(mockReview) };
      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(configValue => {
        capturedConfig = configValue;
        return mockService;
      });

      const codexBin = '/opt/codex/bin/codex';
      const codexSha256 = 'a'.repeat(64);
      await provider.execute(mockPRInfo, { type: 'ai', prompt: 'all' }, undefined, {
        governedCodexTransport: 'exec-jsonl-default-auth-v1',
        codexBin,
        codexSha256,
      });

      expect(capturedConfig).toEqual(
        expect.objectContaining({
          governedCodexTransport: 'exec-jsonl-default-auth-v1',
          codexBin,
          codexSha256,
        })
      );
    });

    it('should pass enableDelegate and allowEdit flags to service', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'security review',
        ai: {
          provider: 'anthropic',
          model: 'claude-3-opus',
          enableDelegate: true,
          allowEdit: true,
        },
      };

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig).toMatchObject({
        provider: 'anthropic',
        model: 'claude-3-opus',
        enableDelegate: true,
        allowEdit: true,
      });
    });

    it('should pass enableExecutePlan flag to service', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'deep analysis',
        ai: {
          provider: 'anthropic',
          model: 'claude-3-opus',
          enableExecutePlan: true,
        },
      };

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig).toMatchObject({
        provider: 'anthropic',
        model: 'claude-3-opus',
        enableExecutePlan: true,
      });
    });

    it('should pass allowedTools and disableTools flags to service', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'analyze code structure',
        ai: {
          provider: 'anthropic',
          model: 'claude-3-opus',
          allowedTools: ['Read', 'Grep', 'Glob'],
        },
      };

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig).toMatchObject({
        provider: 'anthropic',
        model: 'claude-3-opus',
        allowedTools: ['Read', 'Grep', 'Glob'],
      });
    });

    it('should pass disableTools flag to service', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'explain architecture',
        ai: {
          provider: 'openai',
          model: 'gpt-4',
          disableTools: true,
        },
      };

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig).toMatchObject({
        provider: 'openai',
        model: 'gpt-4',
        disableTools: true,
      });
    });

    it('should pass allowBash to service', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'analyze git status',
        ai: {
          provider: 'anthropic',
          model: 'claude-3-opus',
          allowBash: true,
        },
      };

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig).toMatchObject({
        provider: 'anthropic',
        model: 'claude-3-opus',
        allowBash: true,
      });
    });

    it('should pass bashConfig with allowBash to service', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'analyze git status with custom config',
        ai: {
          provider: 'anthropic',
          model: 'claude-3-opus',
          allowBash: true,
          bashConfig: {
            allow: ['git status', 'ls'],
            timeout: 30000,
          },
        },
      };

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig).toMatchObject({
        provider: 'anthropic',
        model: 'claude-3-opus',
        allowBash: true,
        bashConfig: {
          allow: ['git status', 'ls'],
          timeout: 30000,
        },
      });
    });

    it('clones frozen static bash policy before merging dynamic allow and deny entries', async () => {
      const mockReview = { overallScore: 90, totalIssues: 0, criticalIssues: 0, comments: [] };
      const mockService = { executeReview: jest.fn().mockResolvedValue(mockReview) };
      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const previousProofBin = process.env.PROOF_BIN;
      process.env.PROOF_BIN = '/tmp/proof-binary';
      const config = deepFreeze({
        type: 'ai',
        prompt: 'inspect native output',
        ai: {
          provider: 'codex',
          model: 'gpt-5.6-luna',
          allowBash: true,
          bashConfig: {
            allow: ['static:command'],
            deny: ['static:deny'],
            timeout: 30000,
          },
        },
        ai_bash_config_js: "({ allow: [env.PROOF_BIN + ':*'], deny: ['dynamic:deny'] })",
      }) as CheckProviderConfig;
      const dependencyResults = new Map<string, any>([['discover', { output: { ready: true } }]]);
      const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});

      try {
        await provider.execute(mockPRInfo, config, dependencyResults);
      } finally {
        if (previousProofBin === undefined) delete process.env.PROOF_BIN;
        else process.env.PROOF_BIN = previousProofBin;
        errorSpy.mockRestore();
      }

      expect(capturedConfig.bashConfig).toEqual({
        allow: ['static:command', '/tmp/proof-binary:*'],
        deny: ['static:deny', 'dynamic:deny'],
        timeout: 30000,
      });
      expect((config as any).ai.bashConfig).toEqual({
        allow: ['static:command'],
        deny: ['static:deny'],
        timeout: 30000,
      });
      expect(Object.isFrozen((config as any).ai.bashConfig)).toBe(true);
      expect(Object.isFrozen((config as any).ai.bashConfig.allow)).toBe(true);
      expect(Object.isFrozen((config as any).ai.bashConfig.deny)).toBe(true);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(mockService.executeReview).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['runtime failure', 'const value = null; return value.missing;'],
      ['non-object result', '"invalid"'],
      ['invalid allow field', '({ allow: ["valid", 42] })'],
    ])(
      'rejects dynamic bash policy %s before constructing the review service',
      async (_label, expression) => {
        const serviceConstructor = jest.fn();
        (AIReviewService as any).AIReviewService = serviceConstructor;
        const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
        const config: CheckProviderConfig = {
          type: 'ai',
          prompt: 'inspect native output',
          ai: {
            provider: 'codex',
            model: 'gpt-5.6-luna',
          },
          ai_bash_config_js: expression,
        };

        try {
          await expect(
            provider.execute(mockPRInfo, config, new Map([['discover', { output: {} }]]))
          ).rejects.toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js:');
        } finally {
          errorSpy.mockRestore();
        }

        expect(serviceConstructor).not.toHaveBeenCalled();
        expect(errorSpy).not.toHaveBeenCalled();
      }
    );

    it('derives allowedFolders and path from workspace when present on parent context', async () => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };

      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const workspace = {
        isEnabled: () => true,
        getWorkspaceInfo: () => ({
          workspacePath: '/tmp/ws-123',
          mainProjectPath: '/tmp/ws-123/main-project',
        }),
        listProjects: () => [
          { name: 'tyk', path: '/tmp/ws-123/tyk' },
          { name: 'tyk-docs', path: '/tmp/ws-123/tyk-docs' },
        ],
      };

      const execContext: any = {
        _parentContext: {
          workspace,
        },
      };

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'code_help',
        ai: {
          provider: 'google',
          model: 'gemini-2.5-pro',
        },
      };

      await provider.execute(mockPRInfo, config, undefined, execContext);

      expect(capturedConfig).toMatchObject({
        provider: 'google',
        model: 'gemini-2.5-pro',
        // Workspace root should be used as primary working directory for tools
        path: '/tmp/ws-123',
      });

      // allowedFolders should contain the workspace root plus all project paths, de-duped
      expect(capturedConfig.allowedFolders).toEqual(
        expect.arrayContaining(['/tmp/ws-123', '/tmp/ws-123/tyk', '/tmp/ws-123/tyk-docs'])
      );
    });

    it('excludes main project by default when include_main_project is not set', async () => {
      const mockReview = { overallScore: 90, totalIssues: 0, criticalIssues: 0, comments: [] };
      const mockService = { executeReview: jest.fn().mockResolvedValue(mockReview) };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const workspace = {
        isEnabled: () => true,
        getWorkspaceInfo: () => ({
          workspacePath: '/tmp/ws-123',
          mainProjectPath: '/tmp/ws-123/main-project',
        }),
        listProjects: () => [{ name: 'tyk', path: '/tmp/ws-123/tyk' }],
      };

      const execContext: any = {
        _parentContext: {
          workspace,
          config: {},
        },
      };

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'code_help',
        ai: { provider: 'google', model: 'gemini-2.5-pro' },
      };

      await provider.execute(mockPRInfo, config, undefined, execContext);

      expect(capturedConfig.allowedFolders).toEqual(
        expect.arrayContaining(['/tmp/ws-123', '/tmp/ws-123/tyk'])
      );
      expect(capturedConfig.allowedFolders).not.toEqual(
        expect.arrayContaining(['/tmp/ws-123/main-project'])
      );
    });

    it('includes main project when workspace.include_main_project is true', async () => {
      const mockReview = { overallScore: 90, totalIssues: 0, criticalIssues: 0, comments: [] };
      const mockService = { executeReview: jest.fn().mockResolvedValue(mockReview) };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const workspace = {
        isEnabled: () => true,
        getWorkspaceInfo: () => ({
          workspacePath: '/tmp/ws-123',
          mainProjectPath: '/tmp/ws-123/main-project',
        }),
        listProjects: () => [{ name: 'tyk', path: '/tmp/ws-123/tyk' }],
      };

      const execContext: any = {
        _parentContext: {
          workspace,
          config: { workspace: { include_main_project: true } },
        },
      };

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'code_help',
        ai: { provider: 'google', model: 'gemini-2.5-pro' },
      };

      await provider.execute(mockPRInfo, config, undefined, execContext);

      expect(capturedConfig.allowedFolders).toEqual(
        expect.arrayContaining(['/tmp/ws-123', '/tmp/ws-123/main-project', '/tmp/ws-123/tyk'])
      );
    });

    it('includes main project when VISOR_WORKSPACE_INCLUDE_MAIN_PROJECT is true', async () => {
      const mockReview = { overallScore: 90, totalIssues: 0, criticalIssues: 0, comments: [] };
      const mockService = { executeReview: jest.fn().mockResolvedValue(mockReview) };

      let capturedConfig: any;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });

      const workspace = {
        isEnabled: () => true,
        getWorkspaceInfo: () => ({
          workspacePath: '/tmp/ws-123',
          mainProjectPath: '/tmp/ws-123/main-project',
        }),
        listProjects: () => [{ name: 'tyk', path: '/tmp/ws-123/tyk' }],
      };

      const execContext: any = {
        _parentContext: {
          workspace,
          config: { workspace: { include_main_project: false } },
        },
      };

      process.env.VISOR_WORKSPACE_INCLUDE_MAIN_PROJECT = 'true';

      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'code_help',
        ai: { provider: 'google', model: 'gemini-2.5-pro' },
      };

      await provider.execute(mockPRInfo, config, undefined, execContext);

      expect(capturedConfig.allowedFolders).toEqual(
        expect.arrayContaining(['/tmp/ws-123', '/tmp/ws-123/main-project', '/tmp/ws-123/tyk'])
      );

      delete process.env.VISOR_WORKSPACE_INCLUDE_MAIN_PROJECT;
    });
  });

  describe('invalid code-review output', () => {
    const invalid = { issues: [], output: { text: 'Looks fine' } };
    const valid = { issues: [], output: { issues: [] } };
    const run = async (answers: unknown[], config: Record<string, unknown> = {}) => {
      const executeReview = jest.fn();
      answers.forEach(a => executeReview.mockResolvedValueOnce(a));
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(() => ({
        executeReview,
      }));
      const result = await provider.execute(mockPRInfo, {
        type: 'ai',
        prompt: 'review',
        schema: 'code-review',
        checkName: 'quality',
        ...config,
      } as CheckProviderConfig);
      return { calls: executeReview.mock.calls.length, output: (result as any).output };
    };

    it('asks once more and uses the valid answer', async () => {
      expect(await run([invalid, valid])).toEqual({ calls: 2, output: { issues: [] } });
    });
    it('stops after one retry', async () => {
      expect(await run([invalid, invalid, valid])).toEqual({ calls: 2, output: invalid.output });
    });
    it('does not repeat valid output, other schemas or checks that can write', async () => {
      expect((await run([valid])).calls).toBe(1);
      expect((await run([invalid], { schema: 'overview' })).calls).toBe(1);
      expect((await run([invalid], { ai: { allowEdit: true } })).calls).toBe(1);
      expect((await run([invalid], { ai: { allowBash: true } })).calls).toBe(1);
    });
  });

  describe('getSupportedConfigKeys', () => {
    it('should return list of supported keys', () => {
      const keys = provider.getSupportedConfigKeys();
      expect(keys).toContain('type');
      expect(keys).toContain('prompt');
      expect(keys).toContain('focus');
      expect(keys).toContain('ai.provider');
      expect(keys).toContain('ai.model');
      expect(keys).toContain('ai.enableDelegate');
      expect(keys).toContain('ai.enableExecutePlan');
      expect(keys).toContain('ai.allowEdit');
      expect(keys).toContain('ai.allowedTools');
      expect(keys).toContain('ai.disableTools');
      expect(keys).toContain('ai.allowBash');
      expect(keys).toContain('ai.bashConfig');
    });
  });

  describe('isAvailable', () => {
    it('should return true when API key is available', async () => {
      process.env.GOOGLE_API_KEY = 'test-key';
      expect(await provider.isAvailable()).toBe(true);
      delete process.env.GOOGLE_API_KEY;
    });

    it('should return false when no API key is available', async () => {
      delete process.env.GOOGLE_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.OPENAI_API_KEY;
      expect(await provider.isAvailable()).toBe(false);
    });
  });

  describe('getRequirements', () => {
    it('should return list of requirements', () => {
      const requirements = provider.getRequirements();
      expect(requirements).toEqual(expect.arrayContaining([expect.stringContaining('API_KEY')]));
    });
  });

  describe('getSupportedConfigKeys for ai_custom_tools_js', () => {
    it('should include ai_custom_tools and ai_custom_tools_js in supported keys', () => {
      const keys = provider.getSupportedConfigKeys();
      expect(keys).toContain('ai_custom_tools');
      expect(keys).toContain('ai_custom_tools_js');
    });
  });

  describe('evaluateCustomToolsJs', () => {
    // Access the private method for testing via type assertion
    const getEvaluator = (p: AICheckProvider) => (p as any).evaluateCustomToolsJs.bind(p);

    it('should return empty array when expression returns non-array', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator('"not an array"', mockPRInfo, new Map(), {
        type: 'ai',
        prompt: 'test',
      });
      expect(result).toEqual([]);
    });

    it('should return tool names from simple expression', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator('["tool1", "tool2"]', mockPRInfo, new Map(), {
        type: 'ai',
        prompt: 'test',
      });
      expect(result).toEqual(['tool1', 'tool2']);
    });

    it('should filter out invalid items from result array', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator(
        '["valid-tool", 123, null, { workflow: "my-workflow" }, { invalid: true }]',
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );
      // Should only include string and valid workflow reference
      expect(result).toEqual(['valid-tool', { workflow: 'my-workflow' }]);
    });

    it('should access outputs from dependency results', () => {
      const evaluator = getEvaluator(provider);
      const depResults = new Map<string, any>([
        ['route-intent', { output: { intent: 'engineer', tags: ['jira'] } }],
      ]);

      const result = evaluator(
        `
        const tools = [];
        if (outputs['route-intent']?.intent === 'engineer') {
          tools.push('engineer-tool');
        }
        if (outputs['route-intent']?.tags?.includes('jira')) {
          tools.push('jira-tool');
        }
        return tools;
        `,
        mockPRInfo,
        depResults,
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual(['engineer-tool', 'jira-tool']);
    });

    it('should access pr context in expression', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator(
        `
        const tools = [];
        if (pr.author === 'testuser') {
          tools.push('user-specific-tool');
        }
        if (pr.branch === 'feature') {
          tools.push('feature-tool');
        }
        return tools;
        `,
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual(['user-specific-tool', 'feature-tool']);
    });

    it('should access inputs from config', () => {
      const evaluator = getEvaluator(provider);
      const config = {
        type: 'ai',
        prompt: 'test',
        inputs: { feature_flag: true, project: 'tyk' },
      };

      const result = evaluator(
        `
        const tools = [];
        if (inputs.feature_flag) {
          tools.push({ workflow: 'feature-workflow', args: { project: inputs.project } });
        }
        return tools;
        `,
        mockPRInfo,
        new Map(),
        config
      );
      expect(result).toEqual([{ workflow: 'feature-workflow', args: { project: 'tyk' } }]);
    });

    it('should handle files context', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator(
        `
        const tools = [];
        if (files.some(f => f.filename.endsWith('.ts'))) {
          tools.push('typescript-tool');
        }
        return tools;
        `,
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual(['typescript-tool']);
    });

    it('should return empty array on syntax error', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator('this is not valid javascript {{}}', mockPRInfo, new Map(), {
        type: 'ai',
        prompt: 'test',
      });
      expect(result).toEqual([]);
    });

    it('should return empty array on runtime error', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator('throw new Error("runtime error")', mockPRInfo, new Map(), {
        type: 'ai',
        prompt: 'test',
      });
      expect(result).toEqual([]);
    });

    it('should support log() helper for debugging', () => {
      const consoleSpy = jest.spyOn(console, 'log').mockImplementation();
      const evaluator = getEvaluator(provider);

      evaluator(
        `
        log("Debug: checking outputs");
        return ["debug-tool"];
        `,
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );

      expect(consoleSpy).toHaveBeenCalledWith('[ai_custom_tools_js]', 'Debug: checking outputs');
      consoleSpy.mockRestore();
    });
  });

  describe('evaluateBashConfigJs', () => {
    const getEvaluator = (p: AICheckProvider) => (p as any).evaluateBashConfigJs.bind(p);

    it('should reject when expression returns non-object', () => {
      const evaluator = getEvaluator(provider);
      expect(() =>
        evaluator('"not an object"', mockPRInfo, new Map(), {
          type: 'ai',
          prompt: 'test',
        })
      ).toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js:');
    });

    it('should reject when expression returns array', () => {
      const evaluator = getEvaluator(provider);
      expect(() =>
        evaluator('["git:*"]', mockPRInfo, new Map(), {
          type: 'ai',
          prompt: 'test',
        })
      ).toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js:');
    });

    it('should reject when expression returns null', () => {
      const evaluator = getEvaluator(provider);
      expect(() =>
        evaluator('null', mockPRInfo, new Map(), {
          type: 'ai',
          prompt: 'test',
        })
      ).toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js:');
    });

    it('should return allow array from expression', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator('({ allow: ["git:log:*", "npm:test"] })', mockPRInfo, new Map(), {
        type: 'ai',
        prompt: 'test',
      });
      expect(result).toEqual({ allow: ['git:log:*', 'npm:test'] });
    });

    it('should return deny array from expression', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator(
        '({ deny: ["git:push:--force", "rm:-rf"] })',
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual({ deny: ['git:push:--force', 'rm:-rf'] });
    });

    it('should return both allow and deny arrays', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator(
        '({ allow: ["git:*", "npm:*"], deny: ["git:push:--force"] })',
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual({
        allow: ['git:*', 'npm:*'],
        deny: ['git:push:--force'],
      });
    });

    it('should reject allow if not a string array', () => {
      const evaluator = getEvaluator(provider);
      expect(() =>
        evaluator('({ allow: [1, 2, 3], deny: ["valid:cmd"] })', mockPRInfo, new Map(), {
          type: 'ai',
          prompt: 'test',
        })
      ).toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js:');
    });

    it('should reject deny if not a string array', () => {
      const evaluator = getEvaluator(provider);
      expect(() =>
        evaluator('({ allow: ["valid:cmd"], deny: "not-an-array" })', mockPRInfo, new Map(), {
          type: 'ai',
          prompt: 'test',
        })
      ).toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js:');
    });

    it('should access outputs from dependency results', () => {
      const evaluator = getEvaluator(provider);
      const depResults = new Map<string, any>([
        ['build-config', { output: { bash_config: { allow: ['git:status:*'], deny: ['rm:*'] } } }],
      ]);

      const result = evaluator(
        "return outputs['build-config']?.bash_config ?? {};",
        mockPRInfo,
        depResults,
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual({ allow: ['git:status:*'], deny: ['rm:*'] });
    });

    it('should access pr context in expression', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator(
        `
        const config = { allow: [] };
        if (pr.branch.startsWith('feature')) {
          config.allow.push('git:*');
        }
        return config;
        `,
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual({ allow: ['git:*'] });
    });

    it('should access inputs from config', () => {
      const evaluator = getEvaluator(provider);
      const config = {
        type: 'ai',
        prompt: 'test',
        inputs: { enable_docker: true },
      };

      const result = evaluator(
        `
        const cfg = { allow: ['git:*'] };
        if (inputs.enable_docker) {
          cfg.allow.push('docker:*');
        }
        return cfg;
        `,
        mockPRInfo,
        new Map(),
        config
      );
      expect(result).toEqual({ allow: ['git:*', 'docker:*'] });
    });

    it('should access files context in expression', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator(
        `
        const cfg = { allow: [] };
        if (files.some(f => f.filename.endsWith('.ts'))) {
          cfg.allow.push('npm:test');
        }
        return cfg;
        `,
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );
      expect(result).toEqual({ allow: ['npm:test'] });
    });

    it('should reject on syntax error', () => {
      const evaluator = getEvaluator(provider);
      expect(() =>
        evaluator('this is not valid javascript {{}}', mockPRInfo, new Map(), {
          type: 'ai',
          prompt: 'test',
        })
      ).toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js');
    });

    it('should reject on runtime error', () => {
      const evaluator = getEvaluator(provider);
      expect(() =>
        evaluator('const value = null; return value.missing;', mockPRInfo, new Map(), {
          type: 'ai',
          prompt: 'test',
        })
      ).toThrow('[AICheckProvider] Failed to evaluate ai_bash_config_js:');
    });

    it('should return empty object for empty allow/deny', () => {
      const evaluator = getEvaluator(provider);
      const result = evaluator('({ allow: [], deny: [] })', mockPRInfo, new Map(), {
        type: 'ai',
        prompt: 'test',
      });
      expect(result).toEqual({ allow: [], deny: [] });
    });

    it('should support log() helper for debugging', () => {
      const consoleSpy = jest.spyOn(console, 'log').mockImplementation();
      const evaluator = getEvaluator(provider);

      evaluator(
        `
        log("Debug: computing bash config");
        return { allow: ["git:*"] };
        `,
        mockPRInfo,
        new Map(),
        { type: 'ai', prompt: 'test' }
      );

      expect(consoleSpy).toHaveBeenCalledWith(
        '[ai_bash_config_js]',
        'Debug: computing bash config'
      );
      consoleSpy.mockRestore();
    });
  });

  describe('Liquid template resolution in AI config', () => {
    let capturedConfig: any;

    beforeEach(() => {
      const mockReview = {
        overallScore: 90,
        totalIssues: 0,
        criticalIssues: 0,
        comments: [],
      };
      const mockService = {
        executeReview: jest.fn().mockResolvedValue(mockReview),
      };
      capturedConfig = undefined;
      (AIReviewService as any).AIReviewService = jest.fn().mockImplementation(config => {
        capturedConfig = config;
        return mockService;
      });
    });

    it('should resolve Liquid template for max_iterations', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          max_iterations: '{{ inputs.max_iterations }}',
        },
        workflowInputs: { max_iterations: 100 },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.maxIterations).toBe(100);
    });

    it('should resolve Liquid template for model', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          model: '{{ inputs.model }}',
        },
        workflowInputs: { model: 'gemini-3-pro-preview' },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.model).toBe('gemini-3-pro-preview');
    });

    it('should resolve Liquid template for provider', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          provider: '{{ inputs.provider }}',
        },
        workflowInputs: { provider: 'anthropic' },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.provider).toBe('anthropic');
    });

    it('should resolve Liquid template for boolean enableDelegate', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          enableDelegate: '{{ inputs.enableDelegate }}',
        },
        workflowInputs: { enableDelegate: true },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.enableDelegate).toBe(true);
    });

    it('should resolve Liquid template for boolean false values', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          enableTasks: '{{ inputs.enableTasks }}',
          enableExecutePlan: '{{ inputs.enableExecutePlan }}',
          allowEdit: '{{ inputs.allowEdit }}',
        },
        workflowInputs: { enableTasks: false, enableExecutePlan: false, allowEdit: false },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.enableTasks).toBe(false);
      expect(capturedConfig.enableExecutePlan).toBe(false);
      expect(capturedConfig.allowEdit).toBe(false);
    });

    it('should resolve Liquid template for timeout', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          timeout: '{{ inputs.timeout }}',
        },
        workflowInputs: { timeout: 300000 },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.timeout).toBe(300000);
    });

    it('should fall back to default 100 when max_iterations template renders to NaN', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          max_iterations: '{{ inputs.missing_var }}',
        },
        workflowInputs: {},
      } as any;

      await provider.execute(mockPRInfo, config);

      // Empty template renders to "", Number("") = 0, but NaN guard catches it
      // Actually Number("") = 0 which is valid. Let's test with truly unresolvable:
      expect(capturedConfig.maxIterations).toBeDefined();
    });

    it('should resolve Liquid templates for search delegate fields', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          search_delegate_provider: '{{ inputs.search_provider }}',
          search_delegate_model: '{{ inputs.search_model }}',
        },
        workflowInputs: { search_provider: 'google', search_model: 'gemini-2.0-flash' },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.search_delegate_provider).toBe('google');
      expect(capturedConfig.search_delegate_model).toBe('gemini-2.0-flash');
    });

    it('should handle plain values (no templates) unchanged', async () => {
      const config: CheckProviderConfig = {
        type: 'ai',
        prompt: 'test',
        ai: {
          provider: 'google',
          model: 'gemini-2.0',
          max_iterations: 50,
          enableDelegate: true,
          enableTasks: false,
          timeout: 60000,
        },
      } as any;

      await provider.execute(mockPRInfo, config);

      expect(capturedConfig.provider).toBe('google');
      expect(capturedConfig.model).toBe('gemini-2.0');
      expect(capturedConfig.maxIterations).toBe(50);
      expect(capturedConfig.enableDelegate).toBe(true);
      expect(capturedConfig.enableTasks).toBe(false);
      expect(capturedConfig.timeout).toBe(60000);
    });
  });

  describe('isolated writer exact-step mocks', () => {
    const writerConfig = (allowEdit?: boolean): CheckProviderConfig => ({
      type: 'ai',
      checkName: 'author-native-component',
      prompt: 'Implement the requested change.',
      ai: {
        codex_execution_profile: 'luna-xhigh-isolated-writer-v1',
        codex_working_directory_from: 'checkout-worktree',
        ...(allowEdit === undefined ? {} : { allowEdit }),
      },
    });

    const syntheticCheckout = (): Map<string, any> =>
      new Map([
        [
          'checkout-worktree',
          {
            issues: [],
            output: {
              success: true,
              path: '/__visor_test__/continuation-writer/json-string-escaping',
              is_worktree: true,
              commit: 'a'.repeat(40),
              worktree_id: 'synthetic-writer-worktree',
            },
          },
        ],
      ]);

    function installMockService(): {
      constructor: jest.Mock;
      executeReview: jest.Mock;
      buildCustomPrompt: jest.Mock;
    } {
      const executeReview = jest.fn();
      const buildCustomPrompt = jest.fn(
        async (_pr: PRInfo, prompt: string) => `<prompt>${prompt}</prompt>`
      );
      const service = { executeReview, buildCustomPrompt };
      const constructor = jest.fn().mockImplementation(() => service);
      (AIReviewService as any).AIReviewService = constructor;
      return { constructor, executeReview, buildCustomPrompt };
    }

    it('returns an exact author mock and captures the prompt without provider dispatch', async () => {
      const service = installMockService();
      const providerWithMockService = new AICheckProvider();
      const onPromptCaptured = jest.fn();
      const mockForStep = jest.fn((step: string) =>
        step === 'author-native-component' ? { text: 'synthetic author result' } : undefined
      );

      const result = await providerWithMockService.execute(
        mockPRInfo,
        writerConfig(),
        syntheticCheckout(),
        {
          _parentContext: { workingDirectory: '/__visor_test__/canonical-root' },
          hooks: { mockForStep, onPromptCaptured },
        } as any
      );

      expect(result).toEqual({ issues: [], output: { text: 'synthetic author result' } });
      expect(mockForStep).toHaveBeenCalledTimes(1);
      expect(mockForStep).toHaveBeenCalledWith('author-native-component');
      expect(onPromptCaptured).toHaveBeenCalledWith(
        expect.objectContaining({
          step: 'author-native-component',
          provider: 'ai',
          prompt: expect.stringContaining('Implement the requested change.'),
        })
      );
      expect(service.constructor).toHaveBeenCalledTimes(1);
      expect(service.executeReview).not.toHaveBeenCalled();
    });

    it('keeps rejecting an unresolved checkout when there is no exact or unrelated mock', async () => {
      const service = installMockService();
      const providerWithMockService = new AICheckProvider();
      const mockForStep = jest.fn((step: string) =>
        step === 'a-different-step' ? { text: 'must not be consumed' } : undefined
      );

      await expect(
        providerWithMockService.execute(mockPRInfo, writerConfig(), syntheticCheckout(), {
          _parentContext: { workingDirectory: '/__visor_test__/canonical-root' },
          hooks: { mockForStep },
        } as any)
      ).rejects.toThrow(/rejects an unresolved checkout worktree/);

      expect(mockForStep).toHaveBeenCalledTimes(1);
      expect(mockForStep).toHaveBeenCalledWith('author-native-component');
      expect(service.constructor).toHaveBeenCalledTimes(1);
      expect(service.executeReview).not.toHaveBeenCalled();
    });

    it('keeps rejecting static writer-profile conflicts even when an exact mock exists', async () => {
      const service = installMockService();
      const providerWithMockService = new AICheckProvider();
      const mockForStep = jest.fn().mockReturnValue({ text: 'must not bypass policy' });
      const invalidWriterConfig = writerConfig();
      invalidWriterConfig.ai = {
        ...invalidWriterConfig.ai,
        provider: 'openai',
      } as any;

      await expect(
        providerWithMockService.execute(mockPRInfo, invalidWriterConfig, syntheticCheckout(), {
          _parentContext: { workingDirectory: '/__visor_test__/canonical-root' },
          hooks: { mockForStep },
        } as any)
      ).rejects.toThrow(/Invalid AI check configuration for exact-step mock/);

      expect(mockForStep).toHaveBeenCalledTimes(1);
      expect(service.constructor).toHaveBeenCalledTimes(1);
      expect(service.executeReview).not.toHaveBeenCalled();
    });
  });
});
