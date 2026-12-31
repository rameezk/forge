import { html, raw } from 'hono/html';
import { isGithubUrl, type AttemptConflictResolution, type AttemptRevision, type PullRequestRecord, type PullRequestWorkloadRecord, type RunFingerprint, type RunRecord, type RunCounters, type TicketAttempt, type TicketTitle } from '@forge/shared';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatDuration } from '../format.ts';
import { renderWorkloadOutcome, renderRunOutcome, renderStatusBeside, PULL_REQUEST_TONE, WORKLOAD_TONE, dispatchFailureText, pullRequestFailureText, type Rendered, PILL, NOT_RECORDED, SHORT_SHA_LENGTH, ROW, CLICKABLE_ROW, STRETCHED_LINK, TD, LINK, renderDate, renderCohortLink, NUMERIC, renderRunCost, externalLink, type Display, PAGE_TITLE, EMPTY, CARD, TABLE, TH, type Cost, layout, renderSpecLine } from './shared.ts';

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const renderAttemptCounters = (counters: RunCounters | null): Rendered =>
  counters === null
    ? NOT_RECORDED
    : html`<div class="flex flex-wrap gap-x-3 gap-y-0.5">${[
        plural(counters.toolCalls, 'tool call', 'tool calls'),
        `${counters.failedToolResults} failed`,
        plural(counters.retries, 'retry', 'retries'),
        plural(counters.compactions, 'compaction', 'compactions'),
      ].map((item) => html`<span data-counter class="whitespace-nowrap">${item}</span>`)}</div>`;

const renderBaseCommit = (config: RunFingerprint | null): Rendered =>
  config?.baseCommit == null
    ? NOT_RECORDED
    : html`<span title="${config.baseCommit}">${config.baseCommit.slice(0, SHORT_SHA_LENGTH)}</span>`;

const renderFailureLine = (text: string | null): Rendered => {
  if (text === null) return '';
  return html`<p class="m-0 mt-1 max-w-64 text-xs wrap-anywhere whitespace-pre-line text-muted" data-workload-failure>${text}</p>`;
};

const renderWorkloadFailure = (workload: PullRequestWorkloadRecord): Rendered => renderFailureLine(pullRequestFailureText(workload));

const renderPullRequest = (pullRequest: PullRequestRecord | null): Rendered =>
  pullRequest === null
    ? ''
    : html`${isGithubUrl(pullRequest.url) ? externalLink(pullRequest.url, `#${pullRequest.number}`) : html`#${pullRequest.number}`} <span class="${PILL} ${PULL_REQUEST_TONE[pullRequest.state]}" data-pull-request-state="${pullRequest.state}">${pullRequest.state}</span>`;

