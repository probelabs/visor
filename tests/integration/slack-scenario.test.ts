import yaml from 'js-yaml';
import { readFileSync } from 'fs';
import { join } from 'path';
import { runSlackScenario } from '../../src/test-runner/slack-scenario';
import { validateTestsDoc } from '../../src/test-runner/validator';

const suite: any = yaml.load(
  readFileSync(join(__dirname, '../../examples/interactions/rollout.tests.yaml'), 'utf8')
);
const { tests, ...cfg } = suite;
test('the interaction fixture validates and rejects malformed turns', () => {
  expect(validateTestsDoc(suite)).toEqual({ ok: true });
  for (const turn of [
    { mention: 'hello', reply: 'no', expect: { state: 'completed' } },
    { mention: 'test', expect: { emoji: 'oops' } },
    { restart: false, expect: { added: [] } },
  ]) {
    expect(
      validateTestsDoc({ tests: { cases: [{ name: 'bad', slack_scenario: [turn] }] } }).ok
    ).toBe(false);
  }
});
for (const item of tests.cases) {
  test(item.name, () => runSlackScenario(cfg, item.slack_scenario), 30000);
}
test('a wrong outcome emoji fails even when the task completed', async () => {
  const turns = structuredClone(tests.cases[1].slack_scenario);
  turns.at(-1).expect.added = ['wrong'];
  await expect(runSlackScenario(cfg, turns)).rejects.toThrow(/Expected add .*wrong.*got .*rocket/);
}, 30000);
