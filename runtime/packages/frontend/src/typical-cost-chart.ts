import { html } from 'hono/html';
import { group, max, median, sum } from 'd3-array';
import type { InsightPoint } from '@forge/shared';
import { COST_BASES, timePlot, type CostBasis } from './time-plot.ts';
import { addDays, dayOf, daySpan, daysFrom, formatDay, type CoveredDays, type DaySpan } from './days.ts';
import { formatTotal } from './format.ts';
import { CARD, type Rendered } from './views/shared.ts';

const WORKLOADS_FOR_A_PANEL = 5;

const WIDTH = 350;
const HEIGHT = 160;
const MARGIN = { top: 10, right: 20, bottom: 24, left: 50 };
const TARGET_LABELS = 4;

interface Panel {
  worker: string;
  repository: string | null;
  basis: CostBasis;
  title: string;
  points: InsightPoint[];
}

interface Day {
  day: string;
  cost: number;
  workloads: number;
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
      COST_BASES.map(({ basis, title, listPrice }): Panel => ({
        worker: pair[0]!.worker,
        repository: pair[0]!.repository,
        basis,
        title,
        points: pair.filter((point) => point.listPrice === listPrice),
      }))
        .filter((panel) => panel.points.length > 0)
        .sort((a, b) => spendOf(b) - spendOf(a)),
    )
    .sort((a, b) => spendOf(b[0]!) - spendOf(a[0]!))
    .flat();
};

const renderPlot = (days: Day[], span: DaySpan, name: string): Rendered => {
  const { y, center, grid, baseline } = timePlot({ width: WIDTH, height: HEIGHT, margin: MARGIN, top: max(days, ({ cost }) => cost) || 1, count: span.count, labelOf: (index) => formatDay(addDays(span.first, index)), labels: TARGET_LABELS, tickName: 'typical' });
  return html`<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="${name}" class="mt-1 block h-auto w-full">
    ${grid}
    ${baseline}
    ${days.map(
      ({ day, cost, workloads }) => html`<g data-median data-day="${day}" data-value="${Number(cost.toFixed(6))}" class="fill-series-1" transform="translate(${center(daysFrom(span.first, day))} ${y(cost)})">
        <title>${formatDay(day)} - median ${formatTotal(cost)} of ${workloads} workload${workloads === 1 ? '' : 's'}</title>
        <circle r="10" fill="transparent"></circle>
        <circle r="4"></circle>
      </g>`,
    )}
  </svg>`;
};

const renderPanel = ({ worker, repository, basis, title, points }: Panel, span: DaySpan, timeZone: string): Rendered => {
  const name = `${worker} · ${repository ?? 'no repository'}`;
  return html`<figure class="m-0 min-w-0" data-typical-panel data-worker="${worker}" data-repository="${repository ?? ''}" data-cost-basis="${basis}">
    <figcaption>
      <h3 class="m-0 break-words text-[0.8rem] font-semibold text-fg">${name}</h3>
      <p class="m-0 text-[0.8rem] tabular-nums text-muted">${title}, ${points.length} workload${points.length === 1 ? '' : 's'}</p>
    </figcaption>
    ${renderPlot(dailyMedians(points, timeZone), span, `${title} per day for ${name}`)}
  </figure>`;
};

const renderPanels = (panels: Panel[], covered: CoveredDays, today: string, timeZone: string): Rendered => {
  const span = daySpan(panels.flatMap((panel) => panel.points.map(({ startTime }) => dayOf(Date.parse(startTime), timeZone))), covered, today);
  return html`<p class="m-0 mt-1 text-[0.8rem] text-muted">Each dot is the median cost of one day's workloads. Each panel has its own dollar scale.</p>
    <div class="mt-3 grid max-w-[45rem] grid-cols-1 gap-6 md:grid-cols-2">${panels.map((panel) => renderPanel(panel, span, timeZone))}</div>`;
};

export const renderTypicalCostChart = (points: InsightPoint[], covered: CoveredDays, today: string, timeZone: string): Rendered => {
  const panels = panelsOf(points);
  return html`<section class="${CARD} p-4" data-typical-cost aria-label="Typical cost per workload">
    <h2 class="m-0 text-sm font-semibold text-fg">Typical cost per workload</h2>
    ${panels.length === 0
      ? html`<p class="m-0 mt-1 text-[0.8rem] text-muted" data-typical-empty>No worker and repository pair has ${WORKLOADS_FOR_A_PANEL} workloads with a cost here.</p>`
      : renderPanels(panels, covered, today, timeZone)}
  </section>`;
};
