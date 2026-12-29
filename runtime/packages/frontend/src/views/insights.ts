import { html } from 'hono/html';
import { renderSizeChart, renderCriteriaChart, renderProviderShares } from '../chart.ts';
import { renderTypicalCostChart } from '../typical-cost-chart.ts';
import { renderSpendTiles } from '../spend-tiles.ts';
import { renderSpendChart, spendPanels } from '../spend-chart.ts';
import { dayOf, formatDayRange, type CoveredDays } from '../days.ts';
import type { Period } from '../periods.ts';
import { GROUP_HEADER, renderCollapsedGroup } from '../cohort-group.ts';
import { isGithubUrl, cohortHref, DIAGNOSIS_CATEGORIES, DIAGNOSIS_CATEGORY_LABELS, INSIGHT_KIND_FILTERS, sumFailures, UNKNOWN_COHORT, type CohortFailures, type DiagnosisCategory, type InsightKindFilter, cohortLabel, DEFAULT_HARNESS, DEFAULT_FINGERPRINT_PROVIDER, type CohortInsight, type RunSpend, type RanPair, type InsightPoint, type InsightsFilter, type InsightsOptions, type ProviderShare, RISK_GROUPS, REVIEW_BUDGET, type InsightPullRequestSize, sampleRateIn, PAUSE_BAR_PERCENT, PAUSE_WINDOW, WARM_UP_SETTLED, type AutoMergeCounts, type AutoMergeState, type AutoMergeStatus, type RiskOptions, type RiskRow, type RiskSummary, GRADING_FAILURES, type GradingFailure, type SupersedeCause, type ConfigFingerprint } from '@forge/shared';
import type { HtmlEscapedString } from 'hono/utils/html';
import { ANY_TIME, AUTOMATIC, AUTOMATIC_LABEL, currentRange, isAutomatic, workloadsHref } from '../workload-filter.ts';
import { cacheHitRate, formatCost, formatMinute, formatStarted, formatMeasure, formatElapsed, formatRate, formatBudget } from '../format.ts';
import { needsOperator, type GradingAttention } from '../grading.ts';
import { type Rendered, ROW, renderCohortLink, externalLink, SUBSCRIPTION_BADGE, CARD, type Cost, type Display, PAGE_TITLE, EMPTY, TABLE, layout, TD, PILL, LINK, TH, renderGradingSucceeded, renderRangePresets } from './shared.ts';

export const INSIGHTS_TABS = ['delivery', 'cost', 'failures', 'risk', 'size'] as const;

export type InsightsTab = (typeof INSIGHTS_TABS)[number];

export const DEFAULT_INSIGHTS_TAB: InsightsTab = 'delivery';

export const defaultKindOf = (tab: InsightsTab): InsightKindFilter => (tab === 'failures' ? 'all' : 'dispatch');

export interface InsightsQuery extends InsightsFilter {
  tab: InsightsTab;
  range?: string;
  per?: Period;
  from?: string;
  to?: string;
  cohort?: string;
}

const TAB_LABELS: Record<InsightsTab, string> = {
  delivery: 'Delivery',
  cost: 'Cost',
  failures: 'Failures',
  risk: 'Risk',
  size: 'Size',
};

const FIELD = 'flex flex-col gap-1 text-xs font-semibold uppercase tracking-[0.05em] text-muted';

const COHORT_TH = 'border-b border-line bg-raised px-2.5 py-2.5 text-[0.65rem] font-semibold uppercase leading-tight tracking-[0.04em] text-fg';

const COHORT_TD = 'border-t border-line px-2.5 py-2.5 align-baseline whitespace-nowrap text-right tabular-nums';

const RUN_TD = 'border-t border-line px-2.5 py-2.5 align-baseline text-right tabular-nums';

const INPUT = 'h-9 rounded-md border border-line bg-surface px-2 py-1.5 text-[0.9rem] font-normal normal-case tracking-normal text-fg';

const BUTTON = 'h-9 rounded-md border border-line bg-raised px-3 py-1.5 text-[0.9rem] font-semibold text-fg hover:bg-line';

const renderOptions = (values: string[], selected: string | undefined): Rendered =>
  html`${values.map((value) => html`<option value="${value}"${value === selected ? html` selected` : ''}>${value}</option>`)}`;

const LIST_PRICE_NOTE = html`<p class="m-0 mt-2 text-[0.8rem] text-muted" data-cost-note>Cohorts marked subscription show their list-price equivalent, what they would have cost at list price, not billed spend.</p>`;

const KIND_LABELS: Record<InsightKindFilter, string> = {
  dispatch: 'Dispatch',
  revision: 'Revision',
  'conflict-resolution': 'Conflict resolution',
  all: 'All',
};

const tabParams = (filter: InsightsQuery, tab: InsightsTab): URLSearchParams => {
  const params = new URLSearchParams();
  if (tab !== DEFAULT_INSIGHTS_TAB) params.set('tab', tab);
  if (filter.kind !== defaultKindOf(filter.tab)) params.set('kind', filter.kind);
  if (filter.worker) params.set('worker', filter.worker);
  if (filter.repository) params.set('repository', filter.repository);
  if (filter.range) params.set('range', filter.range);
  if (filter.from) params.set('from', filter.from);
  if (filter.to) params.set('to', filter.to);
  if (filter.per) params.set('per', filter.per);
  if (filter.includeManual) params.set('manual', '1');
  return params;
};

const tabHref = (filter: InsightsQuery, tab: InsightsTab): string => `/insights?${tabParams(filter, tab).toString()}`;

const rangeHref = ({ from: _from, to: _to, ...filter }: InsightsQuery, range: string): string => {
  const params = tabParams(filter, filter.tab);
  if (filter.cohort) params.set('cohort', filter.cohort);
  params.set('range', range);
  return `/insights?${params.toString()}`;
};

const periodHref = (filter: InsightsQuery, per: Period): string => `/insights?${tabParams({ ...filter, per }, filter.tab).toString()}`;

