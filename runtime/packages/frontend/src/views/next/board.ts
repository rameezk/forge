import { GATE_LABELS, isGithubRepository, isGithubUrl, isInRepository, notGradedTitle, RETRIED_GRADING_FAILURES, type Assignee, type Blocker, type GradingAttempt, type PullRequestWorkloadRecord, type SpecRef, type Ticket } from '@forge/shared';
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { laneId } from '../../attention.ts';
import { AUTO_MERGED_TITLE, AWAITING_REDISPATCH_TITLE, BOARD_GROUPINGS, BOARD_STAGES, boardGroupingOf, boardGroupingQuery, cardDestination, HOLD_TITLE, PAUSED_TITLE, REVIEW_HELD_TITLE, SAMPLED_TITLE, type CardDestination } from '../../board-card.ts';
import { STAGES, type Board, type BoardCard, type BoardLane, type BoardStages, type CardUrgency, type SpecBand, type Stage } from '../../board.ts';
import type { Activity, NextDisplay } from '../../display.ts';
import { formatDate, formatElapsed, formatStarted } from '../../format.ts';
import { detailSuffix, failedTicketText, repeatedStart } from '../../outcome.ts';
import { runnerUpOf, type PullRequestRisk } from '../../pull-request-review.ts';
import { isHeldByReviewLimit, reviewFull, reviewTaken, type ReviewSlots } from '../../review-limit.ts';
import { NOT_GRADED_TEXT } from '../../run-wording.ts';
import { renderGroupBy } from './group-by.ts';
import { personIcon } from './icons.ts';
import { renderPlaces, renderSlots, reviewBreakdown, runningLimitState } from './limits.ts';
import { nextLayout } from './layout.ts';
import { linked, MUTED, RISK_TONE } from './list.ts';
import type { ViewClock } from './short-time.ts';
import { stageIcon } from './stages.ts';
import { percent, URGENCY_TONE } from './urgency.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

interface CardContext extends ViewClock {
  github: string;
  repository: string;
  reviewFull: boolean;
  grouped: boolean;
}

const LINK = 'rounded-sm underline decoration-line-strong underline-offset-3 hover:decoration-fg';

const CHIP = 'inline-flex min-w-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold';

const LINE = 'm-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted';

const external = (url: string, content: string | Html, classes: string = LINK): Html =>
  html`<a href="${url}" target="_blank" rel="noopener noreferrer" class="${classes}">${content}</a>`;

const timestamp = (iso: string, text: string): Html =>
  html`<time datetime="${iso}" title="${iso}" class="tabular-nums">${text}</time>`;

const pullRequestLink = ({ number, url }: { number: number; url: string }): Html | string => {
  const label = `PR #${number}`;
  return isGithubUrl(url) ? external(url, label) : label;
};

const runHref = (runId: string): string => `/next/runs/${encodeURIComponent(runId)}`;

const renderNotGraded = ({ category, message }: Pick<GradingAttempt, 'category' | 'message'>, attribute: 'risk' | 'urgency'): Html => {
  const tone = category === 'setup' || category === 'bug' ? 'text-problem' : 'text-muted';
  const retrying = RETRIED_GRADING_FAILURES.includes(category) ? html` <span class="${MUTED} whitespace-nowrap">${category}, retrying</span>` : '';
  return html`<span data-${attribute}="${category}" title="${notGradedTitle({ category, message })}" class="${CHIP} ${tone}">${NOT_GRADED_TEXT[category]}</span>${retrying}`;
};

const renderUrgency = (urgency: CardUrgency): Html | '' => {
  if (urgency === null) return '';
  if ('category' in urgency) return renderNotGraded(urgency, 'urgency');
  const { level, confidence, uncertain } = urgency;
  const title = `Urgency ${level}, confidence ${percent(confidence)}${uncertain ? ', uncertain, ordered as normal' : ''}`;
  return html`<span data-urgency="${level}" title="${title}" class="${CHIP} ${URGENCY_TONE[level]}${uncertain ? ' border border-dashed border-current' : ''}">${level}</span>${uncertain ? html` <span class="${MUTED}">uncertain, ordered as normal</span>` : ''}`;
};

