import type { Hono } from 'hono';
import {
  ATTENTION_ROUTE,
  BOX_API_PREFIX,
  diagnosisView,
  failedTicketDiagnosisView,
  FAILED_TICKETS_ROUTE,
  FRONTIER_ROUTE,
  PULL_REQUESTS_ROUTE,
  QUEUE_ROUTE,
  REPOSITORIES_ROUTE,
  REVIEW_LIMIT_ROUTE,
  QUEUE_PATH,
  runPath,
  ticketPath,
  type AttemptView,
  type AttentionView,
  type FailedTicketsView,
  type FrontierTicketView,
  type FrontierView,
  type RepositoryFrontier,
  type RepositoryView,
  type Ticket,
  type PullRequestWorkloadRecord,
  type Queue,
  type QueueView,
  type QueueWorkView,
  type RunningWork,
  type Unblocked,
  type ReviewLimitView,
  type ManagedRepositoriesView,
  type RunningPullRequestWorkload,
  type RunningView,
  type RunningWorkload,
  type Store,
  type TicketView,
} from '@forge/shared';
import { openPullRequests } from './open-pull-requests.ts';
import { readBoard } from './board.ts';
import { reviewLimit } from './review-limit.ts';
import type { BoardPageSettings } from './views/board.ts';

const TICKET_NUMBER = /^[1-9]\d*$/;

const READ_METHODS = 'GET, HEAD';

export const ticketView = (store: Store, ticket: { repository: string; number: number }, now: string): TicketView => {
  const records = store.workloads.listAttempts(ticket, now);
  const attempts = records.map((attempt): AttemptView => {
    const { dispatch } = attempt;
    const diagnosis = store.diagnoses.diagnosesOf(attempt.run.id, now)[0];
    return {
      runId: attempt.run.id,
      startedAt: attempt.run.startTime,
      endedAt: attempt.run.endTime,
      outcome: dispatch.state,
      failureReason: dispatch.reason,
      failureDetail: dispatch.detail,
      pullRequest: attempt.pullRequest === null ? null : { number: attempt.pullRequest.number, url: attempt.pullRequest.url, state: attempt.pullRequest.state },
      diagnosis: diagnosis === undefined ? null : diagnosisView(diagnosis),
      dashboard: runPath(attempt.run.id),
    };
  });
  const latest = attempts[0];
  return {
    repository: ticket.repository,
    number: ticket.number,
    url: records[0]?.run.ticket?.url ?? null,
    dashboard: ticketPath(ticket.repository, ticket.number),
    outcome: latest?.outcome ?? null,
    failureReason: latest?.failureReason ?? null,
    failureDetail: latest?.failureDetail ?? null,
    pullRequest: latest?.pullRequest ?? null,
    diagnosis: latest?.diagnosis ?? null,
    attempts,
  };
};

const runningSince = (startedAt: string, now: string, runId: string | null): RunningWorkload => ({
  runId,
  startedAt,
  runningSeconds: Math.max(0, Math.floor((Date.parse(now) - Date.parse(startedAt)) / 1000)),
  dashboard: runId === null ? null : runPath(runId),
});

export const runningView = (store: Store, now: string): RunningView => {
  const pullRequestWorkloads = (records: PullRequestWorkloadRecord[]): RunningPullRequestWorkload[] =>
    records
      .filter(({ state }) => state === 'running')
      .map(({ repository, number, url, startedAt, runId }) => ({ pullRequest: { repository, number, url }, ...runningSince(startedAt, now, runId) }));
  return {
    dispatches: store.workloads
      .listDispatches(now)
      .filter(({ state }) => state === 'running')
      .map(({ repository, number, url, startedAt, runId }) => ({ ticket: { repository, number, url, title: runId === null ? null : (store.workloads.ticketTitleOfRun(runId)?.title ?? null) }, ...runningSince(startedAt, now, runId) })),
    revisions: pullRequestWorkloads(store.workloads.listRevisions(now)),
    conflictResolutions: pullRequestWorkloads(store.workloads.listConflictResolutions(now)),
  };
};

export const failedTicketsView = (store: Store, repositories: readonly RepositoryFrontier[], now: string): FailedTicketsView => {
  const latest = new Map(store.workloads.listDispatches(now).map((dispatch) => [`${dispatch.repository}#${dispatch.number}`, dispatch]));
  return {
    tickets: repositories.flatMap(({ repository, tickets }) =>
      tickets.flatMap((ticket) => {
        const dispatch = latest.get(`${repository}#${ticket.number}`);
        if (dispatch?.state !== 'failed' || ticket.forgeReady || ticket.blocked || ticket.forHuman || ticket.assignees.length > 0) return [];
        const diagnosis = failedTicketDiagnosisView(dispatch.runId === null ? undefined : store.diagnoses.diagnosesOf(dispatch.runId, now)[0]);
        return [
          {
            repository,
            number: ticket.number,
            title: ticket.title,
            url: ticket.url,
            dashboard: ticketPath(repository, ticket.number),
            failureReason: dispatch.reason,
            failureDetail: dispatch.detail,
            attempts: store.workloads.listAttempts({ repository, number: ticket.number }, now).length,
            failedStarts: dispatch.reason === 'not-started' ? (dispatch.failedStarts ?? 1) : 0,
            diagnosis,
          },
        ];
      }),
    ),
  };
};

