import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintHash, type ConfigFingerprint } from '@forge/shared';
import { textOf } from './html.ts';
import { dashboard, GLM, SONNET } from './insights-seed.ts';

const SEEDS = [{ id: 'a1', fingerprint: SONNET, seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 }];

const fieldsOf = (page: string): Map<string, string> =>
  new Map(
    [...page.matchAll(/<tr[^>]*\sdata-field="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)].map(([, name, row]) => [
      name!,
      textOf(row!),
    ]),
  );

test('given a cohort, when its page is requested, then it shows the label and every field of the fingerprint', async () => {
  const { app } = dashboard(SEEDS);

  const page = await (await app.request(`/cohorts/${fingerprintHash(SONNET)}`)).text();

  assert.match(textOf(page), new RegExp(`pi · sonnet-5\\.5 · high · prompt#3fa2 · ${fingerprintHash(SONNET).slice(0, 8)}`));
  assert.deepEqual(fieldsOf(page), new Map([
    ['harness', 'Harness pi'],
    ['provider', 'Provider openrouter'],
    ['model', 'Model anthropic/claude-sonnet-5.5'],
    ['reasoning-effort', 'Reasoning effort high'],
    ['harness-args', 'Harness extra args none'],
    ['harness-version', 'Harness version 1.0.0'],
    ['prompt-template', 'Prompt template 3fa2c9d1'],
    ['system-prompt', 'System prompt s'],
    ['tools', 'Tool definitions t'],
    ['skills', 'Skill files k'],
    ['settings', 'Forge settings none'],
    ['agents', 'Agents none'],
    ['commands', 'Commands none'],
    ['plugin', 'Plugin directory none'],
    ['instructions', 'Repository instructions not recorded'],
  ]));
});

const RESKILLED = { ...SONNET, skills: 'k2' };

const changedFieldsOf = (page: string): string[] =>
  [...page.matchAll(/<tr[^>]*\sdata-field="([^"]+)"[^>]*\sdata-changed="true"/g)].map(([, name]) => name!);

test('given two cohorts differing only in the skill files hash, when one is requested with the other chosen, then the diff marks only the skill files hash as changed', async () => {
  const { app } = dashboard([...SEEDS, { id: 'a2', fingerprint: RESKILLED, seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 }]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(SONNET)}?against=${fingerprintHash(RESKILLED)}`)).text();

  assert.deepEqual(changedFieldsOf(page), ['skills']);
  assert.equal(fieldsOf(page).get('skills'), 'Skill files changed k k2');
  assert.equal(fieldsOf(page).get('model'), 'Model anthropic/claude-sonnet-5.5 anthropic/claude-sonnet-5.5');
});

const SUBSCRIBED = { ...SONNET, provider: 'anthropic' };

test('given a cohort on openrouter and one on anthropic otherwise identical, when one is requested with the other chosen, then the page shows each provider and the diff marks only the provider as changed', async () => {
  const { app } = dashboard([
    ...SEEDS,
    { id: 's1', fingerprint: SUBSCRIBED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
  ]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(SUBSCRIBED)}?against=${fingerprintHash(SONNET)}`)).text();

  assert.deepEqual(changedFieldsOf(page), ['provider']);
  assert.equal(fieldsOf(page).get('provider'), 'Provider changed anthropic openrouter');
});

const CLAUDE_CODE: ConfigFingerprint = { ...SONNET, harness: 'claude-code', provider: 'anthropic', settings: 'h1' };

const RESETTINGS: ConfigFingerprint = { ...CLAUDE_CODE, settings: 'h2' };

