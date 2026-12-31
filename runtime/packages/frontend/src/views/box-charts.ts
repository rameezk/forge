import { html } from 'hono/html';
import { scaleLinear } from 'd3-scale';
import type { BoxSample } from '@forge/shared';
import { formatMinute, partsIn } from '../format.ts';
import { CARD, type Rendered } from './shared.ts';

export const BOX_CHARTS_MS = 24 * 60 * 60 * 1000;
const BROKEN_AFTER_MS = 150 * 1000;

const SAMPLE_MS = 60 * 1000;

const BUCKET_MS = 5 * 60 * 1000;
const TICK_STEP_MS = 15 * 60 * 1000;
const HOURS_BETWEEN_TICKS = 3;
const HOURS_BETWEEN_PHONE_TICKS = 6;

interface Axis {
  from: number;
  now: number;
  timeZone: string;
}

const across = (at: number, { from }: Axis): string => Math.min(100, Math.max(0, ((at - from) / BOX_CHARTS_MS) * 100)).toFixed(2);

const down = (value: number, ceiling: number): string => (100 - Math.min(1, value / ceiling) * 100).toFixed(2);

interface Step<Value> {
  start: number;
  end: number;
  value: Value;
}

interface Reading<Value> {
  at: number;
  value: Value;
}

export const unbrokenRuns = <Value>(readings: Reading<Value>[]): Reading<Value>[][] => {
  const runs: Reading<Value>[][] = [];
  for (const reading of readings) {
    const run = runs.at(-1);
    if (run !== undefined && reading.at - run.at(-1)!.at <= BROKEN_AFTER_MS) run.push(reading);
    else runs.push([reading]);
  }
  return runs;
};

const stepsIn = <Value>(run: Reading<Value>[], worse: (a: Value, b: Value) => Value): Step<Value>[] => {
  const first = run[0]!.at;
  const after = run.at(-1)!.at + SAMPLE_MS;
  const steps = new Map<number, Step<Value>>();
  for (const { at, value } of run) {
    const bucket = Math.floor(at / BUCKET_MS) * BUCKET_MS;
    const step = steps.get(bucket);
    steps.set(bucket, { start: Math.max(bucket, first), end: Math.min(bucket + BUCKET_MS, after), value: step === undefined ? value : worse(step.value, value) });
  }
  return [...steps.values()];
};

const worstSteps = <Value>(samples: BoxSample[], valueOf: (sample: BoxSample) => Value | null, worse: (a: Value, b: Value) => Value): Step<Value>[][] => {
  const readings = samples.flatMap((sample) => {
    const value = valueOf(sample);
    return value === null ? [] : [{ at: Date.parse(sample.sampledAt), value }];
  });
  return unbrokenRuns(readings).map((run) => stepsIn(run, worse));
};

const stepsPath = (steps: Step<number>[], axis: Axis, ceiling: number): string =>
  steps
    .map(({ start, end, value }, index) => {
      const y = down(value, ceiling);
      return `${index === 0 ? `M${across(start, axis)} ${y}` : `V${y}`}H${across(end, axis)}`;
    })
    .join('');

const linePath = (runs: Step<number>[][], axis: Axis, ceiling: number): string => runs.map((steps) => stepsPath(steps, axis, ceiling)).join('');

const isShort = (steps: Step<number>[]): boolean => steps.at(-1)!.end - steps[0]!.start < BUCKET_MS;

const dotsPath = (runs: Step<number>[][], axis: Axis, ceiling: number): string =>
  runs
    .filter(isShort)
    .map((steps) => {
      const highest = steps.reduce((high, step) => (step.value > high.value ? step : high));
      return `M${across(highest.start, axis)} ${down(highest.value, ceiling)}h0`;
    })
    .join('');

interface Stack {
  total: number;
  workloads: number;
}

const stackOf = ({ workloadMemory: { usedBytes }, nixMemoryBytes }: BoxSample): Stack | null =>
  nixMemoryBytes === null ? null : { total: usedBytes, workloads: Math.max(0, usedBytes - nixMemoryBytes) };

const higherStack = (a: Stack, b: Stack): Stack => (b.total >= a.total ? b : a);

const areaPath = (runs: Step<Stack>[][], top: (stack: Stack) => number, base: (stack: Stack) => number, axis: Axis, ceiling: number): string =>
  runs
    .map((steps) => {
      const along = stepsPath(steps.map((step) => ({ ...step, value: top(step.value) })), axis, ceiling);
      const back = steps
        .toReversed()
        .map(({ start, value }) => `V${down(base(value), ceiling)}H${across(start, axis)}`)
        .join('');
      return `${along}${back}Z`;
    })
    .join('');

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

