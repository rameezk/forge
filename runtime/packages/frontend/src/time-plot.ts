import { html } from 'hono/html';
import { scaleLinear } from 'd3-scale';
import { labelledIndices } from './days.ts';

export const COST_BASES = [
  { basis: 'billed', label: 'Billed', title: 'Billed cost', listPrice: false },
  { basis: 'list-price', label: 'List-price equivalent', title: 'List-price equivalent', listPrice: true },
] as const;

export type CostBasis = (typeof COST_BASES)[number]['basis'];

const NARROW_WIDTH = 288;

export interface ChartLayout {
  version: 'wide' | 'narrow';
  width: number;
  labels: number;
  classes: string;
}

export const chartLayouts = (wide: { width: number; labels: number }, narrow: { labels: number }): ChartLayout[] => [
  { ...wide, version: 'wide', classes: 'hidden max-w-[45rem] sm:block' },
  { ...narrow, version: 'narrow', width: NARROW_WIDTH, classes: 'mx-auto block max-w-72 sm:hidden' },
];

interface TimePlot {
  width: number;
  height: number;
  margin: { top: number; right: number; bottom: number; left: number };
  top: number;
  count: number;
  labelOf: (index: number) => string;
  labels: number;
  tickName: string;
}

export const timePlot = ({ width, height, margin, top, count, labelOf, labels, tickName }: TimePlot) => {
  const y = scaleLinear()
    .domain([0, top])
    .nice(4)
    .range([height - margin.bottom, margin.top]);
  const format = y.tickFormat(4);
  const slot = (width - margin.left - margin.right) / count;
  const center = (index: number): number => margin.left + slot * (index + 0.5);
  const bottom = height - margin.bottom;
  const labelY = bottom + 16;
  const grid = html`${y.ticks(4).map(
    (tick) => html`<g data-tick="${tickName}" data-value="${tick}">
        <line x1="${margin.left}" x2="${width - margin.right}" y1="${y(tick)}" y2="${y(tick)}" class="stroke-line" stroke-width="1"></line>
        <text x="${margin.left - 6}" y="${y(tick)}" text-anchor="end" dominant-baseline="middle" font-size="11" class="fill-muted">$${format(tick)}</text>
      </g>`,
  )}
    ${labelledIndices(count, labels).map(
      (index) => html`<text x="${center(index)}" y="${labelY}" text-anchor="middle" font-size="11" class="fill-muted" data-day-label>${labelOf(index)}</text>`,
    )}`;
  const baseline = html`<line x1="${margin.left}" x2="${width - margin.right}" y1="${bottom}" y2="${bottom}" class="stroke-muted" stroke-width="1"></line>`;
  return { y, slot, center, labelY, grid, baseline };
};
