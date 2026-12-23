import { ticketKey, type OpenPullRequestView, type PullRequestRiskView, type Store } from '@forge/shared';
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

export const openPullRequests = (store: Store, settings: PullRequestReviewSettings, now: string): OpenPullRequestView[] => {
  const candidates = new Map<string, Candidate>();
  const candidate = (repository: string, number: number, url: string, draft: boolean | null): Candidate => {
    const key = ticketKey(repository, number);
    const known = candidates.get(key) ?? { repository, number, url, draft, tickets: new Set<number>() };
    candidates.set(key, known);
    return known;
  };
  for (const { repository, number, url, closes, draft } of store.workloads.openWatchedPullRequests()) {
    const watched = candidate(repository, number, url, draft);
    for (const closed of closes) watched.tickets.add(closed);
  }
  for (const { repository, number, pullRequest } of store.workloads.listOpenPullRequestDispatches(now)) {
    if (pullRequest !== null) candidate(repository, pullRequest.number, pullRequest.url, null).tickets.add(number);
  }

  const latest = new Map(store.workloads.listDispatches(now).map((dispatch) => [ticketKey(dispatch.repository, dispatch.number), dispatch.state]));
  const titles = new Map(store.frontier.listFrontier().flatMap(({ repository, tickets }) => tickets.map((ticket) => [ticketKey(repository, ticket.number), ticket.title] as const)));
  const reviews = pullRequestReviews(store, settings, now);

  return [...candidates.values()]
    .filter(({ repository, tickets }) => ![...tickets].some((number) => ['running', 'failed'].includes(latest.get(ticketKey(repository, number)) ?? '')))
    .toSorted((a, b) => (a.repository < b.repository ? -1 : a.repository > b.repository ? 1 : a.number - b.number))
    .map(({ repository, number, url, draft, tickets }) => ({
      repository,
      number,
      url,
      draft,
      tickets: [...tickets].toSorted((a, b) => a - b).map((ticket) => ({ number: ticket, title: titles.get(ticketKey(repository, ticket)) ?? null })),
      risk: riskView(reviews.of(repository, number).risk),
    }));
};
