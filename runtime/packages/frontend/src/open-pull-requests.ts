import { ticketKey, type DispatchState, type OpenPullRequestView, type PullRequestRiskView, type Store } from '@forge/shared';
import { pullRequestReviews, runnerUpOf, type PullRequestReviewSettings, type PullRequestRisk } from './pull-request-review.ts';

const riskView = (risk: PullRequestRisk): PullRequestRiskView => {
  if (risk === null) return { state: 'off' };
  if (risk === 'grading') return { state: 'pending' };
  if ('category' in risk) return { state: 'not-graded', category: risk.category };
  const { level, confidence, uncertain, gradedAt } = risk;
  return { state: 'graded', level, confidence, uncertain, gradedAt, ...(uncertain ? { runnerUp: runnerUpOf(risk) } : {}) };
};

interface Candidate {
  repository: string;
  number: number;
  url: string;
  draft: boolean | null;
  tickets: Set<number>;
}

export const frontierTitles = (store: Store): Map<string, string> =>
  new Map(store.frontier.listFrontier().flatMap(({ repository, tickets }) => tickets.map((ticket) => [ticketKey(repository, ticket.number), ticket.title] as const)));

const LEAVES_LIST: readonly DispatchState[] = ['running', 'failed'];

export const openPullRequests = (store: Store, settings: PullRequestReviewSettings, now: string): OpenPullRequestView[] => {
  const candidates = new Map<string, Candidate>();
  const register = (repository: string, number: number, url: string, draft: boolean | null, tickets: readonly number[]): void => {
    const key = ticketKey(repository, number);
    const known = candidates.get(key);
    if (known === undefined) candidates.set(key, { repository, number, url, draft, tickets: new Set(tickets) });
    else for (const ticket of tickets) known.tickets.add(ticket);
  };
  for (const { repository, number, url, closes, draft } of store.workloads.openWatchedPullRequests()) register(repository, number, url, draft, closes);
  for (const { repository, number, pullRequest } of store.workloads.listOpenPullRequestDispatches(now)) {
    if (pullRequest !== null) register(repository, pullRequest.number, pullRequest.url, null, [number]);
  }

  const latest = new Map(store.workloads.listDispatches(now).map((dispatch) => [ticketKey(dispatch.repository, dispatch.number), dispatch.state]));
  const titles = frontierTitles(store);
  const reviews = pullRequestReviews(store, settings, now);

  return [...candidates.values()]
    .filter(({ repository, tickets }) => ![...tickets].some((number) => LEAVES_LIST.includes(latest.get(ticketKey(repository, number)) ?? 'done')))
    .toSorted((a, b) => a.repository.localeCompare(b.repository) || a.number - b.number)
    .map(({ repository, number, url, draft, tickets }) => ({
      repository,
      number,
      url,
      draft,
      tickets: [...tickets].toSorted((a, b) => a - b).map((ticket) => ({ number: ticket, title: titles.get(ticketKey(repository, ticket)) ?? null })),
      risk: riskView(reviews.of(repository, number).risk),
      autoMerge: { outlook: reviews.outlook(repository, number), gates: [...reviews.of(repository, number).gates] },
    }));
};