const renderWorkload = (
  kind: 'revision' | 'conflict resolution',
  workload: PullRequestWorkloadRecord,
  run: RunRecord,
  timeZone: string,
): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<tr class="${CLICKABLE_ROW}" ${raw(kind === 'revision' ? 'data-revision' : 'data-conflict-resolution')}="${run.id}">
    <td class="${TD} whitespace-nowrap pl-8" data-field="run"><span class="text-muted" aria-hidden="true">&crarr; </span><a href="/runs/${encodeURIComponent(run.id)}" class="${LINK} ${STRETCHED_LINK}" data-row-link>${renderDate(run.startTime, timeZone)}</a> <span class="text-muted">${kind}</span></td>
    <td class="${TD}"></td>
    <td class="${TD}"></td>
    <td class="${TD}" data-field="outcome"><div class="flex items-center gap-1.5">${renderWorkloadOutcome(workload)}${renderStatusBeside(run.status)}</div>${renderWorkloadFailure(workload)}</td>
    <td class="${TD} ${NUMERIC}" data-field="cost">${renderRunCost(run)}</td>
    <td class="${TD} ${NUMERIC}" data-field="duration">${formatDuration(run.startTime, run.endTime)}</td>
    <td class="${TD}"></td>
    <td class="${TD}"></td>
  </tr>`;

const renderFailedStart = (kind: 'revision' | 'conflict resolution', workload: PullRequestWorkloadRecord, timeZone: string) =>
  html`<tr class="${ROW}" data-failed-start="${workload.id}">
    <td class="${TD} whitespace-nowrap pl-8" data-field="run"><span class="text-muted" aria-hidden="true">&crarr; </span>${renderDate(workload.endedAt ?? workload.startedAt, timeZone)} <span class="text-muted">${kind}</span></td>
    <td class="${TD}"></td>
    <td class="${TD}"></td>
    <td class="${TD}" data-field="outcome">${renderWorkloadOutcome(workload)}${renderWorkloadFailure(workload)}</td>
    <td class="${TD} ${NUMERIC}" data-field="cost"></td>
    <td class="${TD} ${NUMERIC}" data-field="duration"></td>
    <td class="${TD}"></td>
    <td class="${TD}"></td>
  </tr>`;

const renderRevision = ({ revision, run }: AttemptRevision, timeZone: string) =>
  run === null
    ? renderFailedStart('revision', revision, timeZone)
    : renderWorkload('revision', revision, run, timeZone);

const renderConflictResolution = ({ conflictResolution, run }: AttemptConflictResolution, timeZone: string) =>
  run === null
    ? renderFailedStart('conflict resolution', conflictResolution, timeZone)
    : renderWorkload('conflict resolution', conflictResolution, run, timeZone);

const renderAttempt = (attempt: TicketAttempt, timeZone: string): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const { run, config, pullRequest, dispatch } = attempt;
  return html`<tr class="${CLICKABLE_ROW}" data-attempt="${run.id}">
    <td class="${TD} whitespace-nowrap" data-field="run"><a href="/runs/${encodeURIComponent(run.id)}" class="${LINK} ${STRETCHED_LINK}" data-row-link>${renderDate(run.startTime, timeZone)}</a> <span class="text-muted">dispatch</span></td>
    <td class="${TD}" data-field="cohort">${renderCohortLink(config?.hash ?? null, config?.fingerprint ?? null)}</td>
    <td class="${TD} whitespace-nowrap tabular-nums" data-field="base-commit">${renderBaseCommit(config)}</td>
    <td class="${TD}" data-field="outcome"><div class="flex items-center gap-1.5">${renderRunOutcome({ state: dispatch.state, tone: WORKLOAD_TONE[dispatch.state], reason: null })}${renderStatusBeside(run.status)}</div>${renderFailureLine(dispatchFailureText(dispatch))}</td>
    <td class="${TD} ${NUMERIC}" data-field="cost">${renderRunCost(run)}</td>
    <td class="${TD} ${NUMERIC}" data-field="duration">${formatDuration(run.startTime, run.endTime)}</td>
    <td class="${TD} min-w-56 tabular-nums" data-field="counters">${renderAttemptCounters(run.counters)}</td>
    <td class="${TD} whitespace-nowrap" data-field="pull-request">${renderPullRequest(pullRequest)}</td>
  </tr>${attempt.revisions.map((revision) => renderRevision(revision, timeZone))}${attempt.conflictResolutions.map((resolution) => renderConflictResolution(resolution, timeZone))}`;
};

export const renderTicketAttempts = (
  ticket: { repository: string; number: number },
  attempts: TicketAttempt[],
  ticketTitle: TicketTitle | null,
  display: Display,
): HtmlEscapedString | Promise<HtmlEscapedString> => {
  const body = html`<p class="m-0 mb-4 text-[0.9rem]"><a href="/" class="${LINK}">&larr; Board</a></p>
    ${ticketTitle === null
      ? html`<h1 class="${PAGE_TITLE} break-words">${ticket.repository} #${ticket.number}</h1>`
      : html`<h1 class="${PAGE_TITLE} break-words">${ticketTitle.title}</h1>
          <p class="m-0 -mt-2 mb-3 text-[0.9rem] break-words" data-attempts-ticket>${ticket.repository} #${ticket.number}</p>
          ${renderSpecLine(ticketTitle)}`}
    ${attempts.length === 0
      ? html`<p class="${EMPTY}" data-empty>No attempts have run against this ticket.</p>`
      : html`<div class="${CARD}" data-attempts-table role="region" aria-label="Attempts" tabindex="0">
          <table class="${TABLE}">
            <thead>
              <tr>
                <th class="${TH}">Started</th>
                <th class="${TH}">Cohort</th>
                <th class="${TH}">Base commit</th>
                <th class="${TH}">Outcome</th>
                <th class="${TH} text-right">Cost</th>
                <th class="${TH} text-right">Duration</th>
                <th class="${TH}">Counters</th>
                <th class="${TH}">Pull request</th>
              </tr>
            </thead>
            <tbody>${attempts.map((attempt) => renderAttempt(attempt, display.timeZone))}</tbody>
          </table>
        </div>`}`;
  return layout(`${ticket.repository} #${ticket.number}`, null, true, display, body);
};
