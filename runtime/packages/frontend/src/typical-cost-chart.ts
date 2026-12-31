import { html } from 'hono/html';
import { group, max, sum } from 'd3-array';
import { cohortHref, type ConfigRun, type InsightPoint } from '@forge/shared';
import { chartLayouts, COST_BASES, FULL_CARD_LAYOUTS, timePlot, type ChartLayout, type CostBasis } from './time-plot.ts';
import { addDays, dayOf, daySpan, daysFrom, formatDay, type CoveredDays, type DaySpan } from './days.ts';
import { formatTotal, joinNames } from './format.ts';
import { configChangesOf, stepsOf, type ConfigChange, type Day, type Step } from './typical-cost-steps.ts';
import { CARD, type Rendered } from './views/shared.ts';

const WORKLOADS_FOR_A_PANEL = 5;

const PAIRED_LAYOUTS = chartLayouts(
  [
    { width: 595, labels: 6 },
    { width: 348, labels: 4 },
    { width: 470, labels: 5 },
    { width: 595, labels: 6 },
    { width: 723, labels: 8 },
  ],
  { labels: 3 },
);
const HEIGHT = 186;
const MARGIN = { top: 36, right: 20, bottom: 24, left: 50 };
const LABEL_LINE = { wide: 14, narrow: 13 };
const LABEL_CHARACTER = 6.5;
const LABEL_GAP = 4;
const EDGE = 2;
const TRIANGLE_HALF_WIDTH = 4;
const TRIANGLE_HEIGHT = 7;

interface Panel {
  worker: string;
  repository: string | null;
  basis: CostBasis;
  title: string;
  points: InsightPoint[];
}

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

interface Placed {
  step: Step;
  from: number;
  to: number;
  dots: (Day & { x: number })[];
}

const placeSteps = (steps: Step[], first: string, center: (index: number) => number, slot: number): Placed[] => {
  const sharing = group(
    steps.flatMap(({ days }, step) => days.map(({ day }) => ({ day, step }))),
    ({ day }) => day,
  );
  const partOf = (day: string, step: number) => {
    const onDay = sharing.get(day)!;
    const width = slot / onDay.length;
    const left = center(daysFrom(first, day)) - slot / 2 + width * onDay.findIndex((part) => part.step === step);
    return { left, width };
  };
  const starts = steps.map(({ days }, step) => partOf(days[0]!.day, step).left);
  return steps.map((step, index) => {
    const end = partOf(step.days.at(-1)!.day, index);
    return {
      step,
      from: starts[index]!,
      to: starts[index + 1] ?? end.left + end.width,
      dots: step.days.map((day) => {
        const { left, width } = partOf(day.day, index);
        return { ...day, x: left + width / 2 };
      }),
    };
  });
};

const rounded = (value: number): number => Number(value.toFixed(6));

const signed = (change: number): string => `${change > 0 ? '+' : ''}${change}%`;

const summaryOf = ({ config, ranOn, workloads, typical }: Step): string => {
  const counted = `${workloads} workload${workloads === 1 ? '' : 's'}`;
  if (typical === null) return `${config} - ${counted} (${ranOn}), too few for a median`;
  const { median, low, high, previous, change } = typical;
  const compared = change === null ? '' : `, ${signed(change)} from ${formatTotal(previous!)}`;
  return `${config} - median ${formatTotal(median)}${compared}, middle half ${formatTotal(low)} to ${formatTotal(high)}, ${counted} (${ranOn})`;
};

interface Label {
  lines: [string, string];
  x: number;
  width: number;
}

const shortened = (config: string, chartWidth: number): string => {
  const most = Math.floor((chartWidth - 2 * EDGE) / LABEL_CHARACTER);
  if (config.length <= most) return config;
  const effort = config.slice(config.lastIndexOf(' · '));
  return `${config.slice(0, most - effort.length - 1)}…${effort}`;
};

const labelOf = ({ step: { config, typical }, from }: Placed, chartWidth: number): Label | null => {
  if (typical === null) return null;
  const lines: Label['lines'] = [shortened(config, chartWidth), `${formatTotal(typical.median)}${typical.change === null ? '' : ` ${signed(typical.change)}`}`];
  return { lines, x: from, width: Math.max(...lines.map((line) => line.length)) * LABEL_CHARACTER };
};

