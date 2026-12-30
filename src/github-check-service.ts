/**
 * GitHub Check Service for creating and managing check runs based on failure conditions
 */

import { onInterrupt, offInterrupt } from './utils/signal-cleanup';
import { Octokit } from '@octokit/rest';
import { FailureConditionResult } from './types/config';
import { ReviewIssue } from './reviewer';
import { generateFooter } from './footer';

export interface CheckRunOptions {
  owner: string;
  repo: string;
  head_sha: string;
  name: string;
  details_url?: string;
  external_id?: string;
  engine_mode?: 'legacy' | 'state-machine'; // M4: Track which engine mode was used
}

export interface CheckRunAnnotation {
  path: string;
  start_line: number;
  end_line: number;
  annotation_level: 'notice' | 'warning' | 'failure';
  message: string;
  title?: string;
  raw_details?: string;
}

export interface CheckRunSummary {
  title: string;
  summary: string;
  text?: string;
}

export type CheckRunStatus = 'queued' | 'in_progress' | 'completed';
export type CheckRunConclusion =
  | 'success'
  | 'failure'
  | 'neutral'
  | 'cancelled'
  | 'timed_out'
  | 'action_required';

/**
 * Service for managing GitHub Check Runs based on Visor failure conditions
 */
export class GitHubCheckService {
  private octokit: Octokit;
  private maxAnnotations = 50; // GitHub API limit

  constructor(octokit: Octokit) {
    this.octokit = octokit;
  }

