import { html } from 'hono/html';
import { scaleLinear } from 'd3-scale';
import type { RunSpend } from '@forge/shared';
import { addDays, dayOf, formatDay } from './days.ts';
import { addPeriods, periodsBetween, periodStart, fittingPeriod, PERIODS, PERIOD_LABELS, type Period } from './periods.ts';
import { formatTotal } from './format.ts';
import { CARD, EMPTY, renderSegmented, type Rendered } from './views/shared.ts';

export interface CoveredDays {
  from?: string;
  to?: string;
  pickedTo?: string | undefined;
}

export interface SpendHrefs {
  period: (period: Period) => string;
  column: (from: string, to: string) => string;
}

const RESULTS = [
  { result: 'merged', label: 'Merged', fill: 'fill-series-1', swatch: 'bg-series-1' },
  { result: 'open', label: 'Still open', fill: 'fill-[color-mix(in_srgb,var(--color-series-1)_50%,var(--color-surface))]', swatch: 'bg-[color-mix(in_srgb,var(--color-series-1)_50%,var(--color-surface))]' },
  { result: 'nothing', label: 'Nothing merged', fill: 'fill-muted', swatch: 'bg-muted' },
] as const;

type Result = (typeof RESULTS)[number]['result'];

interface Column {
  start: string;
  cost: number;
  unconfirmed: number;
  results: Record<Result, number>;
}

interface Panel {
  basis: 'billed' | 'list-price';
  label: string;
  title: string;
  spend: RunSpend[];
  caveats: string[];
}

export const SPEND_BASES: { basis: Panel['basis']; label: string; title: string; listPrice: boolean }[] = [
  { basis: 'billed', label: 'Billed', title: 'Billed cost', listPrice: false },
  { basis: 'list-price', label: 'List-price equivalent', title: 'List-price equivalent', listPrice: true },
];

const WIDTH = 720;
const HEIGHT = 170;
const MARGIN = { top: 10, right: 20, bottom: 24, left: 58 };
const TARGET_LABELS = 8;
const WIDEST_COLUMN = 40;
const WIDEST_TARGET = 48;
const SO_FAR_HEIGHT = 13;
const monthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const formatStart: Record<Period, (start: string) => string> = {
  day: formatDay,
  week: formatDay,
  month: (start) => monthYear.format(new Date(start)),
};

const resultOf = ({ pullRequestState }: RunSpend): Result =>
  pullRequestState === 'merged' || pullRequestState === 'open' ? pullRequestState : 'nothing';

const caveatsOf = (spend: RunSpend[]): string[] => {
  const unconfirmed = spend.reduce((total, { unconfirmedUsd }) => total + unconfirmedUsd, 0);
  const pending = spend.filter((workload) => workload.pending).length;
  return [
    ...(unconfirmed > 0 ? [`includes ~${formatTotal(unconfirmed)} unconfirmed estimate`] : []),
    ...(pending > 0 ? [`${pending} workload${pending === 1 ? '' : 's'} still being billed, estimates included`] : []),
    ...(spend.some((workload) => workload.partial) ? ['partial: some generations have no list price'] : []),
  ];
};

const columnsBy = (period: Period, spend: RunSpend[], timeZone: string): Column[] => {
  const columns = new Map<string, Column>();
  for (const workload of spend) {
    const { startTime, costUsd, unconfirmedUsd } = workload;
    const start = periodStart(period, dayOf(Date.parse(startTime), timeZone));
    const total = columns.get(start) ?? { start, cost: 0, unconfirmed: 0, results: { merged: 0, open: 0, nothing: 0 } };
    const result = resultOf(workload);
    columns.set(start, {
      start,
      cost: total.cost + costUsd,
      unconfirmed: total.unconfirmed + unconfirmedUsd,
      results: { ...total.results, [result]: total.results[result] + costUsd },
    });
  }
  return [...columns.values()].sort((a, b) => a.start.localeCompare(b.start));
};

