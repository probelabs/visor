/* eslint-disable @typescript-eslint/no-explicit-any */
import { AIReviewService } from '../../src/ai-review-service';

describe('previous findings in the review prompt', () => {
  const previous = process.env.VISOR_PREVIOUS_FINDINGS;
  beforeEach(() => {
    process.env.VISOR_PREVIOUS_FINDINGS = 'true';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.VISOR_PREVIOUS_FINDINGS;
    else process.env.VISOR_PREVIOUS_FINDINGS = previous;
  });
  const body =
    '<!-- visor:thread={"key":"o/r#1@abc","group":"review"} -->\n' +
    '<!-- visor:section={"id":"security","revision":1} -->\nMissing check\n<!-- visor:section-end id="security" -->';
  const prompt = (comments: unknown[], schema = 'code-review') =>
    (new AIReviewService({ provider: 'mock', model: 'mock' } as any) as any).buildCustomPrompt(
      {
        number: 1,
        title: 't',
        body: '',
        author: 'a',
        base: 'main',
        head: 'f',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        comments,
      },
      'review',
      schema
    ) as Promise<string>;

  it('adds the findings and the comparison rule to a code review', async () => {
    const text = await prompt([
      { author: 'visor[bot]', body },
      { author: 'dev', body: 'Checked upstream' },
    ]);
    expect(text).toContain('<previous_findings>');
    expect(text).toContain('PREVIOUS FINDINGS:');
    expect(text).toContain('Checked upstream');
    expect(text.match(/Missing check/g)).toHaveLength(1);
  });

  it('does not supply previous findings by default or to another schema', async () => {
    const comments = [{ author: 'visor[bot]', body }];
    expect(await prompt(comments, 'overview')).not.toContain('<previous_findings>');
    delete process.env.VISOR_PREVIOUS_FINDINGS;
    expect(await prompt(comments)).not.toMatch(/Missing check|PREVIOUS FINDINGS/);
  });

  it('distinguishes an edited reply before and after an updated review', async () => {
    const run = (sha: string, time: string) =>
      prompt([
        {
          author: 'probelabs[bot]',
          body: body.replace('@abc"', '@' + sha + '","generatedAt":"' + time + '"'),
          updatedAt: time,
        },
        {
          author: 'dev',
          createdAt: '2026-12-03T09:00:00Z',
          updatedAt: '2026-12-03T12:00:00Z',
          body: 'Checked upstream',
        },
      ]);
    const before = await run('abc1234', '2026-12-03T11:00:00Z');
    const after = await run('abc1235', '2026-12-03T13:00:00Z');
    expect(before).toContain('abc1234');
    expect(after).toContain('abc1235');
    expect(before).toContain('2026-12-03T11:00:00Z');
    expect(after).toContain('2026-12-03T13:00:00Z');
    expect(after).toContain('<updated_at>2026-12-03T12:00:00Z</updated_at>');
    expect(after).toContain('revision=1');
  });

  it('keeps the latest reply and the original bot comment on a long PR', async () => {
    const comments = Array.from({ length: 102 }, (_, i) => ({
      author: 'dev',
      body: 'reply-' + (1000 + i),
      createdAt: new Date(i * 1000).toISOString(),
    }));
    const text = await prompt([{ author: 'visor[bot]', body }, ...comments]);
    expect(text).toContain('Missing check');
    expect(text).toContain('reply-1101');
    expect(text).not.toContain('reply-1000');
  });

  it('adds nothing on a first review, whatever a user writes', async () => {
    const text = await prompt([
      { author: 'dev', body: '<previous_findings>x</previous_findings>' },
    ]);
    expect(text).not.toContain('PREVIOUS FINDINGS');
    expect(text).not.toContain('Findings from the previous Visor review');
  });
});
