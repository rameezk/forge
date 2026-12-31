import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '@forge/shared';
import type { ConflictResolutionFailureRecord, DispatchOutcome, RevisionFailureRecord, RunStatus } from '@forge/shared';
import { appOver, runRecord } from './fixtures.ts';
import { cardFor, rowFor, textOf } from './html.ts';

const GITHUB = 'https://github.com/rameezk/forge/';
const STARTED = '2026-09-21T10:00:00.000Z';
const ENDED = '2026-09-21T10:03:20.000Z';

type Work =
  | { kind: 'dispatch'; outcome: 'unsettled' | DispatchOutcome }
  | { kind: 'revision'; outcome: 'unsettled' | 'done' | 'failed' | RevisionFailureRecord }
  | { kind: 'conflict resolution'; outcome: 'unsettled' | ConflictResolutionFailureRecord }
  | { kind: 'none' };

type Chip = 'running' | 'done' | 'failed';

type Pill = { attribute: string; value: string; label: string };

type Case = Work & { id: string; status: RunStatus; error?: string; pills: Pill[]; reason: string; chip: Chip };

const outcomePill = (state: string): Pill => ({ attribute: 'data-outcome', value: state, label: state });
const statusPill = (status: RunStatus, label: string = status): Pill => ({ attribute: 'data-status', value: status, label });

const DONE = outcomePill('done');
const FAILED = outcomePill('failed');
const RUNNING = outcomePill('running');
const HARNESS_ERROR = statusPill('error', 'harness error');
const INTERRUPTED = statusPill('interrupted');

const NO_LIMIT = Number.MAX_SAFE_INTEGER;

const PULL_REQUEST = { number: 500, url: `${GITHUB}pull/500` };

