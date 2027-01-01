import { FORGE_READY, isGithubUrl, RETRIED_GRADING_FAILURES, type AutoMergeOutlook, type GradingFailure, type PullRequestRiskView, type RiskLevel, type SpecRef, type UrgencyLevel } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { CardUrgency, Stage } from '../../board.ts';
import type { OverviewEntry, OverviewGroup, QueuedRow, RaisedUrgency, RunningRow } from '../../overview-groups.ts';
import { formatElapsed } from '../../format.ts';
import type { BlockedRow, BlockedStanding, ByHandRow, DoneRow, FailedRow, HandOffRow, InReviewRow, OverviewList, RowSubject, WaitingRow } from '../../overview-list.ts';
import { holdLine } from '../../queue-wording.ts';
import { NOT_GRADED_TEXT } from '../../run-wording.ts';
import { KIND_LABELS } from './activity-strip.ts';
import { crossIcon, personIcon, tickIcon } from './icons.ts';
import { renderSince, shortTime, type ViewClock } from './short-time.ts';
import { sourceText } from './timeline.ts';
import { STAGE_MARKS, stageIcon } from './stages.ts';
import { percent, URGENCY_TONE } from './urgency.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const BUTTON = 'inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-3.5 text-[13.5px] font-bold no-underline hover:brightness-110 lg:min-h-[30px] lg:text-[12.5px]';

const CHIP = 'inline-flex shrink-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold whitespace-nowrap';

const MUTED = 'text-xs text-muted';

const REFERENCE = 'rounded-sm text-xs font-semibold whitespace-nowrap tabular-nums text-fg no-underline hover:underline';

const linked = (url: string, content: string, attributes: Html | '', classes: string): Html =>
  isGithubUrl(url)
    ? html`<a href="${url}" target="_blank" rel="noopener noreferrer"${attributes} class="${classes}">${content}</a>`
    : html`<span${attributes} class="${classes}">${content}</span>`;

const renderNotGraded = (attribute: 'risk' | 'urgency', category: GradingFailure): Html => {
  const tone = category === 'setup' || category === 'bug' ? 'text-problem' : 'text-muted';
  const retrying = RETRIED_GRADING_FAILURES.includes(category) ? html`<span class="${MUTED} whitespace-nowrap">${category}, retrying</span>` : '';
  return html`<span data-${attribute}="${category}" class="${CHIP} ${tone}">${NOT_GRADED_TEXT[category]}</span>${retrying}`;
};

const RISK_TONE: Record<RiskLevel, string> = {
  trivial: 'text-landed',
  low: 'text-fg',
  moderate: 'text-held',
  high: 'text-problem',
};

const renderRisk = (risk: PullRequestRiskView): Html | '' => {
  if (risk.state === 'off') return '';
  if (risk.state === 'pending') return html`<span data-risk="grading" title="Risk grade pending for the current head commit" class="${CHIP} text-muted">grading</span>`;
  if (risk.state === 'not-graded') return renderNotGraded('risk', risk.category);
  const { level, confidence, uncertain, runnerUp } = risk;
  const title = `Risk ${level}, confidence ${percent(confidence)}${uncertain ? `, uncertain, possibly ${runnerUp}` : ''}`;
  return html`<span data-risk="${level}" title="${title}" class="${CHIP} tabular-nums ${RISK_TONE[level]}">${level} risk ${percent(confidence)}</span>${uncertain ? html`<span class="${MUTED} whitespace-nowrap">or ${runnerUp}</span>` : ''}`;
};

const renderUrgency = (urgency: CardUrgency): Html | '' => {
  if (urgency === null) return '';
  if ('category' in urgency) return renderNotGraded('urgency', urgency.category);
  const { level, confidence, uncertain } = urgency;
  const title = `Urgency ${level}, confidence ${percent(confidence)}${uncertain ? ', uncertain, ordered as normal' : ''}`;
  return html`<span data-urgency="${level}" title="${title}" class="${CHIP} ${URGENCY_TONE[level]}">${level}${uncertain ? ', uncertain' : ''}</span>`;
};

interface TurnChip {
  turn: string;
  label: string;
  tone: string;
}

const WORKING: TurnChip = { turn: 'working', label: 'forge is working on it', tone: 'text-forge' };

const OUTLOOK_TURNS: Record<AutoMergeOutlook, TurnChip | null> = {
  none: null,
  held: { turn: 'held', label: 'held from auto-merge', tone: 'text-held' },
  sampled: { turn: 'sampled', label: 'sampled for you', tone: 'text-person' },
  paused: { turn: 'paused', label: 'auto-merge paused', tone: 'text-person' },
  'will-auto-merge': { turn: 'will-auto-merge', label: 'forge will merge it', tone: 'text-forge' },
  undecided: WORKING,
};

