import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { extent, max } from 'd3-array';
import { scaleLinear, scaleUtc } from 'd3-scale';
import { cohortLabel, REVIEW_BUDGET } from '@forge/shared';
import type { CohortInsight, InsightPullRequestSize, InsightPoint, ProviderShare, WorkloadOutcome } from '@forge/shared';
import { renderCollapsedGroup } from './cohort-group.ts';
import { dayOf, nextDay, startOfDay } from './days.ts';
import { formatCost, formatRate } from './format.ts';

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

export interface Series {
  mark: string;
  swatch: string;
}

const SERIES: Series[] = [
  { mark: 'fill-series-1 stroke-series-1', swatch: 'bg-series-1' },
  { mark: 'fill-series-2 stroke-series-2', swatch: 'bg-series-2' },
  { mark: 'fill-series-3 stroke-series-3', swatch: 'bg-series-3' },
  { mark: 'fill-series-4 stroke-series-4', swatch: 'bg-series-4' },
  { mark: 'fill-series-5 stroke-series-5', swatch: 'bg-series-5' },
  { mark: 'fill-series-6 stroke-series-6', swatch: 'bg-series-6' },
];

const PREVIOUS_SERIES: Series = { mark: 'fill-muted stroke-muted opacity-60', swatch: 'bg-muted opacity-60' };

export const providerSeriesOf = (keys: string[]): Map<string, Series> =>
  new Map(keys.map((key, index) => [key, SERIES[index % SERIES.length]!]));

const isPreviousCohort = ({ hash, activeFor }: CohortInsight): boolean => hash === null || activeFor.length === 0;

export const cohortSeriesOf = (cohorts: CohortInsight[]): Map<string | null, Series> => {
  const active = cohorts.filter((cohort) => !isPreviousCohort(cohort));
  return new Map<string | null, Series>([
    ...cohorts.map(({ hash }): [string | null, Series] => [hash, PREVIOUS_SERIES]),
    ...active.map(({ hash }, index): [string | null, Series] => [hash, SERIES[index % SERIES.length]!]),
  ]);
};

const previousFirst = (series: Map<string | null, Series>) => (a: InsightPoint, b: InsightPoint): number =>
  Number(seriesFor(series, b.fingerprintHash) === PREVIOUS_SERIES) - Number(seriesFor(series, a.fingerprintHash) === PREVIOUS_SERIES);

const SUBSCRIPTION_LABEL = 'subscription';

const seriesFor = (series: Map<string | null, Series>, key: string | null): Series => series.get(key) ?? PREVIOUS_SERIES;

const WIDTH = 420;
const HEIGHT = 250;
const MARGIN = { top: 12, right: 14, bottom: 30, left: 50 };
const TARGET_TICKS = 7;
const INSET = 8;

const dayLabel = (timeZone: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone });

const daysBetween = (first: string, last: string): string[] => {
  const days = [first];
  while (days[days.length - 1]! < last) days.push(nextDay(days[days.length - 1]!));
  return days;
};

const tickDays = (days: string[]): string[] => {
  const stride = Math.ceil(days.length / TARGET_TICKS);
  const ticks = [days[0]!];
  for (let covered = 0; covered < days.length; covered += stride) {
    let next = ticks[ticks.length - 1]!;
    for (let step = 0; step < stride; step++) next = nextDay(next);
    ticks.push(next);
  }
  return ticks;
};

type Shape = 'circle' | 'diamond' | 'cross' | 'square';

const MANUAL = 'manual';

type Mark = WorkloadOutcome | typeof MANUAL;

const SHAPE_OF: Record<Mark, Shape> = { merged: 'circle', opened: 'diamond', failed: 'cross', [MANUAL]: 'square' };

const markOf = (outcome: WorkloadOutcome | null): Mark => outcome ?? MANUAL;

const renderShape = (shape: Shape): Rendered => {
  switch (shape) {
    case 'circle':
      return html`<circle data-shape="circle" r="5" stroke-width="0"></circle>`;
    case 'diamond':
      return html`<rect data-shape="diamond" x="-4" y="-4" width="8" height="8" transform="rotate(45)" stroke-width="0"></rect>`;
    case 'cross':
      return html`<path data-shape="cross" d="M-4 -4L4 4M-4 4L4 -4" fill="none" stroke-width="2" stroke-linecap="round"></path>`;
    case 'square':
      return html`<rect data-shape="square" x="-4" y="-4" width="8" height="8" fill="none" stroke-width="1.5"></rect>`;
  }
};