const renderRisk = (risk: PullRequestRisk): Html | '' => {
  if (risk === null) return '';
  if (risk === 'grading') return html`<span data-risk="grading" title="Risk grade pending for the current head commit" class="${CHIP} text-muted">grading</span>`;
  if ('category' in risk) return renderNotGraded(risk, 'risk');
  const { level, confidence, uncertain } = risk;
  const title = `Risk ${level}, confidence ${percent(confidence)}${uncertain ? `, uncertain, possibly ${runnerUpOf(risk)}` : ''}`;
  return html`<span data-risk="${level}" title="${title}" class="${CHIP} tabular-nums ${RISK_TONE[level]}">${level} ${percent(confidence)}</span>${uncertain ? html` <span title="Possible alternative" class="${MUTED} whitespace-nowrap">or ${runnerUpOf(risk)}</span>` : ''}`;
};

const chip = (attribute: string, title: string, tone: string, label: string): Html =>
  html`<span ${raw(attribute)} title="${title}" class="${CHIP} ${tone}">${label}</span>`;

const renderFailedStart = (attribute: 'data-conflict-failed-start' | 'data-revision-failed-start', label: string, { failedStarts, endedAt, startedAt, detail }: PullRequestWorkloadRecord, now: Date): Html => {
  const times = failedStarts ?? 1;
  const since = endedAt ?? startedAt;
  const text = detail === null || detail.trim() === '' ? '' : `: ${detail}`;
  return html`<p ${raw(attribute)} title="${label} did not start${text}" class="m-0 line-clamp-4 text-xs break-words whitespace-pre-line text-problem">${label} did not start (${times} ${times === 1 ? 'time' : 'times'}, last <span data-elapsed-since="${since}">${formatElapsed(now.getTime() - Date.parse(since))}</span> ago)${text}</p>`;
};

const renderRunning = ({ workload, runId }: BoardCard, now: Date): Html | '' => {
  if (workload === undefined) return '';
  const pill = html`<span class="${CHIP} text-forge">running</span>`;
  return html`<p class="${LINE}">${runId === null ? pill : html`<a href="${runHref(runId)}" class="rounded-full no-underline hover:brightness-125">${pill}</a>`} <span data-elapsed-since="${workload.startedAt}" class="whitespace-nowrap text-fg tabular-nums">${formatElapsed(now.getTime() - Date.parse(workload.startedAt))}</span> <span class="${CHIP} text-muted">${workload.kind}</span> ${workload.pullRequest === null ? '' : pullRequestLink(workload.pullRequest)}</p>`;
};

const renderInReview = ({ dispatch, conflictFailedStart, revisionFailedStart, risk, sampled, held, paused, gates = [] }: BoardCard, now: Date): Html | '' => {
  const pullRequest = dispatch?.pullRequest;
  if (pullRequest == null) return '';
  return html`<p class="${LINE}">${pullRequestLink(pullRequest)} ${held ? chip('data-hold', HOLD_TITLE, 'text-held', 'held') : ''} ${renderRisk(risk)} ${sampled === true ? chip('data-sampled', SAMPLED_TITLE, 'text-person', 'sampled') : ''} ${paused === true ? chip('data-paused', PAUSED_TITLE, 'text-person', 'paused') : ''} ${gates.map(({ key, detail }) => html`${chip(`data-gate="${key}"`, detail, 'text-muted', GATE_LABELS[key])} `)}</p>
    ${revisionFailedStart === undefined ? '' : renderFailedStart('data-revision-failed-start', 'Revision', revisionFailedStart, now)}
    ${conflictFailedStart === undefined ? '' : renderFailedStart('data-conflict-failed-start', 'Conflict resolution', conflictFailedStart, now)}`;
};

const renderFailure = ({ dispatch }: BoardCard, now: Date): Html | '' => {
  const text = failedTicketText(dispatch);
  if (text === null) return '';
  const times = dispatch === undefined ? null : repeatedStart(dispatch);
  const since = dispatch?.endedAt ?? dispatch?.startedAt ?? '';
  const body = times === null
    ? text
    : html`Did not start (${times} times, last <span data-elapsed-since="${since}">${formatElapsed(now.getTime() - Date.parse(since))}</span> ago)${detailSuffix(dispatch!)}`;
  return html`<p data-failure-reason title="${text}" class="m-0 line-clamp-4 text-xs break-words whitespace-pre-line text-problem">${body}</p>`;
};