const columnHref = ({ worker, repository }: InsightsQuery, from: string, to: string): string =>
  workloadsHref({ ...(worker === undefined ? {} : { worker }), ...(repository === undefined ? {} : { repository }), from, to });

const renderTabs = (filter: InsightsQuery): Rendered =>
  html`<nav class="mb-4 flex gap-1 border-b border-line" aria-label="Insights views" data-tabs>
    ${INSIGHTS_TABS.map(
      (tab) =>
        html`<a href="${tabHref(filter, tab)}" data-tab="${tab}"${tab === filter.tab ? html` aria-current="page"` : ''} class="-mb-px border-b-2 px-3 py-2 text-[0.9rem] font-semibold no-underline ${tab === filter.tab ? 'border-fg text-fg' : 'border-transparent text-muted hover:text-fg'}">${TAB_LABELS[tab]}</a>`,
    )}
  </nav>`;

const renderRange = (filter: InsightsQuery, covered: CoveredDays = {}): Rendered => {
  const automatic = filter.tab === 'cost';
  const current = currentRange(filter, automatic ? AUTOMATIC : ANY_TIME);
  return html`<div class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
    ${renderRangePresets('Range', current, (range) => rangeHref(filter, range), automatic ? [{ key: AUTOMATIC, label: AUTOMATIC_LABEL }] : [])}
    ${current === AUTOMATIC && covered.from !== undefined && covered.to !== undefined ? html`<span class="text-[0.8rem] tabular-nums text-muted" data-range-covered>${formatDayRange(covered.from, covered.to)}</span>` : ''}
  </div>`;
};

const renderHiddenField = (name: string, value: string | undefined): Rendered =>
  value === undefined ? '' : html`<input type="hidden" name="${name}" value="${value}" />`;

const FILTERS_FORM = 'insights-filters';

const renderKindField = (filter: InsightsQuery, form: Rendered | '' = ''): Rendered =>
  html`<label class="${FIELD}">Kind
      <select name="kind"${form} class="${INPUT}">
        ${INSIGHT_KIND_FILTERS.map((kind) => html`<option value="${kind}"${kind === filter.kind ? html` selected` : ''}>${KIND_LABELS[kind]}</option>`)}
      </select>
    </label>`;

const renderManualField = (filter: InsightsQuery, form: Rendered | '' = ''): Rendered =>
  html`<label class="flex items-center gap-2 py-2 text-[0.9rem] text-fg">
      <input type="checkbox" name="manual" value="1"${form}${filter.includeManual ? html` checked` : ''} />Include manual workloads
    </label>`;

const renderBelowFilters = (filter: InsightsQuery): Rendered => {
  const form = html` form="${FILTERS_FORM}"`;
  return html`<fieldset class="m-0 mb-4 flex min-w-0 flex-wrap items-end gap-3 border-0 p-0" data-below-filters>
    <legend class="mb-2 p-0 text-xs font-semibold uppercase tracking-[0.05em] text-muted">Applies to everything below</legend>
    ${renderKindField(filter, form)}
    ${renderManualField(filter, form)}
    <button type="submit"${form} class="${BUTTON}">Apply</button>
  </fieldset>`;
};