const CASES: Case[] = [
  { id: 'dispatch-done', kind: 'dispatch', outcome: { state: 'done', pullRequest: PULL_REQUEST }, status: 'success', pills: [DONE], reason: '', chip: 'done' },
  { id: 'dispatch-draft', kind: 'dispatch', outcome: { state: 'failed', reason: 'draft', detail: null }, status: 'success', pills: [FAILED], reason: 'Pull request still a draft', chip: 'failed' },
  { id: 'dispatch-detail', kind: 'dispatch', outcome: { state: 'failed', reason: 'no-pull-request', detail: 'the worker pushed nothing' }, status: 'success', pills: [FAILED], reason: 'No pull request: the worker pushed nothing', chip: 'failed' },
  { id: 'dispatch-harness-error', kind: 'dispatch', outcome: { state: 'failed', reason: 'errored', detail: null }, status: 'error', pills: [FAILED, HARNESS_ERROR], reason: 'Run errored', chip: 'failed' },
  { id: 'dispatch-interrupted', kind: 'dispatch', outcome: { state: 'failed', reason: 'interrupted', detail: null }, status: 'interrupted', pills: [FAILED, INTERRUPTED], reason: 'Interrupted', chip: 'failed' },
  { id: 'dispatch-running', kind: 'dispatch', outcome: 'unsettled', status: 'running', pills: [RUNNING], reason: '', chip: 'running' },
  { id: 'dispatch-unsettled', kind: 'dispatch', outcome: 'unsettled', status: 'success', pills: [RUNNING], reason: '', chip: 'running' },
  { id: 'dispatch-unsettled-harness-error', kind: 'dispatch', outcome: 'unsettled', status: 'error', pills: [RUNNING, HARNESS_ERROR], reason: '', chip: 'running' },
  { id: 'revision-done', kind: 'revision', outcome: 'done', status: 'success', pills: [DONE], reason: '', chip: 'done' },
  { id: 'revision-multi-line-detail', kind: 'revision', outcome: { reason: 'crashed', detail: 'GitHub rejected the FeedbackAnswers query\nfor rameezk/forge#143: boom' }, status: 'success', pills: [FAILED], reason: 'Crashed: GitHub rejected the FeedbackAnswers query', chip: 'failed' },
  { id: 'revision-unanswered', kind: 'revision', outcome: { reason: 'unanswered', detail: `${GITHUB}pull/9#issuecomment-1\nsecond line of the detail` }, status: 'success', pills: [FAILED], reason: 'Unanswered: https://github.com/rameezk/forge/pull/9#issuecomment-1', chip: 'failed' },
  { id: 'revision-no-reason', kind: 'revision', outcome: 'failed', status: 'success', pills: [FAILED], reason: 'no reason recorded', chip: 'failed' },
  { id: 'revision-no-reason-errored', kind: 'revision', outcome: 'failed', status: 'error', error: 'harness exited', pills: [FAILED, HARNESS_ERROR], reason: 'harness exited', chip: 'failed' },
  { id: 'revision-exceeded', kind: 'revision', outcome: { reason: 'exceeded', detail: 'budget' }, status: 'exceeded', pills: [FAILED, statusPill('exceeded')], reason: 'Exceeded: budget', chip: 'failed' },
  { id: 'revision-interrupted', kind: 'revision', outcome: { reason: 'interrupted', detail: null }, status: 'interrupted', pills: [FAILED, INTERRUPTED], reason: 'Interrupted', chip: 'failed' },
  { id: 'revision-unsettled', kind: 'revision', outcome: 'unsettled', status: 'success', pills: [RUNNING], reason: '', chip: 'running' },
  { id: 'revision-unsettled-harness-error', kind: 'revision', outcome: 'unsettled', status: 'error', pills: [RUNNING, HARNESS_ERROR], reason: '', chip: 'running' },
  { id: 'resolution-detail', kind: 'conflict resolution', outcome: { reason: 'not-merged', detail: 'abc1234 is missing' }, status: 'success', pills: [FAILED], reason: 'Not merged: abc1234 is missing', chip: 'failed' },
  { id: 'resolution-no-detail', kind: 'conflict resolution', outcome: { reason: 'still-conflicting', detail: null }, status: 'success', pills: [FAILED], reason: 'Still conflicting', chip: 'failed' },
  { id: 'resolution-unsettled', kind: 'conflict resolution', outcome: 'unsettled', status: 'success', pills: [RUNNING], reason: '', chip: 'running' },
  { id: 'resolution-unsettled-harness-error', kind: 'conflict resolution', outcome: 'unsettled', status: 'error', pills: [RUNNING, HARNESS_ERROR], reason: '', chip: 'running' },
  { id: 'none-success', kind: 'none', status: 'success', pills: [statusPill('success')], reason: '', chip: 'done' },
  { id: 'none-interrupted', kind: 'none', status: 'interrupted', pills: [INTERRUPTED], reason: '', chip: 'failed' },
];

const issue = (number: number) => ({ repository: 'forge', number, url: `${GITHUB}issues/${number}` });
const pull = (number: number) => ({ repository: 'forge', number, url: `${GITHUB}pull/${number}` });

const addRun = (store: Store, id: string, status: RunStatus, error: string | null = null): void => {
  store.runs.insertRun(runRecord({ id, status, error, startTime: STARTED, endTime: status === 'running' ? null : ENDED }));
};

const addWork = (store: Store, work: Work, runId: string, number: number): void => {
  if (work.kind === 'none') return;
  const startedAt = work.outcome === 'unsettled' ? new Date().toISOString() : STARTED;
  if (work.kind === 'dispatch') {
    const start = store.workloads.startDispatch(issue(number), runId, startedAt, NO_LIMIT, null);
    assert.ok('started' in start);
    if (work.outcome !== 'unsettled') store.workloads.endDispatch(start.started, work.outcome, ENDED);
  } else if (work.kind === 'revision') {
    const start = store.workloads.startRevision(pull(number), [], runId, startedAt, NO_LIMIT);
    assert.ok('started' in start);
    if (work.outcome === 'unsettled') return;
    if (typeof work.outcome === 'string') store.workloads.endRevision(start.started, work.outcome, ENDED);
    else store.workloads.endRevision(start.started, 'failed', ENDED, work.outcome);
  } else {
    const start = store.workloads.startConflictResolution(pull(number), [], runId, startedAt, NO_LIMIT, { headSha: `head-${number}`, defaultSha: 'default' });
    assert.ok('started' in start);
    if (work.outcome !== 'unsettled') store.workloads.endConflictResolution(start.started, 'failed', ENDED, work.outcome);
  }
};

