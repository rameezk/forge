import { html } from 'hono/html';
import { scaleLinear } from 'd3-scale';
import type { BoxSample } from '@forge/shared';
import { formatMinute, partsIn } from '../format.ts';
import { CARD, type Rendered } from './shared.ts';

export const BOX_CHARTS_MS = 24 * 60 * 60 * 1000;

const BUCKET_MS = 5 * 60 * 1000;
const TICK_STEP_MS = 15 * 60 * 1000;
const HOURS_BETWEEN_TICKS = 3;
const HOURS_BETWEEN_PHONE_TICKS = 6;

interface Axis {
  from: number;
  now: number;
  timeZone: string;
}

interface Point {
  bucket: number;
  value: number;
}

const across = (at: number, { from }: Axis): string => Math.min(100, Math.max(0, ((at - from) / BOX_CHARTS_MS) * 100)).toFixed(2);

const down = (value: number, ceiling: number): string => (100 - Math.min(1, value / ceiling) * 100).toFixed(2);

const worstPerBucket = (samples: BoxSample[], valueOf: (sample: BoxSample) => number | null): Point[] => {
  const worst = new Map<number, number>();
  for (const sample of samples) {
    const value = valueOf(sample);
    if (value === null) continue;
    const bucket = Math.floor(Date.parse(sample.sampledAt) / BUCKET_MS);
    worst.set(bucket, Math.max(value, worst.get(bucket) ?? 0));
  }
  return [...worst].map(([bucket, value]) => ({ bucket, value }));
};

const runsOf = <Marked extends { bucket: number }>(points: Marked[]): Marked[][] => {
  const runs: Marked[][] = [];
  for (const point of points) {
    const run = runs.at(-1);
    if (run !== undefined && point.bucket === run.at(-1)!.bucket + 1) run.push(point);
    else runs.push([point]);
  }
  return runs;
};

const stepsOf = (points: Point[], axis: Axis, ceiling: number): string =>
  points
    .map(({ bucket, value }, index) => {
      const y = down(value, ceiling);
      const start = index === 0 ? `M${across(bucket * BUCKET_MS, axis)} ${y}` : `V${y}`;
      return `${start}H${across((bucket + 1) * BUCKET_MS, axis)}`;
    })
    .join('');

const stepPath = (points: Point[], axis: Axis, ceiling: number): string =>
  runsOf(points).map((run) => stepsOf(run, axis, ceiling)).join('');

interface Stack {
  bucket: number;
  total: number;
  workloads: number;
}

const highestStackPerBucket = (samples: BoxSample[]): Stack[] => {
  const highest = new Map<number, Stack>();
  for (const { sampledAt, workloadMemory, nixMemoryBytes } of samples) {
    if (nixMemoryBytes === null) continue;
    const bucket = Math.floor(Date.parse(sampledAt) / BUCKET_MS);
    const total = workloadMemory.usedBytes;
    if (total >= (highest.get(bucket)?.total ?? 0)) highest.set(bucket, { bucket, total, workloads: Math.max(0, total - nixMemoryBytes) });
  }
  return [...highest.values()];
};

const closedArea = (top: Point[], base: Point[], axis: Axis, ceiling: number): string => {
  const back = base
    .toReversed()
    .map(({ bucket, value }) => `V${down(value, ceiling)}H${across(bucket * BUCKET_MS, axis)}`)
    .join('');
  return `${stepsOf(top, axis, ceiling)}${back}Z`;
};

const areaPath = (top: Point[], base: Point[], axis: Axis, ceiling: number): string => {
  const bases = runsOf(base);
  return runsOf(top).map((run, index) => closedArea(run, bases[index]!, axis, ceiling)).join('');
};

const hourTicks = ({ from, now, timeZone }: Axis): { at: number; hour: number }[] => {
  const ticks = [];
  for (let at = Math.ceil(from / TICK_STEP_MS) * TICK_STEP_MS; at <= now; at += TICK_STEP_MS) {
    const { hour, minute } = partsIn(at, timeZone);
    if (minute === '00' && Number(hour) % HOURS_BETWEEN_TICKS === 0) ticks.push({ at, hour: Number(hour) });
  }
  return ticks;
};

const renderHours = (axis: Axis): Rendered =>
  html`<div aria-hidden="true" class="relative col-start-2 h-5 text-[0.7rem] text-muted tabular-nums">
    ${hourTicks(axis).map(
      ({ at, hour }) => html`<span class="absolute top-1 -translate-x-1/2 ${hour % HOURS_BETWEEN_PHONE_TICKS === 0 ? '' : 'hidden sm:inline'}" style="left: ${across(at, axis)}%" data-hour>${String(hour).padStart(2, '0')}:00</span>`,
    )}
  </div>`;

interface Figure {
  chart: 'cpu' | 'memory';
  title: string;
  legend?: Rendered;
  summary: string;
  ceiling: number;
  axis: Axis;
  marks: Rendered;
}

const renderFigure = ({ chart, title, legend = '', summary, ceiling, axis, marks }: Figure): Rendered => {
  const levels = scaleLinear().domain([0, ceiling]).ticks(4);
  return html`<figure class="${CARD} m-0 mt-3 p-3 sm:p-4" data-box-chart="${chart}">
    <figcaption class="mb-3">
      <span class="text-xs font-semibold uppercase tracking-[0.05em] text-muted">${title}</span>
      ${legend}
    </figcaption>
    <div class="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 pr-4">
      <div aria-hidden="true" class="relative text-right text-[0.7rem] text-muted tabular-nums">
        ${levels.map((level) => html`<span class="absolute right-0 -translate-y-1/2" style="top: ${down(level, ceiling)}%">${level}</span>`)}
      </div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${title} over the last 24 hours: ${summary}" class="block h-32 w-full overflow-visible">
        ${levels.map((level) => html`<line x1="0" x2="100" y1="${down(level, ceiling)}" y2="${down(level, ceiling)}" class="stroke-line" vector-effect="non-scaling-stroke"/>`)}
        ${marks}
      </svg>
      ${renderHours(axis)}
    </div>
  </figure>`;
};

