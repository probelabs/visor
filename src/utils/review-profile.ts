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
