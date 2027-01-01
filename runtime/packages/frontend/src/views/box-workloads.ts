import { html } from 'hono/html';
import { scaleLinear } from 'd3-scale';
import type { DispatchRecord, DispatchState, RunFigures, RunPullRequestWorkload, RunRecord, RunStatus } from '@forge/shared';
import { averageCpusBusy, formatCpusBusy, formatMemory, formatMinute, formatStepDuration } from '../format.ts';
import { runOutcomeOf } from '../outcome.ts';
import { across, down, renderFigure, renderLegend, renderTicks, showsBars, type Axis } from './box-charts.ts';
import { CARD, WORKLOAD_TONE, type Rendered } from './shared.ts';
import { workloadKindOf } from './workload-cell.ts';

export interface BoxWorkload {
  runId: string;
  name: string;
  state: DispatchState;
  startTime: string;
  endTime: string | null;
  figures: string[];
}

const STATE_OF_STATUS: Record<RunStatus, DispatchState> = { running: 'running', success: 'done', error: 'failed', interrupted: 'failed', exceeded: 'failed' };

const nameOf = (run: RunRecord, runWorkload: RunPullRequestWorkload | undefined, dispatch: DispatchRecord | undefined, diagnosis: boolean): string => {
  const subject =
    runWorkload !== undefined
      ? `${runWorkload.workload.repository} PR #${runWorkload.workload.number}`
      : run.ticket === null
        ? null
        : `${run.ticket.repository} #${run.ticket.number}`;
  const kind = workloadKindOf(runWorkload, dispatch, diagnosis);
  return [subject, kind === 'dispatch' ? null : kind].filter((part) => part !== null).join(' ') || 'manual';
};

const figureLinesOf = (run: RunRecord, figures: RunFigures | null): string[] => {
  if (figures === null) return [run.endTime === null ? 'Figures not recorded yet' : 'Figures not recorded'];
  const average = averageCpusBusy(run, figures);
  return [
    `Peak memory ${formatMemory(figures.peakMemoryBytes)}`,
    average === null ? 'CPUs busy not recorded' : `CPUs busy ${formatCpusBusy(average)} average`,
    `CPU time ${formatStepDuration(figures.cpuTimeUsec / 1000)}`,
    `Killed commands ${figures.killedCommands}`,
  ];
};

export const boxWorkloadOf = (
  run: RunRecord,
  figures: RunFigures | null,
  runWorkload: RunPullRequestWorkload | undefined,
  dispatch: DispatchRecord | undefined,
  diagnosis: boolean,
): BoxWorkload => ({
  runId: run.id,
  name: nameOf(run, runWorkload, dispatch, diagnosis),
  state: runOutcomeOf(runWorkload?.workload, dispatch)?.state ?? STATE_OF_STATUS[run.status],
  startTime: run.startTime,
  endTime: run.endTime,
  figures: figureLinesOf(run, figures),
});

const WIDEST_SHARE_OF_A_MINIMUM_BAR = { narrow: 12, wide: 1.5 };

const BAR_STYLE: Record<DispatchState, string> = {
  done: `border border-success ${WORKLOAD_TONE.done}`,
  failed: `border-2 border-error ${WORKLOAD_TONE.failed}`,
  running: `border border-dashed border-fg ${WORKLOAD_TONE.running}`,
};

const STATE_KEYS = [
  { label: 'Done', key: 'h-2.5 border border-success bg-success-soft' },
  { label: 'Failed', key: 'h-2.5 border-2 border-error bg-error-soft' },
  { label: 'Running', key: 'h-2.5 border border-dashed border-fg bg-raised' },
];

interface Bar {
  workload: BoxWorkload;
  left: number;
  width: number;
}

const barOf = (workload: BoxWorkload, axis: Axis): Bar => {
  const left = Number(across(Date.parse(workload.startTime), axis));
  const right = Number(across(workload.endTime === null ? axis.now : Date.parse(workload.endTime), axis));
  return { workload, left, width: right - left };
};

const lanesOf = (bars: Bar[], minimum: number): number[] => {
  const freeFrom: number[] = [];
  return bars.map(({ left, width }) => {
    const shown = Math.max(width, minimum);
    const from = Math.min(left, 100 - shown);
    const free = freeFrom.findIndex((until) => until <= from);
    const lane = free === -1 ? freeFrom.length : free;
    freeFrom[lane] = from + shown;
    return lane;
  });
};

const hoverOf = ({ name, state, startTime, endTime, figures }: BoxWorkload, { timeZone }: Axis): string =>
  [`${name} · ${state}`, `${formatMinute(startTime, timeZone)} to ${endTime === null ? 'now' : formatMinute(endTime, timeZone)}`, ...figures].join('\n');