const renderLine = (series: string, runs: Step<number>[][], axis: Axis, ceiling: number, colour: string): Rendered =>
  html`<path data-series="${series}" d="${linePath(runs, axis, ceiling)}" fill="none" class="${colour}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <path data-short="${series}" d="${dotsPath(runs, axis, ceiling)}" class="${colour}" stroke="currentColor" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;

const renderCpuChart = (samples: BoxSample[], latest: BoxSample, axis: Axis): Rendered => {
  const cpus = latest.cpus ?? Math.max(0, ...samples.map((sample) => sample.cpus ?? 0));
  if (cpus === 0) return '';
  const runs = worstSteps(samples, ({ cpu, cpus: own }) => (cpu === null ? null : cpu * (own ?? cpus)), Math.max);
  const values = runs.flat().map(({ value }) => value);
  return renderFigure({
    chart: 'cpu',
    title: 'CPUs busy',
    summary: values.length === 0 ? 'no samples' : `peak ${Math.max(...values).toFixed(1)} of ${cpus} CPUs`,
    ceiling: cpus,
    axis,
    marks: renderLine('cpu', runs, axis, cpus, 'text-series-1'),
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
  bytes: number;
  key: string;
  dashes?: string;
}

const renderMemoryLegend = (references: Reference[]): Rendered => {
  const keys = [
    ...PARTS.map(({ label, key }) => ({ label, key })),
    { label: 'Whole box', key: 'border-t-2 border-fg' },
    ...references.map(({ label, bytes, key }) => ({ label: `${label} ${gib(bytes)} GiB`, key })),
  ];
  return html`<ul class="m-0 mt-1 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[0.8rem] text-muted">
    ${keys.map(({ label, key }) => html`<li class="flex items-center gap-1.5"><span aria-hidden="true" class="inline-block w-3 ${key}"></span>${label}</li>`)}
  </ul>`;
};

const renderMemoryChart = (samples: BoxSample[], latest: BoxSample, axis: Axis): Rendered => {
  const stacks = worstSteps(samples, stackOf, higherStack);
  const box = worstSteps(samples, ({ memory }) => memory?.usedBytes ?? null, Math.max);
  const references = [
    { reference: 'limit' as const, label: 'Shared limit', bytes: latest.workloadMemory.limitBytes, key: 'border-t border-dashed border-muted', dashes: '4 3' },
    { reference: 'total' as const, label: 'Box total', bytes: latest.memory?.totalBytes, key: 'border-t border-muted' },
  ].flatMap(({ bytes, ...rest }): Reference[] => (bytes === null || bytes === undefined ? [] : [{ ...rest, bytes }]));
  const totals = stacks.flat().map(({ value }) => value.total);
  const used = box.flat().map(({ value }) => value);
  const ceiling = latest.memory?.totalBytes ?? Math.max(GIB, latest.workloadMemory.limitBytes ?? 0, ...totals, ...used);
  const areas = {
    workloads: areaPath(stacks, ({ workloads }) => workloads, () => 0, axis, ceiling),
    nix: areaPath(stacks, ({ total }) => total, ({ workloads }) => workloads, axis, ceiling),
  };
  const peakOf = (values: number[]): string => (values.length === 0 ? 'no samples' : `${gib(Math.max(...values))} GiB`);
  return renderFigure({
    chart: 'memory',
    title: 'Memory, GiB',
    legend: renderMemoryLegend(references),
    summary: `workloads and Nix builds peak at ${peakOf(totals)}, the whole box at ${peakOf(used)}`,
    ceiling: ceiling / GIB,
    axis,
    marks: html`${PARTS.map(({ series, fill }) => html`<path data-series="${series}" d="${areas[series]}" class="${fill}"/>`)}
      ${references.map(({ reference, bytes, dashes }) => html`<line data-reference="${reference}" x1="0" x2="100" y1="${down(bytes, ceiling)}" y2="${down(bytes, ceiling)}" class="stroke-muted"${dashes === undefined ? '' : html` stroke-dasharray="${dashes}"`} vector-effect="non-scaling-stroke"/>`)}
      ${renderLine('box', box, axis, ceiling, 'text-fg')}`,
  });
};

export const renderBoxCharts = (samples: BoxSample[], latest: BoxSample, now: number, timeZone: string): Rendered => {
  const axis: Axis = { from: now - BOX_CHARTS_MS, now, timeZone };
  const edge = (at: number): string => formatMinute(new Date(at).toISOString(), timeZone);
  return html`<p class="m-0 mt-5 text-[0.8rem] text-muted">Last 24 hours, ${edge(axis.from)} to ${edge(now)} (${timeZone}). Each point shows the worst value in 5 minutes: the highest CPU and the highest memory. The memory stack is the sample with the highest total, so its parts add up.</p>
    ${renderCpuChart(samples, latest, axis)}
    ${renderMemoryChart(samples, latest, axis)}`;
};