const renderInsightsFilters = (
  filter: InsightsQuery,
  options: InsightsOptions,
): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<form id="${FILTERS_FORM}" method="get" action="/insights" class="mb-4 flex flex-wrap items-end gap-3" data-filters>
    <input type="hidden" name="tab" value="${filter.tab}" />
    ${renderHiddenField('range', filter.range)}
    ${renderHiddenField('per', filter.per)}
    <label class="${FIELD}">Worker
      <select name="worker" class="${INPUT}">
        <option value="">All</option>
        ${renderOptions(options.workers, filter.worker)}
      </select>
    </label>
    <label class="${FIELD}">Repository
      <select name="repository" class="${INPUT}">
        <option value="">All</option>
        ${renderOptions(options.repositories, filter.repository)}
      </select>
    </label>
    ${filter.tab === 'size' || filter.tab === 'cost' ? '' : renderKindField(filter)}
    <label class="${FIELD}">From
      <input type="date" name="from" value="${filter.from ?? ''}" class="${INPUT}" />
    </label>
    <label class="${FIELD}">To
      <input type="date" name="to" value="${filter.to ?? ''}" class="${INPUT}" />
    </label>
    ${filter.tab === 'delivery' ? renderManualField(filter) : ''}
    <button type="submit" class="${BUTTON}">Apply</button>
  </form>`;

const COST_TITLE = html` title="List-price equivalent, not billed"`;

const renderRunTime = (metric: string, iso: string | null, timeZone: string): HtmlEscapedString | Promise<HtmlEscapedString> =>
  iso === null
    ? html`<td class="${RUN_TD}" data-metric="${metric}">n/a</td>`
    : html`<td class="${RUN_TD}" data-metric="${metric}" title="${formatStarted(iso, timeZone)}">${formatMinute(iso, timeZone).split(' ').map((part) => html`<span class="whitespace-nowrap">${part}</span>`).reduce((joined, part) => html`${joined} ${part}`)}</td>`;

const joinNames = (names: string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

const ownersOf = (pairs: RanPair[]): string => {
  const repositories = new Map<string, string[]>();
  for (const { worker, repository } of pairs) {
    repositories.set(worker, repository === null ? (repositories.get(worker) ?? []) : [...(repositories.get(worker) ?? []), repository]);
  }
  return [...repositories].map(([worker, names]) => (names.length === 0 ? worker : `${worker} on ${joinNames(names)}`)).join('; ');
};

const renderOwners = ({ activeFor, ranFor }: CohortInsight): Rendered =>
  html`<p class="m-0 mt-0.5 text-[0.8rem] font-normal text-muted" data-owner>${activeFor.length === 0 ? `Ran for ${ownersOf(ranFor)}` : `Active for ${ownersOf(activeFor)}`}</p>`;

interface Column {
  header: string;
  divider?: boolean;
  render: (cohort: CohortInsight, timeZone: string) => HtmlEscapedString | Promise<HtmlEscapedString>;
}

type FailureSubject = Pick<CohortInsight, 'hash' | 'failures'>;

interface FailureColumn extends Column {
  render: (subject: FailureSubject) => HtmlEscapedString | Promise<HtmlEscapedString>;
}

const DIVIDER = ' border-l border-l-line';

const renderHeaders = (columns: Column[]): Rendered =>
  html`${columns.map(({ header, divider }) => html`<th class="${COHORT_TH} text-right${divider === true ? DIVIDER : ''}">${header}</th>`)}`;

const metricCell = (metric: string, text: (cohort: CohortInsight) => string, extra = ''): Column['render'] => (cohort) =>
  html`<td class="${COHORT_TD}${extra}" data-metric="${metric}">${text(cohort)}</td>`;

const costCell = (metric: string, valueOf: (cohort: CohortInsight) => number | null, extra = ''): Column['render'] => (cohort) => {
  const value = valueOf(cohort);
  return html`<td class="${COHORT_TD}${extra}" data-metric="${metric}"${cohort.listPrice ? COST_TITLE : ''}>${value === null ? 'n/a' : formatCost(value)}</td>`;
};

const WORKLOADS: Column = { header: 'Workloads', render: metricCell('workloads', ({ workloads }) => String(workloads)) };

const DIM = ' text-muted opacity-60';

const cohortKey = (hash: string | null): string => hash ?? UNKNOWN_COHORT;

const countLink = (href: string, count: number): Rendered =>
  html`<a href="${href}" class="${LINK}${count === 0 ? DIM : ''}">${count}</a>`;

const failedCell: FailureColumn['render'] = ({ hash, failures }: FailureSubject) =>
  html`<td class="${COHORT_TD}" data-metric="failed">${countLink(workloadsHref({ cohort: cohortKey(hash), status: 'failed' }), failures.failed)}</td>`;

const diagnosedCell: FailureColumn['render'] = ({ failures: { diagnosed, failed } }: FailureSubject) =>
  html`<td class="${COHORT_TD}${failed === 0 ? DIM : ''}" data-metric="diagnosed">${diagnosed} of ${failed}</td>`;

const categoryColumn = (category: DiagnosisCategory, divider: boolean): FailureColumn => ({
  header: DIAGNOSIS_CATEGORY_LABELS[category],
  divider,
  render: ({ hash, failures }: FailureSubject) =>
    html`<td class="${COHORT_TD}${divider ? DIVIDER : ''}" data-metric="cause-${category}">${countLink(workloadsHref({ cohort: cohortKey(hash), category }), failures.categories[category])}</td>`,
});

const FAILURE_COLUMNS: FailureColumn[] = [
  { header: 'Failed', render: failedCell },
  { header: 'Diagnosed', render: diagnosedCell },
  ...DIAGNOSIS_CATEGORIES.map((category, index) => categoryColumn(category, index === 0)),
];

const TAB_COLUMNS: Record<InsightsTab, Column[]> = {
  delivery: [
    { header: 'First run', render: ({ firstRun }, timeZone) => renderRunTime('first-run', firstRun, timeZone) },
    { header: 'Last run', render: ({ lastRun }, timeZone) => renderRunTime('last-run', lastRun, timeZone) },
    WORKLOADS,
    { header: 'Done', render: metricCell('done', ({ doneRate }) => formatRate(doneRate)) },
    { header: 'Opened', render: metricCell('opened', ({ openedRate }) => formatRate(openedRate)) },
    { header: 'Merged', render: metricCell('merged', ({ mergedRate }) => formatRate(mergedRate)) },
    { header: 'Retries per workload', render: metricCell('retries', ({ retriesPerWorkload }) => formatMeasure(retriesPerWorkload)) },
    { header: 'Rework per merged PR', render: metricCell('rework', ({ reworkPerMerged }) => formatMeasure(reworkPerMerged)) },
    { header: 'Median duration', render: metricCell('duration', ({ durationMedianMs }) => formatElapsed(durationMedianMs)) },
    { header: 'Median tool calls', render: metricCell('tool-calls', ({ toolCallsMedian }) => formatMeasure(toolCallsMedian)) },
  ],
  cost: [
    WORKLOADS,
    { header: 'Median cost', render: costCell('cost-median', ({ costMedian }) => costMedian) },
    { header: 'p90 cost', render: costCell('cost-p90', ({ costP90 }) => costP90) },
    { header: 'Cost per merged PR', render: costCell('cost-per-merged', ({ costPerMerged }) => costPerMerged, ' font-semibold') },
    { header: 'Cache hit', render: metricCell('cache-hit', ({ cacheHitRate: rate }) => formatRate(rate)) },
  ],
  failures: FAILURE_COLUMNS,
  risk: [],
  size: [],
};

const PINNED = 'sticky left-0 z-10 shadow-[1px_0_0_var(--color-line)]';

const renderCohort = (cohort: CohortInsight, columns: Column[], timeZone: string): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<tr class="${ROW} group" data-cohort="${cohort.hash ?? ''}" data-cost-basis="${cohort.listPrice ? 'list-price' : 'billed'}">
    <td class="${PINNED} border-t border-line bg-surface group-hover:bg-bg px-2.5 py-2.5 align-baseline font-medium" data-metric="label"${cohort.hash === null ? '' : html` title="${cohort.hash}"`}>${renderCohortLink(cohort.hash, cohort.fingerprint)}${cohort.listPrice ? html` ${SUBSCRIPTION_BADGE}` : ''}${renderOwners(cohort)}</td>
    ${columns.map(({ render }) => render(cohort, timeZone))}
  </tr>`;

