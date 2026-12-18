import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from './html.ts';
import { dashboard, type Seed } from './insights-seed.ts';

const attribute = (tag: string, name: string): string => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1] ?? '';

const chartedOf = (page: string): Map<string, string> =>
  new Map(
    [...page.matchAll(/<g\s([^>]*\bdata-point\b[^>]*)>/g)].map(([, tag]) => [attribute(tag!, 'data-pr'), attribute(tag!, 'data-lines')]),
  );

const budgetLineOf = (page: string): string | undefined =>
  page.match(/<line\s[^>]*\bdata-budget\b[^>]*>/)?.[0]?.match(/data-value="([^"]*)"/)?.[1];

const largestOf = (page: string) =>
  [...page.matchAll(/<li\s([^>]*\bdata-largest\b[^>]*)>([\s\S]*?)<\/li>/g)].map(([, tag, body]) => ({
    pr: attribute(tag!, 'data-pr'),
    cells: Object.fromEntries([...body!.matchAll(/<[a-z]+[^>]*\sdata-metric="([^"]+)"[^>]*>([\s\S]*?)<\/[a-z]+>/g)].map(([, name, cell]) => [name!, textOf(cell!)])),
    href: body!.match(/<a\s[^>]*href="([^"]*)"/)?.[1],
  }));

const shareOf = (page: string): string => textOf(page.match(/<[a-z]+[^>]*\sdata-over-budget[^>]*>([\s\S]*?)<\/[a-z]+>/)?.[1] ?? 'missing');

const base = { seconds: 60, cost: 0.1, toolCalls: 1, retries: 0 };

const DRIFT: Seed[] = [
  { ...base, id: 'a1', pullRequest: { state: 'merged', rework: 0 }, size: { number: 1, reviewable: 120 } },
  { ...base, id: 'a2', pullRequest: { state: 'merged', rework: 0 }, size: { number: 2, reviewable: 280 } },
  { ...base, id: 'a3', pullRequest: { state: 'closed', rework: 0 }, size: { number: 3, reviewable: 900, moved: 200, lockfile: 1500, testData: 40, merged: false } },
];

test('given recorded pull requests of 120, 280 and 900 reviewable lines, when the reviewable size view is opened for that repository, then each is charted against a budget line at 300 and one in three is over budget', async () => {
  const page = await dashboard(DRIFT).sizePage('?repository=forge');

  assert.deepEqual([...chartedOf(page)], [['forge#1', '120'], ['forge#2', '280'], ['forge#3', '900']]);
  assert.equal(budgetLineOf(page), '300');
  assert.match(shareOf(page), /1 of 3/);
});

test('given those pull requests, when the view is opened, then the 900 line one leads the largest list with its full breakdown, that it closed unmerged and a link to it', async () => {
  const [lead, second] = largestOf(await dashboard(DRIFT).sizePage());

  assert.equal(lead!.pr, 'forge#3');
  assert.deepEqual(lead!.cells, { reviewable: '900', moved: '200', 'test-data': '40', lockfile: '1,500', outcome: 'closed' });
  assert.equal(lead!.href, 'https://github.com/rameezk/forge/pull/3');
  assert.equal(second!.pr, 'forge#2');
  assert.equal(second!.cells['outcome'], 'merged');
});