const rounded = (usd: number): number => Number(usd.toFixed(6));

const segmentsOf = (results: Column['results']) => {
  let base = 0;
  return RESULTS.filter(({ result }) => results[result] > 0).map((segment) => {
    const from = base;
    base += results[segment.result];
    return { ...segment, from, to: base };
  });
};

const renderLegend = (): Rendered =>
  html`<ul class="m-0 mt-2 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[0.8rem] text-muted" data-spend-legend>
    ${RESULTS.map(
      ({ result, label, swatch }) => html`<li class="flex items-center gap-1.5" data-spend-legend-entry="${result}"><span class="inline-block size-2.5 shrink-0 rounded-sm ${swatch}" aria-hidden="true"></span>${label}</li>`,
    )}
  </ul>`;

interface Axis {
  period: Period;
  first: string;
  count: number;
  current: string;
  timeZone: string;
  covered: CoveredDays;
  today: string;
  columnHref: SpendHrefs['column'];
}

const renderPanel = ({ basis, label, title, spend, caveats }: Panel, { period, first, count, current, timeZone, covered, today, columnHref }: Axis): Rendered => {
  const columns = columnsBy(period, spend, timeZone);
  const soFar = (start: string): string => (period !== 'day' && start === current ? ' (so far)' : '');
  const nameOf = ({ start, cost }: Column): string =>
    `${period === 'week' ? 'Week of ' : ''}${formatStart[period](start)}${soFar(start)}: ${formatTotal(cost)} ${label.toLowerCase()}`;
  const hrefOfColumn = (start: string): string => {
    const end = addDays(addPeriods(period, start, 1), -1);
    const from = covered.from !== undefined && covered.from > start ? covered.from : start;
    const stop = covered.pickedTo ?? (covered.to !== undefined && covered.to < today ? covered.to : undefined);
    const to = stop !== undefined && stop < end ? stop : end;
    return columnHref(from, to);
  };
  const marked = period === 'day' ? -1 : periodsBetween(period, first, current);
  const height = HEIGHT + (period === 'day' ? 0 : SO_FAR_HEIGHT);
  const y = scaleLinear()
    .domain([0, Math.max(...columns.map(({ cost }) => cost))])
    .nice(4)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top]);
  const format = y.tickFormat(4);
  const slot = (WIDTH - MARGIN.left - MARGIN.right) / count;
  const width = Math.min(slot * 0.75, WIDEST_COLUMN);
  const target = Math.min(slot, WIDEST_TARGET);
  const center = (index: number): number => MARGIN.left + slot * (index + 0.5);
  const bottom = HEIGHT - MARGIN.bottom;
  const stride = Math.ceil(count / TARGET_LABELS);
  const labelled = Array.from({ length: Math.ceil(count / stride) }, (_, index) => count - 1 - index * stride);
  return html`<h3 class="m-0 mt-3 text-xs font-semibold uppercase tracking-[0.05em] text-muted">${title}</h3>
    ${caveats.length === 0 ? '' : html`<p class="m-0 mt-0.5 text-[0.8rem] tabular-nums text-muted" data-spend-caveat>${caveats.join('; ')}</p>`}
    <svg viewBox="0 0 ${WIDTH} ${height}" role="group" aria-label="${title} per ${period}" class="mt-1 block h-auto w-full max-w-[45rem]" data-spend-panel="${basis}">
    ${y.ticks(4).map(
      (tick) => html`<g data-tick="spend" data-value="${tick}">
        <line x1="${MARGIN.left}" x2="${WIDTH - MARGIN.right}" y1="${y(tick)}" y2="${y(tick)}" class="stroke-line" stroke-width="1"></line>
        <text x="${MARGIN.left - 6}" y="${y(tick)}" text-anchor="end" dominant-baseline="middle" font-size="11" class="fill-muted">$${format(tick)}</text>
      </g>`,
    )}
    ${labelled.map(
      (index) => html`<text x="${center(index)}" y="${bottom + 16}" text-anchor="middle" font-size="11" class="fill-muted" data-day-label>${formatStart[period](addPeriods(period, first, index))}</text>`,
    )}
    ${marked < 0 || marked >= count ? '' : html`<text x="${center(marked)}" y="${bottom + 16 + SO_FAR_HEIGHT}" text-anchor="middle" font-size="11" class="fill-muted" data-so-far="${current}">so far</text>`}
    ${columns.map(
      (column) => {
        const { start, cost, unconfirmed, results } = column;
        const middle = center(periodsBetween(period, first, start));
        return html`<a href="${hrefOfColumn(start)}" aria-label="${nameOf(column)}"><g data-column data-day="${start}" data-value="${rounded(cost)}">
        <title>${formatStart[period](start)}${soFar(start)} - ${formatTotal(cost)}${unconfirmed > 0 ? ` (of which ~${formatTotal(unconfirmed)} unconfirmed estimate)` : ''}: ${RESULTS.map(({ result, label }) => `${label.toLowerCase()} ${formatTotal(results[result])}`).join(', ')}</title>
        <rect x="${middle - target / 2}" y="${MARGIN.top}" width="${target}" height="${bottom - MARGIN.top}" class="fill-transparent"></rect>
        ${segmentsOf(results).map(
          ({ result, fill, from, to }) => html`<rect data-segment="${result}" data-value="${rounded(results[result])}" x="${middle - width / 2}" y="${y(to)}" width="${width}" height="${y(from) - y(to)}" class="${fill}"></rect>`,
        )}
      </g></a>`;
      },
    )}
    <line x1="${MARGIN.left}" x2="${WIDTH - MARGIN.right}" y1="${bottom}" y2="${bottom}" class="stroke-muted" stroke-width="1"></line>
  </svg>`;
};