const renderBlocker = (blocker: Blocker, github: string): Html => {
  const { number, url } = blocker;
  const [owner, name] = blocker.github.split('/');
  const label = isInRepository(blocker, github) ? html`#${number}` : html`${owner}/<wbr />${name}<wbr />#${number}`;
  return isGithubUrl(url) ? external(url, label) : label;
};

const renderBlockers = ({ blockedBy, unreadableBlockers }: Ticket, github: string): Html => {
  const named = blockedBy.map((blocker, index) => html`${index === 0 ? '' : ', '}${renderBlocker(blocker, github)}`);
  const unreadable = unreadableBlockers === 0 ? '' : `${unreadableBlockers} ${unreadableBlockers === 1 ? 'ticket' : 'tickets'} forge can't read`;
  if (named.length === 0 && unreadable === '') return html`<span>blocked</span>`;
  return html`<span class="min-w-0 wrap-anywhere">blocked by ${named}${named.length === 0 || unreadable === '' ? '' : ' and '}${unreadable}</span>`;
};

const renderAwaitingRedispatch = ({ awaitingRedispatch }: Ticket): Html | '' =>
  awaitingRedispatch === true
    ? html`<p class="${LINE}">${chip('data-awaiting-redispatch', AWAITING_REDISPATCH_TITLE, 'bg-held-soft text-held', 'awaiting re-dispatch')}</p>`
    : '';

const renderBlocked = (ticket: Ticket, github: string): Html =>
  html`${renderAwaitingRedispatch(ticket)}<p class="${LINE}">${ticket.forgeReady ? html`<span data-queued class="${CHIP} border border-line-strong bg-transparent">queued</span> ` : ''}${ticket.forHuman ? html`<span data-ready-for-human class="${CHIP} text-person">ready-for-human</span> ` : ''}${renderBlockers(ticket, github)}</p>`;

const renderDone = ({ ticket, dispatch, risk }: BoardCard & { stage: 'done' }, timeZone: string): Html => {
  const pullRequest = dispatch?.pullRequest;
  const merged = pullRequest != null && pullRequest.state === 'merged';
  const auto = risk !== null && risk !== 'grading' && 'outcome' in risk && risk.outcome === 'auto-merged';
  return html`<p class="${LINE}">${merged ? html`<span data-merged class="${CHIP} text-landed">merged</span> ${auto ? chip('data-auto-merged', AUTO_MERGED_TITLE, 'text-landed', 'auto-merged') : ''} ${pullRequestLink(pullRequest)} ` : ''}${timestamp(ticket.closedAt, formatStarted(ticket.closedAt, timeZone))}${ticket.forHuman ? html` ${personIcon('size-3 text-person', 'Built by a person')}` : ''}</p>`;
};

const renderDetails = (card: BoardCard, { github, timeZone, now }: CardContext): Html | '' => {
  switch (card.stage) {
    case 'blocked':
      return renderBlocked(card.ticket, github);
    case 'running':
      return renderRunning(card, now);
    case 'in-review':
      return renderInReview(card, now);
    case 'failed':
      return renderFailure(card, now);
    case 'done':
      return renderDone(card, timeZone);
    default:
      return html`${card.stage === 'to-refine' ? '' : renderAwaitingRedispatch(card.ticket)}<p class="${LINE}">${timestamp(card.ticket.createdAt, formatDate(card.ticket.createdAt, timeZone))}</p>`;
  }
};

const STRETCHED = "after:absolute after:inset-0 after:rounded-[10px] after:content-['']";

const TITLE = 'line-clamp-4 text-sm leading-5 font-semibold wrap-anywhere lg:text-[12.5px] lg:leading-[18px]';

const destinationAttributes = (destination: CardDestination): Html =>
  destination.to === 'run'
    ? html`href="${runHref(destination.runId)}"`
    : html`href="${destination.href}" target="_blank" rel="noopener noreferrer"`;

