'use strict';
const fs = require('node:fs');
const permitted = author => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(author);
// GitHub can report organization members with private membership as outsiders in
// author_association, so ask for the author's effective repository permission.
async function canWrite(login, repo, env, request) {
  if (!env['INPUT_GITHUB-TOKEN'] || !/^[-\w.]+\/[-\w.]+$/.test(repo)) return false;
  const url = new URL(
    (env.GITHUB_API_URL || 'https://api.github.com') +
      '/repos/' +
      repo +
      '/collaborators/' +
      encodeURIComponent(login) +
      '/permission'
  );
  if (url.protocol !== 'https:') return false;
  const response = await request(url, {
    headers: { authorization: 'Bearer ' + env['INPUT_GITHUB-TOKEN'] },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (response.status === 404) return false;
  if (!response.ok)
    throw Error('Unable to verify author permission (HTTP ' + response.status + ')');
  return ['admin', 'write'].includes((await response.json()).permission);
}
async function trustedPR(pr, repo, env, request) {
  if (
    !repo ||
    pr?.head?.repo?.full_name !== repo ||
    !pr.user?.login ||
    pr.user.login === 'dependabot[bot]'
  )
    return false;
  return permitted(pr.author_association) || canWrite(pr.user.login, repo, env, request);
}
async function allowed(event, payload, env, request = fetch) {
  if (
    !env.GITHUB_ACTOR ||
    env.GITHUB_ACTOR === 'dependabot[bot]' ||
    env.GITHUB_TRIGGERING_ACTOR === 'dependabot[bot]'
  )
    return false;
  const repo = env.GITHUB_REPOSITORY;
  if (event === 'pull_request') return trustedPR(payload.pull_request, repo, env, request);
  if (event === 'issues') return permitted(payload.issue?.author_association);
  if (
    event !== 'issue_comment' ||
    !permitted(payload.comment?.author_association) ||
    !payload.issue
  )
    return false;
  if (!payload.issue.pull_request) return true;
  const number = payload.issue.number;
  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    !env['INPUT_GITHUB-TOKEN'] ||
    !/^[-\w.]+\/[-\w.]+$/.test(repo || '')
  )
    return false;
  const url = new URL(
    (env.GITHUB_API_URL || 'https://api.github.com') + '/repos/' + repo + '/pulls/' + number
  );
  if (url.protocol !== 'https:') return false;
  const response = await request(url, {
    headers: { authorization: 'Bearer ' + env['INPUT_GITHUB-TOKEN'] },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (!response.ok)
    throw Error('Unable to verify commented pull request (HTTP ' + response.status + ')');
  return trustedPR(await response.json(), repo, env, request);
}
// Never derive a secret name from the event, PR contents or arbitrary provider text.
function select(env) {
  const profiles = new Map([
    ['google', 'GOOGLE_API_KEY'],
    ['fireworks', 'FIREWORKS_API_KEY'],
    ['openai', 'VISOR_OPENAI_API_KEY'],
    ['bedrock', 'VISOR_BEDROCK_API_KEY'],
  ]);
  const provider = (env.INPUT_PROVIDER || '').trim().toLowerCase();
  const alias = (env['INPUT_BEDROCK-PROXY'] || 'bedrock-proxy').trim().toLowerCase();
  if (profiles.has(alias)) throw Error('Bedrock proxy alias conflicts with a provider');
  const proxy = provider && provider === alias;
  const key = proxy ? env['INPUT_PROXY-SECRET'] || 'VISOR_PROXY_API_KEY' : profiles.get(provider);
  if (!key || !/^VISOR_[A-Z0-9_]+$|^(?:GOOGLE|FIREWORKS)_API_KEY$/.test(key))
    throw Error('Invalid review provider or secret name');
  return {
    profile: proxy ? 'bedrock-proxy' : provider,
    key,
    model_var: proxy ? 'VISOR_BEDROCK_PROXY_MODEL' : 'VISOR_' + provider.toUpperCase() + '_MODEL',
  };
}
async function main(env) {
  const payload = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!(await allowed(env.GITHUB_EVENT_NAME, payload, env))) {
    fs.appendFileSync(env.GITHUB_OUTPUT, 'allowed=false\n');
    console.log('Skipping credentialed review for this event.');
    if (env.GITHUB_EVENT_NAME === 'pull_request')
      console.log(
        '::warning title=Not reviewed::Visor skipped this pull request. A passing job does not mean it was reviewed.'
      );
    return;
  }
  const { profile, key, model_var } = select(env);
  const path = require('./probe.cjs').install(env);
  fs.appendFileSync(env.GITHUB_ENV, 'PROBE_PATH=' + path + '\n');
  fs.appendFileSync(
    env.GITHUB_OUTPUT,
    'profile=' + profile + '\nkey=' + key + '\nmodel_var=' + model_var + '\nallowed=true\n'
  );
}
module.exports = { allowed, select, main };
if (require.main === module)
  main(process.env).catch(error => {
    console.error('Visor preparation failed:', error.message);
    process.exitCode = 1;
  });
