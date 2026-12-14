import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { setFailed } from '@actions/core';

export const US_ERGO = 'us.amazon.ergo-1.0';

// Probe exposes analyze_all even with enableDelegate=false. It launches a
// separate planning agent, which would bypass this model's Bedrock adapter.
export function ergoTools(allowed: string[] | null = ['*']): string[] {
  if (allowed === null) return [];
  if (allowed.includes('*')) return [...allowed, '!analyze_all'];
  return allowed.filter(tool => tool !== 'analyze_all');
}

// Ergo rejects Probe's default temperature. Use Bedrock's stateless chat
// endpoint so tool results travel with their originating calls on every turn.
export function ergoRequest(body: Record<string, unknown>) {
  if (body.model !== US_ERGO) throw new Error('Unexpected Bedrock Ergo model');
  const request = { ...body };
  delete request.temperature;
  delete request.top_p;
  delete request.max_tokens;
  return { ...request, max_completion_tokens: 8192, reasoning_effort: 'low' };
}

export function bedrockErgoProvider(region: string, apiKey: string) {
  if (!/^us-(east|west)-[12]$/.test(region)) throw new Error('US Ergo requires a US AWS_REGION');
  if (!apiKey) throw new Error('AWS_BEDROCK_API_KEY required for Bedrock Ergo');
  return createOpenAICompatible({
    name: 'bedrock-ergo',
    apiKey,
    baseURL: `https://bedrock-runtime.${region}.amazonaws.com/openai/v1`,
    includeUsage: true,
    transformRequestBody: ergoRequest,
    fetch: async (url, init) => {
      const response = await fetch(url, { ...init, redirect: 'error' });
      // Authentication and request validation errors can otherwise be
      // swallowed by the agent loop and appear as a clean GitHub review.
      if (process.env.GITHUB_ACTIONS === 'true' && [400, 401, 403, 404].includes(response.status)) {
        setFailed(`Bedrock Ergo rejected the review request (HTTP ${response.status})`);
      }
      return response;
    },
  });
}