const renderGroup = (
  group: 'active' | 'previous',
  title: string,
  cohorts: CohortInsight[],
  columns: Column[],
  timeZone: string,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  if (cohorts.length === 0) return html``;
  const span = columns.length + 1;
  const rows = cohorts.map((cohort) => renderCohort(cohort, columns, timeZone));
  if (group === 'active') {
    return html`<tbody data-cohort-group="${group}">
    <tr data-group-header><th scope="colgroup" colspan="${span}" class="${GROUP_HEADER}"><span class="sticky left-2.5">${title}</span></th></tr>
    ${rows}
  </tbody>`;
  }
  const lastRun = cohorts.map((cohort) => cohort.lastRun).filter((iso): iso is string => iso !== null).sort().at(-1) ?? null;
  const detail = lastRun === null ? '' : html`<span class="font-normal normal-case tracking-normal text-muted" data-group-last-run>last run ${formatMinute(lastRun, timeZone)}</span>`;
  return renderCollapsedGroup({ group, title, count: cohorts.length, detail, span, rows });
};

const renderCauses = (cohorts: CohortInsight[]): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const active = cohorts.filter(({ activeFor }) => activeFor.length > 0);
  const cohort = active.map(({ hash }) => cohortKey(hash)).join(',');
  const { failed, diagnosed, categories } = sumFailures(active.map(({ failures }) => failures));
  const tile = (key: string, label: string, count: number, href: string | null): Rendered =>
    html`<li data-cause="${key}" class="flex min-w-28 flex-col rounded-md border border-line bg-surface px-3 py-2"><span class="text-xs font-semibold uppercase tracking-[0.05em] text-muted">${label}</span>${href === null ? html`<span class="text-xl font-semibold tabular-nums${count === 0 ? DIM : ''}">${count}</span>` : html`<a href="${href}" class="text-xl font-semibold tabular-nums no-underline hover:underline${count === 0 ? DIM : ''}">${count}</a>`}</li>`;
  const widest = Math.max(1, ...DIAGNOSIS_CATEGORIES.map((category) => categories[category]));
  return html`<section class="${CARD} mb-4 p-4" data-causes aria-label="Causes">
    <h2 class="mb-2 text-sm font-semibold text-fg">Causes</h2>
    <ul class="m-0 mb-4 flex list-none flex-wrap gap-3 p-0">
      ${tile('failed', 'Failed', failed, active.length === 0 ? null : workloadsHref({ cohort, status: 'failed' }))}
      ${tile('diagnosed', 'Diagnosed', diagnosed, null)}
      ${tile('undiagnosed', 'Not diagnosed', failed - diagnosed, null)}
    </ul>
    <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
      ${DIAGNOSIS_CATEGORIES.map((category) => html`<li data-cause="${category}" class="grid grid-cols-[11rem_1fr_3rem] items-center gap-3 text-[0.9rem]">
        <span class="text-fg">${DIAGNOSIS_CATEGORY_LABELS[category]}</span>
        <span aria-hidden="true" class="block h-2 rounded-sm bg-raised"><span class="block h-2 rounded-sm bg-fg" style="width: ${(categories[category] / widest) * 100}%"></span></span>
        ${active.length === 0 ? html`<span class="text-right tabular-nums${DIM}">${categories[category]}</span>` : html`<a href="${workloadsHref({ cohort, category })}" class="${LINK} text-right tabular-nums${categories[category] === 0 ? DIM : ''}">${categories[category]}</a>`}
      </li>`)}
    </ul>
  </section>`;
};

const renderCohortTable = (cohorts: CohortInsight[], tab: InsightsTab, timeZone: string): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const columns = TAB_COLUMNS[tab];
  return html`<div class="${CARD}" data-cohorts role="region" aria-label="Cohort comparison" tabindex="0">
    <table class="${TABLE}">
      <thead>
        <tr>
          <th class="${COHORT_TH} ${PINNED} text-left">Cohort</th>
          ${renderHeaders(columns)}
        </tr>
      </thead>
      ${renderGroup('active', 'Active cohorts', cohorts.filter(({ activeFor }) => activeFor.length > 0), columns, timeZone)}
      ${renderGroup('previous', 'Previous cohorts', cohorts.filter(({ activeFor }) => activeFor.length === 0), columns, timeZone)}
    </table>
  </div>`;
};

export const renderInsights = (
  cohorts: CohortInsight[],
  points: InsightPoint[],
  shares: ProviderShare[],
  filter: InsightsQuery,
  options: InsightsOptions,
  display: Display,
  spend: RunSpend[],
  covered: CoveredDays,
  now: number,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const table = (): HtmlEscapedString | Promise<HtmlEscapedString> => renderCohortTable(cohorts, filter.tab, display.timeZone);
  const panels = filter.tab === 'cost' ? spendPanels(spend) : [];
  const chart = (): Rendered =>
    renderSpendChart(panels, { ...covered, pickedTo: filter.to }, dayOf(now, display.timeZone), filter.per ?? (isAutomatic(filter) ? 'day' : undefined), display.timeZone, { period: (per) => periodHref(filter, per), column: (from, to) => columnHref(filter, from, to) });
  const empty = html`<p class="${EMPTY}" data-empty>No workloads match.</p>`;
  const content =
    cohorts.length === 0
      ? empty
      : filter.tab === 'cost'
        ? html`${renderTypicalCostChart(points, covered, dayOf(now, display.timeZone), display.timeZone)}
          <div class="mt-4">${table()}</div>
          ${cohorts.some(({ listPrice }) => listPrice) ? LIST_PRICE_NOTE : ''}
          ${renderProviderShares(cohorts, shares)}`
        : filter.tab === 'failures'
          ? html`${renderCauses(cohorts)}${table()}`
          : table();
  const body = html`<h1 class="${PAGE_TITLE}">Insights</h1>
    ${renderTabs(filter)}
    ${renderRange(filter, covered)}
    ${renderInsightsFilters(filter, options)}
    ${panels.length === 0 ? '' : renderSpendTiles(spend)}
    ${filter.tab === 'cost' ? chart() : ''}
    ${filter.tab === 'cost' ? renderBelowFilters(filter) : ''}
    ${content}`;
  return layout('Insights', 'insights', true, display, body);
};

const LARGEST_LISTED = 10;

const formatLines = (lines: number): string => lines.toLocaleString('en-US');