const fittingLabels = (placed: Placed[], chartWidth: number): (Label | null)[] => {
  const labels = placed.map((step) => labelOf(step, chartWidth));
  const last = labels.at(-1) ?? null;
  const newest = last === null ? null : { ...last, x: Math.min(last.x, chartWidth - EDGE - last.width) };
  const limit = newest === null ? chartWidth - EDGE : newest.x - LABEL_GAP;
  return [...labels.slice(0, -1).map((label, index) => (label !== null && label.x + label.width <= Math.min(placed[index]!.to, limit) ? label : null)), newest];
};

const renderLabel = ({ lines: [config, cost], x }: Label, line: number): Rendered =>
  html`<text x="${x}" y="${line}" font-size="11" class="fill-fg"><tspan x="${x}">${config}</tspan> <tspan x="${x}" dy="${line}">${cost}</tspan></text>`;

const renderStep = ({ step, from, to }: Placed, label: Label | null, y: (cost: number) => number, line: number): Rendered => {
  const { config, typical } = step;
  const width = to - from;
  const change = typical?.change ?? null;
  return html`<g data-step="${config}" data-from="${step.days[0]!.day}"${typical === null ? '' : html` data-step-median="${rounded(typical.median)}"`}${change === null ? '' : html` data-step-change="${change}"`}>
        <title>${summaryOf(step)}</title>
        <rect x="${from}" y="0" width="${width}" height="${HEIGHT - MARGIN.bottom}" fill="transparent"></rect>
        <line data-step-start x1="${from}" x2="${from}" y1="${MARGIN.top}" y2="${HEIGHT - MARGIN.bottom}" class="stroke-muted" stroke-width="1" stroke-dasharray="2 3"></line>
        ${typical === null
          ? ''
          : html`<rect data-step-middle data-low="${rounded(typical.low)}" data-high="${rounded(typical.high)}" x="${from}" y="${y(typical.high)}" width="${width}" height="${y(typical.low) - y(typical.high)}" class="fill-series-1" opacity="0.2"></rect>
        <line data-step-bar x1="${from}" x2="${to}" y1="${y(typical.median)}" y2="${y(typical.median)}" class="stroke-series-1" stroke-width="2"></line>
        `}
        ${label === null ? '' : renderLabel(label, line)}
      </g>`;
};

interface Triangle {
  x: number;
  changes: ConfigChange[];
}

const trianglesFor = (changes: ConfigChange[], centerOf: (day: string) => number): Triangle[] =>
  changes.reduceRight<Triangle[]>((placed, change) => {
    const [next, ...rest] = placed;
    const x = centerOf(change.day);
    return next !== undefined && next.x - x < 2 * TRIANGLE_HALF_WIDTH
      ? [{ x: next.x, changes: [change, ...next.changes] }, ...rest]
      : [{ x, changes: [change] }, ...placed];
  }, []);

const titleOf = (changes: ConfigChange[]): string => {
  const dates = [...new Set([changes[0]!.day, changes.at(-1)!.day])].map(formatDay).join(' to ');
  const counted = changes.length === 1 ? '' : `${changes.length} config changes: `;
  return `${dates} - ${counted}${joinNames([...new Set(changes.flatMap(({ changed }) => changed))])} changed`;
};

const renderTriangle = ({ changes, x }: Triangle): Rendered => {
  const { day, hash } = changes.at(-1)!;
  const axis = HEIGHT - MARGIN.bottom;
  return html`<a href="${cohortHref(hash)}" data-config-change data-day="${day}" class="fill-fg">
        <title>${titleOf(changes)}</title>
        <rect x="${x - TRIANGLE_HALF_WIDTH}" y="${axis - TRIANGLE_HEIGHT}" width="${2 * TRIANGLE_HALF_WIDTH}" height="${2 * TRIANGLE_HEIGHT}" fill="transparent"></rect>
        <path d="M${x} ${axis}l${TRIANGLE_HALF_WIDTH} ${TRIANGLE_HEIGHT}h${-2 * TRIANGLE_HALF_WIDTH}z"></path>
      </a>`;
};

