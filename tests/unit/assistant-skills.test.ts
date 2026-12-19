import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAssistantSkill } from '../../src/policy/assistant-skills';
import {
  ticketFromPull,
  verifySlack,
  parseReview,
  selectReview,
  confirmReview,
  formatReview,
} from '../../src/assistant/review';
import { collectReview } from '../../src/assistant/review-evidence';

const skill = 'acceptance',
  plugin = 'example',
  command = 'compare ticket',
  confirm = 'send review';
const host = {
  skill,
  plugin,
  command,
  confirm,
  organization: 'example',
  model: 'test',
  endpoint: '',
  jira: '',
  instruction: '',
};
const target = {
  label: 'one-42',
  url: 'https://github.com/example/one/pull/42',
  path: 'repos/example/one/pulls/42',
  sha: 'a'.repeat(40),
  private: true,
};
const value = {
  checklist: 'test one',
  comment: 'Please add a regression test',
  targets: [target.url],
  complete: true,
};
const ev = { targets: [target], incomplete: false };
const owner = 'team/alice/channel/thread/acceptance';
const pr = {
  head: { sha: target.sha },
  base: { repo: { private: true } },
  title: 'Fix WORK-12',
  state: 'open',
  draft: false,
  changed_files: 1,
};
const draft = () => formatReview(value, ev, owner, false, confirm).match(/[a-f0-9]{24}/)![0];

describe('assistant skill activation', () => {
  it('requires the assistant catalogue and passes only the selected grant', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'skills-'));
    const policy = join(dir, 'assistant.yaml');
    const runtime = {
      installPlugin: jest.fn().mockResolvedValue({ root: dir, sha256: '1'.repeat(64) }),
      resolveSkillCatalog: jest.fn().mockResolvedValue(['help']),
      readAutomaticSkill: jest.fn().mockResolvedValue('guide'),
    };
    jest.doMock('@probelabs/probe', () => ({ ProbeAgent: runtime }));
    try {
      await writeFile(
        policy,
        `plugins:
  - name: example
    source: ./local
    skills: [help, other]
    reviews:
      acceptance:
        command: compare ticket
        confirm: send review
`
      );
      expect(await readAssistantSkill('help', plugin, policy)).toBe('guide');
      expect(runtime.installPlugin).toHaveBeenCalledWith(
        expect.objectContaining({ source: join(dir, 'local'), name: plugin })
      );
      const { installPlugin } = await import('../../src/policy/skill-host');
      await installPlugin(
        {
          name: plugin,
          source: 'https://github.com/example/plugins.git',
          ref: 'dist',
          refresh_interval: '5m',
          cache_strategy: 'background',
          skills: ['help'],
        },
        policy
      );
      expect(runtime.installPlugin).toHaveBeenLastCalledWith(
        expect.objectContaining({
          refreshInterval: '5m',
          cacheStrategy: 'background',
          requiredSkills: ['help'],
        })
      );
      expect(runtime.resolveSkillCatalog).toHaveBeenCalledWith(
        expect.objectContaining({ plugins: [{ name: plugin, skills: ['help'] }] })
      );
      expect(runtime.readAutomaticSkill).toHaveBeenCalledWith(
        expect.objectContaining({ allow: ['help'], plugin, name: 'help' })
      );
      await expect(readAssistantSkill('help', 'missing', policy)).rejects.toThrow();
      const cfg = [{ id: skill, skill, plugin, review: true }];
      expect(await selectReview(cfg, [], 'compare ticket WORK-12', policy)).toBe(skill);
      expect(await selectReview(cfg, ['help'], 'hi', policy)).toBeNull();
      await expect(
        selectReview([{ ...cfg[0], plugin: 'other' }], [skill], 'hi', policy)
      ).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('recognizes exact instructions independently of suggestions', () => {
    expect(parseReview('compare ticket WORK-12', host)).toMatchObject({
      key: 'WORK-12',
      dry: false,
    });
    expect(parseReview('/acceptance WORK-12 draft only', host)).toMatchObject({
      key: 'WORK-12',
      dry: true,
    });
    expect(parseReview('compare ticket WORK-12 WORK-13', host)?.key).toBeUndefined();
    expect(
      parseReview('compare ticket WORK-12 https://github.com/other/x/pull/3', host)?.key
    ).toBeUndefined();
    expect(parseReview('please send review ' + draft(), host)?.code).toBeUndefined();
    expect(parseReview('send review ' + draft() + ' please', host)?.code).toBe('');
    expect(parseReview('work on WORK-12', host)).toBeUndefined();
  });
});