const frontierTicket = ({ number, title, url, forHuman, blockedBy, unreadableBlockers, assignees }: Ticket): FrontierTicketView => ({
  number,
  title,
  url,
  readyFor: forHuman ? 'human' : 'agent',
  blockedBy,
  unreadableBlockers,
  assignees,
});

export const frontierView = (repositories: readonly RepositoryFrontier[]): FrontierView => ({
  repositories: repositories.map(({ repository, github, tickets, requests }) => ({
    repository,
    github,
    requests: requests.length,
    frontier: tickets.filter((ticket) => ticket.assignees.length === 0 && !ticket.blocked && !(ticket.forgeReady && !ticket.forHuman)).map(frontierTicket),
    queued: tickets.filter((ticket) => ticket.assignees.length === 0 && ticket.forgeReady && !ticket.forHuman).map(frontierTicket),
    assigned: tickets.filter((ticket) => ticket.assignees.length > 0).map(frontierTicket),
  })),
});

export const repositoryView = ({ repository, github, polledAt, lastError, branchRules }: RepositoryFrontier): RepositoryView => ({
  repository,
  github,
  polling: lastError === null && polledAt !== null,
  polledAt,
  lastError,
  rulesPass: branchRules === null ? null : branchRules.length === 0,
  ruleFailures: branchRules ?? [],
});

const queueWork = ({ kind, repository, number, url, title, urgency, unblocks, unblockedCount }: RunningWork & Unblocked): QueueWorkView => ({
  kind,
  repository,
  number,
  url,
  title,
  urgency: urgency === null ? null : { level: urgency.level, confidence: urgency.confidence, uncertain: urgency.uncertain },
  unblocks,
  unblockedCount,
});

export const queueView = ({ newWorkHeld, running, entries, reviewLimitAfter, held, blockers }: Queue): QueueView => ({
  dashboard: QUEUE_PATH,
  newWorkHeld,
  running: running.map(queueWork),
  entries: entries.map((entry, index) => ({ position: index + 1, ...queueWork(entry), reason: entry.reason, wait: entry.wait })),
  reviewLimitAfter,
  held: held.map((entry) => ({ ...queueWork(entry), holds: entry.holds })),
  blockers,
});

const reviewLimitView = (store: Store, settings: BoardPageSettings, now: Date): ReviewLimitView =>
  reviewLimit({ ...store.workloads.reviewSlotsTaken(now.toISOString()), limit: settings.maxOpenPullRequests }, readBoard(store, settings, now).lanes);

export const mountApi = (app: Hono, store: Store, clock: () => Date, managed: ManagedRepositoriesView, settings: BoardPageSettings, attention: () => AttentionView, queue: () => Queue): void => {
  app.get(`${BOX_API_PREFIX}/tickets/:repository/:number`, (c) => {
    const raw = c.req.param('number');
    const number = Number(raw);
    if (!TICKET_NUMBER.test(raw) || !Number.isSafeInteger(number)) return c.notFound();
    return c.json(ticketView(store, { repository: c.req.param('repository'), number }, clock().toISOString()));
  });

  app.get(FRONTIER_ROUTE, (c) => c.json(frontierView(store.frontier.listFrontier())));

  app.get(QUEUE_ROUTE, (c) => c.json(queueView(queue())));

  app.get(ATTENTION_ROUTE, (c) => c.json(attention()));

  app.get(FAILED_TICKETS_ROUTE, (c) => c.json(failedTicketsView(store, store.frontier.listFrontier(), clock().toISOString())));

  app.get(`${BOX_API_PREFIX}/repositories/:repository`, (c) => {
    const repository = store.frontier.listFrontier().find((known) => known.repository === c.req.param('repository'));
    return repository === undefined ? c.notFound() : c.json(repositoryView(repository));
  });

  app.get(`${BOX_API_PREFIX}/running`, (c) => c.json(runningView(store, clock().toISOString())));

  app.get(PULL_REQUESTS_ROUTE, (c) => c.json({ pullRequests: openPullRequests(store, settings, clock().toISOString()) }));

  app.get(REVIEW_LIMIT_ROUTE, (c) => c.json(reviewLimitView(store, settings, clock())));

  app.get(REPOSITORIES_ROUTE, (c) => c.json(managed));

  app.all(`${BOX_API_PREFIX}/*`, (c) =>
    c.req.method === 'GET' || c.req.method === 'HEAD'
      ? c.notFound()
      : c.json({ error: 'the JSON interface is read-only' }, 405, { Allow: READ_METHODS }),
  );
};
