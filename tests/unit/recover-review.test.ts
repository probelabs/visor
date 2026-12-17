import {
  recoverReview,
  reviewLengthRecovery,
  reviewAnswerOptions,
} from '../../src/utils/recover-review';
import type { ProbeAgent } from '@probelabs/probe';

const schema = JSON.stringify(require('../../output/code-review/schema.json'));
const finding = JSON.stringify({
  issues: [
    { file: 'calc.js', line: 1, message: 'Incorrect sum', severity: 'error', ruleId: 'logic/math' },
  ],
});
const empty = '{"issues":[]}';
const checked = '{"issues":[],"reviewEvidence":"Checked total in calc.js against its callers"}';
const raw = '\n<<<RAW_OUTPUT>>>\nattached\n<<<END_RAW_OUTPUT>>>';

function setup(reply = finding) {
  const history = [{ role: 'user', content: 'prior conversation' }];
  const child = {
    history,
    initialize: jest.fn(),
    answer: jest.fn(async () => reply),
    cancel: jest.fn(),
    apiType: 'bedrock',
    model: 'example',
  };
  const agent = {
    history,
    clone: jest.fn(() => child),
    apiType: 'bedrock',
    model: 'example',
    cancelled: false,
  };
  const cleanup = jest.fn(async () => undefined);
  const run = (response: string, signal?: AbortSignal) =>
    recoverReview(agent as unknown as ProbeAgent, 'review diff', response, schema, cleanup, signal);
  return { child, agent, cleanup, run };
}
describe('code review recovery', () => {
  it.each([empty, finding, empty + raw])('keeps valid output unchanged (%#)', async text => {
    const { run, agent } = setup();
    await expect(run(text)).resolves.toBe(text);
    expect(agent.clone).not.toHaveBeenCalled();
  });
  it('unwraps a JSON fence and retains raw attachments', async () => {
    const { run, agent } = setup();
    await expect(run('```json\n' + finding + '\n```' + raw)).resolves.toBe(finding + raw);
    expect(agent.clone).not.toHaveBeenCalled();
  });
  it.each(['{}', 'no result', '{"issues":[', '{"issues":"none"}'])(
    'retries once with isolated history and no tools (%#)',
    async text => {
      const { run, agent, child, cleanup } = setup();
      await expect(run(text + raw)).resolves.toBe(finding + raw);
      expect(agent.clone).toHaveBeenCalledWith(
        expect.objectContaining({
          overrides: expect.objectContaining({
            disableTools: true,
            enableMcp: false,
            enableBash: false,
            enableDelegate: false,
            allowEdit: false,
            disableSkills: true,
            storageAdapter: undefined,
            fallback: false,
          }),
        })
      );
      expect(child.answer).toHaveBeenCalledTimes(1);
      expect(child.answer).toHaveBeenCalledWith(expect.stringContaining('review diff'));
      expect(child.history).toEqual([]);
      expect(agent.history).toHaveLength(1);
      expect(cleanup).toHaveBeenCalledWith(child);
    }
  );
  it.each(['{}', 'not JSON', '{"issues":[{}]}', empty, '{"issues":[],"reviewEvidence":" "}'])(
    'rejects incomplete recovery (%#)',
    async reply => {
      const { run, child, cleanup } = setup(reply);
      await expect(run('invalid')).rejects.toThrow('schema');
      expect(child.answer).toHaveBeenCalledTimes(1);
      expect(cleanup).toHaveBeenCalledTimes(1);
    }
  );
  it('accepts an independently checked clean review', async () => {
    await expect(setup(checked).run('{}')).resolves.toBe(empty);
  });
  it.each(['{"issues":[{}]}', '{"issues":[{"file":"calc.js",'])(
    'does not drop potential findings (%#)',
    async text => {
      await expect(setup(checked).run(text)).rejects.toThrow('schema');
    }
  );
  it('skips a cancelled review', async () => {
    const { run, agent } = setup();
    await expect(run('{}', AbortSignal.abort())).resolves.toBe('{}');
    expect(agent.clone).not.toHaveBeenCalled();
  });
  it('propagates timeout and rejects late success', async () => {
    const { run, child, cleanup } = setup();
    const controller = new AbortController();
    child.answer.mockImplementationOnce(async () => {
      controller.abort();
      return finding;
    });
    await expect(run('{}', controller.signal)).rejects.toThrow();
    expect(child.cancel).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
  it('cleans up on initialization failure', async () => {
    const { run, child, cleanup } = setup();
    child.initialize.mockImplementationOnce(() => {
      throw new Error('init');
    });
    await expect(run('{}')).rejects.toThrow('init');
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
  it.each([{ model: 'other' }, { apiType: 'other' }, { fallbackManager: {} }])(
    'refuses a changed route (%#)',
    async patch => {
      const { run, child, cleanup } = setup();
      Object.assign(child, patch);
      await expect(run('{}')).rejects.toThrow();
      expect(child.answer).not.toHaveBeenCalled();
      expect(cleanup).toHaveBeenCalledTimes(1);
    }
  );
});

it('rebuilds session context only on malformed answers and includes the clean-review requirement in the contract', async () => {
  const { agent, child, cleanup } = setup(checked);
  const rebuild = jest.fn(async () => '<full_diff>calc.js changed</full_diff>');
  const run = (text: string) =>
    recoverReview(agent as unknown as ProbeAgent, rebuild, text, schema, cleanup);
  await expect(run(empty)).resolves.toBe(empty);
  expect(rebuild).not.toHaveBeenCalled();
  await expect(run('{}')).resolves.toBe(empty);
  expect(rebuild).toHaveBeenCalledTimes(1);
  expect(child.answer).toHaveBeenCalledWith(expect.stringContaining('calc.js changed'));
  expect(child.answer).toHaveBeenCalledWith(
    expect.stringContaining('"required":["reviewEvidence"]')
  );
});

describe('length recovery validation', () => {
  const policy = reviewLengthRecovery(schema);
  it('requires supporting evidence on a clean replacement', () => {
    expect(policy.validate(checked, '')).toBe(empty);
    expect(policy.validate(finding, '')).toBe(finding);
  });
  it.each([
    empty,
    '{}',
    'no',
    '{"incomplete":true}',
    '{"issues":[],"incomplete":true,"reviewEvidence":"x"}',
    '{"issues":[],"reviewEvidence":" "}',
    '{"issues":[{}]}',
  ])('rejects incomplete recovery %#', response => {
    expect(policy.validate(response, '')).toBeUndefined();
  });
  it('does not discard evidence of an interrupted finding', () => {
    expect(policy.validate(checked, '{"issues":[{"file":"a')).toBeUndefined();
    expect(policy.validate(finding, '{"ruleId":"a","ruleId":"b"')).toBeUndefined();
  });
});

it('limits the recovery policy to overview and review contracts', () => {
  expect(reviewAnswerOptions('custom', schema)).toEqual({ schema });
  expect(reviewAnswerOptions('code-review', schema)?.lengthRecovery).toBeDefined();
  const overview = reviewAnswerOptions(
    'overview',
    JSON.stringify(require('../../output/overview/schema.json'))
  )?.lengthRecovery!;
  expect(overview.validate('{"text":"Checked diff"}', '')).toBe('{"text":"Checked diff"}');
  expect(overview.validate('{"text":""}', '')).toBeUndefined();
});
