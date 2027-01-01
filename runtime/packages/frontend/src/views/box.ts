import { html } from 'hono/html';
import { diskLevelOf, FREE_EARLY_BELOW, HOLD_BELOW, type BoxSample, type DiskLevel, type FiguredRun } from '@forge/shared';
import { formatMinute, gib, percentFree } from '../format.ts';
import { renderHeaviest } from './box-heaviest.ts';
import type { RunNames } from './workload-cell.ts';
import { BOX_SPANS, axisOf, renderBoxCharts, unbrokenRuns, type BoxSpan } from './box-charts.ts';
import { renderBoxWorkloads, type BoxWorkload } from './box-workloads.ts';
import { CALLOUT, CARD, EMPTY, renderPresetChips, type Rendered } from './shared.ts';

const BOX_HISTORY_MS = 60 * 60 * 1000;

const OLD_AFTER_MS = 5 * 60 * 1000;
const WIDTH = 100;
const HEIGHT = 32;
const INSET = 2;

export interface BoxView {
  latest: BoxSample | null;
  samples: BoxSample[];
  now: number;
  span: BoxSpan;
  workloads: BoxWorkload[];
  figuredRuns: FiguredRun[];
  names: RunNames;
}

export const isOldSample = (latest: BoxSample | null, now: number): boolean => latest !== null && now - Date.parse(latest.sampledAt) > OLD_AFTER_MS;

const DISK_LEVELS: Record<DiskLevel, { tone: string; warning: string | null }> = {
  ok: { tone: 'text-fg', warning: null },
  low: { tone: 'text-warning', warning: `Low: below ${FREE_EARLY_BELOW * 100}% free` },
  'very-low': { tone: 'text-error', warning: `Very low: below ${HOLD_BELOW * 100}% free` },
};

interface Point {
  at: number;
  value: number;
}

const percent = (share: number): number => Math.round(share * 100);

const pointsOf = (samples: BoxSample[], valueOf: (sample: BoxSample) => number | null | undefined): Point[] =>
  samples.flatMap((sample) => {
    const value = valueOf(sample);
    return value === null || value === undefined ? [] : [{ at: Date.parse(sample.sampledAt), value }];
  });

const pathOf = (points: Point[], from: number, ceiling: number): string =>
  unbrokenRuns(points)
    .map((run) => {
      const line = run
        .map(({ at, value }, index) => {
          const x = (((at - from) / BOX_HISTORY_MS) * WIDTH).toFixed(2);
          const y = (HEIGHT - INSET - Math.min(1, value / ceiling) * (HEIGHT - 2 * INSET)).toFixed(2);
          return `${index === 0 ? 'M' : 'L'}${x} ${y}`;
        })
        .join('');
      return run.length === 1 ? `${line}h0` : line;
    })
    .join('');

interface Trend {
  name: string;
  points: Point[];
  now: number;
  ceiling: number;
  format: (value: number) => string;
  unit?: string;
}

const renderTrend = ({ name, points, now, ceiling, format, unit = '' }: Trend): Rendered => {
  if (points.length === 0) return html`<p class="m-0 pt-2 text-[0.8rem] text-muted">No samples in the last hour</p>`;
  const values = points.map(({ value }) => value);
  const [low, high] = [format(Math.min(...values)), format(Math.max(...values))];
  const summary = `${low === high ? low : `${low} to ${high}`}${unit}`;
  return html`<div class="pt-2">
    <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" role="img" aria-label="${name} over the last hour: ${summary}" class="block h-8 w-full overflow-visible border-b border-line text-series-1">
      <path d="${pathOf(points, now - BOX_HISTORY_MS, ceiling)}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>
    <p class="m-0 mt-1 text-[0.8rem] text-muted tabular-nums">Last hour: ${summary}</p>
  </div>`;
};

interface Tile {
  reading: string;
  label: string;
  value: string;
  old: boolean;
  detail?: Rendered;
  trend: Rendered;
  tone?: string;
}

const renderReading = ({ reading, label, value, old, detail = '', trend, tone = 'text-fg' }: Tile): Rendered =>
  html`<section class="${CARD} row-span-3 grid min-w-0 grid-rows-subgrid content-start gap-y-0 p-3 sm:p-4" data-reading="${reading}">
    <div class="flex flex-wrap content-start items-center justify-between gap-1">
      <h2 class="m-0 text-xs font-semibold uppercase tracking-[0.05em] text-muted">${label}</h2>
      ${old ? html`<span class="rounded-full bg-warning-soft px-2 text-[0.7rem] font-semibold text-warning">Old</span>` : ''}
    </div>
    <div>
      <p class="m-0 mt-1 text-lg font-bold tabular-nums sm:text-xl ${tone}" data-value>${value}</p>
      ${detail}
    </div>
    ${trend}
  </section>`;