const BREAKDOWN: { metric: string; label: string; of: (size: InsightPullRequestSize) => number }[] = [
  { metric: 'reviewable', label: 'Reviewable', of: ({ reviewableLines }) => reviewableLines },
  { metric: 'moved', label: 'Moved', of: ({ movedLines }) => movedLines },
  { metric: 'test-data', label: 'Test data', of: ({ testDataLines }) => testDataLines },
  { metric: 'lockfile', label: 'Lockfile and generated', of: ({ lockfileGeneratedLines }) => lockfileGeneratedLines },
];

const renderLargest = (size: InsightPullRequestSize): Rendered => {
  const name = `${size.repository}#${size.number}`;
  return html`<li class="grid grid-cols-2 items-end gap-x-4 gap-y-2 border-t border-line px-3 py-2.5 text-[0.9rem] first:border-t-0 sm:grid-cols-3 lg:grid-cols-[10rem_repeat(4,minmax(0,1fr))_5rem]" data-largest data-pr="${name}">
    <span class="min-w-28 font-medium">${size.url !== null && isGithubUrl(size.url) ? externalLink(size.url, name) : name}</span>
    ${BREAKDOWN.map(({ metric, label, of }) => html`<span class="flex flex-col tabular-nums"><span class="text-[0.65rem] font-semibold uppercase tracking-[0.05em] text-muted">${label}</span><span class="${metric === 'reviewable' ? 'font-semibold text-fg' : ''}" data-metric="${metric}">${formatLines(of(size))}</span></span>`)}
    <span class="${PILL} justify-self-start" data-metric="outcome">${size.merged ? 'merged' : 'closed'}</span>
  </li>`;
};

export const renderReviewableSize = (
  sizes: InsightPullRequestSize[],
  filter: InsightsQuery,
  options: InsightsOptions,
  display: Display,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const over = sizes.filter(({ reviewableLines }) => reviewableLines > REVIEW_BUDGET).length;
  const unmeasured = sizes.filter(({ acceptanceCriteria }) => acceptanceCriteria === null).length;
  const largest = sizes.toSorted((a, b) => b.reviewableLines - a.reviewableLines || a.repository.localeCompare(b.repository) || a.number - b.number).slice(0, LARGEST_LISTED);
  const content =
    sizes.length === 0
      ? html`<p class="${EMPTY}" data-empty>No pull request size is recorded for these filters.</p>`
      : html`<section class="${CARD} mb-4 p-4" data-size-chart aria-label="Reviewable size over time">
          <h2 class="mb-2 text-sm font-semibold text-fg">Reviewable size over time</h2>
          <div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-8">
            <div class="w-full max-w-[30rem] shrink-0">${renderSizeChart(sizes, display.timeZone)}</div>
            <div class="flex flex-col gap-1">
              <p class="m-0 text-xs font-semibold uppercase tracking-[0.05em] text-muted">Over the review budget of ${REVIEW_BUDGET}</p>
              <p class="m-0 text-xl font-semibold tabular-nums" data-over-budget>${over} of ${sizes.length} <span class="text-[0.9rem] font-normal text-muted">(${Math.round((over / sizes.length) * 100)}%)</span></p>
            </div>
          </div>
        </section>
        <section class="${CARD} mb-4 p-4" data-criteria-chart aria-label="Reviewable size against acceptance criteria">
          <h2 class="mb-2 text-sm font-semibold text-fg">Reviewable size against acceptance criteria</h2>
          <div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-8">
            <div class="w-full max-w-[30rem] shrink-0">${renderCriteriaChart(sizes)}</div>
            <p class="m-0 text-[0.8rem] text-muted" data-unmeasured>${unmeasured === 0 ? 'Every pull request here has a recorded count.' : `${unmeasured} pull request${unmeasured === 1 ? '' : 's'} with no recorded count ${unmeasured === 1 ? 'is' : 'are'} left out.`}</p>
          </div>
        </section>
        <section class="${CARD}" data-largest-list aria-label="Largest pull requests">
          <h2 class="m-0 border-b border-line px-3 py-2.5 text-sm font-semibold text-fg">Largest pull requests</h2>
          <ol class="m-0 list-none p-0">${largest.map(renderLargest)}</ol>
        </section>`;
  const body = html`<h1 class="${PAGE_TITLE}">Insights</h1>
    ${renderTabs(filter)}
    ${renderRange(filter)}
    ${renderInsightsFilters(filter, options)}
    ${content}`;
  return layout('Insights', 'insights', true, display, body);
};

const cohortOptionLabel = (fingerprint: string): string => {
  const split = fingerprint.lastIndexOf(':');
  return split < 0 ? fingerprint : `${fingerprint.slice(0, split)} ${fingerprint.slice(split + 1, split + 9)}`;
};

const renderRiskFilters = (filter: InsightsQuery, options: RiskOptions): Rendered =>
  html`<form method="get" action="/insights" class="mb-4 flex flex-wrap items-end gap-3" data-filters>
    <input type="hidden" name="tab" value="risk" />
    ${renderHiddenField('range', filter.range)}
    ${renderHiddenField('per', filter.per)}
    <label class="${FIELD}">Grading cohort
      <select name="cohort" class="${INPUT}">
        ${options.cohorts.map((cohort) => html`<option value="${cohort}"${cohort === filter.cohort ? html` selected` : ''}>${cohortOptionLabel(cohort)}</option>`)}
      </select>
    </label>
    <label class="${FIELD}">Repository
      <select name="repository" class="${INPUT}">
        <option value="">All</option>
        ${renderOptions(options.repositories, filter.repository)}
      </select>
    </label>
    <label class="${FIELD}">From
      <input type="date" name="from" value="${filter.from ?? ''}" class="${INPUT}" />
    </label>
    <label class="${FIELD}">To
      <input type="date" name="to" value="${filter.to ?? ''}" class="${INPUT}" />
    </label>
    <button type="submit" class="${BUTTON}">Apply</button>
  </form>`;