const timeAxisOf = (times: number[], timeZone: string) => {
  const [first, last] = extent(times) as [number, number];
  const ticks = tickDays(daysBetween(dayOf(first, timeZone), dayOf(last, timeZone)));
  const x = scaleUtc()
    .domain([new Date(startOfDay(ticks[0]!, timeZone)), new Date(startOfDay(ticks[ticks.length - 1]!, timeZone))])
    .range([MARGIN.left + INSET, WIDTH - MARGIN.right - INSET]);
  return { x, timeTicks: ticks.map((day) => new Date(startOfDay(day, timeZone))), label: dayLabel(timeZone) };
};

const renderTimeTicks = ({ x, timeTicks, label }: ReturnType<typeof timeAxisOf>): Rendered => {
  const bottom = HEIGHT - MARGIN.bottom;
  return html`${timeTicks.map(
    (tick) => html`<g data-tick="time" data-value="${tick.toISOString()}">
        <line x1="${x(tick)}" x2="${x(tick)}" y1="${bottom}" y2="${bottom + 4}" class="stroke-muted" stroke-width="1"></line>
        <text x="${x(tick)}" y="${bottom + 16}" text-anchor="middle" font-size="11" class="fill-muted">${label.format(tick)}</text>
      </g>`,
  )}`;
};

export const renderCostChart = (
  points: InsightPoint[],
  series: Map<string | null, Series>,
  timeZone: string,
): Rendered => {
  const axis = timeAxisOf(points.map(({ startTime }) => Date.parse(startTime)), timeZone);
  const { x } = axis;
  const y = scaleLinear()
    .domain([0, max(points, ({ costUsd }) => costUsd) || 1])
    .nice(5)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top]);
  const costTicks = y.ticks(5);
  const costFormat = y.tickFormat(5);
  const left = MARGIN.left;
  const right = WIDTH - MARGIN.right;
  const bottom = HEIGHT - MARGIN.bottom;
  return html`<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="Cost over time, one point per workload" class="block h-auto w-full" data-chart="cost">
    ${costTicks.map(
      (tick) => html`<g data-tick="cost" data-value="${tick}">
        <line x1="${left}" x2="${right}" y1="${y(tick)}" y2="${y(tick)}" class="stroke-line" stroke-width="1"></line>
        <text x="${left - 6}" y="${y(tick)}" text-anchor="end" dominant-baseline="middle" font-size="11" class="fill-muted">$${costFormat(tick)}</text>
      </g>`,
    )}
    ${renderTimeTicks(axis)}
    <line x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}" class="stroke-muted" stroke-width="1"></line>
    ${[...points].sort(previousFirst(series)).map(
      ({ runId, fingerprintHash, startTime, costUsd, listPrice, outcome }) => html`<g data-point data-run="${runId}" data-cohort="${fingerprintHash ?? ''}" data-cost-basis="${listPrice ? 'list-price' : 'billed'}" data-outcome="${markOf(outcome)}" class="${seriesFor(series, fingerprintHash).mark}" transform="translate(${x(new Date(startTime))} ${y(costUsd)})">
        <title>${runId} - ${formatCost(costUsd)}${listPrice ? ' list-price equivalent' : ''} - ${markOf(outcome)}</title>
        <circle r="10" fill="transparent" stroke-width="0"></circle>
        ${renderShape(SHAPE_OF[markOf(outcome)])}
      </g>`,
    )}
  </svg>`;
};

export const renderSizeChart = (sizes: InsightPullRequestSize[], timeZone: string): Rendered => {
  const axis = timeAxisOf(sizes.map(({ closedAt }) => Date.parse(closedAt)), timeZone);
  const { x } = axis;
  const y = scaleLinear()
    .domain([0, Math.max(REVIEW_BUDGET, max(sizes, ({ reviewableLines }) => reviewableLines) ?? 0)])
    .nice(5)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top]);
  const left = MARGIN.left;
  const right = WIDTH - MARGIN.right;
  const bottom = HEIGHT - MARGIN.bottom;
  return html`<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="Reviewable size over time, one point per pull request" class="block h-auto w-full" data-chart="size">
    ${y.ticks(5).map(
      (tick) => html`<g data-tick="lines" data-value="${tick}">
        <line x1="${left}" x2="${right}" y1="${y(tick)}" y2="${y(tick)}" class="stroke-line" stroke-width="1"></line>
        <text x="${left - 6}" y="${y(tick)}" text-anchor="end" dominant-baseline="middle" font-size="11" class="fill-muted">${tick}</text>
      </g>`,
    )}
    ${renderTimeTicks(axis)}
    <line x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}" class="stroke-muted" stroke-width="1"></line>
    <g data-budget-line>
      <line x1="${left}" x2="${right}" y1="${y(REVIEW_BUDGET)}" y2="${y(REVIEW_BUDGET)}" class="stroke-warning" stroke-width="1.5" stroke-dasharray="5 4" data-budget data-value="${REVIEW_BUDGET}"></line>
      <text x="${right}" y="${y(REVIEW_BUDGET) - 4}" text-anchor="end" font-size="11" class="fill-warning">budget ${REVIEW_BUDGET}</text>
    </g>
    ${sizes.map(
      ({ repository, number, reviewableLines, merged, closedAt }) => html`<g data-point data-pr="${repository}#${number}" data-lines="${reviewableLines}" data-over="${String(reviewableLines > REVIEW_BUDGET)}" data-outcome="${merged ? 'merged' : 'closed'}" class="${reviewableLines > REVIEW_BUDGET ? 'fill-warning stroke-warning' : 'fill-series-1 stroke-series-1'}" transform="translate(${x(new Date(closedAt))} ${y(reviewableLines)})">
        <title>${repository}#${number} - ${reviewableLines} reviewable lines - ${merged ? 'merged' : 'closed unmerged'}</title>
        <circle r="10" fill="transparent" stroke-width="0"></circle>
        ${renderShape(merged ? 'circle' : 'cross')}
      </g>`,
    )}
  </svg>`;
};