const renderMeter = (used: number, limit: number, label: string): Rendered =>
  html`<div role="meter" aria-label="Workload memory" aria-valuemin="0" aria-valuenow="${gib(used)}" aria-valuemax="${gib(limit)}" aria-valuetext="${label}" class="mt-2 h-2 overflow-hidden rounded-full bg-line">
    <div class="h-full bg-series-1" style="width: ${Math.min(100, (used / limit) * 100)}%"></div>
  </div>`;

interface Readings {
  latest: BoxSample;
  recent: BoxSample[];
  now: number;
  old: boolean;
}

const renderCpu = ({ latest, recent, now, old }: Readings): Rendered =>
  renderReading({
    reading: 'cpu',
    label: 'CPU',
    value: latest.cpu === null ? 'No figure' : `${percent(latest.cpu)}%`,
    old,
    trend: renderTrend({ name: 'CPU', points: pointsOf(recent, ({ cpu }) => cpu), now, ceiling: 1, format: (value) => `${percent(value)}%` }),
  });

const renderMemory = ({ latest, recent, now, old }: Readings): Rendered => {
  const { workloadMemory: { usedBytes, limitBytes }, memory } = latest;
  const label = limitBytes === null ? `${gib(usedBytes)} GiB, no shared limit` : `${gib(usedBytes)} of ${gib(limitBytes)} GiB`;
  const points = pointsOf(recent, ({ workloadMemory }) => workloadMemory.usedBytes);
  return renderReading({
    reading: 'memory',
    label: 'Workload memory',
    value: label,
    old,
    detail: html`${limitBytes === null ? '' : renderMeter(usedBytes, limitBytes, label)}
      ${memory === null ? '' : html`<p class="m-0 mt-2 text-[0.8rem] text-muted tabular-nums">Whole box: ${gib(memory.usedBytes)} of ${gib(memory.totalBytes)} GiB</p>`}`,
    trend: renderTrend({ name: 'Workload memory', points, now, ceiling: limitBytes ?? memory?.totalBytes ?? Math.max(1, ...points.map(({ value }) => value)), format: gib, unit: ' GiB' }),
  });
};

const renderDisk = (reading: 'space' | 'inodes', label: string, { latest, recent, now, old }: Readings): Rendered => {
  const share = latest.disk?.[reading];
  const { tone, warning } = DISK_LEVELS[share === undefined ? 'ok' : diskLevelOf(share)];
  return renderReading({
    reading,
    label,
    value: share === undefined ? 'No figure' : `${percentFree(share)}% free`,
    old,
    detail: warning === null ? '' : html`<p class="m-0 text-[0.8rem] font-semibold ${tone}">${warning}</p>`,
    trend: renderTrend({ name: `${label} free`, points: pointsOf(recent, ({ disk }) => disk?.[reading]), now, ceiling: 1, format: (value) => `${percentFree(value)}%`, unit: ' free' }),
    tone,
  });
};

export const renderBoxReadings = ({ latest, samples, now, span, workloads, figuredRuns, names }: BoxView, timeZone: string, hrefOfSpan: (span: BoxSpan['key']) => string): Rendered => {
  if (latest === null) return html`<p class="${EMPTY}" data-empty>The box has not been sampled yet.</p>`;
  const recent = samples.filter(({ sampledAt }) => Date.parse(sampledAt) >= now - BOX_HISTORY_MS);
  const readings: Readings = { latest, recent, now, old: isOldSample(latest, now) };
  const axis = axisOf(now, timeZone, span);
  return html`${readings.old ? html`<p class="${CALLOUT} mb-3 bg-warning-soft text-warning">These readings are old: the box was last sampled at ${formatMinute(latest.sampledAt, timeZone)}.</p>` : ''}
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      ${renderCpu(readings)}
      ${renderMemory(readings)}
      ${renderDisk('space', 'Disk space', readings)}
      ${renderDisk('inodes', 'Inodes', readings)}
    </div>
    <div class="mt-5">${renderPresetChips('Range', BOX_SPANS, span.key, hrefOfSpan)}</div>
    ${renderBoxCharts(samples, latest, axis)}
    ${renderBoxWorkloads(workloads, axis)}
    ${renderHeaviest(figuredRuns, latest, names, span)}`;
};