const renderBar = ({ workload, left, width }: Bar, lane: number, narrowLane: number, axis: Axis): Rendered => {
  const { runId, name, state } = workload;
  return html`<a href="/runs/${runId}" data-bar="${runId}" data-state="${state}" aria-label="${name}, ${state}" title="${hoverOf(workload, axis)}" class="@container absolute box-border block h-6 overflow-hidden rounded no-underline top-[calc(var(--narrow-lane)*1.75rem)] sm:top-[calc(var(--lane)*1.75rem)] left-[min(var(--left),calc(100%-var(--bar-min)))] w-[max(var(--width),var(--bar-min))] [--bar-min:1.5rem] sm:[--bar-min:0.5rem] ${BAR_STYLE[state]}" style="--left: ${left.toFixed(2)}%; --width: ${width.toFixed(2)}%; --lane: ${lane}; --narrow-lane: ${narrowLane}"><span class="hidden truncate px-1 text-[0.7rem] leading-[1.35rem] sm:@min-[3.5rem]:block">${name}</span></a>`;
};

const renderRows = (workloads: BoxWorkload[], axis: Axis): Rendered => {
  const bars = workloads.map((workload) => barOf(workload, axis));
  const wide = lanesOf(bars, WIDEST_SHARE_OF_A_MINIMUM_BAR.wide);
  const narrow = lanesOf(bars, WIDEST_SHARE_OF_A_MINIMUM_BAR.narrow);
  return html`<div data-box-rows class="relative h-[calc(var(--narrow-lanes)*1.75rem)] sm:h-[calc(var(--lanes)*1.75rem)]" style="--lanes: ${Math.max(...wide) + 1}; --narrow-lanes: ${Math.max(...narrow) + 1}">
    ${bars.map((bar, index) => renderBar(bar, wide[index]!, narrow[index]!, axis))}
  </div>`;
};

const runningSteps = (workloads: BoxWorkload[], { from, now, span }: Axis): { until: number; count: number }[] => {
  const changes = workloads
    .flatMap(({ startTime, endTime }) => [
      { at: Math.max(from, Date.parse(startTime)), by: 1 },
      { at: endTime === null ? now : Date.parse(endTime), by: -1 },
    ])
    .sort((a, b) => a.at - b.at || a.by - b.by);
  const first = Math.floor(from / span.bucketMs);
  const most = Array.from({ length: Math.ceil(now / span.bucketMs) - first }, () => 0);
  let running = 0;
  changes.forEach(({ at, by }, index) => {
    running += by;
    const until = changes[index + 1]?.at ?? at;
    if (until <= at) return;
    for (let bucket = Math.floor(at / span.bucketMs); bucket * span.bucketMs < until; bucket += 1) most[bucket - first] = Math.max(most[bucket - first]!, running);
  });
  return most.map((count, index) => ({ until: Math.min(now, (first + index + 1) * span.bucketMs), count }));
};

const renderCounts = (workloads: BoxWorkload[], axis: Axis): Rendered => {
  const steps = runningSteps(workloads, axis);
  const peak = Math.max(0, ...steps.map(({ count }) => count));
  const ceiling = Math.max(1, peak);
  const area = steps.map(({ until, count }) => `V${down(count, ceiling)}H${across(until, axis)}`).join('');
  return renderFigure({
    chart: 'workloads',
    title: 'Workloads running',
    summary: `at most ${peak} at once`,
    ceiling,
    axis,
    levels: scaleLinear().domain([0, ceiling]).ticks(Math.min(4, ceiling)),
    marks: html`<path data-series="running" d="M0 100${area}V100Z" class="fill-series-1"/>`,
  });
};

const renderBars = (workloads: BoxWorkload[], axis: Axis): Rendered =>
  html`<figure class="${CARD} m-0 mt-3 p-3 sm:p-4" data-box-workloads>
    <figcaption class="mb-3">
      <span class="text-xs font-semibold uppercase tracking-[0.05em] text-muted">Workloads</span>
      ${renderLegend(STATE_KEYS)}
    </figcaption>
    ${workloads.length === 0
      ? html`<p class="m-0 text-[0.8rem] text-muted">No workloads ran in the last ${axis.span.covers}</p>`
      : html`<div class="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 pr-4">
          <div></div>
          ${renderRows(workloads, axis)}
          ${renderTicks(axis)}
        </div>`}
  </figure>`;

export const renderBoxWorkloads = (workloads: BoxWorkload[], axis: Axis): Rendered =>
  showsBars(axis.span) ? renderBars(workloads, axis) : html`<div data-box-workloads>${renderCounts(workloads, axis)}</div>`;
