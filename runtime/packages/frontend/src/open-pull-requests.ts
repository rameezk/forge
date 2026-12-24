import {
  failedTicketDiagnosisView,
  runPath,
  ticketKey,
  type ConflictResolutionRecord,
  type DispatchState,
  type OpenPullRequestView,
  type PullRequestFailureView,
  type PullRequestRiskView,
  type PullRequestWorkingView,
  type RevisionRecord,
  type Store,
} from '@forge/shared';
import { pullRequestReviews, runnerUpOf, type PullRequestReviewSettings, type PullRequestRisk } from './pull-request-review.ts';

const riskView = (risk: PullRequestRisk): PullRequestRiskView => {
  if (risk === null) return { state: 'off' };
  if (risk === 'grading') return { state: 'pending' };
  if ('category' in risk) return { state: 'not-graded', category: risk.category };
  const { level, confidence, uncertain, gradedAt } = risk;
  return { state: 'graded', level, confidence, uncertain, gradedAt, ...(uncertain ? { runnerUp: runnerUpOf(risk) } : {}) };
};

type SettledWorkload = (RevisionRecord & { kind: 'revision' }) | (ConflictResolutionRecord & { kind: 'conflict-resolution' });

const latestSettled = (store: Store, now: string): Map<string, SettledWorkload> => {
  const settled: SettledWorkload[] = [
    ...store.workloads.listRevisions(now).map((record) => ({ ...record, kind: 'revision' as const })),
    ...store.workloads.listConflictResolutions(now).map((record) => ({ ...record, kind: 'conflict-resolution' as const })),
  ]
    .filter(({ state }) => state !== 'running')
    .toSorted((a, b) => Date.parse(a.endedAt ?? a.startedAt) - Date.parse(b.endedAt ?? b.startedAt));
  return new Map(settled.map((record) => [ticketKey(record.repository, record.number), record]));
};

const failureView = (store: Store, workload: SettledWorkload | undefined, head: string | null, now: string): PullRequestFailureView | null => {
  if (workload === undefined || workload.state !== 'failed') return null;
  const started = workload.headSha;
  if (head !== null && started !== null && head !== started && head !== workload.pushedSha) return null;
  return {
    kind: workload.kind,
    reason: workload.reason,
    detail: workload.detail,
    diagnosis: failedTicketDiagnosisView(workload.runId === null ? undefined : store.diagnoses.diagnosesOf(workload.runId, now)[0]),
    dashboard: workload.runId === null ? null : runPath(workload.runId),
    failedStarts: workload.reason === 'not-started' ? (workload.failedStarts ?? 1) : 0,
  };
};

interface Candidate {
  repository: string;
  number: number;
  url: string;
  draft: boolean | null;
  headSha: string | null;
  tickets: Set<number>;
  feedback: boolean;
}

export const frontierTitles = (store: Store): Map<string, string> =>
  new Map(store.frontier.listFrontier().flatMap(({ repository, tickets }) => tickets.map((ticket) => [ticketKey(repository, ticket.number), ticket.title] as const)));

const latestRunning = (records: readonly { repository: string; number: number; state: string }[]): Set<string> => {
  const latest = new Map<string, string>();
  for (const { repository, number, state } of records) latest.set(ticketKey(repository, number), state);
  return new Set([...latest].filter(([, state]) => state === 'running').map(([key]) => key));
};

const LEAVES_LIST: readonly DispatchState[] = ['running', 'failed'];

export const openPullRequests = (store: Store, settings: PullRequestReviewSettings & { feedbackRepositories: readonly string[] }, now: string): OpenPullRequestView[] => {
  const candidates = new Map<string, Candidate>();
  const register = (repository: string, number: number, url: string, draft: boolean | null, headSha: string | null, tickets: readonly number[], feedback = false): void => {
    const key = ticketKey(repository, number);
    const known = candidates.get(key);
    if (known === undefined) candidates.set(key, { repository, number, url, draft, headSha, tickets: new Set(tickets), feedback });
    else for (const ticket of tickets) known.tickets.add(ticket);
  };
  for (const { repository, number, url, closes, draft, headSha, feedback } of store.workloads.openWatchedPullRequests()) register(repository, number, url, draft, headSha, closes, feedback);
  for (const { repository, number, pullRequest } of store.workloads.listOpenPullRequestDispatches(now)) {
    if (pullRequest !== null) register(repository, pullRequest.number, pullRequest.url, null, null, [number]);
  }

  const latest = new Map(store.workloads.listDispatches(now).map((dispatch) => [ticketKey(dispatch.repository, dispatch.number), dispatch.state]));
  const titles = frontierTitles(store);
  const reviews = pullRequestReviews(store, settings, now);
  const settled = latestSettled(store, now);
  const revising = latestRunning(store.workloads.listRevisions(now));
  const resolving = latestRunning(store.workloads.listConflictResolutions(now));
  const answered = new Set(settings.feedbackRepositories);
  const workingOn = (repository: string, number: number, feedback: boolean): PullRequestWorkingView | null => {
    const key = ticketKey(repository, number);
    if (revising.has(key)) return 'revision';
    if (resolving.has(key)) return 'conflict-resolution';
    return feedback && answered.has(repository) ? 'feedback' : null;
  };

  return [...candidates.values()]
    .filter(({ repository, tickets }) => ![...tickets].some((number) => LEAVES_LIST.includes(latest.get(ticketKey(repository, number)) ?? 'done')))
    .toSorted((a, b) => a.repository.localeCompare(b.repository) || a.number - b.number)
    .map(({ repository, number, url, draft, headSha, tickets, feedback }) => ({
      repository,
      number,
      url,
      draft,
      tickets: [...tickets].toSorted((a, b) => a - b).map((ticket) => ({ number: ticket, title: titles.get(ticketKey(repository, ticket)) ?? null })),
      risk: riskView(reviews.of(repository, number).risk),
      autoMerge: { outlook: reviews.outlook(repository, number), gates: [...reviews.of(repository, number).gates] },
      failure: failureView(store, settled.get(ticketKey(repository, number)), headSha, now),
      working: workingOn(repository, number, feedback),
    }));
};
