import { html } from 'hono/html';
import { group, max, median, sum } from 'd3-array';
import { scaleLinear } from 'd3-scale';
import type { InsightPoint } from '@forge/shared';
import { addDays, dayOf, daySpan, daysFrom, formatDay, labelledIndices, type CoveredDays } from './days.ts';
import { formatTotal } from './format.ts';
import { CARD, type Rendered } from './views/shared.ts';

const WORKLOADS_FOR_A_PANEL = 5;

const WIDTH = 350;
const HEIGHT = 160;
const MARGIN = { top: 10, right: 20, bottom: 24, left: 50 };
const TARGET_LABELS = 4;

const BASES = [
  { basis: 'billed', label: 'Billed cost', listPrice: false },
  { basis: 'list-price', label: 'List-price equivalent', listPrice: true },
] as const;

interface Panel {
  worker: string;
  repository: string | null;
  basis: (typeof BASES)[number]['basis'];
  label: string;
  points: InsightPoint[];
}

interface Day {
  day: string;
  cost: number;
  workloads: number;
}

interface Axis {
  first: string;
  count: number;
}

const dailyMedians = (points: InsightPoint[], timeZone: string): Day[] =>
  [...group(points, ({ startTime }) => dayOf(Date.parse(startTime), timeZone))]
    .map(([day, started]) => ({ day, cost: median(started, ({ costUsd }) => costUsd)!, workloads: started.length }))
    .sort((a, b) => a.day.localeCompare(b.day));

const spendOf = ({ points }: Panel): number => sum(points, ({ costUsd }) => costUsd);

const panelsOf = (points: InsightPoint[]): Panel[] => {
  const pairs = group(points, ({ worker, repository }) => JSON.stringify([worker, repository]));
  return [...pairs.values()]
    .filter((pair) => pair.length >= WORKLOADS_FOR_A_PANEL)
    .map((pair) =>
      BASES.map(({ basis, label, listPrice }): Panel => ({
        worker: pair[0]!.worker,
        repository: pair[0]!.repository,
        basis,
        label,
        points: pair.filter((point) => point.listPrice === listPrice),
      }))
        .filter((panel) => panel.points.length > 0)
        .sort((a, b) => spendOf(b) - spendOf(a)),
    )
    .sort((a, b) => spendOf(b[0]!) - spendOf(a[0]!))
    .flat();
};

const renderPlot = (days: Day[], { first, count }: Axis, name: string): Rendered => {
  const y = scaleLinear()
    .domain([0, max(days, ({ cost }) => cost) || 1])
    .nice(4)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top]);
  const format = y.tickFormat(4);
  const slot = (WIDTH - MARGIN.left - MARGIN.right) / count;
  const center = (index: number): number => MARGIN.left + slot * (index + 0.5);
  const bottom = HEIGHT - MARGIN.bottom;
  return html`<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="${name}" class="mt-1 block h-auto w-full">
    ${y.ticks(4).map(
      (tick) => html`<g data-tick="typical" data-value="${tick}">
        <line x1="${MARGIN.left}" x2="${WIDTH - MARGIN.right}" y1="${y(tick)}" y2="${y(tick)}" class="stroke-line" stroke-width="1"></line>
        <text x="${MARGIN.left - 6}" y="${y(tick)}" text-anchor="end" dominant-baseline="middle" font-size="11" class="fill-muted">$${format(tick)}</text>
      </g>`,
    )}
    ${labelledIndices(count, TARGET_LABELS).map(
      (index) => html`<text x="${center(index)}" y="${bottom + 16}" text-anchor="middle" font-size="11" class="fill-muted" data-day-label>${formatDay(addDays(first, index))}</text>`,
    )}
    <line x1="${MARGIN.left}" x2="${WIDTH - MARGIN.right}" y1="${bottom}" y2="${bottom}" class="stroke-muted" stroke-width="1"></line>
    ${days.map(
      ({ day, cost, workloads }) => html`<g data-median data-day="${day}" data-value="${Number(cost.toFixed(6))}" class="fill-series-1" transform="translate(${center(daysFrom(first, day))} ${y(cost)})">
        <title>${formatDay(day)} - median ${formatTotal(cost)} of ${workloads} workload${workloads === 1 ? '' : 's'}</title>
        <circle r="10" fill="transparent"></circle>
        <circle r="4"></circle>
      </g>`,
    )}
  </svg>`;
};

const renderPanel = ({ worker, repository, basis, label, points }: Panel, axis: Axis, timeZone: string): Rendered => {
  const name = `${worker} · ${repository ?? 'no repository'}`;
  return html`<figure class="m-0 min-w-0" data-typical-panel data-worker="${worker}" data-repository="${repository ?? ''}" data-cost-basis="${basis}">
    <figcaption>
      <h3 class="m-0 break-words text-[0.8rem] font-semibold text-fg">${name}</h3>
      <p class="m-0 text-[0.8rem] tabular-nums text-muted">${label}, ${points.length} workload${points.length === 1 ? '' : 's'}</p>
    </figcaption>
    ${renderPlot(dailyMedians(points, timeZone), axis, `${label} per day for ${name}`)}
  </figure>`;
};

export const renderTypicalCostChart = (points: InsightPoint[], covered: CoveredDays, today: string, timeZone: string): Rendered => {
  const panels = panelsOf(points);
  const axis = daySpan(panels.flatMap((panel) => panel.points.map(({ startTime }) => dayOf(Date.parse(startTime), timeZone))), covered, today);
  return html`<section class="${CARD} p-4" data-typical-cost aria-label="Typical cost per workload">
    <h2 class="m-0 text-sm font-semibold text-fg">Typical cost per workload</h2>
    ${panels.length === 0
      ? html`<p class="m-0 mt-1 text-[0.8rem] text-muted" data-typical-empty>No worker and repository pair has ${WORKLOADS_FOR_A_PANEL} workloads with a cost here.</p>`
      : html`<p class="m-0 mt-1 text-[0.8rem] text-muted">Each dot is the median cost of one day's workloads. Each panel has its own dollar scale.</p>
    <div class="mt-3 grid max-w-[45rem] grid-cols-1 gap-6 md:grid-cols-2">${panels.map((panel) => renderPanel(panel, axis, timeZone))}</div>`}
  </section>`;
};