const renderTurn = ({ autoMerge, working }: InReviewRow['pullRequest']): Html | '' => {
  const turn = working === null ? OUTLOOK_TURNS[autoMerge.outlook] : WORKING;
  return turn === null ? '' : html`<span data-turn="${turn.turn}" class="${CHIP} ${turn.tone}">${turn.label}</span>`;
};

const renderSpec = ({ number, title, url }: SpecRef): Html =>
  linked(url, `spec #${number}`, html` title="#${number} ${title}"`, `${MUTED} rounded-sm whitespace-nowrap no-underline hover:underline`);

const renderRow = ({ repository, number, title, url, spec }: RowSubject, reference: string, marks: Html, note: Html | '', action: Html | ''): Html =>
  html`<article data-row class="flex flex-col gap-x-4 gap-y-2.5 border-t border-line px-3.5 py-3 first:border-t-0 lg:flex-row lg:items-center lg:px-4">
    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      ${linked(url, title ?? reference, html` data-row-title`, 'rounded-sm text-sm font-semibold break-words text-fg no-underline hover:underline')}
      <div data-row-meta class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5"><span class="inline-flex shrink-0 items-center rounded-md border border-line-strong px-1.5 py-px text-xs font-semibold">${repository}</span> ${number === null ? '' : linked(url, `#${number}`, '', REFERENCE)} ${spec === null ? '' : renderSpec(spec)} ${marks}</div>
      ${note}
    </div>
    ${action}
  </article>`;

const renderReviewButton = ({ number, url }: InReviewRow['pullRequest']): Html =>
  html`<a href="${url}" target="_blank" rel="noopener noreferrer" data-review-button class="${BUTTON} bg-person text-bg">Review PR #${number}</a>`;

const renderInReviewRow = (row: InReviewRow, stage: Html | '' = ''): Html => {
  const { pullRequest, urgency, needsAPerson } = row;
  return renderRow(
    row,
    `PR #${pullRequest.number}`,
    html`${stage} ${linked(pullRequest.url, `PR #${pullRequest.number}`, '', REFERENCE)} ${renderRisk(pullRequest.risk)} ${renderTurn(pullRequest)} ${renderUrgency(urgency)}`,
    '',
    needsAPerson && isGithubUrl(pullRequest.url) ? renderReviewButton(pullRequest) : '',
  );
};

const renderOpenRun = (runId: string): Html =>
  html`<a href="/next/runs/${encodeURIComponent(runId)}" data-open-run class="${BUTTON} border border-line-strong text-fg">Open run</a>`;

const renderFailedRow = (row: FailedRow, stage: Html | '' = ''): Html =>
  renderRow(
    row,
    `#${row.number}`,
    html`${stage} ${renderUrgency(row.urgency)}`,
    html`<p data-failure-reason title="${row.reason}" class="m-0 line-clamp-3 text-xs break-words text-muted">${row.reason}</p>`,
    row.runId === null ? '' : renderOpenRun(row.runId),
  );

const renderWaitingRow = (row: WaitingRow, clock: ViewClock, stage: Html | '' = '', marks: Html | '' = '', note: Html | '' = ''): Html =>
  renderRow(row, `#${row.number}`, html`${stage} ${renderUrgency(row.urgency)} ${marks} ${renderSince(row.createdAt, clock, 'Opened')}`, note, '');

const renderByHandRow = (row: ByHandRow, clock: ViewClock, stage: Html | '' = ''): Html =>
  renderWaitingRow(row, clock, stage, row.assignees.length === 0 ? '' : html`<span data-assigned class="${MUTED}">assigned to ${row.assignees.join(', ')}</span>`);

const handOffText = ({ awaitingRedispatch }: HandOffRow): string =>
  awaitingRedispatch
    ? `Awaiting re-dispatch: it or its spec was edited after approval, or ready-for-agent came from someone without write access. Review it, then add ${FORGE_READY} to hand it off.`
    : `Not handed off yet. Add ${FORGE_READY} to hand it off.`;

const renderHandOffRow = (row: HandOffRow, clock: ViewClock, stage: Html | '' = ''): Html => renderWaitingRow(row, clock, stage, '', html`<p data-hand-off class="m-0 text-xs text-muted">${handOffText(row)}</p>`);

const STANDINGS: Record<BlockedStanding, string> = {
  queued: 'queued',
  'ready-for-human': 'ready for human',
  'not-handed-off': 'not handed off',
};