const renderPlot = (steps: Step[], changes: ConfigChange[], span: DaySpan, name: string, { layout, width, labels, classes }: ChartLayout): Rendered => {
  const top = max(steps.flatMap(({ days, typical }) => [...days.map(({ cost }) => cost), typical?.high ?? 0])) || 1;
  const { y, slot, center, grid, baseline } = timePlot({ width, height: HEIGHT, margin: MARGIN, top, count: span.count, labelOf: (index) => formatDay(addDays(span.first, index)), labels, tickName: 'typical' });
  const placed = placeSteps(steps, span.first, center, slot);
  const stepLabels = fittingLabels(placed, width);
  return html`<svg viewBox="0 0 ${width} ${HEIGHT}" role="group" aria-label="${name}" class="mt-1 h-auto w-full ${classes}" data-chart-layout="${layout}">
    ${grid}
    ${placed.map((step, index) => renderStep(step, stepLabels[index]!, y, LABEL_LINE[layout]))}
    ${baseline}
    ${placed.flatMap(({ dots }) => dots).map(
      ({ day, cost, workloads, x }) => html`<g data-median data-day="${day}" data-value="${rounded(cost)}" class="fill-series-1" transform="translate(${x} ${y(cost)})">
        <title>${formatDay(day)} - median ${formatTotal(cost)} of ${workloads} workload${workloads === 1 ? '' : 's'}</title>
        <circle r="10" fill="transparent"></circle>
        <circle r="3"></circle>
      </g>`,
    )}
    ${trianglesFor(changes, (day) => center(daysFrom(span.first, day))).map(renderTriangle)}
  </svg>`;
};

const changesShown = (runs: ConfigRun[], { worker, repository, basis }: Panel, span: DaySpan, timeZone: string): ConfigChange[] => {
  const listPrice = basis === 'list-price';
  const history = runs.filter((run) => run.worker === worker && run.repository === repository && run.listPrice === listPrice);
  return configChangesOf(history, timeZone).filter(({ day }) => {
    const index = daysFrom(span.first, day);
    return index >= 0 && index < span.count;
  });
};

const renderPanel = (panel: Panel, runs: ConfigRun[], span: DaySpan, timeZone: string, layouts: ChartLayout[]): Rendered => {
  const { worker, repository, basis, title, points } = panel;
  const name = `${worker} · ${repository ?? 'no repository'}`;
  const steps = stepsOf(points, timeZone);
  const changes = changesShown(runs, panel, span, timeZone);
  return html`<figure class="m-0 min-w-0" data-typical-panel data-worker="${worker}" data-repository="${repository ?? ''}" data-cost-basis="${basis}">
    <figcaption>
      <h3 class="m-0 break-words text-[0.8rem] font-semibold text-fg">${name}</h3>
      <p class="m-0 text-[0.8rem] tabular-nums text-muted">${title}, ${points.length} workload${points.length === 1 ? '' : 's'}</p>
    </figcaption>
    ${layouts.map((chartLayout) => renderPlot(steps, changes, span, `${title} per day for ${name}`, chartLayout))}
  </figure>`;
};

const renderPanels = (panels: Panel[], runs: ConfigRun[], covered: CoveredDays, today: string, timeZone: string): Rendered => {
  const span = daySpan(panels.flatMap((panel) => panel.points.map(({ startTime }) => dayOf(Date.parse(startTime), timeZone))), covered, today);
  const lone = panels.length === 1;
  return html`<p class="m-0 mt-1 text-[0.8rem] text-muted">Each dot is the median cost of one day's workloads. A new harness, provider, model or reasoning effort starts a step, with a bar at its median and shading over its middle half. A triangle on the axis marks other config changes and links to the latest one's cohort. Each panel has its own dollar scale.</p>
    <div class="mt-3 grid grid-cols-1 gap-6 ${lone ? '' : 'md:grid-cols-2'}">${panels.map((panel) => renderPanel(panel, runs, span, timeZone, lone ? FULL_CARD_LAYOUTS : PAIRED_LAYOUTS))}</div>`;
};

export const renderTypicalCostChart = (points: InsightPoint[], runs: ConfigRun[], covered: CoveredDays, today: string, timeZone: string): Rendered => {
  const panels = panelsOf(points);
  return html`<section class="${CARD} p-4" data-typical-cost aria-label="Typical cost per workload">
    <h2 class="m-0 text-sm font-semibold text-fg">Typical cost per workload</h2>
    ${panels.length === 0
      ? html`<p class="m-0 mt-1 text-[0.8rem] text-muted" data-typical-empty>No worker and repository pair has ${WORKLOADS_FOR_A_PANEL} workloads with a cost here.</p>`
      : renderPanels(panels, runs, covered, today, timeZone)}
  </section>`;
};
