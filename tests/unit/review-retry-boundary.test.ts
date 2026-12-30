/* eslint-disable @typescript-eslint/no-explicit-any */
import { AICheckProvider } from '../../src/providers/ai-check-provider';
import { AIReviewService } from '../../src/ai-review-service';
const ai: any = new AIReviewService({ provider: 'mock', model: 'mock' } as any);

it('preserves malformed output for contract validation when inner recovery is unavailable', async () => {
  const schema = JSON.stringify(require('../../output/code-review/schema.json'));
  const cut = '{"issues":[{"file":"a.go","severity":"error","message":"incorrect total"';
  const replies = [cut, '{"issues":[]}'];
  const stub = jest
    .spyOn(AIReviewService.prototype as any, 'callProbeAgent')
    .mockImplementation(async () => {
      const res = await ai.validateReviewOutput(
        { fallbackManager: {}, clone() {} },
        'review',
        replies.shift(),
        'code-review',
        schema
      );
      return { response: res, effectiveSchema: 'code-review', sessionId: 'unit-test' };
    });
  try {
    const out: any = await new AICheckProvider().execute(
      {
        number: 1,
        title: 'a',
        files: [],
        body: '',
        author: 'a',
        head: 'feature',
        base: 'main',
        totalAdditions: 0,
        totalDeletions: 0,
      } as any,
      {
        type: 'ai',
        prompt: 'review',
        schema: 'code-review',
        ai: { provider: 'mock', model: 'mock' },
        checkName: 'quality',
      } as any
    );
    expect(stub).toHaveBeenCalledTimes(1);
    expect(out.output).toEqual(expect.objectContaining({ text: cut }));
    expect(replies).toEqual(['{"issues":[]}']);
  } finally {
    stub.mockRestore();
  }
});