const renderBlockers = ({ blockers, unreadableBlockers }: BlockedRow): Html => {
  const named = blockers.map(({ name, url }, index) => html`${index === 0 ? '' : ', '}${linked(url, name, '', 'rounded-sm font-semibold text-fg no-underline hover:underline')}`);
  const unreadable = unreadableBlockers === 0 ? '' : `${unreadableBlockers} ${unreadableBlockers === 1 ? 'ticket' : 'tickets'} forge can't read`;
  const joint = named.length > 0 && unreadable !== '' ? ' and ' : '';
  return html`<span data-blockers class="${MUTED} min-w-0 break-words">blocked${named.length > 0 || unreadable !== '' ? ' by ' : ''}${named}${joint}${unreadable}</span>`;
};

const renderBlockedRow = (row: BlockedRow, stage: Html | '' = ''): Html =>
  renderRow(row, `#${row.number}`, html`${stage} ${renderUrgency(row.urgency)} ${renderBlockers(row)} <span data-standing="${row.standing}" class="${CHIP} border border-line-strong bg-transparent">${STANDINGS[row.standing]}</span>`, '', '');

const renderMerged = ({ number, url, auto }: NonNullable<DoneRow['merged']>): Html =>
  html`<span data-merged="${auto ? 'auto' : 'person'}" class="${CHIP} text-landed">${auto ? 'auto-merged' : 'merged'}</span> ${linked(url, `PR #${number}`, '', REFERENCE)}`;

const renderDoneRow = (row: DoneRow, clock: ViewClock, stage: Html | '' = ''): Html =>
  renderRow(row, `#${row.number}`, html`${stage} ${row.merged === null ? '' : renderMerged(row.merged)} <span data-closed class="${MUTED} ml-auto whitespace-nowrap tabular-nums">${shortTime(row.closedAt, clock, 'Closed')}</span>`, '', '');

const SHOWN_WHERE_A_PERSON_ACTS = 4;

const SHOWN_IN_BLOCKED_AND_DONE = 6;

interface Group {
  id: string;
  name: string;
  summary: string;
  icon: Html | '';
  tone: string;
  shown: number;
}

const renderRest = ({ name, shown }: Pick<Group, 'name' | 'shown'>, rows: Html[]): Html | '' => {
  const rest = rows.slice(shown);
  return rest.length === 0
    ? ''
    : html`<details data-more class="group/more">
        <summary class="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2.5 border-t border-line px-3.5 text-[13px] hover:bg-raised lg:min-h-[38px] lg:px-4 [&::-webkit-details-marker]:hidden before:text-[0.6rem] before:text-muted before:content-['▶'] group-open/more:before:rotate-90"><span class="font-bold group-open/more:hidden">Show all ${rows.length}</span> <span class="hidden font-bold group-open/more:inline">Show fewer</span> <span class="text-muted group-open/more:hidden">${rest.length} more in ${name}</span></summary>
        ${rest}
      </details>`;
};

const renderGroup = ({ id, name, summary, icon, tone, shown }: Group, rows: Html[]): Html | '' =>
  rows.length === 0
    ? ''
    : html`<section id="${id}" data-group aria-label="${name}" class="border-t border-line first:border-t-0">
      <header class="flex flex-wrap items-center gap-x-2.5 gap-y-1 bg-raised px-3.5 py-2 lg:px-4">${icon === '' ? '' : html`<span class="inline-flex ${tone}">${icon}</span>`} <h2 class="m-0 max-w-[calc(100%-3rem)] min-w-0 text-sm font-bold break-words ${tone}">${name}</h2> <span class="text-sm font-bold tabular-nums">${rows.length}</span> <span class="hidden text-xs text-muted lg:inline">${summary}</span></header>
      ${rows.slice(0, shown)}
      ${renderRest({ name, shown }, rows)}
    </section>`;

const reviewSummary = (rows: readonly InReviewRow[]): string => {
  const person = rows.filter((row) => row.needsAPerson).length;
  const forge = rows.length - person;
  const parts = [person === 0 ? null : `${person} for you to review`, forge === 0 ? null : `${forge} with forge`];
  return `Pull requests open · ${parts.filter((part) => part !== null).join(', ')}`;
};

const personGroup = (id: string, name: string, summary: string): Group => ({ id, name, summary, icon: personIcon('size-[13px]', 'A person acts here'), tone: 'text-person', shown: SHOWN_WHERE_A_PERSON_ACTS });

const renderCard = (attributes: Html, groups: (Html | '')[]): Html | '' =>
  groups.every((group) => group === '') ? '' : html`<section ${attributes} class="overflow-hidden rounded-xl border border-line bg-surface">${groups}</section>`;

const renderStageMark = (stage: Stage): Html =>
  html`<span data-stage-mark="${stage}" class="${CHIP} gap-1.5">${stageIcon(stage)}${STAGE_MARKS[stage].label}</span>`;

const renderRaisedUrgency = ({ level, source }: RaisedUrgency, repository: string): Html =>
  html`<span data-urgency="${level}" title="Urgency ${level}, ${sourceText(source, repository)}" class="${CHIP} ${URGENCY_TONE[level]}">${level}</span>`;