const renderHeadline = (title: string | null, destination: CardDestination | null): Html | '' => {
  if (destination === null) return title === null ? '' : html`<p data-card-title title="${title}" class="m-0 ${TITLE}">${title}</p>`;
  return title === null
    ? html`<a ${destinationAttributes(destination)} data-card-link aria-label="${destination.label}" class="absolute inset-0 rounded-[10px]"></a>`
    : html`<a ${destinationAttributes(destination)} data-card-link data-card-title aria-label="${destination.label}: ${title}" class="rounded-sm text-fg no-underline ${TITLE} ${STRETCHED}"><span title="${title}" class="relative z-10">${title}</span></a>`;
};

const renderAssignee = ({ login, avatarUrl }: Assignee): Html =>
  avatarUrl.startsWith('https://')
    ? html`<img data-assignee="${login}" src="${avatarUrl}" alt="${login}" title="Assigned to ${login}" width="20" height="20" loading="lazy" class="relative z-10 size-5 rounded-full border border-surface bg-raised" />`
    : html`<span data-assignee="${login}" class="relative z-10">${login}</span>`;

const renderSpecLine = ({ number, title, url }: SpecRef): Html =>
  html`<p title="#${number} ${title}" class="m-0 truncate text-xs text-muted">↳ ${linked(url, `#${number}`, '', LINK)} ${title}</p>`;

