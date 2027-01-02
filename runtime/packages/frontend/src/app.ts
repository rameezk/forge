import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { aggregateRisk, autoMergeStatus, holdsNewWork, type DiskReading, summarizeRisk, type DispatchOrder, type ManagedRepositoriesView, type QueueSettings, INSIGHT_KIND_FILTERS, rawEventsRef, readQueue, DEFAULT_QUIET_PERIOD_SECONDS, QUEUE_PATH, requestRecordRef, type Queue, UNKNOWN_COHORT, type InsightsFilter, type RunPullRequestWorkload, type AutoMergeStatus, type RunRecord, type Store } from '@forge/shared';
import { mountApi } from './api.ts';
import { assetPath } from './assets.ts';
import { isDownloadable, type TranscriptSource } from './transcript.ts';
import { parseTranscriptShow, readFullTranscript, type TranscriptShow } from './full-transcript.ts';
import { renderTicketAttempts } from './views/attempts.ts';
import { nextAttemptsPage } from './views/next/attempts.ts';
import { readTicketAttempts } from './ticket-attempts.ts';
import { boardPage, type BoardPageSettings } from './views/board.ts';
import { renderFullTranscript } from './views/full-transcript.ts';
import { parsePeriod } from './periods.ts';
import { queuePage } from './views/queue.ts';
import { DEFAULT_INSIGHTS_TAB, defaultKindOf, INSIGHTS_TABS, renderBox, renderCohortPage, renderInsights, renderReviewableSize, renderRisk, renderUnknownCohortPage, type InsightsQuery } from './views/insights.ts';
import { isOldSample } from './views/box.ts';
import type { RunNames } from './views/workload-cell.ts';
import { boxSpanOf, parseBoxSpan } from './views/box-charts.ts';
import { boxWorkloadOf, type BoxWorkload } from './views/box-workloads.ts';
import { renderDetail } from './views/run.ts';
import { isRunPageSettled, readRunPage } from './run-page.ts';
import { NAV_PAGES } from './views/shared.ts';
import type { AssetHrefs, NextAssetHrefs, Display, NextDisplay, Activity } from './display.ts';
import { readBoard } from './board.ts';
import { readLanded } from './landed.ts';
import { readWhoActs, type WhoActs } from './who-acts.ts';
import { readCohortPage } from './cohort-page.ts';
import { nextCohortPage, nextUnknownCohortPage } from './views/next/cohort.ts';
import { nextBoardPage } from './views/next/board.ts';
import { groupingOf } from './overview-groups.ts';
import { overviewPage } from './views/next/overview.ts';
import { nextRunPage } from './views/next/run.ts';
import { nextTranscriptPage } from './views/next/transcript.ts';
import { runOutcomeOf, type RunOutcome } from './outcome.ts';
import type { DeployStatus } from './deploy-status.ts';
import { attentionItems, type AttentionInput } from './attention.ts';
import { needsOperator, type GradingAttention } from './grading.ts';
import { dayRange, parseDay } from './days.ts';
import { automaticDays, isAutomatic, parsePage, parseRange, parseWorkloadFilter, rangeDays } from './workload-filter.ts';
import { renderList } from './views/workloads.ts';

const ATTEMPTS_PAGE = /^(?:\/next)?\/tickets\/[^/]+\/[1-9]\d*$/;

const COHORT_PAGE = new RegExp(`^(?:/next)?/cohorts/(?:${UNKNOWN_COHORT}|[0-9a-f]{64})(?:\\?.*)?$`);

const VERSION_ATTRIBUTE = / data-version="[^"]*"/;

const NEXT_RUN_PAGE = /^\/next\/runs\/([^/?]+)(?:\/transcript)?(?:\?.*)?$/;

const DETAIL_PAGE = /^\/runs\/([^/?]+)(?:\/transcript)?(?:\?.*)?$/;

const runOfPage = (pattern: RegExp, page: string): string | undefined => {
  const encoded = pattern.exec(page)?.[1];
  if (encoded === undefined) return undefined;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
};

interface Check {
  version: string;
  finished: boolean;
}

