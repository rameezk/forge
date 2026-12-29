import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { extent, max } from 'd3-array';
import { scaleLinear, scaleUtc } from 'd3-scale';
import { cohortLabel, REVIEW_BUDGET } from '@forge/shared';
import type { CohortInsight, InsightPullRequestSize, ProviderShare } from '@forge/shared';
import { renderCollapsedGroup } from './cohort-group.ts';
import { dayOf, nextDay, startOfDay } from './days.ts';
import { formatCost, formatRate } from './format.ts';

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

const SERIES_SWATCHES = ['bg-series-1', 'bg-series-2', 'bg-series-3', 'bg-series-4', 'bg-series-5', 'bg-series-6'];

const PREVIOUS_SWATCH = 'bg-muted opacity-60';

const isPreviousCohort = ({ hash, activeFor }: CohortInsight): boolean => hash === null || activeFor.length === 0;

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

type Shape = 'circle' | 'cross';

const renderShape = (shape: Shape): Rendered => {
  switch (shape) {
    case 'circle':
      return html`<circle data-shape="circle" r="5" stroke-width="0"></circle>`;
    case 'cross':
      return html`<path data-shape="cross" d="M-4 -4L4 4M-4 4L4 -4" fill="none" stroke-width="2" stroke-linecap="round"></path>`;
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

export const renderProviderShares = (cohorts: CohortInsight[], shares: ProviderShare[]): Rendered => {
  const byCohort = new Map(shares.map((share) => [share.hash, share]));
  const providerKeys = [...new Set(shares.flatMap(({ providers }) => providers.map(({ provider }) => provider)))].sort();
  const swatches = new Map(providerKeys.map((key, index) => [key, SERIES_SWATCHES[index % SERIES_SWATCHES.length]!]));
  const active = cohorts.filter((cohort) => !isPreviousCohort(cohort));
  const previous = cohorts.filter(isPreviousCohort);
  const previousHashes = new Set(previous.map(({ hash }) => hash));
  const swatchOf = (hash: string | null, provider: string): string =>
    previousHashes.has(hash) ? PREVIOUS_SWATCH : (swatches.get(provider) ?? '');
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
  return html`<section class="overflow-x-auto rounded-lg border border-line bg-surface mt-4 p-4" data-provider-shares aria-label="Provider share">
    <h2 class="mb-2 text-sm font-semibold text-fg">Provider share</h2>
    ${active.map(renderShare)}
    ${previous.length === 0
      ? ''
      : html`<table class="w-full border-collapse${active.length === 0 ? '' : ' mt-4'}">
          ${renderCollapsedGroup({ group: 'previous-providers', title: 'Previous cohorts', count: previous.length, rows: html`<tr><td class="p-0 pt-4">${previous.map(renderShare)}</td></tr>` })}
        </table>`}
  </section>`;
};
