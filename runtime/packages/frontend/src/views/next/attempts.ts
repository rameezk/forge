import { cohortHref, cohortLabel, ticketPath, type PullRequestWorkloadRecord, type RunRecord, type TicketAttempt } from '@forge/shared';
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { NextDisplay } from '../../display.ts';
import { formatDate, formatDuration, SHORT_SHA_LENGTH } from '../../format.ts';
import { dispatchFailureText, pullRequestFailureText, statusBesideOutcome } from '../../outcome.ts';
import { attemptCounterTexts, NO_ATTEMPTS_TEXT, OUTCOME_TITLE } from '../../run-wording.ts';
import type { TicketAttempts } from '../../ticket-attempts.ts';
import { CHIP, LINK, OUTCOME_TEXT, renderPullRequestState, renderSpecLine, renderStatusChip } from './common.ts';
import { nextLayout } from './layout.ts';
import { notRecorded, renderCostValue } from './run-cost.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

type WorkloadKind = 'revision' | 'conflict resolution';

const ROW = 'border-t border-line max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-4 max-lg:gap-y-2 max-lg:px-3.5 max-lg:py-3 first:border-t-0';

const LINKED_ROW = `${ROW} relative hover:bg-raised [&_a:not([data-row-link])]:relative [&_a:not([data-row-link])]:z-10`;

const ROW_LINK = `${LINK} after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-fg`;

const CELL = 'min-w-0 break-words align-baseline max-lg:empty:hidden lg:px-1.5 lg:py-2.5 lg:first:pl-3.5 lg:last:pr-3.5 min-[90rem]:px-2.5';

const LABELLED = `${CELL} max-lg:before:block max-lg:before:text-xs max-lg:before:text-muted max-lg:before:content-[attr(data-label)]`;

const FIGURE = `${LABELLED} tabular-nums lg:whitespace-nowrap lg:text-right`;

const HEADINGS: { title: string; classes: string }[] = [
  { title: 'Started', classes: '' },
  { title: 'Cohort', classes: '' },
  { title: 'Base commit', classes: '' },
  { title: 'Outcome', classes: '' },
  { title: 'Cost', classes: 'text-right' },
  { title: 'Duration', classes: 'text-right' },
  { title: 'Counters', classes: '' },
  { title: 'Pull request', classes: '' },
];

const runHref = (run: RunRecord): string => `/next/runs/${encodeURIComponent(run.id)}`;

const renderDate = (iso: string, timeZone: string): Html =>
  html`<time datetime="${iso}" title="${iso}" class="whitespace-nowrap">${formatDate(iso, timeZone)}</time>`;

const renderKind = (kind: string): Html => html`<span class="text-muted">${kind}</span>`;

const nested = html`<span class="text-muted" aria-hidden="true">&crarr; </span>`;

const renderOutcome = ({ state }: { state: PullRequestWorkloadRecord['state'] }, run: RunRecord | null, failure: string | null): Html => {
  const beside = run === null ? null : statusBesideOutcome(run.status);
  return html`<span class="flex flex-wrap items-center gap-1.5 lg:min-w-[14ch]"><span class="${CHIP} ${OUTCOME_TEXT[state]}" data-outcome="${state}" title="${OUTCOME_TITLE[state]}">${state}</span>${run === null || beside === null ? '' : renderStatusChip(run.status, beside)}</span>${failure === null ? '' : html`<p class="m-0 mt-1 text-xs whitespace-pre-line text-muted wrap-anywhere" data-workload-failure>${failure}</p>`}`;
};

const renderCell = (label: string, field: string, classes: string, content: Html | string): Html =>
  html`<td class="${classes}" data-label="${label}" data-field="${field}">${content}</td>`;

const emptyCell = html`<td class="${CELL}"></td>`;

const renderRunCell = (content: Html): Html => html`<td class="${CELL} max-lg:col-span-2" data-field="run">${content}</td>`;

const renderWorkload = (kind: WorkloadKind, workload: PullRequestWorkloadRecord, run: RunRecord | null, timeZone: string): Html => {
  const outcome = renderCell('Outcome', 'outcome', `${LABELLED} max-lg:col-span-2`, renderOutcome(workload, run, pullRequestFailureText(workload)));
  const started = run === null ? renderDate(workload.endedAt ?? workload.startedAt, timeZone) : html`<a href="${runHref(run)}" class="${ROW_LINK}" data-row-link>${renderDate(run.startTime, timeZone)}</a>`;
  const attribute = run === null ? html`data-failed-start="${workload.id}"` : html`${raw(kind === 'revision' ? 'data-revision' : 'data-conflict-resolution')}="${run.id}"`;
  return html`<tr class="${run === null ? ROW : LINKED_ROW}" ${attribute}>${renderRunCell(html`<span class="lg:pl-4">${nested}${started} ${renderKind(kind)}</span>`)}${emptyCell}${emptyCell}${outcome}${run === null
    ? html`<td class="${CELL}" data-field="cost"></td><td class="${CELL}" data-field="duration"></td>`
    : html`${renderCell('Cost', 'cost', FIGURE, html`<span data-cost>${renderCostValue(run)}</span>`)}${renderCell('Duration', 'duration', FIGURE, formatDuration(run.startTime, run.endTime))}`}${emptyCell}${emptyCell}</tr>`;
};