  /**
   * Create a new check run in queued status
   * M4: Includes engine_mode metadata in summary
   */
  async createCheckRun(
    options: CheckRunOptions,
    summary?: CheckRunSummary
  ): Promise<{ id: number; url: string }> {
    try {
      // M4: Add engine mode metadata to summary if provided
      const enhancedSummary =
        summary && options.engine_mode
          ? {
              ...summary,
              summary: `${summary.summary}\n\n_Engine: ${options.engine_mode}_`,
            }
          : summary;

      const response = await this.octokit.rest.checks.create({
        owner: options.owner,
        repo: options.repo,
        name: options.name,
        head_sha: options.head_sha,
        status: 'queued',
        details_url: options.details_url,
        external_id: options.external_id,
        output: enhancedSummary
          ? {
              title: enhancedSummary.title,
              summary: enhancedSummary.summary,
              text: enhancedSummary.text,
            }
          : undefined,
      });

      if (process.env.GITHUB_ACTIONS === 'true' && process.env['INPUT_REVIEW-PROFILE']) {
        // Only checks created by this exact invocation. Never list or cancel
        // checks by name, since another review may share both the SHA and name.
        const check_run_id = response.data.id;
        onInterrupt('check:' + check_run_id, () =>
          this.octokit.rest.checks.update({
            owner: options.owner,
            repo: options.repo,
            check_run_id,
            status: 'completed',
            conclusion: 'cancelled',
            completed_at: new Date().toISOString(),
            output: { title: options.name, summary: 'Review interrupted before completion.' },
          })
        );
      }
      return {
        id: response.data.id,
        url: response.data.html_url || '',
      };
    } catch (error) {
      throw new Error(
        `Failed to create check run: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Update check run to in_progress status
   */
  async updateCheckRunInProgress(
    owner: string,
    repo: string,
    check_run_id: number,
    summary?: CheckRunSummary
  ): Promise<void> {
    try {
      await this.octokit.rest.checks.update({
        owner,
        repo,
        check_run_id,
        status: 'in_progress',
        output: summary
          ? {
              title: summary.title,
              summary: summary.summary,
              text: summary.text,
            }
          : undefined,
      });
    } catch (error) {
      throw new Error(
        `Failed to update check run to in_progress: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Complete a check run with results based on failure conditions
   */
  async completeCheckRun(
    owner: string,
    repo: string,
    check_run_id: number,
    checkName: string,
    failureResults: FailureConditionResult[],
    reviewIssues: ReviewIssue[] = [],
    executionError?: string,
    filesChangedInCommit?: string[],
    prNumber?: number,
    currentCommitSha?: string
  ): Promise<void> {
    try {
      // Clear old annotations from ALL previous check runs (including older runs on the same commit)
      // This prevents annotation accumulation when a check runs multiple times
      if (prNumber && currentCommitSha) {
        await this.clearOldAnnotations(
          owner,
          repo,
          prNumber,
          checkName,
          currentCommitSha,
          check_run_id
        );
      }

      const { conclusion, summary } = this.determineCheckRunConclusion(
        checkName,
        failureResults,
        reviewIssues,
        executionError
      );

      // Filter out system-level issues (fail_if conditions, internal errors)
      // These should not appear as annotations but affect the check conclusion
      let filteredIssues = reviewIssues.filter(
        issue => !(issue.file === 'system' && issue.line === 0)
      );

      // Filter annotations to only include files changed in this commit
      // This prevents old annotations from previous commits showing up in the Files tab
      if (filesChangedInCommit && filesChangedInCommit.length > 0) {
        filteredIssues = filteredIssues.filter(issue =>
          filesChangedInCommit.some(changedFile => issue.file === changedFile)
        );
      }

      const annotations = this.convertIssuesToAnnotations(filteredIssues);
      offInterrupt('check:' + check_run_id);

      await this.octokit.rest.checks.update({
        owner,
        repo,
        check_run_id,
        status: 'completed',
        conclusion,
        completed_at: new Date().toISOString(),
        output: {
          title: summary.title,
          summary: summary.summary,
          text: summary.text,
          annotations: annotations.slice(0, this.maxAnnotations), // GitHub limit
        },
      });
    } catch (error) {
      throw new Error(
        `Failed to complete check run: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Determine check run conclusion based on failure conditions and issues
   */
  private determineCheckRunConclusion(
    checkName: string,
    failureResults: FailureConditionResult[],
    reviewIssues: ReviewIssue[],
    executionError?: string
  ): { conclusion: CheckRunConclusion; summary: CheckRunSummary } {
    // The engine can surface a provider error as a synthetic issue instead of
    // a thrown exception. Neither path is a completed code review.
    const cutoff = 'Incomplete response: output limit reached';
    if (
      executionError?.includes(cutoff) ||
      reviewIssues.some(
        issue => issue.file === 'system' && issue.line === 0 && issue.message?.includes(cutoff)
      )
    ) {
      return {
        conclusion: 'failure',
        summary: {
          title: 'Review incomplete',
          summary:
            'The model reached its output limit. No complete, validated review was available.',
          text: 'Please rerun the review. This result cannot establish whether the change has issues.',
        },
      };
    }
    // Handle execution errors first
    if (executionError) {
      return {
        conclusion: 'failure',
        summary: {
          title: '❌ Check Execution Failed',
          summary: `The ${checkName} check failed to execute properly.`,
          text: `**Error:** ${executionError}\n\nPlease check your configuration and try again.`,
        },
      };
    }

    // Check if any fail_if conditions were met
    const failedConditions = failureResults.filter(result => result.failed);

    // Count issues by severity (for informational display only)
    const criticalIssues = reviewIssues.filter(issue => issue.severity === 'critical').length;
    const errorIssues = reviewIssues.filter(issue => issue.severity === 'error').length;
    const warningIssues = reviewIssues.filter(issue => issue.severity === 'warning').length;
    const totalIssues = reviewIssues.length;

    // Determine conclusion ONLY based on fail_if evaluation results
    // The presence of issues (critical, error, warning) does NOT affect the conclusion
    // Only the fail_if condition determines pass/fail status
    let conclusion: CheckRunConclusion;
    let title: string;
    let summaryText: string;
    let details: string;

    if (failedConditions.length > 0) {
      // Check fails if fail_if condition is met
      conclusion = 'failure';
      title = '🚨 Check Failed';
      summaryText = `${checkName} check failed because fail_if condition was met.`;

      details = this.formatCheckDetails(failureResults, reviewIssues, {
        failedConditions: failedConditions.length,
        warningConditions: 0,
        criticalIssues,
        errorIssues,
        warningIssues,
        totalIssues,
      });
    } else {
      // No fail_if conditions met - check passes regardless of issues found
      conclusion = 'success';

      // Adjust the title and summary based on issues found, but conclusion remains success
      if (criticalIssues > 0 || errorIssues > 0) {
        title = '✅ Check Passed (Issues Found)';
        summaryText = `${checkName} check passed. Found ${criticalIssues} critical and ${errorIssues} error issues, but fail_if condition was not met.`;
      } else if (warningIssues > 0) {
        title = '✅ Check Passed (Warnings Found)';
        summaryText = `${checkName} check passed. Found ${warningIssues} warning${warningIssues === 1 ? '' : 's'}, but fail_if condition was not met.`;
      } else {
        title = '✅ Check Passed';
        summaryText = `${checkName} check completed successfully with no issues found.`;
      }

      details = this.formatCheckDetails(failureResults, reviewIssues, {
        failedConditions: 0,
        warningConditions: 0,
        criticalIssues,
        errorIssues,
        warningIssues,
        totalIssues,
      });
    }

    return {
      conclusion,
      summary: {
        title,
        summary: summaryText,
        text: details,
      },
    };
  }

  /**
   * Format detailed check results for the check run summary
   */
  private formatCheckDetails(
    failureResults: FailureConditionResult[],
    reviewIssues: ReviewIssue[],
    counts: {
      failedConditions: number;
      warningConditions: number;
      criticalIssues: number;
      errorIssues: number;
      warningIssues: number;
      totalIssues: number;
    }
  ): string {
    const sections: string[] = [];

    // Summary section
    sections.push('## 📊 Summary');
    sections.push(`- **Total Issues:** ${counts.totalIssues}`);
    if (counts.criticalIssues > 0) {
      sections.push(`- **Critical Issues:** ${counts.criticalIssues}`);
    }
    if (counts.errorIssues > 0) {
      sections.push(`- **Error Issues:** ${counts.errorIssues}`);
    }
    if (counts.warningIssues > 0) {
      sections.push(`- **Warning Issues:** ${counts.warningIssues}`);
    }
    sections.push('');

    // Failure conditions section
    if (failureResults.length > 0) {
      sections.push('## 🔍 Failure Condition Results');

      const failedConditions = failureResults.filter(result => result.failed);
      const passedConditions = failureResults.filter(result => !result.failed);

      if (failedConditions.length > 0) {
        sections.push('### Failed Conditions');
        failedConditions.forEach(condition => {
          sections.push(
            `- **${condition.conditionName}**: ${condition.message || condition.expression}`
          );
          if (condition.severity) {
            const icon = this.getSeverityEmoji(condition.severity);
            sections.push(`  - Severity: ${icon} ${condition.severity}`);
          }
        });
        sections.push('');
      }

      if (passedConditions.length > 0) {
        sections.push('### Passed Conditions');
        passedConditions.forEach(condition => {
          sections.push(
            `- **${condition.conditionName}**: ${condition.message || 'Condition passed'}`
          );
        });
        sections.push('');
      }
    }

    // Issues by category section
    if (reviewIssues.length > 0) {
      const issuesByCategory = this.groupIssuesByCategory(reviewIssues);
      sections.push('## Issues by Category');

      Object.entries(issuesByCategory).forEach(([category, issues]) => {
        if (issues.length > 0) {
          sections.push(
            `### ${category.charAt(0).toUpperCase() + category.slice(1)} (${issues.length})`
          );

          // Show only first 5 issues per category to keep the summary concise
          const displayIssues = issues.slice(0, 5);
          displayIssues.forEach(issue => {
            const severityIcon = this.getSeverityEmoji(issue.severity);
            sections.push(`- ${severityIcon} **${issue.file}:${issue.line}** - ${issue.message}`);
          });

          if (issues.length > 5) {
            sections.push(`- *...and ${issues.length - 5} more ${category} issues*`);
          }
          sections.push('');
        }
      });
    }

    // Footer
    sections.push('');
    sections.push(generateFooter());

    return sections.join('\n');
  }