test('given a pi cohort and a Claude Code cohort, when one is requested with the other chosen, then each page names its harness and the diff marks the harness among the changed fields', async () => {
  const { app } = dashboard([
    ...SEEDS,
    { id: 'c1', fingerprint: CLAUDE_CODE, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
  ]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(CLAUDE_CODE)}?against=${fingerprintHash(SONNET)}`)).text();

  assert.deepEqual(changedFieldsOf(page), ['harness', 'provider', 'settings']);
  assert.equal(fieldsOf(page).get('harness'), 'Harness changed claude-code pi');
  assert.equal(fieldsOf(page).get('settings'), 'Forge settings changed h1 none');
  assert.equal(fieldsOf(await (await app.request(`/cohorts/${fingerprintHash(CLAUDE_CODE)}`)).text()).get('harness'), 'Harness claude-code');
});

test('given two Claude Code cohorts differing only in their forge settings hash, when one is requested with the other chosen, then the diff marks only the settings as changed', async () => {
  const { app } = dashboard([
    { id: 'c1', fingerprint: CLAUDE_CODE, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
    { id: 'c2', fingerprint: RESETTINGS, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
  ]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(CLAUDE_CODE)}?against=${fingerprintHash(RESETTINGS)}`)).text();

  assert.deepEqual(changedFieldsOf(page), ['settings']);
});

const PLUGGED: ConfigFingerprint = { ...CLAUDE_CODE, plugin: 'p1' };

const REPLUGGED: ConfigFingerprint = { ...PLUGGED, plugin: 'p2' };

test('given two Claude Code cohorts differing only in their plugin directory hash, when one is requested with the other chosen, then the diff marks only the plugin directory as changed', async () => {
  const { app } = dashboard([
    { id: 'c1', fingerprint: PLUGGED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
    { id: 'c2', fingerprint: REPLUGGED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
  ]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(PLUGGED)}?against=${fingerprintHash(REPLUGGED)}`)).text();

  assert.deepEqual(changedFieldsOf(page), ['plugin']);
  assert.equal(fieldsOf(page).get('plugin'), 'Plugin directory changed p1 p2');
});

const AGENTED: ConfigFingerprint = { ...CLAUDE_CODE, agents: 'a1', commands: 'm1' };

const REAGENTED: ConfigFingerprint = { ...AGENTED, agents: 'a2' };

test('given two Claude Code cohorts differing only in their agents hash and a pi cohort, when the cohort page compares them, then the agents row is marked changed between the Claude Code cohorts and the pi cohort shows agents and commands as none', async () => {
  const { app } = dashboard([
    ...SEEDS,
    { id: 'c1', fingerprint: AGENTED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
    { id: 'c2', fingerprint: REAGENTED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
  ]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(AGENTED)}?against=${fingerprintHash(REAGENTED)}`)).text();
  const pi = fieldsOf(await (await app.request(`/cohorts/${fingerprintHash(SONNET)}`)).text());

  assert.deepEqual(changedFieldsOf(page), ['agents']);
  assert.equal(fieldsOf(page).get('agents'), 'Agents changed a1 a2');
  assert.equal(fieldsOf(page).get('commands'), 'Commands m1 m1');
  assert.equal(pi.get('agents'), 'Agents none');
  assert.equal(pi.get('commands'), 'Commands none');
});

test('given a Claude Code cohort recorded before agents and commands existed, when its page is shown, then its plugin directory row shows its recorded hash and its agents and commands rows show none', async () => {
  const { app } = dashboard([{ id: 'c1', fingerprint: PLUGGED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 }]);

  const fields = fieldsOf(await (await app.request(`/cohorts/${fingerprintHash(PLUGGED)}`)).text());

  assert.equal(fields.get('plugin'), 'Plugin directory p1');
  assert.equal(fields.get('agents'), 'Agents none');
  assert.equal(fields.get('commands'), 'Commands none');
});

const INSTRUCTED: ConfigFingerprint = { ...CLAUDE_CODE, instructions: 'i1' };

const REINSTRUCTED: ConfigFingerprint = { ...INSTRUCTED, instructions: 'i2' };

const UNINSTRUCTED: ConfigFingerprint = { ...INSTRUCTED, instructions: null };