const SUPERSEDE_COLUMNS: { cause: SupersedeCause; label: string; muted: boolean; note: string }[] = [
  { cause: 'revision', label: 'Revision', muted: false, note: 'A forge revision pushed the new head. Counts against the grade.' },
  { cause: 'other', label: 'Other', muted: false, note: 'Anyone else pushed the new head, such as a person. Counts against the grade.' },
  { cause: 'conflict-resolution', label: 'Conflict res.', muted: true, note: 'A forge conflict resolution pushed the new head. Neutral: left out of the held up rate and shown as a count only.' },
  { cause: 'unknown', label: 'Unknown', muted: true, note: 'Superseded before the cause was recorded. Counts against the grade.' },
];

const MUTED = ' text-muted';

const RISK_GROUP_SPAN = 14;

const count = (metric: string, value: number, extra = ''): Rendered =>
  html`<td class="${COHORT_TD}${value === 0 ? DIM : ''}${extra}" data-metric="${metric}">${value}</td>`;

const renderRiskRow = (row: RiskRow): Rendered => {
  const empty = row.heads === 0;
  return html`<tr class="${ROW}${empty ? ' text-muted' : ''}" data-risk-row="${row.level}" data-uncertain="${String(row.uncertain)}">
    <th scope="row" class="${PINNED} whitespace-nowrap border-t border-line bg-surface py-2.5 pr-2.5 text-left align-baseline font-medium ${row.uncertain ? 'pl-7' : 'pl-2.5'}">${row.level}${row.uncertain ? html` <span class="${PILL} bg-warning-soft align-middle text-warning" data-uncertain-pill>uncertain</span>` : ''}</th>
    <td class="${COHORT_TD}" data-metric="held-up">${formatRate(row.heldUpRate)} <span class="text-muted">${row.merged} / ${row.judged}</span></td>
    ${count('heads', row.heads)}
    ${count('prs', row.pullRequests)}
    ${count('merged', row.merged)}
    ${count('auto-merged', row.autoMerged)}
    ${SUPERSEDE_COLUMNS.map(({ cause, muted }, index) => count(`superseded-${cause}`, row.supersededBy[cause], `${muted ? MUTED : ''}${index === 0 ? DIVIDER : ''}`))}
    ${count('closed', row.closed, DIVIDER)}
    ${count('open', row.open)}
    <td class="${COHORT_TD}" data-metric="confidence">${row.medianConfidence === null ? 'n/a' : row.medianConfidence.toFixed(2)}</td>
    <td class="${COHORT_TD}" data-metric="revisions">${row.meanRevisions === null ? 'n/a' : row.meanRevisions.toFixed(2)}</td>
  </tr>`;
};

const renderRiskTable = (rows: RiskRow[]): Rendered =>
  html`<div class="${CARD}" data-risk role="region" aria-label="Risk grades" tabindex="0">
    <table class="${TABLE}">
      <thead>
        <tr>
          <th rowspan="2" class="${COHORT_TH} ${PINNED} text-left">Level</th>
          <th rowspan="2" class="${COHORT_TH} text-right">Held up</th>
          <th rowspan="2" class="${COHORT_TH} text-right">Heads</th>
          <th rowspan="2" class="${COHORT_TH} text-right">PRs</th>
          <th rowspan="2" class="${COHORT_TH} text-right">Merged as graded</th>
          <th rowspan="2" class="${COHORT_TH} text-right" title="Merged at the graded head by forge's Reviewer App. Neutral: left out of the held up rate and shown as a count only.">Auto-merged</th>
          <th colspan="${SUPERSEDE_COLUMNS.length}" class="${COHORT_TH} text-right${DIVIDER}">Superseded by</th>
          <th rowspan="2" class="${COHORT_TH} text-right${DIVIDER}">Closed</th>
          <th rowspan="2" class="${COHORT_TH} text-right">Open</th>
          <th rowspan="2" class="${COHORT_TH} text-right">Median confidence</th>
          <th rowspan="2" class="${COHORT_TH} text-right">Revisions after grade</th>
        </tr>
        <tr>
          ${SUPERSEDE_COLUMNS.map(({ cause, label, muted, note }, index) => html`<th class="${COHORT_TH} text-right${muted ? ' !text-muted' : ''}${index === 0 ? DIVIDER : ''}" data-superseded-by="${cause}" title="${note}">${label}</th>`)}
        </tr>
      </thead>
      ${RISK_GROUPS.map(
        ({ key, title, levels }) => html`<tbody data-risk-group="${key}">
          <tr data-group-header><th scope="colgroup" colspan="${RISK_GROUP_SPAN}" class="${GROUP_HEADER}"><span class="sticky left-2.5">${title}</span></th></tr>
          ${rows.filter(({ level }) => levels.includes(level)).map(renderRiskRow)}
        </tbody>`,
      )}
    </table>
  </div>`;

const FAILURE_LABELS: Record<GradingFailure, string> = {
  temporary: 'Temporary',
  setup: 'Setup',
  'too-large': 'Too large',
  declined: 'Declined',
  bug: 'Bug',
};

const CARD_LABEL = 'm-0 text-xs font-semibold uppercase tracking-[0.05em] text-muted';

const CARD_FIGURE = 'm-0 mt-1 text-2xl font-semibold tabular-nums text-fg';

const CARD_DETAIL = 'm-0 mt-1 text-[0.8rem] tabular-nums text-muted';

const summaryCard = (name: string, label: string, body: Rendered): Rendered =>
  html`<section class="rounded-lg border border-line bg-surface p-4" data-risk-card="${name}">
    <h2 class="${CARD_LABEL}">${label}</h2>
    ${body}
  </section>`;