  /**
   * Convert review issues to GitHub check run annotations
   */
  private convertIssuesToAnnotations(reviewIssues: ReviewIssue[]): CheckRunAnnotation[] {
    return reviewIssues
      .slice(0, this.maxAnnotations) // Respect GitHub's annotation limit
      .map(issue => ({
        path: issue.file,
        start_line: issue.line,
        end_line: issue.endLine || issue.line,
        annotation_level: this.mapSeverityToAnnotationLevel(issue.severity),
        message: issue.message,
        title: `${issue.category} Issue`,
        raw_details: issue.suggestion || undefined,
      }));
  }

  /**
   * Map Visor issue severity to GitHub annotation level
   */
  private mapSeverityToAnnotationLevel(severity: string): 'notice' | 'warning' | 'failure' {
    switch (severity) {
      case 'critical':
      case 'error':
        return 'failure';
      case 'warning':
        return 'warning';
      case 'info':
      default:
        return 'notice';
    }
  }

  /**
   * Group issues by category
   */
  private groupIssuesByCategory(issues: ReviewIssue[]): Record<string, ReviewIssue[]> {
    const grouped: Record<string, ReviewIssue[]> = {};

    issues.forEach(issue => {
      const category = issue.category || 'general';
      if (!grouped[category]) {
        grouped[category] = [];
      }
      grouped[category].push(issue);
    });

    return grouped;
  }

  /**
   * Get emoji for issue severity (allowed; step/category emojis are removed)
   */
  private getSeverityEmoji(severity: string): string {
    const iconMap: Record<string, string> = {
      critical: '🚨',
      error: '❌',
      warning: '⚠️',
      info: 'ℹ️',
    };
    return iconMap[String(severity || '').toLowerCase()] || '';
  }