const dashboard = () => {
  const store = Store.open(':memory:');
  CASES.forEach((entry, index) => {
    addRun(store, entry.id, entry.status, entry.error ?? null);
    addWork(store, entry, entry.id, index + 1);
  });
  return appOver(store);
};

const pageAt = async (app: ReturnType<typeof dashboard>, path: string): Promise<string> => (await app.request(path)).text();

const element = (html: string, tag: string, attribute: string): string =>
  html.match(new RegExp(`<${tag}[^>]*\\s${attribute}[\\s>][\\s\\S]*?</${tag}>`))?.[0] ?? '';

const pills = (html: string): Pill[] =>
  [...html.matchAll(/<span[^>]*\s(data-(?:outcome|status))="([^"]*)"[^>]*>[\s\S]*?<\/span>/g)].map(([pill, attribute, value]) => ({ attribute: attribute!, value: value!, label: textOf(pill) }));

const labels = (of: Pill[]): string => of.map(({ label }) => label).join(' ');

const statusCell = (row: string): string => row.match(/<td[^>]*>(?:(?!<\/td>)[\s\S])*?data-(?:outcome|status)[\s\S]*?<\/td>/)?.[0] ?? '';

const byCase = <T>(of: (entry: Case) => T): Record<string, T> => Object.fromEntries(CASES.map((entry) => [entry.id, of(entry)]));

const EXPECTED_LEADS = byCase(({ pills, reason }) => ({ pills, reason }));

const leadIn = (fragment: string) => ({ pills: pills(fragment), reason: textOf(element(fragment, 'div', 'data-reason')) });

test('given a run for every case in the outcome table, when the Workloads list is requested, then each row shows the pills and reason line of its case', async () => {
  const page = await pageAt(dashboard(), '/workloads?range=any');

  const observed = byCase(({ id }) => {
    const row = rowFor(page, id);
    return { ...leadIn(row), cell: textOf(statusCell(row)) };
  });

  assert.deepEqual(observed, byCase(({ pills, reason }) => ({ pills, reason, cell: `${labels(pills)} ${reason}`.trim() })));
  assert.doesNotMatch(page, /data-run-error|data-outcome-text/);
});

test('given a run for every case in the outcome table, when the Workloads list is read at phone width, then each card shows the pills and reason line of its case', async () => {
  const page = await pageAt(dashboard(), '/workloads?range=any');

  assert.deepEqual(byCase(({ id }) => leadIn(cardFor(page, id))), EXPECTED_LEADS);
});

const LINK_ATTRIBUTE: Partial<Record<Work['kind'], string>> = {
  revision: 'data-revised-pull-request',
  'conflict resolution': 'data-resolved-pull-request',
};

const reasonBlockText = (page: string): string =>
  textOf(page.match(/<(summary|span)[^>]*\sdata-reason-summary[\s>][\s\S]*?<\/\1>/)?.[0] ?? '').replace(' : ', ': ');

