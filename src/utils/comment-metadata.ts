/**
 * Utility functions for parsing and handling Visor comment metadata
 */

/**
 * Parse visor:thread metadata from a comment body
 * Reuses the same regex pattern from github-frontend.ts for consistency
 */
export function parseVisorThreadMetadata(
  commentBody: string
): { group?: string; [key: string]: any } | null {
  const headerRe = /<!--\s*visor:thread=(\{[\s\S]*?\})\s*-->/m;
  const match = headerRe.exec(commentBody);

  if (!match) {
    return null;
  }

  try {
    const metadata = JSON.parse(match[1]);
    return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : null;
  } catch {
    // If parsing fails, return null (graceful handling)
    return null;
  }
}

/**
 * Check if a comment should be filtered out when building AI context for code reviews.
 * This filters Visor's own review comments to avoid bias, while keeping user comments
 * and non-review Visor comments (like overview).
 *
 * @param commentBody - The body text of the comment
 * @returns true if the comment should be filtered out (excluded from AI context)
 */
export function shouldFilterVisorReviewComment(commentBody: string | undefined): boolean {
  if (!commentBody) {
    return false;
  }

  // Old format: check for visor-comment-id:pr-review- pattern
  if (commentBody.includes('visor-comment-id:pr-review-')) {
    return true;
  }

  // New format: check for visor:thread metadata with group="review"
  const metadata = parseVisorThreadMetadata(commentBody);
  if (metadata && metadata.group === 'review') {
    return true;
  }

  return false;
}

const MAX_PREVIOUS_FINDINGS_CHARS = 20000;

/**
 * Get the current findings from Visor's most recent review comment.
 * Only bot comments count, so a user cannot supply text posing as earlier findings.
 */
export function extractPreviousFindings(
  comments: ReadonlyArray<{
    author?: string;
    body?: string;
    createdAt?: string;
    updatedAt?: string;
  }>
): string | undefined {
  const time = (c: { createdAt?: string; updatedAt?: string }) =>
    Date.parse(c.updatedAt || c.createdAt || '') || 0;
  const latest = comments
    .filter(c => c.author?.endsWith('[bot]') && shouldFilterVisorReviewComment(c.body))
    .sort((a, b) => time(b) - time(a))[0];
  if (!latest?.body) return undefined;

  // A comment can keep superseded blocks. Use the newest revision of each section.
  const thread = parseVisorThreadMetadata(latest.body);
  const sections = new Map<
    string,
    { revision: number; content: string; head: string; generated: string }
  >();
  const sectionRe =
    /<!--\s*visor:section=(\{[\s\S]*?\})\s*-->([\s\S]*?)<!--\s*visor:section-end\s+id="[^"]*"\s*-->/g;
  for (const [, header, content] of latest.body.matchAll(sectionRe)) {
    try {
      const { id, revision = 0, headSha, generatedAt } = JSON.parse(header);
      if (typeof id !== 'string' || !Number.isSafeInteger(revision)) continue;
      const known = sections.get(id);
      if (!known || revision >= known.revision) {
        sections.set(id, {
          revision,
          content: content.trim(),
          head: typeof headSha === 'string' ? headSha : 'unknown',
          generated: typeof generatedAt === 'string' ? generatedAt : 'unknown',
        });
      }
    } catch {
      // Skip a section whose header cannot be read.
    }
  }
  const text = [...sections]
    .filter(([, s]) => s.content)
    .map(
      ([id, s]) =>
        `revision=${s.revision} head=${s.head} generated=${s.generated}\n[${id}]\n${s.content}`
    )
    .join('\n\n');
  if (!text) return undefined;
  // The thread may have moved to another commit since an individual section was written.
  const context =
    JSON.stringify({
      thread: thread?.key,
      revision: thread?.revision,
      generatedAt: thread?.generatedAt,
      createdAt: latest.createdAt,
      updatedAt: latest.updatedAt,
    }) +
    '\n' +
    text;
  const marker = '\n[truncated]';
  return context.length <= MAX_PREVIOUS_FINDINGS_CHARS
    ? context
    : context.slice(0, MAX_PREVIOUS_FINDINGS_CHARS - marker.length) + marker;
}