const renderQueuedRow = (row: QueuedRow, clock: ViewClock, stage: Html): Html => {
  const held = row.holds.length > 0;
  return renderRow(
    row,
    `#${row.number}`,
    html`${stage} ${held ? html`<span class="${CHIP} text-held">held</span>` : ''} ${row.raised === null ? renderUrgency(row.urgency) : renderRaisedUrgency(row.raised, row.repository)} ${renderSince(row.createdAt, clock, 'Opened')}`,
    held ? html`<p data-hold class="m-0 text-xs break-words text-held">${row.holds.map(holdLine).join('. ')}</p>` : '',
    '',
  );
};

const renderRunningRow = (row: RunningRow, clock: ViewClock, stage: Html): Html => {
  const pullRequest = row.pullRequestNumber === null ? '' : linked(row.url, `PR #${row.pullRequestNumber}`, '', REFERENCE);
  return renderRow(
    row,
    row.pullRequestNumber === null ? `#${row.number}` : `PR #${row.pullRequestNumber}`,
    html`${pullRequest} ${stage} <span class="${CHIP} text-forge">${KIND_LABELS[row.kind]}</span> ${renderUrgency(row.urgency)} <span class="${MUTED} whitespace-nowrap tabular-nums">running <span data-elapsed-since="${row.since}">${formatElapsed(clock.now.getTime() - Date.parse(row.since))}</span></span> ${renderSince(row.since, clock, 'Started')}`,
    '',
    row.runId === null ? '' : renderOpenRun(row.runId),
  );
};

const renderEntry = (entry: OverviewEntry, clock: ViewClock): Html => {
  const mark = renderStageMark(entry.stage);
  switch (entry.stage) {
    case 'in-review':
      return renderInReviewRow(entry.row, mark);
    case 'failed':
      return renderFailedRow(entry.row, mark);
    case 'ready-for-human':
      return renderByHandRow(entry.row, clock, mark);
    case 'ready-for-agent':
      return renderHandOffRow(entry.row, clock, mark);
    case 'to-refine':
      return renderWaitingRow(entry.row, clock, mark);
    case 'running':
      return renderRunningRow(entry.row, clock, mark);
    case 'waiting-for-slot':
      return renderQueuedRow(entry.row, clock, mark);
    case 'blocked':
      return renderBlockedRow(entry.row, mark);
    case 'done':
      return renderDoneRow(entry.row, clock, mark);
  }
};

const SHOWN_IN_A_GROUP = 6;

export const renderGroupedList = (groups: readonly OverviewGroup[], clock: ViewClock): Html | '' =>
  renderCard(
    html`aria-label="Tickets"`,
    groups.map(({ id, name, entries }) =>
      renderGroup({ id, name, summary: '', icon: '', tone: 'text-fg', shown: SHOWN_IN_A_GROUP }, entries.map((entry) => renderEntry(entry, clock))),
    ),
  );

export const renderList = (list: OverviewList, timeline: Html | '', clock: ViewClock): Html =>
  html`${renderCard(html`id="needs-you" aria-label="Needs you"`, [
    renderGroup(personGroup('in-review', 'In review', reviewSummary(list.inReview)), list.inReview.map((row) => renderInReviewRow(row))),
    renderGroup({ id: 'failed', name: 'Failed', summary: 'The run did not land. Retry it or fix the ticket.', icon: crossIcon('size-[13px]'), tone: 'text-problem', shown: SHOWN_WHERE_A_PERSON_ACTS }, list.failed.map((row) => renderFailedRow(row))),
    renderGroup(personGroup('ready-for-human', 'Ready for human', 'Tickets to do by hand'), list.readyForHuman.map((row) => renderByHandRow(row, clock))),
    renderGroup(personGroup('ready-for-agent', 'Ready for agent', 'Tickets to hand off to forge'), list.readyForAgent.map((row) => renderHandOffRow(row, clock))),
    renderGroup(personGroup('to-refine', 'To refine', 'Requests waiting to be refined into tickets'), list.toRefine.map((row) => renderWaitingRow(row, clock))),
  ])}
  ${timeline}
  ${renderCard(html`aria-label="Blocked and done"`, [
    renderGroup({ id: 'blocked', name: 'Blocked', summary: 'Waiting on open blockers', icon: '', tone: 'text-fg', shown: SHOWN_IN_BLOCKED_AND_DONE }, list.blocked.map((row) => renderBlockedRow(row))),
    renderGroup({ id: 'done', name: 'Done', summary: 'Closed in the last 7 days, newest first', icon: tickIcon('size-[13px]'), tone: 'text-landed', shown: SHOWN_IN_BLOCKED_AND_DONE }, list.done.map((row) => renderDoneRow(row, clock))),
  ])}`;
