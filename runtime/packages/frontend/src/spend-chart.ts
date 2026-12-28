import { html } from 'hono/html';
import { scaleLinear } from 'd3-scale';
import type { RunSpend } from '@forge/shared';
import { addDays, dayOf, formatDay } from './days.ts';
import { formatTotal } from './format.ts';
import { CARD, type Rendered } from './views/shared.ts';

export interface CoveredDays {
  from?: string;
  to?: string;
}

const RESULTS = [
  { result: 'merged', label: 'Merged', fill: 'fill-series-1', swatch: 'bg-series-1' },
  { result: 'open', label: 'Still open', fill: 'fill-[color-mix(in_srgb,var(--color-series-1)_50%,var(--color-surface))]', swatch: 'bg-[color-mix(in_srgb,var(--color-series-1)_50%,var(--color-surface))]' },
  { result: 'nothing', label: 'Nothing merged', fill: 'fill-muted', swatch: 'bg-muted' },
] as const;

type Result = (typeof RESULTS)[number]['result'];

interface Day {
  day: string;
  cost: number;
  unconfirmed: number;
  results: Record<Result, number>;
}

interface Panel {
  basis: 'billed' | 'list-price';
  title: string;
  days: Day[];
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
const DAY_MS = 24 * 60 * 60 * 1000;

const daysFrom = (first: string, day: string): number => Math.round((Date.parse(day) - Date.parse(first)) / DAY_MS);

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

const dailySpend = (spend: RunSpend[], timeZone: string): Day[] => {
  const days = new Map<string, Day>();
  for (const workload of spend) {
    const { startTime, costUsd, unconfirmedUsd } = workload;
    if (costUsd <= 0) continue;
    const day = dayOf(Date.parse(startTime), timeZone);
    const total = days.get(day) ?? { day, cost: 0, unconfirmed: 0, results: { merged: 0, open: 0, nothing: 0 } };
    const result = resultOf(workload);
    days.set(day, {
      day,
      cost: total.cost + costUsd,
      unconfirmed: total.unconfirmed + unconfirmedUsd,
      results: { ...total.results, [result]: total.results[result] + costUsd },
    });
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
};

const rounded = (usd: number): number => Number(usd.toFixed(6));

const segmentsOf = (results: Day['results']) => {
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

const renderPanel = ({ basis, title, days, caveats }: Panel, first: string, count: number): Rendered => {
  const y = scaleLinear()
    .domain([0, Math.max(...days.map(({ cost }) => cost))])
    .nice(4)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top]);
  const format = y.tickFormat(4);
  const slot = (WIDTH - MARGIN.left - MARGIN.right) / count;
  const width = Math.min(slot * 0.75, WIDEST_COLUMN);
  const center = (index: number): number => MARGIN.left + slot * (index + 0.5);
  const bottom = HEIGHT - MARGIN.bottom;
  const stride = Math.ceil(count / TARGET_LABELS);
  const labelled = Array.from({ length: Math.ceil(count / stride) }, (_, index) => count - 1 - index * stride);
  return html`<h3 class="m-0 mt-3 text-xs font-semibold uppercase tracking-[0.05em] text-muted">${title}</h3>
    ${caveats.length === 0 ? '' : html`<p class="m-0 mt-0.5 text-[0.8rem] tabular-nums text-muted" data-spend-caveat>${caveats.join('; ')}</p>`}
    <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="${title} per day" class="mt-1 block h-auto w-full max-w-[45rem]" data-spend-panel="${basis}">
    ${y.ticks(4).map(
      (tick) => html`<g data-tick="spend" data-value="${tick}">
        <line x1="${MARGIN.left}" x2="${WIDTH - MARGIN.right}" y1="${y(tick)}" y2="${y(tick)}" class="stroke-line" stroke-width="1"></line>
        <text x="${MARGIN.left - 6}" y="${y(tick)}" text-anchor="end" dominant-baseline="middle" font-size="11" class="fill-muted">$${format(tick)}</text>
      </g>`,
    )}
    ${labelled.map(
      (index) => html`<text x="${center(index)}" y="${bottom + 16}" text-anchor="middle" font-size="11" class="fill-muted" data-day-label>${formatDay(addDays(first, index))}</text>`,
    )}
    ${days.map(
      ({ day, cost, unconfirmed, results }) => html`<g data-column data-day="${day}" data-value="${rounded(cost)}">
        <title>${formatDay(day)} - ${formatTotal(cost)}${unconfirmed > 0 ? ` (of which ~${formatTotal(unconfirmed)} unconfirmed estimate)` : ''}: ${RESULTS.map(({ result, label }) => `${label.toLowerCase()} ${formatTotal(results[result])}`).join(', ')}</title>
        ${segmentsOf(results).map(
          ({ result, fill, from, to }) => html`<rect data-segment="${result}" data-value="${rounded(results[result])}" x="${center(daysFrom(first, day)) - width / 2}" y="${y(to)}" width="${width}" height="${y(from) - y(to)}" class="${fill}"></rect>`,
        )}
      </g>`,
    )}
    <line x1="${MARGIN.left}" x2="${WIDTH - MARGIN.right}" y1="${bottom}" y2="${bottom}" class="stroke-muted" stroke-width="1"></line>
  </svg>`;
};

export const spendPanels = (spend: RunSpend[], timeZone: string): Panel[] =>
  SPEND_BASES.map(({ basis, title, listPrice }) => {
    const shown = spend.filter((workload) => workload.listPrice === listPrice);
    return { basis, title, days: dailySpend(shown, timeZone), caveats: caveatsOf(shown) };
  }).filter(({ days }) => days.length > 0);

export const renderSpendChart = (panels: Panel[], covered: CoveredDays, today: string): Rendered => {
  const days = panels.flatMap((panel) => panel.days.map(({ day }) => day)).sort();
  const first = covered.from ?? days[0]!;
  const last = covered.to ?? [today, days.at(-1)!].sort().at(-1)!;
  const count = daysFrom(first, last) + 1;
  return html`<section class="${CARD} mb-4 p-4" data-spend-chart aria-label="Spend per day">
    <h2 class="m-0 text-sm font-semibold text-fg">Spend per day</h2>
    <p class="m-0 mt-1 text-[0.8rem] text-muted" data-spend-note>Counts every workload on the day it started: dispatches, revisions, conflict resolutions, manual workloads, diagnoses and the cost so far of running ones, estimates included. Kind and "Include manual workloads" do not apply.${panels.length > 1 ? ' The two panels have different dollar scales.' : ''}</p>
    ${renderLegend()}
    ${panels.map((panel) => renderPanel(panel, first, count))}
  </section>`;
};
