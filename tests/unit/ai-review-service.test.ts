/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AIReviewService } from '../../src/ai-review-service';
import { PRInfo } from '../../src/pr-analyzer';
import { ProbeAgent } from '@probelabs/probe';

// Mock ProbeAgent
jest.mock('@probelabs/probe', () => ({
  ProbeAgent: jest.fn(),
}));

describe('AIReviewService', () => {
  const MockedProbeAgent = ProbeAgent as jest.MockedClass<typeof ProbeAgent>;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    // Save original environment
    originalEnv = { ...process.env };
    // Clear environment variables
    delete process.env.GOOGLE_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.MODEL_NAME;
    // Reset mocks
    jest.clearAllMocks();
  });

  afterEach(() => {
    // Restore original environment
    process.env = originalEnv;
  });

  describe('Configuration', () => {
    it('should auto-detect Google API key from environment', () => {
      process.env.GOOGLE_API_KEY = 'test-google-key';
      process.env.MODEL_NAME = 'gemini-2.0';

      const service = new AIReviewService();
      expect((service as any).config.apiKey).toBe('test-google-key');
      expect((service as any).config.provider).toBe('google');
      expect((service as any).config.model).toBe('gemini-2.0');
    });

    it('should auto-detect Anthropic API key from environment', () => {
      process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';

      const service = new AIReviewService();
      expect((service as any).config.apiKey).toBe('test-anthropic-key');
      expect((service as any).config.provider).toBe('anthropic');
    });

    it('should auto-detect OpenAI API key from environment', () => {
      process.env.OPENAI_API_KEY = 'test-openai-key';

      const service = new AIReviewService();
      expect((service as any).config.apiKey).toBe('test-openai-key');
      expect((service as any).config.provider).toBe('openai');
    });

    it('should use provided configuration over environment', () => {
      process.env.GOOGLE_API_KEY = 'env-key';

      const service = new AIReviewService({
        apiKey: 'config-key',
        provider: 'anthropic',
        model: 'claude-3',
        timeout: 60000,
      });

      expect((service as any).config.apiKey).toBe('config-key');
      expect((service as any).config.provider).toBe('anthropic');
      expect((service as any).config.model).toBe('claude-3');
      expect((service as any).config.timeout).toBe(60000);
    });

    it('should use increased default timeout of 30 minutes', () => {
      process.env.GOOGLE_API_KEY = 'test-key';

      const service = new AIReviewService();
      expect((service as any).config.timeout).toBe(1800000); // 30 minutes
    });

    it('should allow custom timeout configuration', () => {
      process.env.GOOGLE_API_KEY = 'test-key';

      const service = new AIReviewService({ timeout: 300000 }); // 5 minutes
      expect((service as any).config.timeout).toBe(300000);
    });
  });

  describe('executeReview', () => {
    const mockPRInfo: PRInfo = {
      number: 1,
      title: 'Test PR',
      body: 'Test description',
      author: 'testuser',
      base: 'main',
      head: 'feature',
      files: [
        {
          filename: 'test.js',
          additions: 10,
          deletions: 5,
          changes: 15,
          status: 'modified',
          patch: '@@ -1,5 +1,10 @@\n-old code\n+new code',
        },
      ],
      totalAdditions: 10,
      totalDeletions: 5,
    };

    it('should throw error when no API key or CLI fallback is available', async () => {
      // When no API key is set and CLI fallback is not available,
      // ProbeAgent.initialize() will throw an error
      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest
              .fn()
              .mockRejectedValue(
                new Error('No API key provided and neither claude nor codex command found.')
              ),
            answer: jest.fn(),
          }) as any
      );

      const service = new AIReviewService();

      await expect(service.executeReview(mockPRInfo, 'security')).rejects.toThrow(
        'No API key provided and neither claude nor codex command found.'
      );
    });

    it('uses the configured workspace as cwd for multi-repository searches', async () => {
      const workspacePath = '/data/workspaces/session';
      const allowedFolders = [workspacePath, '/data/worktrees/gateway'];
      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest.fn().mockResolvedValue(undefined),
            answer: jest.fn().mockResolvedValue('{"issues":[]}'),
          }) as any
      );
      const service = new AIReviewService({
        provider: 'mock',
        model: 'mock',
        workspacePath,
        allowedFolders,
      });
      await service.executeReview(mockPRInfo, 'security', 'code-review');
      expect(MockedProbeAgent).toHaveBeenCalledWith(
        expect.objectContaining({ path: workspacePath, cwd: workspacePath, allowedFolders })
      );
    });

    it('should execute AI review when API key is available', async () => {
      process.env.GOOGLE_API_KEY = 'test-key';

      // Mock ProbeAgent response
      const mockAnswer = jest.fn().mockResolvedValue(
        JSON.stringify({
          issues: [
            {
              file: 'test.js',
              line: 5,
              ruleId: 'security/sql-injection',
              message: 'SQL injection risk',
              severity: 'error',
              category: 'security',
              suggestion: 'Use parameterized queries',
              replacement: 'db.query("SELECT * FROM users WHERE id = ?", [userId])',
            },
          ],
        })
      );

      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest.fn().mockResolvedValue(undefined),
            answer: mockAnswer,
          }) as any
      );

      const service = new AIReviewService();
      const result = await service.executeReview(mockPRInfo, 'security', 'code-review');

      expect(result.issues).toHaveLength(1);
      expect(result.issues![0].message).toBe('SQL injection risk');
      expect(result.issues![0].suggestion).toBe('Use parameterized queries');
      expect(result.issues![0].replacement).toContain('db.query');
      expect(MockedProbeAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          promptType: 'code-review-template',
          allowEdit: false,
          debug: false,
          provider: 'google',
          sessionId: expect.stringMatching(
            /^visor-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-unknown$/
          ),
        })
      );
    });

    it('should handle ProbeAgent errors and throw', async () => {
      process.env.GOOGLE_API_KEY = 'test-key';

      const mockAnswer = jest.fn().mockRejectedValue(new Error('API rate limit exceeded'));
      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest.fn().mockResolvedValue(undefined),
            answer: mockAnswer,
          }) as any
      );

      const service = new AIReviewService();

      await expect(service.executeReview(mockPRInfo, 'performance')).rejects.toThrow(
        'The AI provider rate limit was reached before a response could be generated. Please retry shortly.'
      );
    });

    it('should handle timeout and throw', async () => {
      process.env.GOOGLE_API_KEY = 'test-key';

      // Mock ProbeAgent to throw a timeout error
      const mockAnswer = jest.fn().mockRejectedValue(new Error('Request timed out'));
      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest.fn().mockResolvedValue(undefined),
            answer: mockAnswer,
          }) as any
      );

      const service = new AIReviewService({ timeout: 100 }); // Very short timeout

      await expect(
        service.executeReview(mockPRInfo, 'Review this code for all issues')
      ).rejects.toThrow(
        'The AI request timed out before a response could be generated. Please retry.'
      );

      expect(MockedProbeAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          promptType: undefined,
          allowEdit: false,
          debug: false,
          provider: 'google',
          sessionId: expect.stringMatching(
            /^visor-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-unknown$/
          ),
        })
      );
    });

    it('should normalize no-output provider failures', async () => {
      process.env.GOOGLE_API_KEY = 'test-key';

      const mockAnswer = jest
        .fn()
        .mockRejectedValue(
          new Error('Error: Failed to get response from AI model. No output generated.')
        );
      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest.fn().mockResolvedValue(undefined),
            answer: mockAnswer,
          }) as any
      );

      const service = new AIReviewService();

      await expect(service.executeReview(mockPRInfo, 'chat prompt')).rejects.toThrow(
        'The AI request returned no usable response. Please retry.'
      );
    });

    it('keeps same-check generated debug artifacts distinct at one timestamp', async () => {
      process.env.GOOGLE_API_KEY = 'test-key';
      process.env.VISOR_DEBUG_AI_SESSIONS = 'true';
      const debugArtifactsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'visor-debug-collision-'));
      process.env.VISOR_DEBUG_ARTIFACTS = debugArtifactsDir;
      const frozenTime = new Date('2035-01-02T03:04:05.678Z');
      const timestamp = frozenTime.toISOString().replace(/[:.]/g, '-');

      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest.fn().mockResolvedValue(undefined),
            answer: jest.fn().mockImplementation(async (prompt: string) =>
              prompt.includes('TARGET-A') ? 'FINAL-A' : 'FINAL-B'
            ),
          }) as any
      );

      jest.useFakeTimers().setSystemTime(frozenTime);
      try {
        const service = new AIReviewService({ provider: 'google', model: 'test-model' });
        await Promise.all([
          service.executeReview(
            mockPRInfo,
            'TARGET-A',
            'plain',
            'same-check',
            undefined,
            'generation-A'
          ),
          service.executeReview(
            mockPRInfo,
            'TARGET-B',
            'plain',
            'same-check',
            undefined,
            'generation-B'
          ),
        ]);

        const files = fs.readdirSync(debugArtifactsDir);
        for (const generation of ['generation-A', 'generation-B']) {
          expect(files).toEqual(
            expect.arrayContaining([
              `prompt-same-check-${timestamp}-${generation}.json`,
              `prompt-same-check-${timestamp}-${generation}.summary.txt`,
              `session-same-check-${timestamp}-${generation}.json`,
              `session-same-check-${timestamp}-${generation}.summary.txt`,
              `response-same-check-${timestamp}-${generation}.txt`,
            ])
          );
          const prompt = JSON.parse(
            fs.readFileSync(
              path.join(debugArtifactsDir, `prompt-same-check-${timestamp}-${generation}.json`),
              'utf8'
            )
          );
          const session = JSON.parse(
            fs.readFileSync(
              path.join(debugArtifactsDir, `session-same-check-${timestamp}-${generation}.json`),
              'utf8'
            )
          );
          const response = fs.readFileSync(
            path.join(debugArtifactsDir, `response-same-check-${timestamp}-${generation}.txt`),
            'utf8'
          );
          expect(prompt.nodeGenerationId).toBe(generation);
          expect(session.nodeGenerationId).toBe(generation);
          expect(response).toContain(`Node Generation ID: ${generation}`);
          expect(prompt.prompt).toContain(generation === 'generation-A' ? 'TARGET-A' : 'TARGET-B');
          expect(response).toContain(generation === 'generation-A' ? 'FINAL-A' : 'FINAL-B');
        }

        const tempPrompts = [
          `visor-prompt-${timestamp}-generation-A.txt`,
          `visor-prompt-${timestamp}-generation-B.txt`,
        ];
        expect(tempPrompts.every(file => fs.existsSync(path.join(os.tmpdir(), file)))).toBe(true);
      } finally {
        jest.useRealTimers();
        fs.rmSync(debugArtifactsDir, { recursive: true, force: true });
        for (const generation of ['generation-A', 'generation-B']) {
          fs.rmSync(
            path.join(os.tmpdir(), `visor-prompt-${timestamp}-${generation}.txt`),
            { force: true }
          );
        }
      }
    });
  });

  // NOTE: Prompt building tests were removed because built-in prompts were removed.
  // All prompts now come from .visor.yaml configuration files.

  describe('Response Parsing', () => {
    it('should parse probe agent JSON response', () => {
      const service = new AIReviewService();
      const response = JSON.stringify({
        issues: [
          {
            file: 'app.js',
            line: 10,
            ruleId: 'logic/error-handling',
            message: 'Missing error handling',
            severity: 'warning',
            category: 'logic',
            suggestion: 'Add try-catch block to handle potential errors',
            replacement: 'try {\n  // existing code\n} catch (error) {\n  console.error(error);\n}',
          },
        ],
      });

      const result = (service as any).parseAIResponse(response, undefined, 'code-review');

      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].message).toBe('Missing error handling');
      expect(result.issues[0].suggestion).toBe('Add try-catch block to handle potential errors');
      expect(result.issues[0].replacement).toContain('try {');
    });

    it('should handle response wrapped in markdown code blocks', () => {
      const service = new AIReviewService();
      const response =
        '```json\n' +
        JSON.stringify({
          issues: [],
        }) +
        '\n```';

      const result = (service as any).parseAIResponse(response, undefined, 'code-review');

      expect(result.issues).toHaveLength(0);
    });

    it('should parse enhanced response format with suggestions and replacements', () => {
      const service = new AIReviewService();
      const response = JSON.stringify({
        issues: [
          {
            file: 'auth.js',
            line: 15,
            ruleId: 'security/sql-injection',
            message: 'SQL query is vulnerable to injection attacks',
            severity: 'critical',
            category: 'security',
            suggestion: 'Use parameterized queries to prevent SQL injection',
            replacement:
              'const query = "SELECT * FROM users WHERE id = ?";\nconst result = await db.query(query, [userId]);',
          },
          {
            file: 'utils.js',
            line: 23,
            endLine: 25,
            ruleId: 'style/naming',
            message: 'Variable name should use camelCase',
            severity: 'info',
            category: 'style',
            suggestion: 'Use camelCase naming convention for JavaScript variables',
            replacement: 'const userName = getValue();',
          },
        ],
      });

      const result = (service as any).parseAIResponse(response, undefined, 'code-review');

      expect(result.issues).toHaveLength(2);

      // Check first issue (critical security)
      const securityIssue = result.issues[0];
      expect(securityIssue.severity).toBe('critical');
      expect(securityIssue.category).toBe('security');
      expect(securityIssue.suggestion).toBe('Use parameterized queries to prevent SQL injection');
      expect(securityIssue.replacement).toContain('db.query(query, [userId])');

      // Check second issue (style info)
      const styleIssue = result.issues[1];
      expect(styleIssue.severity).toBe('info');
      expect(styleIssue.endLine).toBe(25);
      expect(styleIssue.suggestion).toBe(
        'Use camelCase naming convention for JavaScript variables'
      );
      expect(styleIssue.replacement).toBe('const userName = getValue();');
    });

    it('should preserve original severity levels', () => {
      const service = new AIReviewService();
      const response = JSON.stringify({
        issues: [
          {
            file: 'a.js',
            line: 1,
            message: 'Issue 1',
            severity: 'critical',
            category: 'security',
          },
          { file: 'b.js', line: 2, message: 'Issue 2', severity: 'major', category: 'logic' },
          { file: 'c.js', line: 3, message: 'Issue 3', severity: 'minor', category: 'style' },
        ],
      });

      const result = (service as any).parseAIResponse(response, undefined, 'code-review');

      expect(result.issues[0].severity).toBe('critical'); // critical preserved
      expect(result.issues[1].severity).toBe('major'); // major preserved as-is
      expect(result.issues[2].severity).toBe('minor'); // minor preserved as-is
    });

    it('should preserve original categories', () => {
      const service = new AIReviewService();
      const response = JSON.stringify({
        issues: [
          { file: 'a.js', line: 1, message: 'Bug', severity: 'error', category: 'bug' },
          { file: 'b.js', line: 2, message: 'Docs', severity: 'info', category: 'docs' },
        ],
      });

      const result = (service as any).parseAIResponse(response, undefined, 'code-review');

      expect(result.issues[0].category).toBe('bug'); // bug preserved as-is
      expect(result.issues[1].category).toBe('docs'); // docs preserved as-is
    });

    it.each(['{}', '{"text":"no findings"}', '{"issues":null}', '{"issues":"none"}', '[]', 'null'])(
      'preserves invalid code-review output for contract validation: %s',
      response => {
        const result = (new AIReviewService() as any).parseAIResponse(
          response,
          undefined,
          'code-review'
        );
        expect(result.output).toEqual(JSON.parse(response));
      }
    );

    it('accepts an explicit empty issues array as a clean code review', () => {
      const result = (new AIReviewService() as any).parseAIResponse(
        '{"issues":[]}',
        undefined,
        'code-review'
      );
      expect(result).toEqual({ issues: [] });
    });

    it('should handle invalid JSON gracefully', () => {
      const service = new AIReviewService();
      const invalidResponse = 'Not a JSON response';

      const result = (service as any).parseAIResponse(invalidResponse);

      // Should return a structured fallback instead of throwing.
      // For no-schema / plain responses we now treat this as assistant-style
      // text output rather than a synthetic AI_RESPONSE issue.
      expect(result).toHaveProperty('issues');
      expect(result.issues).toHaveLength(0);
      expect((result as any).output).toMatchObject({ text: invalidResponse });
    });
  });

  describe('Error Handling', () => {
    it('should require API key or CLI fallback for executeReview', async () => {
      // When no API key is set and CLI fallback is not available,
      // ProbeAgent.initialize() will throw an error
      MockedProbeAgent.mockImplementation(
        () =>
          ({
            initialize: jest
              .fn()
              .mockRejectedValue(
                new Error('No API key provided and neither claude nor codex command found.')
              ),
            answer: jest.fn(),
          }) as any
      );

      const service = new AIReviewService();
      const prInfo: PRInfo = {
        number: 1,
        title: 'Test',
        body: '',
        author: 'dev',
        base: 'main',
        head: 'feature',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
      };

      await expect(service.executeReview(prInfo, 'security')).rejects.toThrow(
        'No API key provided and neither claude nor codex command found.'
      );
    });

    it('should handle configuration validation', () => {
      const service = new AIReviewService({
        apiKey: 'test-key',
        provider: 'google',
        model: 'test-model',
        timeout: 5000,
      });

      expect((service as any).config.apiKey).toBe('test-key');
      expect((service as any).config.provider).toBe('google');
      expect((service as any).config.model).toBe('test-model');
      expect((service as any).config.timeout).toBe(5000);
    });
  });

  describe('Code Context Handling', () => {
    let service: AIReviewService;
    let mockPRInfo: PRInfo;

    beforeEach(() => {
      service = new AIReviewService({ provider: 'mock' });
      mockPRInfo = {
        number: 123,
        title: 'Test PR',
        body: 'Test description',
        author: 'testuser',
        base: 'main',
        head: 'feature-branch',
        files: [
          {
            filename: 'test.ts',
            additions: 10,
            deletions: 5,
            changes: 15,
            status: 'modified',
            patch: '--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-old\n+new',
          },
        ],
        totalAdditions: 10,
        totalDeletions: 5,
        fullDiff: '--- test.ts\n--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-old\n+new',
      };
    });

    it('should include diffs when includeCodeContext is true', async () => {
      (mockPRInfo as any).includeCodeContext = true;
      const context = await (service as any).formatPRContext(mockPRInfo);

      expect(context).toContain('<full_diff>');
      expect(context).toContain('--- test.ts');
      expect(context).not.toContain('Code diffs excluded');
    });

    it('should exclude diffs when includeCodeContext is false', async () => {
      (mockPRInfo as any).includeCodeContext = false;
      const context = await (service as any).formatPRContext(mockPRInfo);

      expect(context).not.toContain('<full_diff>');
      expect(context).not.toContain('--- test.ts');
      expect(context).toContain('Code diffs excluded to reduce token usage');
    });

    it('should always include diffs when isPRContext is true', async () => {
      (mockPRInfo as any).includeCodeContext = false;
      (mockPRInfo as any).isPRContext = true;
      const context = await (service as any).formatPRContext(mockPRInfo);

      // Even though includeCodeContext is false, PR context should include diffs
      expect(context).toContain('<full_diff>');
      expect(context).toContain('--- test.ts');
    });

    it('should include diffs by default when no flags are set', async () => {
      // No includeCodeContext flag set - should default to true
      const context = await (service as any).formatPRContext(mockPRInfo);

      expect(context).toContain('<full_diff>');
      expect(context).toContain('--- test.ts');
    });

    it('should handle incremental diff when available', async () => {
      (mockPRInfo as any).includeCodeContext = true;
      (mockPRInfo as any).isIncremental = true;
      (mockPRInfo as any).commitDiff =
        '--- a/test.ts\n+++ b/test.ts\n@@ -2 +2 @@\n-line2\n+line2-modified';

      const context = await (service as any).formatPRContext(mockPRInfo);

      expect(context).toContain('<commit_diff>');
      expect(context).toContain('line2-modified');
    });

    it('should always include files_summary regardless of includeCodeContext', async () => {
      (mockPRInfo as any).includeCodeContext = false;
      const context = await (service as any).formatPRContext(mockPRInfo);

      expect(context).toContain('<files_summary>');
      expect(context).toContain('<filename>test.ts</filename>');
      expect(context).toContain('<additions>10</additions>');
      expect(context).toContain('<deletions>5</deletions>');
    });

    it('should exclude diffs by default when in Slack mode', async () => {
      // Slack mode is detected by presence of slackConversation property
      (mockPRInfo as any).slackConversation = [{ user: 'U123', text: 'hello' }];
      const context = await (service as any).formatPRContext(mockPRInfo);

      // In Slack mode, diffs should be excluded by default
      expect(context).not.toContain('<full_diff>');
      expect(context).toContain('Code diffs excluded to reduce token usage');
      // Should still include file summary
      expect(context).toContain('<files_summary>');
    });

    it('should include diffs in Slack mode when explicitly requested', async () => {
      (mockPRInfo as any).slackConversation = [{ user: 'U123', text: 'hello' }];
      (mockPRInfo as any).includeCodeContext = true;
      const context = await (service as any).formatPRContext(mockPRInfo);

      // With explicit includeCodeContext: true, diffs should be included
      expect(context).toContain('<full_diff>');
      expect(context).toContain('--- test.ts');
    });

    it('should exclude diffs in Slack mode even when includeCodeContext is undefined', async () => {
      (mockPRInfo as any).slackConversation = [{ user: 'U123', text: 'hello' }];
      // Deliberately not setting includeCodeContext to test default behavior
      const context = await (service as any).formatPRContext(mockPRInfo);

      expect(context).not.toContain('<full_diff>');
      expect(context).toContain('Code diffs excluded to reduce token usage');
    });
  });

  describe('Comment Filtering for Code Review', () => {
    it('should filter out previous Visor code-review comments when schema is "code-review"', async () => {
      const prInfoWithComments: PRInfo = {
        number: 123,
        title: 'Test PR',
        body: 'Test description',
        author: 'testuser',
        base: 'main',
        head: 'feature',
        files: [
          {
            filename: 'test.ts',
            additions: 10,
            deletions: 5,
            changes: 15,
            patch: '--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-line1\n+line1-modified',
            status: 'modified',
          },
        ],
        totalAdditions: 10,
        totalDeletions: 5,
        fullDiff: '--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-line1\n+line1-modified',
        comments: [
          {
            id: 1,
            author: 'user1',
            body: 'Regular comment from a user',
            createdAt: '2024-01-01T10:00:00Z',
            updatedAt: '2024-01-01T10:00:00Z',
          },
          {
            id: 2,
            author: 'visor-bot',
            body: '<!-- visor-comment-id:pr-review-244-review -->\n## Code Review\nPrevious review results...',
            createdAt: '2024-01-01T11:00:00Z',
            updatedAt: '2024-01-01T11:00:00Z',
          },
          {
            id: 3,
            author: 'user2',
            body: 'Another user comment',
            createdAt: '2024-01-01T12:00:00Z',
            updatedAt: '2024-01-01T12:00:00Z',
          },
          {
            id: 4,
            author: 'visor-bot',
            body: '<!-- visor-comment-id:pr-review-245-review -->\n## Review Update\nUpdated review...',
            createdAt: '2024-01-01T13:00:00Z',
            updatedAt: '2024-01-01T13:00:00Z',
          },
        ],
      };

      const service = new AIReviewService();
      // Pass true to indicate code-review schema
      const context = await (service as any).formatPRContext(prInfoWithComments, true);

      // Should include regular user comments
      expect(context).toContain('Regular comment from a user');
      expect(context).toContain('Another user comment');

      // Should NOT include Visor code-review comments
      expect(context).not.toContain('Previous review results');
      expect(context).not.toContain('Updated review');
      expect(context).not.toContain('pr-review-244-review');
      expect(context).not.toContain('pr-review-245-review');
    });

    it('should include all comments when schema is not "code-review"', async () => {
      const prInfoWithComments: PRInfo = {
        number: 123,
        title: 'Test PR',
        body: 'Test description',
        author: 'testuser',
        base: 'main',
        head: 'feature',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        comments: [
          {
            id: 1,
            author: 'user1',
            body: 'Regular comment',
            createdAt: '2024-01-01T10:00:00Z',
            updatedAt: '2024-01-01T10:00:00Z',
          },
          {
            id: 2,
            author: 'visor-bot',
            body: '<!-- visor-comment-id:pr-review-244-review -->\n## Code Review\nReview results...',
            createdAt: '2024-01-01T11:00:00Z',
            updatedAt: '2024-01-01T11:00:00Z',
          },
        ],
      };

      const service = new AIReviewService();
      // Pass false to indicate non-code-review schema
      const context = await (service as any).formatPRContext(prInfoWithComments, false);

      // Should include all comments for non-code-review checks
      expect(context).toContain('Regular comment');
      expect(context).toContain('Review results');
    });

    it('should include all comments when schema parameter is not provided', async () => {
      const prInfoWithComments: PRInfo = {
        number: 123,
        title: 'Test PR',
        body: 'Test description',
        author: 'testuser',
        base: 'main',
        head: 'feature',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        comments: [
          {
            id: 1,
            author: 'user1',
            body: 'Regular comment',
            createdAt: '2024-01-01T10:00:00Z',
            updatedAt: '2024-01-01T10:00:00Z',
          },
          {
            id: 2,
            author: 'visor-bot',
            body: '<!-- visor-comment-id:pr-review-244-review -->\n## Code Review\nReview results...',
            createdAt: '2024-01-01T11:00:00Z',
            updatedAt: '2024-01-01T11:00:00Z',
          },
        ],
      };

      const service = new AIReviewService();
      // Don't pass schema parameter (undefined)
      const context = await (service as any).formatPRContext(prInfoWithComments);

      // Should include all comments when schema not specified
      expect(context).toContain('Regular comment');
      expect(context).toContain('Review results');
    });

    it('should filter out Visor review comments with new metadata format (visor:thread with group="review")', async () => {
      const prInfoWithComments: PRInfo = {
        number: 299,
        title: 'Test PR',
        body: 'Test description',
        author: 'testuser',
        base: 'main',
        head: 'feature',
        files: [
          {
            filename: 'test.ts',
            additions: 10,
            deletions: 5,
            changes: 15,
            patch: '--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-line1\n+line1-modified',
            status: 'modified',
          },
        ],
        totalAdditions: 10,
        totalDeletions: 5,
        fullDiff: '--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-line1\n+line1-modified',
        comments: [
          {
            id: 1,
            author: 'user1',
            body: 'Regular user comment',
            createdAt: '2024-01-01T10:00:00Z',
            updatedAt: '2024-01-01T10:00:00Z',
          },
          {
            id: 2,
            author: 'visor-bot',
            body: '<!-- visor-comment-id:visor-thread-review-probelabs/probe#299 -->\n<!-- visor:thread={"key":"probelabs/probe#299<CHORUS_TAG>78c2ca6</CHORUS_TAG>","runId":"bcf2dc1a-bce7-4be8-a7e1-d6e19b547a02","revision":7,"group":"review","generatedAt":"2025-11-20T18:13:06.218Z"} -->\n## Security Review\nFound 3 security issues...',
            createdAt: '2024-01-01T11:00:00Z',
            updatedAt: '2024-01-01T11:00:00Z',
          },
          {
            id: 3,
            author: 'user2',
            body: 'Another user comment',
            createdAt: '2024-01-01T12:00:00Z',
            updatedAt: '2024-01-01T12:00:00Z',
          },
          {
            id: 4,
            author: 'visor-bot',
            body: '<!-- visor-comment-id:visor-thread-overview-probelabs/probe#299 -->\n<!-- visor:thread={"key":"probelabs/probe#299<CHORUS_TAG>78c2ca6</CHORUS_TAG>","runId":"bcf2dc1a-bce7-4be8-a7e1-d6e19b547a02","revision":2,"group":"overview","generatedAt":"2025-11-20T18:10:00.000Z"} -->\n## Overview\nGeneral PR summary...',
            createdAt: '2024-01-01T13:00:00Z',
            updatedAt: '2024-01-01T13:00:00Z',
          },
        ],
      };

      const service = new AIReviewService();
      // Pass true to indicate code-review schema
      const context = await (service as any).formatPRContext(prInfoWithComments, true);

      // Should include regular user comments
      expect(context).toContain('Regular user comment');
      expect(context).toContain('Another user comment');

      // Should NOT include Visor review comments with group="review"
      expect(context).not.toContain('Security Review');
      expect(context).not.toContain('Found 3 security issues');

      // Should include Visor comments with group="overview" (not "review")
      expect(context).toContain('Overview');
      expect(context).toContain('General PR summary');
    });

    it('should filter out both old and new format Visor review comments', async () => {
      const prInfoWithComments: PRInfo = {
        number: 123,
        title: 'Test PR',
        body: 'Test description',
        author: 'testuser',
        base: 'main',
        head: 'feature',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        comments: [
          {
            id: 1,
            author: 'user1',
            body: 'Regular comment',
            createdAt: '2024-01-01T10:00:00Z',
            updatedAt: '2024-01-01T10:00:00Z',
          },
          {
            id: 2,
            author: 'visor-bot',
            body: '<!-- visor-comment-id:pr-review-244-review -->\n## Old Format Review\nOld style review...',
            createdAt: '2024-01-01T11:00:00Z',
            updatedAt: '2024-01-01T11:00:00Z',
          },
          {
            id: 3,
            author: 'visor-bot',
            body: '<!-- visor:thread={"key":"owner/repo#123","runId":"abc123","group":"review"} -->\n## New Format Review\nNew style review...',
            createdAt: '2024-01-01T12:00:00Z',
            updatedAt: '2024-01-01T12:00:00Z',
          },
        ],
      };

      const service = new AIReviewService();
      const context = await (service as any).formatPRContext(prInfoWithComments, true);

      // Should include regular user comments
      expect(context).toContain('Regular comment');

      // Should NOT include old format review comments
      expect(context).not.toContain('Old Format Review');
      expect(context).not.toContain('Old style review');

      // Should NOT include new format review comments
      expect(context).not.toContain('New Format Review');
      expect(context).not.toContain('New style review');
    });

    it('should handle malformed visor:thread JSON gracefully', async () => {
      const prInfoWithComments: PRInfo = {
        number: 123,
        title: 'Test PR',
        body: 'Test description',
        author: 'testuser',
        base: 'main',
        head: 'feature',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        comments: [
          {
            id: 1,
            author: 'user1',
            body: 'Regular comment',
            createdAt: '2024-01-01T10:00:00Z',
            updatedAt: '2024-01-01T10:00:00Z',
          },
          {
            id: 2,
            author: 'visor-bot',
            body: '<!-- visor:thread={invalid json here} -->\n## Malformed Metadata\nShould still be included since JSON parse fails',
            createdAt: '2024-01-01T11:00:00Z',
            updatedAt: '2024-01-01T11:00:00Z',
          },
        ],
      };

      const service = new AIReviewService();
      const context = await (service as any).formatPRContext(prInfoWithComments, true);

      // Should include regular user comments
      expect(context).toContain('Regular comment');

      // Should include malformed visor comment (safe fallback)
      expect(context).toContain('Malformed Metadata');
      expect(context).toContain('Should still be included since JSON parse fails');
    });
  });
});
