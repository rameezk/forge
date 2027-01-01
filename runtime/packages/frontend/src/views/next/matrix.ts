import { isGithubRepository } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { areBranchRulesFailing } from '../../attention.ts';
import { STAGES, type Board, type BoardLane, type Stage } from '../../board.ts';
import { formatDate, formatMinute, formatStarted } from '../../format.ts';
import { STAGE_MARKS, stageIcon, type Tone } from './stages.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export interface MatrixClock {
  timeZone: string;
  now: Date;
}

const COUNT_TONES: Record<Tone, string> = {
  person: 'text-person',
  forge: 'text-fg',
  neutral: 'text-fg',
  landed: 'text-fg',
  problem: 'inline-flex min-w-6 justify-center rounded-full bg-problem-soft px-[7px] py-px text-problem',
};

const CELL = 'border-b border-line px-2 py-2 text-right tabular-nums group-hover:bg-raised last:pr-4';
const TOTAL_CELL = 'bg-raised px-2 py-2.5 text-right font-bold tabular-nums last:pr-4';
const REPOSITORY_NAME = 'min-w-0 font-bold break-words text-fg';
const REPOSITORY_LINK = `${REPOSITORY_NAME} rounded-sm no-underline hover:underline`;

const repositoryName = ({ repository, github }: BoardLane): Html =>
  isGithubRepository(github)
    ? html`<a href="https://github.com/${github}" target="_blank" rel="noopener noreferrer" class="${REPOSITORY_LINK}">${repository}</a>`
    : html`<span class="${REPOSITORY_NAME}">${repository}</span>`;

const stopsOf = ({ lastError, branchRules }: BoardLane): { reason: string; detail: string }[] => [
  ...(lastError === null ? [] : [{ reason: 'last poll failed', detail: lastError.message }]),
  ...(areBranchRulesFailing(branchRules) ? [{ reason: 'branch rules failing', detail: branchRules.join('; ') }] : []),
];

const stoppedMark = (lane: BoardLane): Html | '' => {
  const stops = stopsOf(lane);
  return stops.length === 0
    ? ''
    : html`<span data-stopped title="${stops.map(({ detail }) => detail).join('; ')}" class="inline-block max-w-full rounded-md bg-problem-soft px-2 py-0.5 text-xs font-semibold break-words text-problem">Stopped: ${stops.map(({ reason }) => reason).join(', ')}</span>`;
};

const polled = (iso: string | null, { timeZone, now }: MatrixClock): Html => {
  if (iso === null) return html`never`;
  const [date, time] = formatMinute(iso, timeZone).split(' ');
  const day = date === formatDate(now.toISOString(), timeZone) ? '' : html`<span class="whitespace-nowrap">${date!.slice(5)}</span> `;
  return html`<time datetime="${iso}" title="Last polled ${formatStarted(iso, timeZone)}">${day}${time}</time>`;
};

const count = (stage: Stage, value: number): Html =>
  value === 0
    ? html`<span aria-hidden="true" class="text-muted">·</span><span class="sr-only">0</span>`
    : html`<span class="text-sm font-bold ${COUNT_TONES[STAGE_MARKS[stage].tone]}">${value}</span>`;

const countCells = (counts: Record<Stage, number>, cell: string): Html[] =>
  STAGES.map((stage) => html`<td data-stage-count="${stage}" class="${cell}">${count(stage, counts[stage])}</td>`);

const countsOf = ({ stages }: BoardLane): Record<Stage, number> =>
  Object.fromEntries(STAGES.map((stage) => [stage, stages[stage].length])) as Record<Stage, number>;

const heading = (stage: Stage): Html =>
  html`<th scope="col" data-stage="${stage}" class="w-[8%] border-b border-line-strong px-2 pt-2.5 pb-2 text-right align-bottom text-xs leading-[17px] font-bold"><span class="block empty:hidden *:inline-block min-[90rem]:mr-[5px] min-[90rem]:inline-block min-[90rem]:align-[-2px]">${stageIcon(stage)}</span>${STAGE_MARKS[stage].label}</th>`;