const renderLine = (series: string, path: string, colour: string): Rendered =>
  html`<path data-series="${series}" d="${path}" fill="none" class="${colour}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;

const renderCpuChart = (samples: BoxSample[], latest: BoxSample, axis: Axis): Rendered => {
  const cpus = latest.cpus ?? Math.max(0, ...samples.map((sample) => sample.cpus ?? 0));
  if (cpus === 0) return '';
  const points = worstPerBucket(samples, ({ cpu, cpus: own }) => (cpu === null ? null : cpu * (own ?? cpus)));
  return renderFigure({
    chart: 'cpu',
    title: 'CPUs busy',
    summary: points.length === 0 ? 'no samples' : `peak ${Math.max(...points.map(({ value }) => value)).toFixed(1)} of ${cpus} CPUs`,
    ceiling: cpus,
    axis,
    marks: renderLine('cpu', stepPath(points, axis, cpus), 'text-series-1'),
  });
};

const GIB = 1024 ** 3;

const gib = (bytes: number): string => (bytes / GIB).toFixed(1);

const PARTS = [
  { series: 'workloads', label: 'Workloads', key: 'h-2.5 bg-series-1', fill: 'fill-series-1' },
  { series: 'nix', label: 'Nix builds', key: 'h-2.5 bg-series-2', fill: 'fill-series-2' },
] as const;

interface Reference {
  reference: 'limit' | 'total';
  label: string;
  bytes: number | null | undefined;
  key: string;
  dashes?: string;
}

const renderMemoryLegend = (references: Reference[]): Rendered => {
  const keys = [
    ...PARTS.map(({ label, key }) => ({ label, key })),
    { label: 'Whole box', key: 'border-t-2 border-fg' },
    ...references.map(({ label, bytes, key }) => ({ label: `${label} ${gib(bytes!)} GiB`, key })),
  ];
  return html`<ul class="m-0 mt-1 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[0.8rem] text-muted">
    ${keys.map(({ label, key }) => html`<li class="flex items-center gap-1.5"><span aria-hidden="true" class="inline-block w-3 ${key}"></span>${label}</li>`)}
  </ul>`;
};

const renderMemoryChart = (samples: BoxSample[], latest: BoxSample, axis: Axis): Rendered => {
  const stacks = highestStackPerBucket(samples);
  const box = worstPerBucket(samples, ({ memory }) => memory?.usedBytes ?? null);
  const references: Reference[] = [
    { reference: 'limit' as const, label: 'Shared limit', bytes: latest.workloadMemory.limitBytes, key: 'border-t border-dashed border-muted', dashes: '4 3' },
    { reference: 'total' as const, label: 'Box total', bytes: latest.memory?.totalBytes, key: 'border-t border-muted' },
  ].filter(({ bytes }) => bytes !== null && bytes !== undefined);
  const peaks = [...stacks.map(({ total }) => total), ...box.map(({ value }) => value)];
  const ceiling = (latest.memory?.totalBytes ?? Math.max(GIB, latest.workloadMemory.limitBytes ?? 0, ...peaks)) / GIB;
  const inGib = (points: Point[]): Point[] => points.map(({ bucket, value }) => ({ bucket, value: value / GIB }));
  const floor = inGib(stacks.map(({ bucket }) => ({ bucket, value: 0 })));
  const workloads = inGib(stacks.map(({ bucket, workloads: value }) => ({ bucket, value })));
  const totals = inGib(stacks.map(({ bucket, total: value }) => ({ bucket, value })));
  const areas = { workloads: areaPath(workloads, floor, axis, ceiling), nix: areaPath(totals, workloads, axis, ceiling) };
  const peakOf = (values: number[]): string => (values.length === 0 ? 'no samples' : `${gib(Math.max(...values))} GiB`);
  return renderFigure({
    chart: 'memory',
    title: 'Memory, GiB',
    legend: renderMemoryLegend(references),
    summary: `workloads and Nix builds peak at ${peakOf(stacks.map(({ total }) => total))}, the whole box at ${peakOf(box.map(({ value }) => value))}`,
    ceiling,
    axis,
    marks: html`${PARTS.map(({ series, fill }) => html`<path data-series="${series}" d="${areas[series]}" class="${fill}"/>`)}
      ${references.map(({ reference, bytes, dashes }) => html`<line data-reference="${reference}" x1="0" x2="100" y1="${down(bytes! / GIB, ceiling)}" y2="${down(bytes! / GIB, ceiling)}" class="stroke-muted"${dashes === undefined ? '' : html` stroke-dasharray="${dashes}"`} vector-effect="non-scaling-stroke"/>`)}
      ${renderLine('box', stepPath(inGib(box), axis, ceiling), 'text-fg')}`,
  });
};

export const renderBoxCharts = (samples: BoxSample[], latest: BoxSample, now: number, timeZone: string): Rendered => {
  const axis: Axis = { from: now - BOX_CHARTS_MS, now, timeZone };
  const edge = (at: number): string => formatMinute(new Date(at).toISOString(), timeZone);
  return html`<p class="m-0 mt-5 text-[0.8rem] text-muted">Last 24 hours, ${edge(axis.from)} to ${edge(now)} (${timeZone}). Each point shows the worst value in 5 minutes: the highest CPU and the highest memory. The memory stack is the sample with the highest total, so its parts add up.</p>
    ${renderCpuChart(samples, latest, axis)}
    ${renderMemoryChart(samples, latest, axis)}`;
};
