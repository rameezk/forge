import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboard, SONNET, type Seed } from './insights-seed.ts';

const NOW = '2026-10-17T12:00:00.000Z';

const workload = (id: string, overrides: Partial<Seed> = {}): Seed => ({ id, fingerprint: SONNET, start: '2026-10-17T09:00:00.000Z', seconds: 60, cost: 1, toolCalls: 1, retries: 0, ...overrides });

const merged = (number: number) => ({ number, pullRequest: { state: 'merged' as const, rework: 0 } });

const open = (seeds: Seed[], query = ''): Promise<string> =>
  dashboard(seeds, undefined, { clock: () => new Date(NOW) }).costPage(query);

const textOf = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const tileOf = (page: string, basis: 'billed' | 'list-price'): string =>
  textOf(page.match(new RegExp(`<div[^>]*data-tile="spend-${basis}"[\\s\\S]*?(?=<div[^>]*data-tile=|<p[^>]*data-spend-tiles-note)`))?.[0] ?? '');

test('given $6 billed on workloads whose two pull requests merged and $2 billed on a failed dispatch, when the Cost tab is opened, then the Billed tile shows $8.00, 75% merged and $4.00 of all spend per merged PR', async () => {
  const page = await open([
    workload('first', { cost: 1, ...merged(11) }),
    workload('revision', { cost: 2, kind: 'revision', number: 11 }),
    workload('second', { cost: 3, ...merged(12) }),
    workload('failed', { cost: 2 }),
  ]);

  assert.equal(tileOf(page, 'billed'), 'Billed $8.00 75% merged · $4.00 all spend per merged PR');
  assert.match(page, /data-spend-tiles-note[^>]*>[^<]*whatever its Kind[^<]*cost per merged PR[^<]*chosen Kind/);
  assert.ok(page.indexOf('data-spend-tiles') < page.indexOf('data-spend-chart'));
});

test('given a billed workload and an unconfirmed one with an estimate, when the Cost tab is opened, then the Billed tile shows the estimate beside the billed total and leaves it out of every figure', async () => {
  const page = await open([workload('billed', { cost: 3, ...merged(11) }), workload('unconfirmed', { cost: 1, unconfirmedEstimate: 0.5 })]);

  assert.equal(tileOf(page, 'billed'), 'Billed $4.00 + ~$0.50 unconfirmed 75% merged · $4.00 all spend per merged PR');
});

test('given spend but no merged pull request, when the Cost tab is opened, then the Billed tile shows 0% merged and n/a of all spend per merged PR', async () => {
  const page = await open([workload('open', { number: 11, pullRequest: { state: 'open', rework: 0 } }), workload('failed', { cost: 2 })]);

  assert.equal(tileOf(page, 'billed'), 'Billed $3.00 0% merged · n/a all spend per merged PR');
});

test('given billed and subscription workloads, when the Cost tab is opened, then each basis has its own tile with its own merged pull requests, the list-price one says it is not billed and no figure adds them together', async () => {
  const page = await open([
    workload('billed', { cost: 2, ...merged(11) }),
    workload('subscription', { cost: 0, listPrice: 90, ...merged(12) }),
    workload('subscription-failed', { cost: 0, listPrice: 10 }),
  ]);

  assert.equal(tileOf(page, 'billed'), 'Billed $2.00 100% merged · $2.00 all spend per merged PR');
  assert.equal(tileOf(page, 'list-price'), 'List-price equivalent $100.00 Not billed · 90% merged · $100.00 all spend per merged PR');
  assert.doesNotMatch(textOf(page), /\$102\.00/);
});

test('given a running billed workload and a subscription one with an unpriced generation, when the Cost tab is opened, then the Billed tile is marked pending and the list-price one partial', async () => {
  const page = await open([workload('running', { cost: 1, running: true }), workload('partial', { cost: 0, listPrice: 3, unpricedGeneration: true })]);

  assert.equal(tileOf(page, 'billed'), 'Billed $1.00 pending 0% merged · n/a all spend per merged PR');
  assert.equal(tileOf(page, 'list-price'), 'List-price equivalent $3.00 partial Not billed · 0% merged · n/a all spend per merged PR');
});

test('given workloads of two repositories and one older than the range, when the Cost tab is opened with a repository chosen and Kind on Revision, then the tile counts that repository\'s workloads of every kind in the range', async () => {
  const page = await open(
    [
      workload('here', { cost: 1, repository: 'site' }),
      workload('conflict', { cost: 2, repository: 'site', kind: 'conflict-resolution' }),
      workload('old', { cost: 4, repository: 'site', start: '2026-08-01T09:00:00.000Z' }),
      workload('other', { cost: 8 }),
    ],
    '?repository=site&kind=revision',
  );

  assert.equal(tileOf(page, 'billed'), 'Billed $3.00 0% merged · n/a all spend per merged PR');
});
