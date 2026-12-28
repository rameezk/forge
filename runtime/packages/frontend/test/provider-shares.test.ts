import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintHash } from '@forge/shared';
import { textOf } from './html.ts';
import { dashboard, GLM, SONNET, type Seed } from './insights-seed.ts';

const attribute = (tag: string, name: string): string => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1] ?? '';

interface Segment {
  provider: string;
  share: string;
  text: string;
}

const barsOf = (page: string): Map<string, Segment[]> =>
  new Map(
    [...page.matchAll(/<ul\s[^>]*data-provider-share="([^"]*)"[^>]*>([\s\S]*?)<\/ul>/g)].map(([, cohort, body]) => [
      cohort!,
      [...body!.matchAll(/<li\s([^>]*data-provider="[^"]*"[^>]*)>([\s\S]*?)<\/li>/g)].map(([, tag, text]) => ({
        provider: attribute(tag!, 'data-provider'),
        share: attribute(tag!, 'data-share'),
        text: textOf(text!),
      })),
    ]),
  );

test('given a cohort whose generations were served by two providers in a 3 to 1 token ratio, when the insights page is requested, then its provider bar splits 75% and 25%, naming each provider', async () => {
  const bars = barsOf(
    await dashboard([
      { id: 'p1', fingerprint: SONNET, seconds: 60, cost: 1, toolCalls: 1, retries: 0, providers: { Anthropic: 2000, 'Amazon Bedrock': 500 } },
      { id: 'p2', fingerprint: SONNET, seconds: 60, cost: 1, toolCalls: 1, retries: 0, providers: { Anthropic: 1000, 'Amazon Bedrock': 500 } },
    ]).costPage(),
  );

  assert.deepEqual(bars.get(fingerprintHash(SONNET)), [
    { provider: 'Anthropic', share: '75', text: 'Anthropic 75.0%' },
    { provider: 'Amazon Bedrock', share: '25', text: 'Amazon Bedrock 25.0%' },
  ]);
});

test('given workloads across two workers, when the insights page is requested filtered to one worker, then the provider bars show only that worker', async () => {
  const quick = { fingerprint: SONNET, seconds: 60, cost: 1, toolCalls: 1, retries: 0 };
  const { costPage: page } = dashboard([
    { id: 'x1', worker: 'builder', providers: { Anthropic: 100 }, ...quick },
    { id: 'x2', worker: 'builder', providers: { Anthropic: 100 }, ...quick },
    { id: 'y1', worker: 'refiner', providers: { 'Amazon Bedrock': 100 }, ...quick },
  ]);

  const filtered = await page('?worker=refiner');

  assert.deepEqual(barsOf(filtered).get(fingerprintHash(SONNET)), [{ provider: 'Amazon Bedrock', share: '100', text: 'Amazon Bedrock 100.0%' }]);
});

test('given a pull request closed without merging and a cohort with no provider data, when the insights page is requested, then the cohort says it has no provider data', async () => {
  const page = await dashboard([
    { id: 'c1', fingerprint: SONNET, seconds: 60, cost: 0.1, toolCalls: 1, retries: 0, pullRequest: { state: 'closed', rework: 0 } },
  ]).costPage();

  assert.match(textOf(page), /No provider data/);
});

const PREVIOUS_SEEDS: Seed[] = [
  { id: 'old1', fingerprint: GLM, start: '2026-09-20T10:00:00.000Z', seconds: 60, cost: 0.4, toolCalls: 1, retries: 0, providers: { Anthropic: 100, 'Amazon Bedrock': 100 } },
  { id: 'new1', fingerprint: SONNET, start: '2026-09-21T10:00:00.000Z', seconds: 60, cost: 0.9, toolCalls: 1, retries: 0, providers: { Anthropic: 100, 'Amazon Bedrock': 100 } },
];

const slice = (page: string, pattern: RegExp): string => page.match(pattern)?.[0] ?? '';

test('given an active cohort and a previous cohort with provider shares, when the insights page is requested, then both are listed and the previous cohort bar is muted grey', async () => {
  const page = await dashboard(PREVIOUS_SEEDS).costPage();
  const bar = (hash: string): string =>
    slice(page, new RegExp(`<div[^>]*data-provider-bar="${hash}"[^>]*>[\\s\\S]*?</div>\\s*</div>`));

  assert.equal(barsOf(page).size, 2);
  assert.match(bar(fingerprintHash(SONNET)), /bg-series-\d/);
  assert.match(bar(fingerprintHash(GLM)), /bg-muted/);
  assert.doesNotMatch(bar(fingerprintHash(GLM)), /series/);
});

test('given an active and two previous cohorts with provider data, when the Cost tab is requested, then Provider share shows the active cohort outside a collapsed "Previous cohorts" group counting 2', async () => {
  const section = slice(
    await dashboard([
      ...PREVIOUS_SEEDS,
      { id: 'old2', fingerprint: { ...GLM, promptTemplate: 'c3c3c3c3' }, start: '2026-09-19T10:00:00.000Z', seconds: 60, cost: 0.2, toolCalls: 1, retries: 0, providers: { Anthropic: 100 } },
    ]).costPage(),
    /<section[^>]*data-provider-shares[\s\S]*?<\/section>/,
  );
  const [shown, collapsed = ''] = section.split(/(?=<tbody[^>]*data-cohort-group="previous-providers")/);

  assert.deepEqual([...barsOf(shown!).keys()], [fingerprintHash(SONNET)]);
  assert.match(collapsed, /^<tbody[^>]*\sdata-collapsed[\s>]/);
  assert.match(collapsed, /<button[^>]*data-group-toggle[^>]*aria-expanded="false"/);
  assert.match(textOf(slice(collapsed, /<button[\s\S]*?<\/button>/)), /Previous cohorts\s*2$/);
  assert.equal(barsOf(collapsed).size, 2);
});