const row = (lane: BoardLane, clock: MatrixClock): Html =>
  html`<tr data-matrix-row="${lane.repository}" class="group">
    <th scope="row" class="border-b border-line py-2 pr-2 pl-4 text-left font-normal group-hover:bg-raised"><span class="flex flex-wrap items-center gap-x-2 gap-y-1">${repositoryName(lane)}${stoppedMark(lane)}</span></th>
    ${countCells(countsOf(lane), CELL)}
    <td data-polled class="${CELL} text-xs text-muted">${polled(lane.polledAt, clock)}</td>
  </tr>`;

const table = ({ lanes, totals }: Board, clock: MatrixClock): Html =>
  html`<table class="hidden w-full table-fixed border-separate border-spacing-0 lg:table">
    <thead>
      <tr>
        <th scope="col" class="w-1/5 border-b border-line-strong pt-2.5 pr-2 pb-2 pl-4 text-left align-bottom text-xs font-semibold text-muted">Repository</th>
        ${STAGES.map(heading)}
        <th scope="col" class="w-[8%] border-b border-line-strong pt-2.5 pr-4 pb-2 pl-2 text-right align-bottom text-xs font-semibold text-muted">Polled</th>
      </tr>
    </thead>
    <tbody>${lanes.map((lane) => row(lane, clock))}</tbody>
    <tfoot>
      <tr data-matrix-totals>
        <th scope="row" class="bg-raised py-2.5 pr-2 pl-4 text-left font-bold">All repositories</th>
        ${countCells(totals, TOTAL_CELL)}
        <td class="${TOTAL_CELL} text-xs font-normal text-muted">${lanes.length} ${lanes.length === 1 ? 'repo' : 'repos'}</td>
      </tr>
    </tfoot>
  </table>`;

const ITEM_TONES: Record<Tone, string> = { ...COUNT_TONES, landed: 'text-landed', problem: 'text-problem' };

const item = (lane: BoardLane, clock: MatrixClock): Html => {
  const counts = countsOf(lane);
  return html`<li data-matrix-item="${lane.repository}" class="border-t border-line px-3.5 py-2.5">
    <div class="flex items-baseline gap-2 text-sm">
      <span class="min-w-0">${repositoryName(lane)}</span>
      <span class="ml-auto whitespace-nowrap text-xs text-muted tabular-nums">${lane.polledAt === null ? 'never polled' : html`polled ${polled(lane.polledAt, clock)}`}</span>
    </div>
    <div class="mt-1 empty:hidden">${stoppedMark(lane)}</div>
    <p class="m-0 mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs leading-[19px] text-muted">
      ${STAGES.filter((stage) => counts[stage] > 0).map(
        (stage) => html`<span class="whitespace-nowrap"><strong class="tabular-nums ${ITEM_TONES[STAGE_MARKS[stage].tone]}">${counts[stage]}</strong> ${STAGE_MARKS[stage].label.toLowerCase()}</span> `,
      )}
    </p>
  </li>`;
};

const foldedList = ({ lanes }: Board, clock: MatrixClock): Html => {
  const stopped = lanes.filter((lane) => stopsOf(lane).length > 0).length;
  return html`<details id="matrix-list" data-matrix-list class="group/list lg:hidden">
    <summary class="flex min-h-[46px] cursor-pointer list-none items-center gap-2.5 px-3.5 text-sm font-bold [&::-webkit-details-marker]:hidden">
      <svg viewBox="0 0 9 9" width="9" height="9" aria-hidden="true" class="shrink-0 fill-muted group-open/list:rotate-90"><path d="M2 1l5 3.5L2 8z" /></svg>
      <span>By repository</span>
      <span class="tabular-nums">${lanes.length}</span>
      ${stopped === 0 ? '' : html`<span class="ml-auto rounded-full bg-problem-soft px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-problem">${stopped} stopped</span>`}
    </summary>
    <ul class="m-0 list-none p-0">${lanes.map((lane) => item(lane, clock))}</ul>
  </details>`;
};

export const renderMatrix = (board: Board, clock: MatrixClock): Html | '' =>
  board.lanes.length === 0
    ? ''
    : html`<section data-matrix aria-label="Tickets by repository and stage" class="mt-4 overflow-hidden rounded-[10px] border border-line bg-surface">${table(board, clock)}${foldedList(board, clock)}</section>`;