test('given two Claude Code cohorts differing only in the repository instructions hash, when one is requested with the other chosen, then the diff marks only the instructions as changed', async () => {
  const { app } = dashboard([
    { id: 'c1', fingerprint: INSTRUCTED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
    { id: 'c2', fingerprint: REINSTRUCTED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 },
  ]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(INSTRUCTED)}?against=${fingerprintHash(REINSTRUCTED)}`)).text();

  assert.deepEqual(changedFieldsOf(page), ['instructions']);
  assert.equal(fieldsOf(page).get('instructions'), 'Repository instructions changed i1 i2');
});

test('given a Claude Code cohort whose repository has no instructions file, when its page is requested, then the instructions row says so instead of showing a hash', async () => {
  const { app } = dashboard([{ id: 'c1', fingerprint: UNINSTRUCTED, seconds: 60, cost: 0, toolCalls: 1, retries: 0 }]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(UNINSTRUCTED)}`)).text();

  assert.equal(fieldsOf(page).get('instructions'), 'Repository instructions no instructions file');
});

const choicesOf = (page: string): { value: string; selected: boolean; text: string }[] =>
  [...(page.match(/<select[^>]*\sname="against"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? '').matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)]
    .map(([, attributes, text]) => ({
      value: /\svalue="([^"]*)"/.exec(attributes!)?.[1] ?? '',
      selected: /\sselected/.test(attributes!),
      text: textOf(text!),
    }))
    .filter(({ value }) => value !== '');

test('given three cohorts, when one is requested with another chosen, then the page offers the other two to compare against and marks the chosen one', async () => {
  const { app } = dashboard([
    ...SEEDS,
    { id: 'a2', fingerprint: RESKILLED, seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 },
    { id: 'b1', fingerprint: GLM, seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 },
  ]);

  const page = await (await app.request(`/cohorts/${fingerprintHash(SONNET)}?against=${fingerprintHash(GLM)}`)).text();

  assert.deepEqual(
    choicesOf(page).map(({ value, selected }) => [value, selected]).sort(),
    [[fingerprintHash(RESKILLED), false], [fingerprintHash(GLM), true]].sort(),
  );
  assert.deepEqual(
    choicesOf(page).map(({ text }) => text).sort(),
    [
      `pi · sonnet-5.5 · high · prompt#3fa2 · ${fingerprintHash(RESKILLED).slice(0, 8)}`,
      `pi · glm-5 · default · prompt#9b1e · ${fingerprintHash(GLM).slice(0, 8)}`,
    ].sort(),
  );
});

test('given workloads recorded without a fingerprint, when the unknown-config cohort page is requested, then it says they predate fingerprints and offers no diff', async () => {
  const { app } = dashboard([
    ...SEEDS,
    { id: 'old', seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 },
  ]);

  const response = await app.request('/cohorts/unknown');
  const page = await response.text();

  assert.equal(response.status, 200);
  assert.match(textOf(page), /unknown config/);
  assert.match(textOf(page), /recorded before fingerprints existed/);
  assert.equal(fieldsOf(page).size, 0);
  assert.doesNotMatch(page, /name="against"/);
});

test('given no workload of a cohort, when its page is requested, then it is not found', async () => {
  const { app } = dashboard(SEEDS);

  assert.equal((await app.request(`/cohorts/${'0'.repeat(64)}`)).status, 404);
  assert.equal((await app.request('/cohorts/unknown')).status, 404);
});

const cohortLinksOf = (page: string): string[] =>
  [...page.matchAll(/<a\s(?:[^>]*\s)?href="(\/cohorts\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, label]) => `${href} ${textOf(label!)}`);

test('given a workload with a fingerprint, when the insights page and its run detail page are requested, then its cohort label links to the cohort page on both', async () => {
  const { app } = dashboard(SEEDS);
  const link = `/cohorts/${fingerprintHash(SONNET)} pi · sonnet-5.5 · high · prompt#3fa2 · ${fingerprintHash(SONNET).slice(0, 8)}`;

  assert.deepEqual(cohortLinksOf(await (await app.request('/insights')).text()), [link]);
  assert.deepEqual(cohortLinksOf(await (await app.request('/runs/a1')).text()), [link]);
});

test('given a workload recorded without a fingerprint, when the insights page and its run detail page are requested, then the unknown config links to the unknown-config cohort page', async () => {
  const { app } = dashboard([{ id: 'old', seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 }]);
  const link = '/cohorts/unknown unknown config';

  assert.deepEqual(cohortLinksOf(await (await app.request('/insights')).text()), [link]);
  assert.deepEqual(cohortLinksOf(await (await app.request('/runs/old')).text()), [link]);
});