const SPLIT_SIGNAL_CRITERIA = 4;

export const renderCriteriaChart = (sizes: InsightPullRequestSize[]): Rendered => {
  const counted = sizes.flatMap((size) => (size.acceptanceCriteria === null ? [] : [{ ...size, criteria: size.acceptanceCriteria }]));
  const widest = max(counted, ({ criteria }) => criteria) ?? 0;
  const x = scaleLinear()
    .domain([0, Math.max(SPLIT_SIGNAL_CRITERIA + 1, widest) + 1])
    .range([MARGIN.left + INSET, WIDTH - MARGIN.right - INSET]);
  const y = scaleLinear()
    .domain([0, Math.max(REVIEW_BUDGET, max(counted, ({ reviewableLines }) => reviewableLines) ?? 0)])
    .nice(5)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top]);
  const left = MARGIN.left;
  const right = WIDTH - MARGIN.right;
  const bottom = HEIGHT - MARGIN.bottom;
  const criteriaTicks = x.ticks(10).filter(Number.isInteger);
  return html`<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="Reviewable size against acceptance-criteria count, one point per pull request" class="block h-auto w-full" data-chart="criteria">
    ${y.ticks(5).map(
      (tick) => html`<g data-tick="lines" data-value="${tick}">
        <line x1="${left}" x2="${right}" y1="${y(tick)}" y2="${y(tick)}" class="stroke-line" stroke-width="1"></line>
        <text x="${left - 6}" y="${y(tick)}" text-anchor="end" dominant-baseline="middle" font-size="11" class="fill-muted">${tick}</text>
      </g>`,
    )}
    ${criteriaTicks.map(
      (tick) => html`<text x="${x(tick)}" y="${bottom + 14}" text-anchor="middle" font-size="11" class="fill-muted" data-tick="criteria" data-value="${tick}">${tick}</text>`,
    )}
    <text x="${(left + right) / 2}" y="${bottom + 27}" text-anchor="middle" font-size="11" class="fill-muted">acceptance criteria</text>
    <line x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}" class="stroke-muted" stroke-width="1"></line>
    <line x1="${left}" x2="${right}" y1="${y(REVIEW_BUDGET)}" y2="${y(REVIEW_BUDGET)}" class="stroke-warning" stroke-width="1.5" stroke-dasharray="5 4" data-criteria-budget></line>
    <text x="${right}" y="${y(REVIEW_BUDGET) - 4}" text-anchor="end" font-size="11" class="fill-warning">budget ${REVIEW_BUDGET}</text>
    <line x1="${x(SPLIT_SIGNAL_CRITERIA)}" x2="${x(SPLIT_SIGNAL_CRITERIA)}" y1="${MARGIN.top}" y2="${bottom}" class="stroke-muted" stroke-width="1" stroke-dasharray="2 4" data-criteria-signal data-value="${SPLIT_SIGNAL_CRITERIA}"></line>
    <text x="${x(SPLIT_SIGNAL_CRITERIA) + 4}" y="${MARGIN.top + 8}" font-size="11" class="fill-muted">${SPLIT_SIGNAL_CRITERIA} criteria</text>
    ${counted.map(
      ({ repository, number, reviewableLines, merged, criteria }) => html`<g data-criteria-point data-pr="${repository}#${number}" data-criteria="${criteria}" data-lines="${reviewableLines}" data-over="${String(reviewableLines > REVIEW_BUDGET)}" class="${reviewableLines > REVIEW_BUDGET ? 'fill-warning stroke-warning' : 'fill-series-1 stroke-series-1'}" transform="translate(${x(criteria)} ${y(reviewableLines)})">
        <title>${repository}#${number} - ${reviewableLines} reviewable lines - ${criteria} acceptance criteria - ${merged ? 'merged' : 'closed unmerged'}</title>
        <circle r="10" fill="transparent" stroke-width="0"></circle>
        ${renderShape(merged ? 'circle' : 'cross')}
      </g>`,
    )}
  </svg>`;
};