export const spendPanels = (spend: RunSpend[]): Panel[] =>
  SPEND_BASES.map(({ basis, label, title, listPrice }) => {
    const onBasis = spend.filter((workload) => workload.listPrice === listPrice);
    return { basis, label, title, spend: onBasis.filter((workload) => workload.costUsd > 0), caveats: caveatsOf(onBasis) };
  }).filter((panel) => panel.spend.length > 0);

export const renderSpendChart = (panels: Panel[], covered: CoveredDays, today: string, chosen: Period | undefined, timeZone: string, hrefs: SpendHrefs): Rendered => {
  const days = panels.flatMap((panel) => panel.spend.map(({ startTime }) => dayOf(Date.parse(startTime), timeZone))).sort();
  const from = covered.from ?? days[0] ?? today;
  const last = covered.to ?? [today, ...days].sort().at(-1)!;
  const period = chosen ?? fittingPeriod(from, last);
  const first = periodStart(period, from);
  const axis: Axis = { period, first, count: periodsBetween(period, first, last) + 1, current: periodStart(period, today), timeZone, covered, today, columnHref: hrefs.column };
  return html`<section class="${CARD} mb-4 p-4" data-spend-chart aria-label="Spend per ${period}">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 class="m-0 text-sm font-semibold text-fg">Spend per ${period}</h2>
      ${renderSegmented('period', 'Group by', PERIODS.map((option) => ({ label: PERIOD_LABELS[option], href: hrefs.period(option), current: option === period })))}
    </div>
    <p class="m-0 mt-1 text-[0.8rem] text-muted" data-spend-note>Counts every workload ${period === 'day' ? 'on the day' : `in the ${period}`} it started: dispatches, revisions, conflict resolutions, manual workloads, diagnoses and the cost so far of running ones, estimates included. Kind and "Include manual workloads" do not apply.${panels.length > 1 ? ' The two panels have different dollar scales.' : ''}</p>
    ${panels.length === 0
      ? html`<p class="${EMPTY}" data-spend-empty>No spend in these dates.</p>`
      : html`${renderLegend()}
    ${panels.map((panel) => renderPanel(panel, axis))}`}
  </section>`;
};