  /**
   * Create multiple check runs for different checks with failure condition support
   */
  async createMultipleCheckRuns(
    options: CheckRunOptions,
    checkResults: Array<{
      checkName: string;
      failureResults: FailureConditionResult[];
      reviewIssues: ReviewIssue[];
      executionError?: string;
    }>
  ): Promise<Array<{ checkName: string; id: number; url: string }>> {
    const results: Array<{ checkName: string; id: number; url: string }> = [];

    for (const checkResult of checkResults) {
      try {
        // Create check run
        const checkRun = await this.createCheckRun({
          ...options,
          name: `Visor: ${checkResult.checkName}`,
          external_id: `visor-${checkResult.checkName}-${options.head_sha.substring(0, 7)}`,
        });

        // Update to in progress
        await this.updateCheckRunInProgress(options.owner, options.repo, checkRun.id, {
          title: `Running ${checkResult.checkName} check...`,
          summary: `Analyzing code with ${checkResult.checkName} check using AI.`,
        });

        // Complete with results
        await this.completeCheckRun(
          options.owner,
          options.repo,
          checkRun.id,
          checkResult.checkName,
          checkResult.failureResults,
          checkResult.reviewIssues,
          checkResult.executionError
        );

        results.push({
          checkName: checkResult.checkName,
          id: checkRun.id,
          url: checkRun.url,
        });
      } catch (error) {
        console.error(`Failed to create check run for ${checkResult.checkName}:`, error);
        // Continue with other checks even if one fails
      }
    }

    return results;
  }

  /**
   * Get check runs for a specific commit
   */
  async getCheckRuns(
    owner: string,
    repo: string,
    ref: string
  ): Promise<Array<{ id: number; name: string; status: string; conclusion: string | null }>> {
    try {
      const response = await this.octokit.rest.checks.listForRef({
        owner,
        repo,
        ref,
        filter: 'all',
      });

      return response.data.check_runs
        .filter(check => check.name.startsWith('Visor:'))
        .map(check => ({
          id: check.id,
          name: check.name,
          status: check.status,
          conclusion: check.conclusion,
        }));
    } catch (error) {
      throw new Error(
        `Failed to get check runs: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Get check runs for a specific commit SHA
   * Returns all check runs with the given name on this commit
   */
  async getCheckRunsForCommit(
    owner: string,
    repo: string,
    commitSha: string,
    checkName: string
  ): Promise<Array<{ id: number; head_sha: string }>> {
    try {
      const checksResponse = await this.octokit.rest.checks.listForRef({
        owner,
        repo,
        ref: commitSha,
        check_name: `Visor: ${checkName}`,
      });

      return checksResponse.data.check_runs.map(check => ({
        id: check.id,
        head_sha: commitSha,
      }));
    } catch (error) {
      throw new Error(
        `Failed to get check runs for commit ${commitSha}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Clear annotations from old check runs on the current commit
   * This prevents annotation accumulation when a check runs multiple times on the same commit
   * (e.g., force push, re-running checks)
   */
  async clearOldAnnotations(
    owner: string,
    repo: string,
    prNumber: number, // Not used, kept for backward compatibility
    checkName: string,
    currentCommitSha: string,
    currentCheckRunId: number
  ): Promise<void> {
    try {
      // Get all check runs for this check name on the current commit
      const allCheckRuns = await this.getCheckRunsForCommit(
        owner,
        repo,
        currentCommitSha,
        checkName
      );

      // Filter out the CURRENT check run (by ID)
      // This handles the case where Visor runs multiple times on the same commit
      const oldRuns = allCheckRuns.filter(run => run.id !== currentCheckRunId);

      if (oldRuns.length === 0) {
        console.debug(`No old check runs to clear for ${checkName} on commit ${currentCommitSha}`);
        return;
      }

      console.debug(
        `Clearing ${oldRuns.length} old check run(s) for ${checkName} on commit ${currentCommitSha.substring(0, 7)} (keeping current run ${currentCheckRunId})`
      );

      // Update each old check run to have empty annotations
      for (const run of oldRuns) {
        try {
          await this.octokit.rest.checks.update({
            owner,
            repo,
            check_run_id: run.id,
            output: {
              title: 'Outdated',
              summary: 'This check has been superseded by a newer run.',
              annotations: [], // Clear annotations
            },
          });
          console.debug(`✓ Cleared annotations from check run ${run.id}`);
        } catch (error) {
          console.debug(`Could not clear annotations for check run ${run.id}:`, error);
        }
      }
    } catch (error) {
      // Don't fail the whole check if we can't clear old annotations
      console.warn('Failed to clear old annotations:', error);
    }
  }
}