const renderCard = (card: BoardCard, context: CardContext): Html => {
  const { ticket } = card;
  const parent = context.grouped || card.stage === 'to-refine' ? null : card.ticket.parent;
  const assignees = 'assignees' in ticket ? ticket.assignees : [];
  return html`<article data-ticket="${ticket.number}" class="relative isolate flex min-w-0 flex-col gap-1.5 rounded-[10px] border border-line bg-surface px-3 py-2.5 has-[[data-card-link]:hover]:border-line-strong lg:px-2.5 [&_a:not([data-card-link])]:relative [&_a:not([data-card-link])]:z-10">
    ${renderHeadline(ticket.title, cardDestination(card))}
    <div class="${LINE}">${linked(ticket.url, `#${ticket.number}`, '', `${LINK} text-fg tabular-nums`)} ${card.attempted ? html`<a href="/tickets/${encodeURIComponent(context.repository)}/${ticket.number}" data-attempts class="${LINK}">attempts</a>` : ''} ${assignees.length === 0 ? '' : html`<span class="flex shrink-0 -space-x-1.5">${assignees.map(renderAssignee)}</span>`} ${renderUrgency(card.urgency)}</div>
    ${parent === null ? '' : renderSpecLine(parent)}
    ${renderDetails(card, context)}
    ${isHeldByReviewLimit(card, context.reviewFull) ? html`<p class="m-0">${chip('data-held', REVIEW_HELD_TITLE, 'bg-held-soft text-held', 'held: review limit')}</p>` : ''}
  </article>`;
};

const GRID = 'lg:grid lg:grid-cols-[repeat(9,minmax(8.5rem,1fr))]';

const stageMark = (stage: Stage): Html | '' => {
  const icon = stageIcon(stage);
  return icon === '' ? '' : html`<span class="inline-flex h-[18px] shrink-0 items-center">${icon}</span>`;
};

const renderLimit = (name: string, full: boolean, title: string, marks: Html, text: string): Html =>
  html`<span data-header-limit="${name}"${full ? raw(' data-full') : ''} title="${title}" class="group flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ${MUTED} tabular-nums">${marks} <span class="group-data-[full]:font-semibold group-data-[full]:text-held">${text}</span></span>`;

const renderRunningLimit = ({ running, runningLimit }: Activity): Html => {
  const used = running.length;
  const { full, title } = runningLimitState(used, runningLimit);
  return renderLimit('running', full, title, renderSlots(used, runningLimit), `${used} of ${runningLimit} ${runningLimit === 1 ? 'slot' : 'slots'}`);
};

const renderReviewLimit = (review: ReviewSlots): Html | undefined => {
  const { limit } = review;
  if (limit === null) return undefined;
  const limited = { ...review, limit };
  return renderLimit('review', reviewFull(review), reviewBreakdown(limited), renderPlaces(limited), `${reviewTaken(review)} of ${limit} ${limit === 1 ? 'place' : 'places'}`);
};

type HeaderLimits = Partial<Record<Stage, Html | undefined>>;

const headerLimits = (activity: Activity): HeaderLimits => ({ running: renderRunningLimit(activity), 'in-review': renderReviewLimit(activity.review) });

const renderStageHead = (stage: Stage, count: number, limit: Html | undefined, grouped: boolean): Html => {
  const { title, subtitle, hint } = BOARD_STAGES[stage];
  return html`<header data-stage-header class="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-y border-line bg-raised px-3.5 py-2 lg:hidden">
    ${stageMark(stage)}<h3 class="m-0 text-[13px] font-bold">${title}</h3> <span class="ml-auto font-bold tabular-nums">${count}</span>
    ${limit !== undefined ? html`<span class="basis-full">${limit}</span>` : grouped ? '' : html`<span title="${hint ?? subtitle}" class="basis-full ${MUTED}">${subtitle}</span>`}
  </header>`;
};

const renderStages = (stages: BoardStages, context: CardContext, limits: HeaderLimits): Html =>
  html`<div class="${GRID}">${STAGES.map((stage) => {
    const cards = stages[stage];
    return html`<div data-column="${stage}" class="flex min-w-0 flex-col border-line lg:border-l lg:first:border-l-0${cards.length === 0 ? ' max-lg:hidden' : ''}">${renderStageHead(stage, cards.length, limits[stage], context.grouped)}<div class="flex flex-col gap-2 p-3 lg:p-2">${cards.map((card) => renderCard(card, context))}</div></div>`;
  })}</div>`;

const renderBand = ({ spec, stages, count }: SpecBand, context: CardContext, limits: HeaderLimits): Html =>
  html`<div data-spec-band="${spec === null ? 'none' : spec.number}">
    <header data-band-head class="border-t border-dashed border-line-strong px-3.5 py-2 text-[13px] leading-5 wrap-anywhere">
      ${spec === null ? html`<span class="mr-1.5 font-bold text-muted">No spec</span>` : html`<span class="mr-1 tabular-nums">${linked(spec.url, `#${spec.number}`, '', LINK)}</span> <span class="mr-1.5 font-bold">${spec.title}</span>`}
      <span class="${MUTED} whitespace-nowrap tabular-nums">${count} ${count === 1 ? 'ticket' : 'tickets'}</span>
    </header>
    ${renderStages(stages, context, limits)}
  </div>`;

const renderLaneBody = (lane: BoardLane, context: CardContext, limits: HeaderLimits): Html =>
  html`<div class="group-data-[collapsed]/lane:hidden">${context.grouped ? lane.specBands.map((band) => renderBand(band, context, limits)) : renderStages(lane.stages, context, limits)}</div>`;

const renderLaneCounts = ({ stages }: BoardLane): Html => {
  const populated = STAGES.filter((stage) => stages[stage].length > 0);
  return populated.length === 0
    ? html`<span data-lane-empty class="hidden ${MUTED} group-data-[collapsed]/lane:inline">Nothing in flight</span>`
    : html`<span class="hidden flex-wrap gap-x-3 ${MUTED} group-data-[collapsed]/lane:flex">${populated.map(
        (stage) => html`<span data-lane-count="${stage}" class="whitespace-nowrap tabular-nums">${BOARD_STAGES[stage].title} ${stages[stage].length}</span>`,
      )}</span>`;
};

const CALLOUT = 'm-0 mx-3.5 mb-2 rounded-lg bg-problem-soft px-2.5 py-2 text-xs break-words';

type BoardContext = Omit<CardContext, 'github' | 'repository'>;

const renderLane = (lane: BoardLane, board: BoardContext, limits: HeaderLimits): Html => {
  const empty = STAGES.every((stage) => lane.stages[stage].length === 0);
  const { timeZone } = board;
  return html`<section id="${laneId(lane.repository)}" data-repository="${lane.repository}"${empty ? raw(' data-empty data-collapsed') : ''}${lane.lastError === null ? '' : raw(' data-stale')} class="group/lane border-t border-line first:border-t-0">
    <div class="flow-root bg-surface lg:sticky lg:left-0 lg:max-w-[calc(100vw-var(--spacing-rail)-3.125rem)]">
      <header data-lane-toggle role="button" tabindex="0" aria-expanded="${empty ? 'false' : 'true'}" class="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 hover:bg-raised">
        <span data-lane-chevron aria-hidden="true" class="inline-block w-3 shrink-0 rotate-90 text-center text-[0.6rem] text-muted group-data-[collapsed]/lane:rotate-0">▶</span>
        <h2 class="m-0 text-[14.5px] font-bold wrap-anywhere">${lane.repository}</h2>
        ${isGithubRepository(lane.github) ? external(`https://github.com/${lane.github}`, lane.github, `${LINK} ${MUTED}`) : html`<span class="${MUTED}">${lane.github}</span>`}
        ${renderLaneCounts(lane)}
        <span class="ml-auto whitespace-nowrap tabular-nums ${MUTED}">${lane.polledAt === null ? 'Never polled' : html`Last polled ${timestamp(lane.polledAt, formatStarted(lane.polledAt, timeZone))}`}</span>
      </header>
      ${lane.lastError === null ? '' : html`<p data-poll-error class="${CALLOUT}">Last poll failed ${timestamp(lane.lastError.failedAt, formatStarted(lane.lastError.failedAt, timeZone))}: ${lane.lastError.message}</p>`}
      ${lane.branchRules === null || lane.branchRules.length === 0 ? '' : html`<p data-branch-rules class="${CALLOUT}">No new work starts here until a sync finds its default branch rules passing: ${lane.branchRules.join('; ')}</p>`}
    </div>
    ${renderLaneBody(lane, { ...board, github: lane.github, repository: lane.repository }, limits)}
  </section>`;
};

const renderColumnHeaders = (totals: Board['totals'], limits: HeaderLimits): Html =>
  html`<div class="sticky top-0 z-20 hidden border-b border-line-strong bg-surface ${GRID}">${STAGES.map((stage) => {
    const { title, subtitle, hint } = BOARD_STAGES[stage];
    return html`<div data-column-header="${stage}" class="flex min-w-0 flex-col gap-0.5 border-l border-line px-2 py-2 first:border-l-0">
      <span class="flex items-start gap-1.5 text-[12.5px] leading-[18px] font-bold">${stageMark(stage)}<span data-column-title class="min-w-0 wrap-anywhere">${title}</span> <span data-column-total class="ml-auto tabular-nums">${totals[stage]}</span></span>
      ${limits[stage] ?? html`<span data-column-subtitle title="${hint ?? subtitle}" class="${MUTED}">${subtitle}</span>`}
    </div>`;
  })}</div>`;

export interface NextBoard {
  display: NextDisplay;
  board: Board;
  now: Date;
  group: string | undefined;
}

export const nextBoardPage = ({ display, board: { lanes, totals }, now, group }: NextBoard): Html => {
  const limits = headerLimits(display.activity);
  const grouping = boardGroupingOf(group);
  const context: BoardContext = { timeZone: display.timeZone, now, reviewFull: reviewFull(display.activity.review), grouped: grouping === 'spec' };
  const choices = BOARD_GROUPINGS.map(({ value, label }) => ({ label, href: `/next/board${boardGroupingQuery(value)}`, current: value === grouping }));
  return nextLayout(
    'Board',
    'board',
    `/${boardGroupingQuery(grouping)}`,
    display,
    html`<div class="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <h1 class="m-0 text-[22px] leading-7 font-extrabold tracking-tight lg:text-[23px] lg:leading-[30px]">Board</h1>
        ${renderGroupBy(choices)}
      </div>
      ${lanes.length === 0
        ? html`<p class="m-0 text-muted">No managed repositories have been polled yet.</p>`
        : html`<div data-board class="overflow-clip rounded-xl border border-line bg-bg lg:min-h-80 lg:flex-1 lg:overflow-auto lg:scroll-pt-28">
            <div class="lg:min-w-[76.5rem]">
              ${renderColumnHeaders(totals, limits)}
              ${lanes.map((lane) => renderLane(lane, context, limits))}
            </div>
          </div>`}`,
    { fits: 'lg' },
  );
};