describe('review confirmation', () => {
  it.each(['unknown target', 'duplicate', 'public', 'incomplete', 'dry', 'missing', 'unsafe'])(
    'no confirmation for %s',
    mode => {
      const input = { ...value };
      const evidence = { targets: [{ ...target }], incomplete: mode === 'missing' };
      if (mode === 'unknown target') input.targets = ['https://example.org'];
      if (mode === 'duplicate') input.targets = [target.url, target.url];
      if (mode === 'public') evidence.targets[0].private = false;
      if (mode === 'incomplete') input.complete = false;
      if (mode === 'unsafe') input.comment = '@here';
      const text = formatReview(input, evidence, owner, mode === 'dry', confirm);
      expect(text).not.toContain(confirm);
      if (mode === 'incomplete') expect(text).toContain(value.checklist);
    }
  );
  it('requires a matching principal, unchanged head, and exactly one successful claim', async () => {
    const code = draft(),
      gh = jest.fn().mockResolvedValue(pr);
    expect(await confirmReview(code, 'other', gh)).toContain('unavailable');
    expect(gh).not.toHaveBeenCalled();
    gh.mockResolvedValueOnce({ ...pr, head: { sha: 'different' } });
    expect(await confirmReview(code, owner, gh)).toContain('changed');
    await Promise.all([confirmReview(code, owner, gh), confirmReview(code, owner, gh)]);
    expect(gh.mock.calls.filter(c => c[2])).toEqual([
      [
        target.path + '/reviews',
        false,
        { event: 'COMMENT', commit_id: target.sha, body: value.comment },
      ],
    ]);
  });
  it('never retries ambiguous writes', async () => {
    const code = draft(),
      gh = jest.fn().mockResolvedValueOnce(pr).mockRejectedValue(new Error('lost response'));
    expect(await confirmReview(code, owner, gh)).toContain('Stopped');
    expect(await confirmReview(code, owner, gh)).toContain('unavailable');
    expect(gh).toHaveBeenCalledTimes(2);
  });
  it('expires on the server', async () => {
    const code = draft(),
      now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 1200001);
    try {
      expect(await confirmReview(code, owner, jest.fn())).toContain('unavailable');
    } finally {
      now.mockRestore();
    }
  });
});

it('only exposes files on the exact ticket head and excludes symlinks and unrelated PRs', async () => {
  const jira = async (p: string) =>
    p.includes('/comment')
      ? { total: 0, comments: [] }
      : p.includes('remotelink')
        ? []
        : { fields: { summary: target.url }, id: '12' };
  const github = async (p: string, diff?: boolean) => {
    if (p.startsWith('search/')) return { items: [{ html_url: target.url + '1' }] };
    if (p === target.path + '1') return { ...pr, title: 'WORK-123' };
    if (p === target.path) return diff ? 'diff' : pr;
    if (p.includes('/files')) return [{ filename: 'src' }];
    if (p.includes('/trees/' + target.sha))
      return {
        tree: [
          { path: 'src', type: 'blob', sha: target.sha },
          { path: 'link', mode: '120000', type: 'blob', sha: target.sha },
        ],
      };
    if (p.includes('/blobs/' + target.sha))
      return {
        sha: target.sha,
        encoding: 'base64',
        content: Buffer.from('code').toString('base64'),
      };
    return [];
  };
  const result = await collectReview({ jira, github }, 'example', 'WORK-12');
  expect(result.targets).toEqual([target]);
  expect(result.documents.has('one-42/link')).toBe(false);
  expect(await (result.documents.get('one-42/src') as () => Promise<string>)()).toBe('code');
});

it('accepts a Slack-formatted PR link and requires an unambiguous ticket', () => {
  expect(
    parseReview('Could you please check this PR <' + target.url + '|link>?', {
      ...host,
      aliases: ['check'],
    })
  ).toEqual({ url: target.url, dry: false });
  expect(ticketFromPull({ ...pr, head: { ref: 'feature/WORK-12' } })).toBe('WORK-12');
  expect(ticketFromPull({ ...pr, body: 'See ALSO-12' })).toBeUndefined();
  expect(ticketFromPull({ title: 'missing key' })).toBeUndefined();
  expect(parseReview(target.url, host)).toBeUndefined();
});

it.each(['guest', 'bot', 'edited', 'shared', 'mismatch', 'ok'])(
  'checks the original Slack message before acting (%s)',
  async mode => {
    const ts = '1797500000.000011',
      channel = 'D11',
      user = 'U12',
      text = 'compare ticket WORK-12';
    const api = jest.spyOn(global, 'fetch').mockImplementation(async input => {
      const method = new URL(String(input)).pathname.split('/').pop()!;
      const answers: Record<string, object> = {
        'auth.test': { team_id: 'T1' },
        'users.info': { user: { team_id: 'T1', is_restricted: mode === 'guest' } },
        'conversations.info': { channel: { is_im: true, user, is_ext_shared: mode === 'shared' } },
        'conversations.replies': {
          messages: [
            {
              ts,
              user,
              text: mode === 'mismatch' ? 'different' : text,
              edited: mode === 'edited',
              bot_id: mode === 'bot',
            },
          ],
        },
      };
      return Response.json({ ok: true, ...answers[method] });
    });
    try {
      const check = verifySlack(
        {
          transport: 'slack',
          attributes: { user, channel },
          current: { timestamp: ts, text, role: 'user' },
        },
        AbortSignal.timeout(5000)
      );
      if (mode === 'ok') await expect(check).resolves.toBe('T1/U12/D11/' + ts);
      else await expect(check).rejects.toThrow();
    } finally {
      api.mockRestore();
    }
  }
);