const renderAttempt = ({ run, config, pullRequest, dispatch, revisions, conflictResolutions }: TicketAttempt, timeZone: string): Html => {
  const hash = config?.hash ?? null;
  const commit = config?.baseCommit ?? null;
  const { counters } = run;
  return html`<tr class="${LINKED_ROW}" data-attempt="${run.id}">${renderRunCell(html`<a href="${runHref(run)}" class="${ROW_LINK}" data-row-link>${renderDate(run.startTime, timeZone)}</a> ${renderKind('dispatch')}`)}${renderCell('Cohort', 'cohort', `${LABELLED} max-lg:col-span-2`, html`<a href="${cohortHref(hash)}" class="${LINK}">${cohortLabel(config?.fingerprint ?? null, hash)}</a>`)}${renderCell('Base commit', 'base-commit', `${LABELLED} tabular-nums lg:whitespace-nowrap`, commit === null ? notRecorded : html`<span title="${commit}">${commit.slice(0, SHORT_SHA_LENGTH)}</span>`)}${renderCell('Outcome', 'outcome', LABELLED, renderOutcome(dispatch, run, dispatchFailureText(dispatch)))}${renderCell('Cost', 'cost', FIGURE, html`<span data-cost>${renderCostValue(run)}</span>`)}${renderCell('Duration', 'duration', FIGURE, formatDuration(run.startTime, run.endTime))}${renderCell('Counters', 'counters', `${LABELLED} tabular-nums`, counters === null ? notRecorded : html`<span class="flex flex-wrap gap-x-3 gap-y-0.5">${attemptCounterTexts(counters).map((item) => html`<span data-counter class="whitespace-nowrap">${item}</span>`)}</span>`)}${pullRequest === null
    ? html`<td class="${CELL}" data-field="pull-request"></td>`
    : renderCell('Pull request', 'pull-request', LABELLED, renderPullRequestState(pullRequest))}</tr>${revisions.map(({ revision, run: workloadRun }) => renderWorkload('revision', revision, workloadRun, timeZone))}${conflictResolutions.map(({ conflictResolution, run: workloadRun }) => renderWorkload('conflict resolution', conflictResolution, workloadRun, timeZone))}`;
};

const renderTable = (attempts: TicketAttempt[], timeZone: string): Html =>
  html`<div class="min-w-0 overflow-x-auto rounded-xl border border-line bg-surface" data-attempts-table role="region" aria-label="Attempts" tabindex="0">
    <table class="w-full border-collapse text-left max-lg:block ">
      <thead class="max-lg:hidden">
        <tr>${HEADINGS.map(({ title, classes }) => html`<th scope="col" class="border-b border-line-strong px-1.5 py-2.5 align-bottom text-xs font-semibold text-muted first:pl-3.5 last:pr-3.5 min-[90rem]:px-2.5 ${classes}">${title}</th>`)}</tr>
      </thead>
      <tbody class="max-lg:block">${attempts.map((attempt) => renderAttempt(attempt, timeZone))}</tbody>
    </table>
  </div>`;

export const nextAttemptsPage = ({ ticket, attempts, ticketTitle }: TicketAttempts, display: NextDisplay): Html => {
  const reference = `${ticket.repository} #${ticket.number}`;
  const body = html`<div class="flex min-w-0 flex-col gap-4">
    <header class="min-w-0">
      <p class="m-0 mb-2 text-xs"><a href="/next/board" class="${LINK}">&larr; Board</a></p>
      <h1 class="m-0 text-xl font-extrabold tracking-tight break-words">${ticketTitle?.title ?? reference}</h1>
      ${ticketTitle === null
        ? ''
        : html`<p class="m-0 mt-1 break-words" data-attempts-ticket>${reference}</p>
            ${renderSpecLine(ticketTitle)}`}
    </header>
    ${attempts.length === 0 ? html`<p class="m-0 text-muted" data-empty>${NO_ATTEMPTS_TEXT}</p>` : renderTable(attempts, display.timeZone)}
  </div>`;
  return nextLayout(reference, 'workloads', ticketPath(ticket.repository, ticket.number), display, body);
};