export interface AppOptions {
  store: Store;
  transcripts: TranscriptSource;
  css: string;
  nextCss?: string;
  font?: Uint8Array<ArrayBuffer>;
  logo: string;
  idiomorph: string;
  client: string;
  timeZone?: string;
  clock?: () => Date;
  checkIntervalMs?: number;
  maxConcurrent?: number;
  maxOpenPullRequests?: number | null;
  gradingRepositories?: readonly string[];
  autoMergeRepositories?: readonly string[];
  feedbackRepositories?: readonly string[];
  ticketRepositories?: readonly string[];
  conflictRepositories?: readonly string[];
  quietPeriodSeconds?: number;
  dispatchOrder?: DispatchOrder;
  repositoryPriorities?: Readonly<Record<string, number>>;
  deployStatus?: () => DeployStatus | null;
  disk?: DiskReading;
  repositories?: ManagedRepositoriesView;
}

export const createApp = ({
  store,
  transcripts,
  css,
  nextCss = '',
  font = new Uint8Array(),
  logo,
  idiomorph,
  client,
  timeZone = 'UTC',
  clock = () => new Date(),
  checkIntervalMs = 1000,
  maxConcurrent = 1,
  maxOpenPullRequests = 5,
  gradingRepositories = [],
  autoMergeRepositories = [],
  feedbackRepositories = [],
  ticketRepositories = [],
  conflictRepositories = [],
  quietPeriodSeconds = DEFAULT_QUIET_PERIOD_SECONDS,
  dispatchOrder = 'oldest',
  repositoryPriorities = {},
  deployStatus = () => null,
  disk = () => ({ space: 1, inodes: 1 }),
  repositories = [],
}: AppOptions): Hono => {
  const app = new Hono();
  const assets: AssetHrefs = {
    stylesheet: assetPath('dashboard', 'css', css),
    logo: assetPath('logo', 'svg', logo),
    idiomorph: assetPath('idiomorph', 'js', idiomorph),
    client: assetPath('live', 'js', client),
  };
  const display: Display = { assets, timeZone };
  const darkLogo = logo.replace(/@media \(prefers-color-scheme:dark\)\{(\.m\{[^}]*\})\}/, '$1');
  const nextAssets: NextAssetHrefs = {
    ...assets,
    font: assetPath('jetbrains-mono', 'woff2', font),
    stylesheet: assetPath('next', 'css', nextCss),
    logo: assetPath('logo-dark', 'svg', darkLogo),
  };

  const holding = (): boolean => holdsNewWork(disk);

  const outcomeOfRun = (runId: string): RunOutcome | null => {
    const now = clock().toISOString();
    return runOutcomeOf(store.workloads.pullRequestWorkloadOfRun(runId, now)?.workload, store.workloads.dispatchOfRun(runId, now) ?? undefined);
  };

  const queueSettings: QueueSettings = {
    repositories: Object.fromEntries(
      [...new Set([...ticketRepositories, ...feedbackRepositories, ...conflictRepositories, ...Object.keys(repositoryPriorities)])].map((name) => [
        name,
        {
          on: {
            ...(ticketRepositories.includes(name) ? { ticket: true } : {}),
            ...(feedbackRepositories.includes(name) ? { feedback: true } : {}),
            ...(conflictRepositories.includes(name) ? { conflict: true } : {}),
          },
          priority: repositoryPriorities[name] ?? 0,
        },
      ]),
    ),
    maxConcurrent,
    maxOpenPullRequests,
    order: dispatchOrder,
    quietPeriodSeconds,
    disk,
  };

  const queue = () => readQueue(store, queueSettings, clock().toISOString());

  const queueDigest = (): string => createHash('sha256').update(JSON.stringify(queue())).digest('hex');

  const transcriptSizeOf = (run: RunRecord | undefined): number | undefined => {
    const ref = run?.transcriptRef ?? null;
    return ref === null ? undefined : transcripts.size(ref);
  };

  const eventsOf = (run: RunRecord) => (run.transcriptRef === null ? [] : transcripts.read(run.transcriptRef));

  const transcriptOf = (run: RunRecord, show: TranscriptShow) =>
    readFullTranscript(run, eventsOf(run), store.runs.listGenerations(run.id), store.runs.listSkillLoads(run.id), show);

  const pageCheck = (...more: (() => unknown)[]): (() => Check) => () => ({
    version: JSON.stringify([store.dataVersion(), deployStatus(), escalatedGrading(), holding(), ...more.map((part) => part())]),
    finished: false,
  });

  const watch = (page: string | undefined): (() => Check) | undefined => {
    if (page === undefined) return undefined;
    const path = page.split('?')[0]!;
    if (path === '/next' || path === '/next/board' || path === QUEUE_PATH) return pageCheck(queueDigest);
    if (path === '/insights' && new URL(page, 'http://dashboard').searchParams.get('tab') === 'box') return pageCheck(() => isOldSample(store.box.latestSample(), clock().getTime()));
    if (NAV_PAGES.has(path) || ATTEMPTS_PAGE.test(page) || COHORT_PAGE.test(page)) return pageCheck();
    const nextRunId = runOfPage(NEXT_RUN_PAGE, page);
    if (nextRunId !== undefined) return store.runs.getRun(nextRunId) === undefined ? undefined : pageCheck(() => outcomeOfRun(nextRunId)?.state, () => transcriptSizeOf(store.runs.getRun(nextRunId)));
    const runId = runOfPage(DETAIL_PAGE, page);
    if (runId === undefined || store.runs.getRun(runId) === undefined) return undefined;
    return () => {
      const run = store.runs.getRun(runId);
      const held = holding();
      const outcome = outcomeOfRun(runId);
      return {
        version: JSON.stringify([store.dataVersion(), transcriptSizeOf(run), held, outcome?.state]),
        finished: run !== undefined && isRunPageSettled(run, outcome) && !held,
      };
    };
  };

  const gradingAttention = (): GradingAttention | null =>
    gradingRepositories.length === 0 ? null : { status: store.grades.gradingStatus(), now: clock().getTime() };

  const autoMergePause = (): AutoMergeStatus | null => {
    if (autoMergeRepositories.length === 0) return null;
    const status = autoMergeStatus(store);
    return status.state === 'paused' ? status : null;
  };

  const escalatedGrading = (): boolean => {
    const grading = gradingAttention();
    return grading !== null && needsOperator(grading) !== null;
  };

  const attentionInput = (): AttentionInput => ({
    lowDisk: holding(),
    deploy: deployStatus(),
    grading: gradingAttention(),
    autoMergePause: autoMergePause(),
    repositories: store.frontier.listRepositoryProblems(),
  });

  const displayOf = (c: Context): Display => {
    const { pathname, search } = new URL(c.req.url);
    const version = watch(pathname + search)?.().version;
    const problems = attentionInput();
    return version === undefined ? { ...display, ...problems } : { ...display, version, ...problems };
  };

  const serveImmutable = (href: string, body: string | Uint8Array<ArrayBuffer>, contentType: string): void => {
    app.get(href, (c) => {
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
      return c.body(body, 200, { 'Content-Type': contentType });
    });
  };

  serveImmutable(assets.stylesheet, css, 'text/css; charset=utf-8');
  serveImmutable(assets.logo, logo, 'image/svg+xml; charset=utf-8');
  serveImmutable(assets.idiomorph, idiomorph, 'text/javascript; charset=utf-8');
  serveImmutable(assets.client, client, 'text/javascript; charset=utf-8');
  serveImmutable(nextAssets.stylesheet, nextCss, 'text/css; charset=utf-8');
  serveImmutable(nextAssets.logo, darkLogo, 'image/svg+xml; charset=utf-8');
  serveImmutable(nextAssets.font, font, 'font/woff2');

  const boardSettings: BoardPageSettings = { maxConcurrent, maxOpenPullRequests, gradingRepositories, autoMergeRepositories, feedbackRepositories, dispatchOrder, repositoryPriorities };

  app.get('/', (c) => c.html(boardPage({ store, settings: boardSettings, now: clock(), group: c.req.query('group'), display: displayOf(c) })));

  mountApi(app, store, clock, repositories, boardSettings, () => attentionItems(attentionInput()), queue);

  const activityAt = (now: Date, { running }: Queue): Activity => ({
    running,
    runningLimit: maxConcurrent,
    review: { ...store.workloads.reviewSlotsTaken(now.toISOString()), limit: maxOpenPullRequests },
    now: now.getTime(),
  });

  const nextDisplayOf = (c: Context, whoActs: WhoActs, now: Date, queued = queue()): NextDisplay => ({
    ...displayOf(c),
    assets: nextAssets,
    activity: activityAt(now, queued),
    box: store.box.latestSample(),
    counts: whoActs.counts,
  });

  app.get('/next', (c) => {
    const now = clock();
    const board = readBoard(store, boardSettings, now);
    const whoActs = readWhoActs(store, boardSettings, now, board);
    const queued = queue();
    return c.html(overviewPage({ display: nextDisplayOf(c, whoActs, now, queued), board, whoActs, landed: readLanded(board, timeZone, now), queue: queued, runningLimit: maxConcurrent, now, find: c.req.query('find') ?? '', grouping: groupingOf(c.req.query('group')) }));
  });

  app.get('/next/board', (c) => {
    const now = clock();
    const board = readBoard(store, boardSettings, now);
    const shown = nextDisplayOf(c, readWhoActs(store, boardSettings, now, board), now);
    return c.html(nextBoardPage({ display: shown, board, now, group: c.req.query('group') }));
  });

  app.get('/next/runs/:id', (c) => {
    const run = store.runs.getRun(c.req.param('id'));
    if (run === undefined) return c.notFound();
    const at = clock();
    const shown = nextDisplayOf(c, readWhoActs(store, boardSettings, at), at);
    return c.html(nextRunPage(readRunPage(store, transcripts, run, at), shown, at.getTime()));
  });

  app.get('/next/runs/:id/transcript', (c) => {
    const run = store.runs.getRun(c.req.param('id'));
    if (run === undefined) return c.notFound();
    const show = parseTranscriptShow(c.req.query('show'));
    const at = clock();
    const shown = nextDisplayOf(c, readWhoActs(store, boardSettings, at), at);
    return c.html(nextTranscriptPage(run, store.workloads.ticketTitleOfRun(run.id), transcriptOf(run, show), show, shown));
  });

  app.get('/next/tickets/:repository/:number', (c) => {
    const at = clock();
    const read = readTicketAttempts(store, c.req.param('repository'), c.req.param('number'), at);
    if (read === undefined) return c.notFound();
    const shown = nextDisplayOf(c, readWhoActs(store, boardSettings, at), at);
    return c.html(nextAttemptsPage(read, shown));
  });

  app.get(QUEUE_PATH, (c) => {
    const shown = displayOf(c);
    return c.html(queuePage(queue(), shown));
  });

  app.get('/work', (c) => c.redirect('/'));

  app.get('/runs', (c) => c.redirect(`/workloads${new URL(c.req.url).search}`));

  const pullRequestWorkloadsByRun = (now: string): Map<string, RunPullRequestWorkload> =>
    new Map<string, RunPullRequestWorkload>([
      ...store.workloads.listRevisions(now).flatMap((workload): [string, RunPullRequestWorkload][] =>
        workload.runId === null ? [] : [[workload.runId, { kind: 'revision', workload }]],
      ),
      ...store.workloads.listConflictResolutions(now).flatMap((workload): [string, RunPullRequestWorkload][] =>
        workload.runId === null ? [] : [[workload.runId, { kind: 'conflict-resolution', workload }]],
      ),
    ]);

  const runNamesAt = (now: string): RunNames => ({
    pullRequestWorkloads: pullRequestWorkloadsByRun(now),
    dispatches: store.workloads.mapRunDispatches(now),
    diagnoses: new Set(store.diagnoses.listDiagnoses(now).map(({ runId }) => runId)),
    titles: store.workloads.mapRunTicketTitles(),
  });

  const boxWorkloadsBetween = (from: string, to: string, { pullRequestWorkloads, dispatches, diagnoses }: RunNames): BoxWorkload[] =>
    store.runs.runsBetween(from, to).map(({ run, figures }) =>
      boxWorkloadOf(run, figures, pullRequestWorkloads.get(run.id), dispatches.get(run.id), diagnoses.has(run.id)),
    );

  app.get('/workloads', (c) => {
    const shown = displayOf(c);
    const at = clock();
    const now = at.toISOString();
    const categories = store.diagnoses.latestDiagnosisCategories(now);
    return c.html(renderList(store.runs.listRuns(), parseWorkloadFilter(c.req.query()), parsePage(c.req.query()), store.runs.listPriceEquivalents(), runNamesAt(now), categories, store.runs.runCohorts(), shown, at.getTime()));
  });

  const queryOf = (query: Record<string, string>): InsightsQuery => {
    const from = parseDay(query['from']);
    const to = parseDay(query['to']);
    const range = parseRange(query['range']);
    const per = parsePeriod(query['per']);
    const tab = INSIGHTS_TABS.find((candidate) => candidate === query['tab']) ?? DEFAULT_INSIGHTS_TAB;
    const span = tab === 'box' ? parseBoxSpan(query['span']) : undefined;
    return {
      tab,
      kind: INSIGHT_KIND_FILTERS.find((kind) => kind === query['kind']) ?? defaultKindOf(tab),
      includeManual: tab !== 'failures' && query['manual'] === '1',
      ...(query['worker'] ? { worker: query['worker'] } : {}),
      ...(query['repository'] ? { repository: query['repository'] } : {}),
      ...(query['cohort'] ? { cohort: query['cohort'] } : {}),
      ...(range === undefined ? {} : { range }),
      ...(per === undefined ? {} : { per }),
      ...(span === undefined ? {} : { span }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    };
  };

  const daysOf = (query: InsightsQuery) =>
    query.tab === 'cost' && isAutomatic(query) ? automaticDays(clock().getTime(), timeZone, query.per) : rangeDays(query, clock().getTime(), timeZone);

  const boundsOf = (query: InsightsQuery) => {
    const { from, to } = daysOf(query);
    return dayRange(from, to, timeZone);
  };

  const filterOf = (query: InsightsQuery): InsightsFilter => {
    const { from: _from, to: _to, range: _range, per: _per, tab: _tab, cohort: _cohort, ...rest } = query;
    const { startedFrom, startedBefore } = boundsOf(query);
    return {
      ...rest,
      ...(startedFrom === undefined ? {} : { startedFrom: new Date(startedFrom).toISOString() }),
      ...(startedBefore === undefined ? {} : { startedBefore: new Date(startedBefore).toISOString() }),
    };
  };

  app.get('/insights', (c) => {
    const shown = displayOf(c);
    const query = queryOf(c.req.query());
    if (query.tab === 'box') {
      const now = clock().getTime();
      const span = boxSpanOf(query.span);
      const since = new Date(now - span.ms).toISOString();
      const until = new Date(now).toISOString();
      const samples = store.box.samplesSince(since);
      const names = runNamesAt(until);
      return c.html(renderBox({ latest: store.box.latestSample(), samples, now, span, workloads: boxWorkloadsBetween(since, until, names), figuredRuns: store.runs.listFiguredRunsSince(since), names }, query, shown));
    }
    if (query.tab === 'risk') {
      const options = store.grades.riskOptions();
      const fingerprint = query.cohort ?? options.cohorts[0];
      const { startedFrom, startedBefore } = boundsOf(query);
      const range = {
        ...(query.repository === undefined ? {} : { repository: query.repository }),
        ...(startedFrom === undefined ? {} : { gradedFrom: new Date(startedFrom).toISOString() }),
        ...(startedBefore === undefined ? {} : { gradedBefore: new Date(startedBefore).toISOString() }),
      };
      const grades = fingerprint === undefined ? [] : store.grades.listRiskGrades({ fingerprint, ...range });
      return c.html(renderRisk(aggregateRisk(grades), summarizeRisk(grades, store.grades.listFailedGradingHeads(range)), { ...query, ...(fingerprint === undefined ? {} : { cohort: fingerprint }) }, options, shown, autoMergeStatus(store), store.autoMerge.autoMergeCounts(range), autoMergeRepositories));
    }
    const filter = filterOf(query);
    if (query.tab === 'size') {
      const { startedFrom, startedBefore } = boundsOf(query);
      const sizes = store.pullRequestSizes.listForInsights({
        ...(query.worker === undefined ? {} : { worker: query.worker }),
        ...(query.repository === undefined ? {} : { repository: query.repository }),
        ...(startedFrom === undefined ? {} : { closedFrom: new Date(startedFrom).toISOString() }),
        ...(startedBefore === undefined ? {} : { closedBefore: new Date(startedBefore).toISOString() }),
      });
      return c.html(renderReviewableSize(sizes, query, store.insights.options(), shown));
    }
    const covered = daysOf(query);
    const spend = query.tab === 'cost' ? store.insights.listSpend(filter) : [];
    return c.html(renderInsights(store.insights.listCohorts(filter), store.insights.listPoints(filter), query.tab === 'cost' ? store.insights.listConfigRuns(filter) : [], store.insights.listProviderShares(filter), query, store.insights.options(), shown, spend, covered, clock().getTime()));
  });

  app.get(`/cohorts/${UNKNOWN_COHORT}`, (c) => {
    const shown = displayOf(c);
    return store.runs.hasUnknownConfigRuns() ? c.html(renderUnknownCohortPage(shown)) : c.notFound();
  });

  app.get('/cohorts/:hash', (c) => {
    const shown = displayOf(c);
    const hash = c.req.param('hash');
    const page = readCohortPage(store, hash, c.req.query('against') ?? '');
    return page === null ? c.notFound() : c.html(renderCohortPage(page, shown));
  });

  app.get(`/next/cohorts/${UNKNOWN_COHORT}`, (c) => {
    if (!store.runs.hasUnknownConfigRuns()) return c.notFound();
    const at = clock();
    return c.html(nextUnknownCohortPage(nextDisplayOf(c, readWhoActs(store, boardSettings, at), at)));
  });

  app.get('/next/cohorts/:hash', (c) => {
    const page = readCohortPage(store, c.req.param('hash'), c.req.query('against') ?? '');
    if (page === null) return c.notFound();
    const at = clock();
    return c.html(nextCohortPage(page, nextDisplayOf(c, readWhoActs(store, boardSettings, at), at)));
  });

  app.get('/tickets/:repository/:number', (c) => {
    const shown = displayOf(c);
    const read = readTicketAttempts(store, c.req.param('repository'), c.req.param('number'), clock());
    return read === undefined ? c.notFound() : c.html(renderTicketAttempts(read, shown));
  });

  app.get('/runs/:id', (c) => {
    const shown = displayOf(c);
    const run = store.runs.getRun(c.req.param('id'));
    if (run === undefined) return c.notFound();
    return c.html(renderDetail(readRunPage(store, transcripts, run, clock()), shown));
  });

  app.get('/runs/:id/transcript', (c) => {
    const shown = displayOf(c);
    const run = store.runs.getRun(c.req.param('id'));
    if (run === undefined) return c.notFound();
    const show = parseTranscriptShow(c.req.query('show'));
    return c.html(renderFullTranscript(run, store.workloads.ticketTitleOfRun(run.id), transcriptOf(run, show), show, shown));
  });

  const serveDownload = (path: `/runs/:id/${string}`, refOf: (run: RunRecord) => string | null): void => {
    app.get(path, (c) => {
      const run = store.runs.getRun(c.req.param('id'));
      const ref = run === undefined ? null : refOf(run);
      if (!isDownloadable(transcripts, ref)) return c.notFound();
      return c.body(transcripts.stream(ref), 200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="${ref}"`,
        'X-Content-Type-Options': 'nosniff',
      });
    });
  };

  serveDownload('/runs/:id/transcript.jsonl', (run) => run.transcriptRef);
  serveDownload('/runs/:id/raw-events', (run) => rawEventsRef(run.id));
  serveDownload('/runs/:id/request-record', (run) => requestRecordRef(run.id));

  const renderedHash = async (page: string): Promise<string> =>
    createHash('sha256')
      .update((await (await app.request(page)).text()).replace(VERSION_ATTRIBUTE, ''))
      .digest('hex');

  app.get('/events', (c) => {
    const page = c.req.query('page');
    const check = watch(page);
    if (page === undefined || check === undefined) return c.notFound();
    const renderedVersion = c.req.query('version');
    return streamSSE(c, async (stream) => {
      const signal = () => stream.writeSSE({ event: 'change', data: page });
      let checked = check();
      let sent = await renderedHash(page);
      if (checked.version !== renderedVersion) await signal();
      while (!checked.finished) {
        await stream.sleep(checkIntervalMs);
        if (stream.aborted) return;
        const current = check();
        const moved = current.version !== checked.version;
        checked = current;
        if (!moved) continue;
        const hash = await renderedHash(page);
        if (hash === sent) continue;
        sent = hash;
        await signal();
      }
      await stream.writeSSE({ event: 'done', data: page });
    });
  });

  return app;
};
