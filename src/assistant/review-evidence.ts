// All network paths are constructed by the host. The model gets an opaque
// document map, never a token, an arbitrary URL fetcher or a local checkout.
export type DocumentMap = Map<string, string | (() => Promise<string>)>;
export type Target = { label: string; path: string; sha: string; url: string; private: boolean };
export type Sources = {
  jira: (path: string) => Promise<any>;
  github: (path: string, diff?: boolean) => Promise<any>;
};

export async function collectReview(sources: Sources, org: string, key: string, extra?: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(org) || !/^[A-Z][A-Z0-9]+-\d+$/.test(key))
    throw Error('Invalid scope');
  const { jira, github } = sources;
  const path = 'api/2/issue/' + key;
  const { id, fields, names } = await jira(path + '?expand=names');
  const comments: unknown[] = [];
  for (;;) {
    const page = await jira(path + '/comment?maxResults=100&startAt=' + comments.length);
    for (const c of page.comments)
      comments.push({ author: c.author?.displayName, body: c.body, created: c.created });
    if (comments.length >= page.total) break;
    if (!page.comments.length || comments.length >= 500) throw Error('Incomplete discussion');
  }
  const links = (await jira(path + '/remotelink')).map((l: any) => l.object?.url);
  const dev = /^\d+$/.test(id)
    ? await jira(
        'dev-status/1.0/issue/detail?applicationType=GitHub&dataType=pullrequest&issueId=' + id
      ).catch(() => null)
    : null;
  for (const d of dev?.detail ?? []) for (const pr of d.pullRequests ?? []) links.push(pr.url);
  const ticket = JSON.stringify({
    key,
    summary: fields.summary,
    description: fields.description,
    comments,
    links,
    criteria: Object.entries(fields)
      .filter(([k, v]) => v && /acceptance criteria|definition of done/i.test(names?.[k]))
      .map(([k, v]) => [names[k], v]),
    subtasks: fields.subtasks?.map((s: any) => [s.key, s.fields?.summary]),
    attachments: fields.attachment?.map((a: any) => a.filename),
    developmentPanel: !!dev?.detail,
  });
  const documents: DocumentMap = new Map([['ticket.json', ticket]]);
  const search = await github(
    'search/issues?per_page=100&q=' +
      encodeURIComponent('org:' + org + ' is:pr "' + key + '" in:title,body')
  );
  const prefix = 'https://github.com/' + org + '/';
  const pattern = new RegExp(prefix + '[\\w-][\\w.-]*/pull/[1-9]\\d*\\b', 'g');
  const candidates = new Set<string>([
    ...(ticket.match(pattern) ?? []),
    ...search.items.map((p: any) => p.html_url),
  ]);
  if (extra) candidates.add(extra);
  if (search.incomplete_results || search.total_count > 100 || candidates.size > 12)
    throw Error('Incomplete results');
  const index: string[] = [],
    targets: Target[] = [];
  let incomplete = false,
    count = 0;
  const mentions = new RegExp('(?:^|[^A-Z0-9])' + key + '(?:$|[^A-Z0-9])', 'i');
  for (const url of candidates) {
    if (!url.startsWith(prefix)) continue;
    const m = /^([\w-][\w.-]*)\/pull\/([1-9]\d*)$/.exec(url.slice(prefix.length));
    if (!m) continue;
    const repo = 'repos/' + org + '/' + m[1],
      path = repo + '/pulls/' + m[2],
      label = m[1] + '-' + m[2];
    try {
      const pr = await github(path);
      if (![pr.title, pr.body, pr.head.ref].some(t => mentions.test(t))) continue;
      if (pr.draft || (pr.state !== 'open' && !pr.merged)) {
        index.push('Skipped ' + url);
        continue;
      }
      const sha = pr.head.sha;
      if (++count > 4 || !/^[a-f0-9]{40}$/.test(sha) || pr.changed_files > 100)
        throw Error('Outside limits');
      const [diff, tree, reviews, discussion, files] = await Promise.all([
        github(path, true),
        github(repo + '/git/trees/' + sha + '?recursive=1'),
        github(path + '/reviews?per_page=100'),
        github(repo + '/issues/' + m[2] + '/comments?per_page=100'),
        github(path + '/files?per_page=100'),
      ]);
      if (
        !diff ||
        tree.truncated ||
        reviews.length >= 100 ||
        discussion.length >= 100 ||
        files.length !== pr.changed_files
      )
        throw Error('Incomplete snapshot');
      const notes = (xs: any[]) => xs.map(x => [x.user?.login, x.body, x.state]);
      const metadata = {
        url,
        sha,
        title: pr.title,
        body: pr.body,
        author: pr.user?.login,
        files: files.map((f: any) => f.filename),
        reviews: notes(reviews),
        comments: notes(discussion.filter((c: any) => c.user?.type !== 'Bot')),
      };
      documents.set(label + '.json', JSON.stringify(metadata));
      documents.set(label + '.diff', diff);
      for (const f of tree.tree) {
        if (f.type !== 'blob' || f.mode === '120000' || !/^[a-f0-9]{40}$/.test(f.sha)) continue;
        documents.set(label + '/' + f.path, async () => {
          const blob = await github(repo + '/git/blobs/' + f.sha);
          if (blob.encoding !== 'base64' || blob.sha !== f.sha) throw Error('Invalid file');
          const b = Buffer.from(blob.content, 'base64');
          if (b.includes(0)) throw Error('Binary file');
          return b.toString();
        });
      }
      index.push([pr.merged ? 'Merged' : 'Open', url, sha, label].join(' '));
      if (!pr.merged)
        targets.push({ label, path, sha, url, private: pr.base?.repo?.private === true });
    } catch {
      incomplete = true;
      index.push('Unavailable ' + url);
    }
  }
  return { documents, targets, incomplete, index: index.join('\n') };
}