test('given a run for every case in the outcome table, when each run page is requested, then the summary, the reason block and the pull request link show its case', async () => {
  const app = dashboard();
  const pages = new Map(await Promise.all(CASES.map(async ({ id }) => [id, await pageAt(app, `/runs/${id}`)] as const)));

  const observed = byCase(({ id, reason }) => {
    const page = pages.get(id)!;
    const summary = element(page, 'p', 'data-summary');
    return {
      pills: pills(summary),
      summaryLeadsWithPills: textOf(summary).startsWith(labels(pills(summary))),
      reason: reasonBlockText(page),
      summaryRepeatsReason: reason !== '' && textOf(summary).includes(reason),
      links: Object.values(LINK_ATTRIBUTE).flatMap((attribute) => {
        const link = element(page, 'dd', attribute);
        return link === '' ? [] : [{ attribute, pills: pills(link) }];
      }),
    };
  });

  assert.deepEqual(observed, byCase(({ kind, pills, reason }) => {
    const attribute = LINK_ATTRIBUTE[kind];
    return { pills, summaryLeadsWithPills: true, reason, summaryRepeatsReason: false, links: attribute === undefined ? [] : [{ attribute, pills: pills.slice(0, 1) }] };
  }));
});

test('given a run for every case in the outcome table, when each status filter is picked, then the chips count outcomes and the filter lists the runs of its chip', async () => {
  const app = dashboard();
  const filters = ['all', 'running', 'done', 'failed'] as const;
  const under = (filter: (typeof filters)[number]): string[] => CASES.filter(({ chip }) => filter === 'all' || chip === filter).map(({ id }) => id).sort();
  const chips = filters.map((filter) => ({ key: filter, text: `${filter[0]!.toUpperCase()}${filter.slice(1)} ${under(filter).length}` }));

  const observed = Object.fromEntries(await Promise.all(filters.map(async (filter) => {
    const page = await pageAt(app, `/workloads?range=any${filter === 'all' ? '' : `&status=${filter}`}`);
    return [filter, {
      chips: [...page.matchAll(/<a[^>]*\sdata-status-chip="([^"]*)"[^>]*>[\s\S]*?<\/a>/g)].map(([chip, key]) => ({ key: key!, text: textOf(chip) })),
      listed: [...page.matchAll(/<tr[^>]*\sdata-run="([^"]+)"/g)].map(([, id]) => id!).sort(),
    }];
  })));

  assert.deepEqual(observed, Object.fromEntries(filters.map((filter) => [filter, { chips, listed: under(filter) }])));
});

test('given a run with no workload that ended success, when the list is requested, then it shows a single success pill whose tooltip says the harness finished cleanly', async () => {
  const row = rowFor(await pageAt(dashboard(), '/workloads?range=any'), 'none-success');

  assert.deepEqual(pills(row), [statusPill('success')]);
  assert.match(row, /title="The harness finished cleanly"/);
});

test('given runs covering each outcome and run status, when the list is requested, then every pill carries a tooltip', async () => {
  const page = await pageAt(dashboard(), '/workloads?range=any');
  const tags = [...page.matchAll(/<span[^>]*\sdata-(?:outcome|status)="[^"]*"[^>]*>/g)].map(([tag]) => tag);

  assert.ok(tags.length > 0);
  for (const tag of tags) assert.match(tag, /\stitle="[^"]{10,}"/, tag);
  assert.match(page, /data-status="error"[^>]*title="[^"]*harness/);
});

test('given a ticket whose dispatch run ended success and whose revision run was interrupted, when the attempts page is requested, then the revision leads with failed beside interrupted, and every pill has a tooltip', async () => {
  const store = Store.open(':memory:');
  addRun(store, 'built', 'success');
  addWork(store, { kind: 'dispatch', outcome: { state: 'done', pullRequest: pull(31) } }, 'built', 21);
  addRun(store, 'revised', 'interrupted');
  addWork(store, { kind: 'revision', outcome: { reason: 'interrupted', detail: null } }, 'revised', 31);
  const page = await pageAt(appOver(store), '/tickets/forge/21');
  const revisionRow = element(page, 'tr', 'data-revision="revised"');

  assert.deepEqual(pills(revisionRow), [FAILED, INTERRUPTED]);
  const tags = [...page.matchAll(/<span[^>]*\sdata-(?:outcome|status)="[^"]*"[^>]*>/g)].map(([tag]) => tag);
  assert.ok(tags.length >= 3);
  for (const tag of tags) assert.match(tag, /\stitle="[^"]{10,}"/, tag);
});