export const renderChartLegend = (
  cohorts: CohortInsight[],
  points: InsightPoint[],
  series: Map<string | null, Series>,
): Rendered => {
  const marks = (['merged', 'opened', 'failed', MANUAL] as const).filter(
    (mark) => mark !== MANUAL || points.some((point) => point.outcome === null),
  );
  return html`<div class="flex flex-col gap-3 text-[0.8rem] text-muted">
    <ul class="flex flex-col gap-1" data-legend="cohorts">
      ${cohorts.map(
        ({ hash, fingerprint, listPrice }) => html`<li class="flex items-center gap-1.5" data-legend-cohort="${hash ?? ''}"><span class="inline-block h-2.5 w-2.5 shrink-0 rounded-full ${seriesFor(series, hash).swatch}"></span><span>${cohortLabel(fingerprint, hash)}${listPrice ? html` <span class="text-muted">${SUBSCRIPTION_LABEL}, list-price equivalent</span>` : ''}</span></li>`,
      )}
    </ul>
    <ul class="flex flex-wrap gap-x-4 gap-y-1 lg:flex-col lg:gap-y-1" data-legend="outcomes">
      ${marks.map(
        (mark) => html`<li class="flex items-center gap-1.5"><svg viewBox="-7 -7 14 14" class="h-3.5 w-3.5 fill-muted stroke-muted" aria-hidden="true">${renderShape(SHAPE_OF[mark])}</svg>${mark}</li>`,
      )}
    </ul>
  </div>`;
};

export const renderProviderShares = (cohorts: CohortInsight[], shares: ProviderShare[]): Rendered => {
  const byCohort = new Map(shares.map((share) => [share.hash, share]));
  const swatches = providerSeriesOf([...new Set(shares.flatMap(({ providers }) => providers.map(({ provider }) => provider)))].sort());
  const previous = new Set(cohorts.filter(isPreviousCohort).map(({ hash }) => hash));
  const swatchOf = (hash: string | null, provider: string): string =>
    previous.has(hash) ? PREVIOUS_SERIES.swatch : (swatches.get(provider)?.swatch ?? '');
  const renderShare = ({ hash, fingerprint }: CohortInsight): Rendered => {
      const served = byCohort.get(hash)?.providers ?? [];
      const total = served.reduce((sum, { tokens }) => sum + tokens, 0);
      return html`<div class="mt-4 first:mt-0">
        <div class="mb-1.5 text-[0.8rem] font-medium text-fg">${cohortLabel(fingerprint, hash)}</div>
        ${total === 0
          ? html`<div class="text-[0.8rem] text-muted">No provider data</div>`
          : html`<div class="flex h-3 w-full gap-px overflow-hidden rounded-full" aria-hidden="true" data-provider-bar="${hash ?? ''}">
                ${served.map(({ provider, tokens }) => html`<div class="${swatchOf(hash, provider)}" style="width: ${(tokens / total) * 100}%" title="${provider}"></div>`)}
              </div>
              <ul class="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[0.8rem] text-muted" data-provider-share="${hash ?? ''}">
                ${served.map(({ provider, tokens }) => html`<li class="flex items-center gap-1.5" data-provider="${provider}" data-share="${(tokens / total) * 100}"><span class="inline-block h-2.5 w-2.5 rounded-full ${swatchOf(hash, provider)}"></span>${provider} ${formatRate(tokens / total)}</li>`)}
              </ul>`}
      </div>`;
  };
  const active = cohorts.filter((cohort) => !isPreviousCohort(cohort));
  const collapsed = cohorts.filter(isPreviousCohort);
  return html`<section class="overflow-x-auto rounded-lg border border-line bg-surface mt-4 p-4" data-provider-shares aria-label="Provider share">
    <h2 class="mb-2 text-sm font-semibold text-fg">Provider share</h2>
    ${active.map(renderShare)}
    ${collapsed.length === 0
      ? ''
      : html`<table class="w-full border-collapse${active.length === 0 ? '' : ' mt-4'}">
          ${renderCollapsedGroup({ group: 'previous-providers', title: 'Previous cohorts', count: collapsed.length, rows: html`<tr><td class="p-0 pt-4">${collapsed.map(renderShare)}</td></tr>` })}
        </table>`}
  </section>`;
};