test('given pull requests in two repositories, two date ranges and two workers, when the view is filtered, then only matching ones are charted and listed', async () => {
  const seeds: Seed[] = [
    { ...base, id: 'a1', repository: 'forge', pullRequest: { state: 'merged', rework: 0 }, size: { number: 1, reviewable: 100, closedAt: '2026-09-10T10:00:00.000Z' } },
    { ...base, id: 'a2', repository: 'forge', pullRequest: { state: 'merged', rework: 0 }, size: { number: 2, reviewable: 200, closedAt: '2026-09-22T10:00:00.000Z' } },
    { ...base, id: 'a3', repository: 'hud', pullRequest: { state: 'merged', rework: 0 }, size: { number: 3, reviewable: 300, closedAt: '2026-09-22T10:00:00.000Z' } },
    { ...base, id: 'a4', repository: 'forge', worker: 'other', pullRequest: { state: 'merged', rework: 0 }, size: { number: 4, reviewable: 400, closedAt: '2026-09-22T10:00:00.000Z' } },
  ];
  const { sizePage } = dashboard(seeds, 'UTC');

  const filtered = await sizePage('?repository=forge&from=2026-09-20&to=2026-09-25&worker=builder');
  assert.deepEqual([...chartedOf(filtered).keys()], ['forge#2']);
  assert.deepEqual(largestOf(filtered).map(({ pr }) => pr), ['forge#2']);
  assert.deepEqual([...chartedOf(await sizePage('?worker=other')).keys()], ['forge#4']);
});

test('given a recorded pull request whose dispatch holds a URL that is not on GitHub, when the view is opened, then it is listed without a link', async () => {
  const seeds: Seed[] = [{ ...base, id: 'a1', pullRequest: { state: 'merged', rework: 0 }, size: { number: 1, reviewable: 50, url: 'javascript:alert(1)' } }];

  const [lead] = largestOf(await dashboard(seeds).sizePage());

  assert.equal(lead!.pr, 'forge#1');
  assert.equal(lead!.href, undefined);
});

const againstCriteriaOf = (page: string): Map<string, string[]> =>
  new Map(
    [...page.matchAll(/<g\s([^>]*\bdata-criteria-point\b[^>]*)>/g)].map(([, tag]) => [attribute(tag!, 'data-pr'), [attribute(tag!, 'data-criteria'), attribute(tag!, 'data-lines')]]),
  );

const CRITERIA: Seed[] = [
  { ...base, id: 'a1', pullRequest: { state: 'merged', rework: 0 }, size: { number: 1, reviewable: 120, criteria: 2 } },
  { ...base, id: 'a2', pullRequest: { state: 'merged', rework: 0 }, size: { number: 2, reviewable: 280, criteria: 4 } },
  { ...base, id: 'a3', pullRequest: { state: 'closed', rework: 0 }, size: { number: 3, reviewable: 900, criteria: 9, merged: false } },
];

test('given recorded pull requests whose tickets had 2, 4 and 9 acceptance criteria, when the view is opened, then each reviewable size is shown against its count', async () => {
  const page = await dashboard(CRITERIA).sizePage();

  assert.deepEqual([...againstCriteriaOf(page)], [['forge#1', ['2', '120']], ['forge#2', ['4', '280']], ['forge#3', ['9', '900']]]);
});

test('given pull requests with and without a recorded count, when the view is opened, then only those with one are plotted against it and the rest are counted', async () => {
  const seeds: Seed[] = [...CRITERIA, { ...base, id: 'a4', pullRequest: { state: 'merged', rework: 0 }, size: { number: 4, reviewable: 50 } }];

  const page = await dashboard(seeds).sizePage();

  assert.deepEqual([...againstCriteriaOf(page).keys()], ['forge#1', 'forge#2', 'forge#3']);
  assert.match(textOf(page.match(/<[a-z]+[^>]*\sdata-unmeasured[^>]*>([\s\S]*?)<\/[a-z]+>/)?.[1] ?? 'missing'), /1 pull request/);
});

test('given pull requests in two repositories, when the view is filtered to one, then only its pull requests are plotted against the count', async () => {
  const seeds: Seed[] = [
    { ...base, id: 'a1', repository: 'forge', pullRequest: { state: 'merged', rework: 0 }, size: { number: 1, reviewable: 100, criteria: 3 } },
    { ...base, id: 'a2', repository: 'hud', pullRequest: { state: 'merged', rework: 0 }, size: { number: 2, reviewable: 200, criteria: 8 } },
  ];

  assert.deepEqual([...againstCriteriaOf(await dashboard(seeds).sizePage('?repository=hud')).keys()], ['hud#2']);
});
