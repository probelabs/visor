/** Configure the normal Visor/Probe provider path for an opt-in GitHub review. */
export function configureReview(profile: string, env: NodeJS.ProcessEnv): void {
  const key = env.VISOR_API_KEY;
  const model = env.VISOR_MODEL;
  if (!key?.trim() || !model || !/^[!-~]+$/.test(model))
    throw Error('Set the selected review credential and model');
  const provider =
    profile === 'bedrock-proxy' ? 'bedrock' : profile === 'fireworks' ? 'openai' : profile;
  if (!['bedrock', 'google', 'openai'].includes(provider)) throw Error('Unknown review profile');
  const prefix = provider === 'bedrock' ? 'AWS_BEDROCK' : provider.toUpperCase();
  const endpoint =
    profile === 'bedrock-proxy'
      ? env.VISOR_BEDROCK_PROXY_URL
      : profile === 'fireworks'
        ? 'https://api.fireworks.ai/inference/v1'
        : profile === 'openai'
          ? env.VISOR_OPENAI_API_URL
          : profile === 'google'
            ? env.VISOR_GOOGLE_API_URL
            : undefined;
  if (profile === 'bedrock-proxy' && !endpoint)
    throw Error('Set VISOR_BEDROCK_PROXY_URL for proxied reviews');
  if (endpoint) {
    if (!URL.canParse(endpoint)) throw Error('Invalid review endpoint');
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password)
      throw Error('Review endpoints require HTTPS without embedded credentials');
  }
  for (const name of [
    'VISOR_API_KEY',
    'AWS_BEDROCK_API_KEY',
    'AWS_BEDROCK_BASE_URL',
    'OPENAI_API_KEY',
    'OPENAI_API_URL',
    'GOOGLE_API_KEY',
    'GOOGLE_API_URL',
  ])
    delete env[name];
  env[prefix + '_API_KEY'] = key;
  if (endpoint)
    env[provider === 'bedrock' ? 'AWS_BEDROCK_BASE_URL' : prefix + '_API_URL'] = endpoint;
  env.FORCE_PROVIDER = env['INPUT_AI-PROVIDER'] = provider;
  env.MODEL_NAME = env['INPUT_AI-MODEL'] = model;
  env['INPUT_FAIL-ON-API-ERROR'] = 'true';
  env.DISABLE_FALLBACK = '1';
  env.VISOR_LOCAL_SEARCH_ONLY = 'true';
  env.MAX_TOOL_ITERATIONS ||= '8';
  env.PROBE_MAX_OUTPUT_TOKENS ||= '4096';
  if (provider === 'bedrock') env.MAX_RESPONSE_TOKENS ||= '16384';
  console.log('Visor review profile: ' + profile);
}

// Optional managed review overrides. Leave defaults to Probe.
export function reviewSampling(
  env: NodeJS.ProcessEnv,
  model?: string
): {
  temperature?: number;
  serviceTier?: 'auto' | 'default' | 'priority' | 'flex';
  thinkingEffort?: 'low' | 'medium' | 'high' | number;
} {
  if (!env['INPUT_REVIEW-PROFILE'] || !model || model !== env.VISOR_MODEL) return {};
  const value = env.VISOR_REVIEW_TEMPERATURE?.trim();
  const temperature = value ? Number(value) : undefined;
  if (
    temperature !== undefined &&
    (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)
  )
    throw new Error('VISOR_REVIEW_TEMPERATURE must be between 0 and 2');
  const options: ReturnType<typeof reviewSampling> =
    temperature === undefined ? {} : { temperature };
  const tier = env.VISOR_REVIEW_SERVICE_TIER?.trim();
  if (tier && ['openai', 'fireworks'].includes(env['INPUT_REVIEW-PROFILE'])) {
    if (tier !== 'priority' && tier !== 'auto' && tier !== 'default' && tier !== 'flex')
      throw Error('Invalid VISOR_REVIEW_SERVICE_TIER');
    options.serviceTier = tier;
  }
  const effort = env.VISOR_REVIEW_THINKING_EFFORT?.trim();
  if (!effort) return options;
  if (effort === 'low' || effort === 'medium' || effort === 'high')
    return { ...options, thinkingEffort: effort };
  if (/^[1-9]\d*$/.test(effort) && Number.isSafeInteger(Number(effort)))
    return { ...options, thinkingEffort: Number(effort) };
  throw new Error('VISOR_REVIEW_THINKING_EFFORT must be low, medium, high or a positive integer');
}
