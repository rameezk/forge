import { html } from 'hono/html';
import type { BoxSample, FiguredRun, RunRecord } from '@forge/shared';
import { averageCpusBusy, formatCpusBusy, formatMemory, formatStepDuration, gib } from '../format.ts';
import type { BoxSpan } from './box-charts.ts';
import { CARD, CLICKABLE_ROW, LINK, STRETCHED_LINK, type Rendered } from './shared.ts';
import { renderWorkloadCell, type RunNames } from './workload-cell.ts';

const LISTED = 10;

interface Ranked {
  run: RunRecord;
  score: number;
  value: string;
  detail: Rendered;
}

interface Ranking {
  list: 'memory' | 'cpu';
  title: string;
  measure: string;
  ceiling: number;
  entries: Ranked[];
}

const renderEntry = ({ run, score, value, detail }: Ranked, ceiling: number, { pullRequestWorkloads, dispatches, diagnoses, titles }: RunNames): Rendered =>
  html`<li class="${CLICKABLE_ROW} -mx-2 rounded-md px-2 py-2" data-entry="${run.id}">
    <div class="flex items-baseline justify-between gap-3">
      <a href="/runs/${encodeURIComponent(run.id)}" class="${LINK} ${STRETCHED_LINK} min-w-0 wrap-anywhere" data-row-link>${titles.get(run.id)?.title ?? run.worker}</a>
      <span class="whitespace-nowrap font-semibold tabular-nums">${value}</span>
    </div>
    <div aria-hidden="true" class="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
      <div data-share class="h-full bg-series-1" style="width: ${Math.min(100, (score / ceiling) * 100)}%"></div>
    </div>
    <div class="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-[0.8rem] text-muted tabular-nums">
      <div class="min-w-0 wrap-anywhere [&_.block]:mr-2 [&_.block]:inline [&_.block]:text-[0.8rem]">${renderWorkloadCell(run.ticket, pullRequestWorkloads.get(run.id), dispatches.get(run.id), diagnoses.has(run.id))}</div>
      <div>${detail}</div>
    </div>
  </li>`;

const renderRanking = ({ list, title, measure, ceiling, entries }: Ranking, names: RunNames, covers: string): Rendered =>
  html`<section class="${CARD} min-w-0 p-3 sm:p-4" data-heaviest="${list}">
    <h2 class="m-0 text-xs font-semibold uppercase tracking-[0.05em] text-muted">${title}</h2>
    <p class="m-0 mt-1 text-[0.8rem] text-muted">${measure}</p>
    ${entries.length === 0
      ? html`<p class="m-0 pt-2 text-[0.8rem] text-muted">No workload with figures ran in the last ${covers}.</p>`
      : html`<ol class="m-0 mt-1 list-none p-0">${entries.toSorted((a, b) => b.score - a.score).slice(0, LISTED).map((entry) => renderEntry(entry, ceiling, names))}</ol>`}
  </section>`;

const killedOf = (killed: number): Rendered => (killed === 0 ? '' : html`<span class="font-semibold text-error">${killed} ${killed === 1 ? 'command' : 'commands'} killed</span>`);

const memoryEntry = ({ run, figures: { peakMemoryBytes, killedCommands } }: FiguredRun): Ranked => ({
  run,
  score: peakMemoryBytes,
  value: formatMemory(peakMemoryBytes),
  detail: killedOf(killedCommands),
});

const cpuEntries = ({ run, figures }: FiguredRun): Ranked[] => {
  const cpus = averageCpusBusy(run, figures);
  return cpus === null ? [] : [{ run, score: cpus, value: `${formatCpusBusy(cpus)} CPUs`, detail: html`${formatStepDuration(figures.cpuTimeUsec / 1000)} CPU time` }];
};

const largest = (entries: Ranked[]): number => Math.max(0, ...entries.map(({ score }) => score)) || 1;

const memoryRanking = (entries: Ranked[], { workloadMemory: { limitBytes }, memory }: BoxSample): Ranking => {
  const base = { list: 'memory' as const, title: 'Most memory', entries };
  if (limitBytes !== null) return { ...base, ceiling: limitBytes, measure: `Peak, of the ${gib(limitBytes)} GiB shared limit` };
  if (memory !== null) return { ...base, ceiling: memory.totalBytes, measure: `Peak, of the box's ${gib(memory.totalBytes)} GiB` };
  return { ...base, ceiling: largest(entries), measure: 'Peak, against the highest' };
};

const cpuRanking = (entries: Ranked[], { cpus }: BoxSample): Ranking => ({
  list: 'cpu',
  title: 'Most CPU',
  entries,
  ...(cpus === null ? { ceiling: largest(entries), measure: 'Average CPUs busy, against the highest' } : { ceiling: cpus, measure: `Average CPUs busy, of ${cpus}` }),
});

export const renderHeaviest = (figuredRuns: FiguredRun[], latest: BoxSample, names: RunNames, { covers }: BoxSpan): Rendered =>
  html`<div class="mt-3 grid grid-cols-1 items-start gap-3 md:grid-cols-2">
    ${renderRanking(memoryRanking(figuredRuns.map(memoryEntry), latest), names, covers)}
    ${renderRanking(cpuRanking(figuredRuns.flatMap(cpuEntries), latest), names, covers)}
  </div>`;
