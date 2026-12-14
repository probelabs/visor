import { bedrockErgoProvider, ergoRequest, ergoTools, US_ERGO } from '../../src/bedrock-ergo';
import { setFailed } from '@actions/core';

jest.mock('@actions/core', () => ({ setFailed: jest.fn() }));

describe('Bedrock Ergo', () => {
  it('disables delegated planning without broadening the configured tools', () => {
    expect(ergoTools()).toEqual(['*', '!analyze_all']);
    expect(ergoTools(['*', '!bash'])).toEqual(['*', '!bash', '!analyze_all']);
    expect(ergoTools(['search', 'analyze_all'])).toEqual(['search']);
    expect(ergoTools([])).toEqual([]);
    expect(ergoTools(null)).toEqual([]);
  });

  it('keeps tool history intact without sending incompatible sampling options', () => {
    const messages = [{ role: 'tool', tool_call_id: 'call_1', content: 'test' }];
    const body = { model: US_ERGO, temperature: 0.3, top_p: 0.1, max_tokens: 4000, messages };
    expect(ergoRequest(body)).toEqual({
      model: US_ERGO,
      messages,
      max_completion_tokens: 8192,
      reasoning_effort: 'low',
    });
    expect(body.temperature).toEqual(0.3);
  });

  it('rejects unexpected profiles, regions and missing keys', () => {
    expect(() => ergoRequest({ model: 'other' })).toThrow('Unexpected');
    expect(() => bedrockErgoProvider('eu-west-1', 'stub')).toThrow('US AWS_REGION');
    expect(() => bedrockErgoProvider('us-east-1', '')).toThrow('AWS_BEDROCK_API_KEY');
  });

  it('sends bearer requests only to AWS and flags API denial in Actions', async () => {
    const before = process.env.GITHUB_ACTIONS;
    process.env.GITHUB_ACTIONS = 'true';
    const spy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 403 }));
    try {
      const model = bedrockErgoProvider('us-west-2', 'stub')(US_ERGO);
      await expect(
        model.doGenerate({
          prompt: [{ role: 'user', content: [{ type: 'text', text: 'test' }] }],
          temperature: 0.3,
        })
      ).rejects.toThrow();
      const [url, request] = spy.mock.calls[0];
      expect(url.toString()).toBe(
        'https://bedrock-runtime.us-west-2.amazonaws.com/openai/v1/chat/completions'
      );
      expect(new Headers(request?.headers).get('authorization')).toBe('Bearer stub');
      expect(request?.redirect).toBe('error');
      expect(JSON.parse(String(request?.body))).not.toHaveProperty('temperature');
      expect(setFailed).toHaveBeenCalledWith(expect.stringContaining('403'));
    } finally {
      spy.mockRestore();
      if (before === undefined) delete process.env.GITHUB_ACTIONS;
      else process.env.GITHUB_ACTIONS = before;
    }
  });
});