const renderRiskSummary = ({ graded, attempted, failed, coverage, costUsd, costPerGrade }: RiskSummary): Rendered =>
  html`<div class="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2" data-risk-cards>
    ${summaryCard('coverage', 'Coverage', html`<p class="${CARD_FIGURE}" data-metric="coverage">${formatRate(coverage)}</p>
      <p class="${CARD_DETAIL}" data-metric="coverage-count">${graded} of ${attempted} heads graded</p>
      <p class="${CARD_DETAIL}" data-metric="coverage-failed">${GRADING_FAILURES.map((category, index) => html`${index === 0 ? '' : ' · '}<span data-failed="${category}">${FAILURE_LABELS[category]} ${failed[category]}</span>`)}</p>`)}
    ${summaryCard('cost', 'Grading cost', html`<p class="${CARD_FIGURE}" data-metric="cost-total">${formatBudget(costUsd)} total</p>
      <p class="${CARD_DETAIL}" data-metric="cost-per-grade">${costPerGrade === null ? 'n/a' : formatBudget(costPerGrade)} per grade</p>`)}
  </div>`;

const AUTO_MERGE_STATE_LABELS: Record<AutoMergeState, string> = {
  live: 'Live',
  'warming-up': 'Warming up',
  paused: 'Paused',
};

const AUTO_MERGE_STATE_TONES: Record<AutoMergeState, string> = {
  live: 'text-success',
  'warming-up': 'text-warning',
  paused: 'text-error',
};

const AUTO_MERGE_FACT = 'm-0 flex flex-col';

const autoMergeFact = (name: string, label: string, value: Rendered): Rendered =>
  html`<div class="${AUTO_MERGE_FACT}"><dt class="${CARD_LABEL}">${label}</dt><dd class="m-0 mt-1 tabular-nums text-fg" data-metric="${name}">${value}</dd></div>`;

const renderAutoMergeStatus = (
  { state, settled, heldUp, judged }: AutoMergeStatus,
  { autoMerged, sampled }: AutoMergeCounts,
  repositories: readonly string[],
): Rendered =>
  html`<section id="auto-merge" class="mb-4 rounded-lg border border-line bg-surface p-4" data-risk-card="auto-merge" data-state="${state}">
    <h2 class="${CARD_LABEL}">Auto-merge</h2>
    <p class="m-0 mt-1 text-2xl font-semibold tabular-nums ${AUTO_MERGE_STATE_TONES[state]}" data-metric="auto-merge-state">${AUTO_MERGE_STATE_LABELS[state]}${state === 'warming-up' ? html` <span class="text-base font-normal text-muted">${settled} of ${WARM_UP_SETTLED} settled</span>` : ''}</p>
    <p class="${CARD_DETAIL}" data-metric="auto-merge-held-up">${formatRate(judged === 0 ? null : heldUp / judged)} held up: ${heldUp} of ${judged} over the last ${PAUSE_WINDOW} human-reviewed trivial and low grades, against the ${PAUSE_BAR_PERCENT}% bar</p>
    <dl class="m-0 mt-3 grid grid-cols-2 gap-3 text-[0.9rem] md:grid-cols-4">
      ${autoMergeFact('auto-merge-sample-rate', 'Sample rate', html`${Math.round(sampleRateIn(state) * 100)}%`)}
      ${autoMergeFact('auto-merge-merged', 'Auto-merged', html`${autoMerged}`)}
      ${autoMergeFact('auto-merge-sampled', 'Sampled', html`${sampled}`)}
      ${autoMergeFact('auto-merge-repositories', 'Opted in', html`${repositories.length === 0 ? 'none' : repositories.join(', ')}`)}
    </dl>
  </section>`;

const renderGradingStatus = (grading: GradingAttention | null | undefined): Rendered => {
  if (grading == null) return '';
  const { status: { lastSucceededAt, failure }, now } = grading;
  const tone = failure === null ? 'text-muted' : needsOperator(grading) === null ? 'text-warning' : 'text-error';
  return html`<p id="grading-status" data-grading-status${failure === null ? '' : html` data-grading-failing="${failure.category}"`} class="m-0 mb-3 text-xs ${tone}">${renderGradingSucceeded(lastSucceededAt, now)}${failure === null ? '' : html` - failing: ${failure.category} - ${failure.message}`}</p>`;
};

export const renderRisk = (
  rows: RiskRow[],
  summary: RiskSummary,
  filter: InsightsQuery,
  options: RiskOptions,
  display: Display,
  autoMerge: AutoMergeStatus,
  autoMergeCounts: AutoMergeCounts,
  autoMergeRepositories: readonly string[],
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const content = rows.every(({ heads }) => heads === 0)
    ? html`<p class="${EMPTY}" data-empty>No risk grades in this range</p>`
    : html`${renderRiskSummary(summary)}
      ${renderRiskTable(rows)}
      <p class="m-0 mt-2 text-[0.8rem] text-muted" data-risk-note>Held up is the share of settled grades merged at the graded head, leaving out those superseded by a conflict resolution. Settled means merged, auto-merged, superseded or closed; open grades and auto-merged grades are counted only, never in the rate. Conflict resolution supersedes are counted only. Revision, other and unknown supersedes count against the grade. Revisions after grade is the mean number of completed revisions that started after the grade and before its outcome, over settled grades.</p>`;
  const body = html`<h1 class="${PAGE_TITLE}">Insights</h1>
    ${renderTabs(filter)}
    ${renderRange(filter)}
    ${renderRiskFilters(filter, options)}
    ${renderGradingStatus(display.grading)}
    ${renderAutoMergeStatus(autoMerge, autoMergeCounts, autoMergeRepositories)}
    ${content}`;
  return layout('Insights', 'insights', true, display, body);
};

