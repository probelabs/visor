import {
  formatUserFacingExecutionError,
  formatUserFacingExecutionMessage,
  summarizeUserFacingIssues,
} from '../../src/utils/user-facing-error';

describe('user-facing execution errors', () => {
  it('maps no-output model failures to a friendly provider message', () => {
    expect(
      formatUserFacingExecutionError(
        new Error('Error: Failed to get response from AI model. No output generated.')
      )
    ).toBe('The AI request returned no usable response. Please retry.');
  });

  it.each([
    ['Failed to get response from AI model. Failed to process successful response', 'interrupted'],
    ['Failed to get response from AI model. This operation was aborted', 'aborted'],
    ['Failed to get response from AI model. No output generated.', 'no usable response'],
    [
      'The AI provider failed before generating any response. This is usually caused by a provider-side limit, rate limit, or outage. Please retry.',
      'no usable response',
    ],
    [
      {
        statusCode: 412,
        responseBody:
          '{"message":"Account example is suspended, possibly due to reaching the monthly spending limit"}',
      },
      'account is suspended',
    ],
    [
      {
        message: 'Failed to get response from AI model.',
        cause: { code: 'UND_ERR_SOCKET', message: 'other side closed' },
      },
      'interrupted',
    ],
    ['The request was not rate limited', 'not rate limited'],
    [
      { message: 'Failed to get response from AI model.', cause: { code: 'ECONNRESET' } },
      'interrupted',
    ],
    ['LLM call failed: error reading streaming response: context deadline exceeded', 'timed out'],
    ['Request timed out', 'timed out'],
    ['Check rate limits in the dashboard', 'Check rate limits'],
  ])(
    'keeps the failure category through review, check and frontend formatting (%#)',
    (input, expected) => {
      const first = formatUserFacingExecutionError(input);
      expect(first).toContain(expected);
      expect(first).not.toContain('rate limit was reached');
      const second = formatUserFacingExecutionError(new Error(first));
      expect(second).toBe(first);
      expect(formatUserFacingExecutionMessage('AI analysis failed: ' + second)).toBe(first);
    }
  );

  it.each([
    { message: 'No output generated', cause: { statusCode: 429 } },
    { status: '429', message: 'Failed to get response from AI model.' },
    { error: { code: 'rate_limit_exceeded' } },
    { message: 'HTTP 429' },
    { message: 'Too Many Requests' },
    { message: 'API rate limit exceeded' },
    { responseBody: '{"error":{"type":"rate_limit_error"}}' },
  ])('preserves explicit provider throttling (%#)', input => {
    const first = formatUserFacingExecutionError(input);
    expect(first).toContain('AI provider rate limit was reached');
    expect(formatUserFacingExecutionMessage(first)).toBe(first);
  });

  it('distinguishes GitHub download limits from model throttling', () => {
    const first = formatUserFacingExecutionError(
      '403 rate limit exceeded url=https://api.github.com/repos/probelabs/probe/releases'
    );
    expect(first).toContain('GitHub API rate limit');
    expect(formatUserFacingExecutionMessage(first)).toBe(first);
  });

  it('maps budget failures to a friendly budget message', () => {
    expect(
      formatUserFacingExecutionError({
        message: 'Forbidden',
        responseBody: '{"message":"Budget limit exceeded for streaming"}',
        statusCode: 403,
      })
    ).toBe(
      'The AI provider budget limit was exceeded before a response could be generated. Please retry later or switch model/provider.'
    );
  });

  it('strips internal wrapper prefixes from surfaced messages', () => {
    expect(
      formatUserFacingExecutionMessage(
        'AI analysis failed: ProbeAgent execution failed: Error: Request timed out'
      )
    ).toBe('The AI request timed out before a response could be generated. Please retry.');
  });

  it('maps high-demand provider failures to a friendly retry message', () => {
    expect(
      formatUserFacingExecutionError(
        new Error(
          'Failed after 3 attempts. Last error: This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.'
        )
      )
    ).toBe(
      'The AI provider is currently experiencing high demand and did not generate a response. Please retry shortly.'
    );
  });

  it('maps empty assistant text guarantee failures to a user-facing response failure', () => {
    expect(
      summarizeUserFacingIssues([
        {
          ruleId: 'contract/guarantee_failed',
          message: "Guarantee failed: (output?.text ?? '').length > 0",
          severity: 'error',
        },
      ])
    ).toBe(
      'The assistant failed to produce a response. This is usually caused by a provider-side limit, outage, or invalid structured output. Please retry.'
    );
  });
});

it('identifies rejected tool streams once without echoing arguments', () => {
  for (const [message, expected] of [
    ["Expected 'function.name' to be a string.", 'missing its name'],
    [
      'Model response contained a tool call even though tool choice was none.',
      'tools were disabled',
    ],
  ]) {
    const summary = summarizeUserFacingIssues([
      {
        ruleId: 'contract/guarantee_failed',
        severity: 'error',
        message: 'Guarantee failed: output?.text != null',
      },
      {
        ruleId: 'system/error',
        severity: 'error',
        message: 'Failed to get response from AI model. ' + message + ' private-arguments',
      },
    ]);
    expect(summary).toContain(expected);
    expect(summary).not.toMatch(/private-arguments|limit|outage/);
  }
});