const FINGERPRINT_FIELDS: { key: string; label: string; valueOf: (fingerprint: ConfigFingerprint) => string }[] = [
  { key: 'harness', label: 'Harness', valueOf: ({ harness }) => harness ?? DEFAULT_HARNESS },
  { key: 'provider', label: 'Provider', valueOf: ({ provider }) => provider ?? DEFAULT_FINGERPRINT_PROVIDER },
  { key: 'model', label: 'Model', valueOf: ({ model }) => model },
  { key: 'reasoning-effort', label: 'Reasoning effort', valueOf: ({ reasoningEffort }) => reasoningEffort ?? 'default' },
  { key: 'harness-args', label: 'Harness extra args', valueOf: ({ harnessArgs }) => (harnessArgs.length === 0 ? 'none' : harnessArgs.join(' ')) },
  { key: 'harness-version', label: 'Harness version', valueOf: ({ harnessVersion }) => harnessVersion ?? 'unknown' },
  { key: 'prompt-template', label: 'Prompt template', valueOf: ({ promptTemplate }) => promptTemplate },
  { key: 'system-prompt', label: 'System prompt', valueOf: ({ systemPrompt }) => systemPrompt ?? 'not recorded' },
  { key: 'tools', label: 'Tool definitions', valueOf: ({ tools }) => tools ?? 'not recorded' },
  { key: 'skills', label: 'Skill files', valueOf: ({ skills }) => skills ?? 'not recorded' },
  { key: 'settings', label: 'Forge settings', valueOf: ({ settings }) => settings ?? 'none' },
  { key: 'agents', label: 'Agents', valueOf: ({ agents }) => agents ?? 'none' },
  { key: 'commands', label: 'Commands', valueOf: ({ commands }) => commands ?? 'none' },
  { key: 'plugin', label: 'Plugin directory', valueOf: ({ plugin }) => plugin ?? 'none' },
  { key: 'instructions', label: 'Repository instructions', valueOf: ({ instructions }) => (instructions === undefined ? 'not recorded' : (instructions ?? 'no instructions file')) },
];

const renderFingerprintRow = (
  { key, label, valueOf }: (typeof FINGERPRINT_FIELDS)[number],
  fingerprint: ConfigFingerprint,
  against: ConfigFingerprint | null,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const value = valueOf(fingerprint);
  const labelCell = (changed: boolean): Rendered =>
    html`<th scope="row" class="${TD} whitespace-nowrap text-left font-semibold text-muted">${label}${changed ? html` <span class="${PILL} bg-warning-soft text-warning">changed</span>` : ''}</th>`;
  if (against === null) {
    return html`<tr class="${ROW}" data-field="${key}">${labelCell(false)}<td class="${TD} min-w-44 break-all tabular-nums">${value}</td></tr>`;
  }
  const other = valueOf(against);
  const changed = value !== other;
  return html`<tr class="${ROW}${changed ? ' bg-warning-soft' : ''}" data-field="${key}" data-changed="${String(changed)}">
    ${labelCell(changed)}
    <td class="${TD} min-w-44 break-all tabular-nums">${value}</td>
    <td class="${TD} min-w-44 break-all tabular-nums">${other}</td>
  </tr>`;
};

interface CohortConfig {
  hash: string;
  fingerprint: ConfigFingerprint;
}

const renderCompareForm = (current: CohortConfig, against: CohortConfig | null, cohorts: CohortConfig[]): Rendered =>
  html`<form method="get" action="/cohorts/${current.hash}" class="mb-4 flex flex-wrap items-end gap-3" data-compare>
    <label class="${FIELD} max-w-full">Compare against
      <select name="against" class="${INPUT} max-w-full">
        <option value="">No comparison</option>
        ${cohorts
          .filter(({ hash }) => hash !== current.hash)
          .map(({ hash, fingerprint }) => html`<option value="${hash}"${hash === against?.hash ? html` selected` : ''}>${cohortLabel(fingerprint, hash)}</option>`)}
      </select>
    </label>
    <button type="submit" class="${BUTTON}">Compare</button>
  </form>`;

const renderCohortFailures = (subject: FailureSubject): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<h2 class="mb-2 text-sm font-semibold text-fg">Failures</h2>
  <section class="${CARD} mb-4" data-failures role="region" aria-label="Failures" tabindex="0">
    <table class="${TABLE}">
      <thead><tr>${renderHeaders(FAILURE_COLUMNS)}</tr></thead>
      <tbody><tr class="${ROW}">${FAILURE_COLUMNS.map(({ render }) => render(subject))}</tr></tbody>
    </table>
  </section>`;

export const renderCohortPage = (
  { hash, fingerprint }: CohortConfig,
  against: CohortConfig | null,
  cohorts: CohortConfig[],
  failures: CohortFailures,
  display: Display,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const body = html`<p class="m-0 mb-4 text-[0.9rem]"><a href="/insights" class="${LINK}">&larr; Insights</a></p>
    <h1 class="${PAGE_TITLE} break-words" data-cohort-label>${cohortLabel(fingerprint, hash)}</h1>
    <p class="m-0 mb-4 break-all text-[0.9rem] text-muted tabular-nums" data-cohort-hash>${hash}</p>
    ${renderCohortFailures({ hash, failures })}
    ${renderCompareForm({ hash, fingerprint }, against, cohorts)}
    <div class="${CARD}" data-fingerprint role="region" aria-label="Config fingerprint" tabindex="0">
      <table class="${TABLE}">
        ${against === null
          ? ''
          : html`<thead>
              <tr>
                <th class="${TH}">Field</th>
                <th class="${TH}">This cohort</th>
                <th class="${TH}">Compared with <a href="${cohortHref(against.hash)}" class="${LINK} normal-case tracking-normal">${cohortLabel(against.fingerprint, against.hash)}</a></th>
              </tr>
            </thead>`}
        <tbody>${FINGERPRINT_FIELDS.map((field) => renderFingerprintRow(field, fingerprint, against?.fingerprint ?? null))}</tbody>
      </table>
    </div>`;
  return layout(cohortLabel(fingerprint, hash), 'insights', true, display, body);
};

export const renderUnknownCohortPage = (display: Display): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const body = html`<p class="m-0 mb-4 text-[0.9rem]"><a href="/insights" class="${LINK}">&larr; Insights</a></p>
    <h1 class="${PAGE_TITLE} break-words" data-cohort-label>${cohortLabel(null, null)}</h1>
    <p class="${EMPTY}" data-unknown-cohort>These workloads were recorded before fingerprints existed, so their config is not known and there is nothing to compare.</p>`;
  return layout(cohortLabel(null, null), 'insights', true, display, body);
};
