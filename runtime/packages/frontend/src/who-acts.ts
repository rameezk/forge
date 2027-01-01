import { dispatchStanding, ticketKey, type AutoMergeOutlook, type Store } from '@forge/shared';
import { readBoard, STAGES, type BoardCard, type BoardSettings } from './board.ts';
import { openPullRequests } from './open-pull-requests.ts';

export type Who = 'needs-a-person' | 'with-forge' | 'neither';

export interface WhoActsCounts {
  needsAPerson: number;
  withForge: number;
  failed: number;
}

export interface WhoActs {
  of(repository: string, number: number): Who;
  counts: WhoActsCounts;
}

export type WhoActsSettings = BoardSettings & { feedbackRepositories: readonly string[] };

const FORGE_OUTLOOKS: ReadonlySet<AutoMergeOutlook> = new Set(['undecided', 'will-auto-merge']);

const pullRequestOf = (card: BoardCard): number | null => {
  if (card.stage === 'running') return card.workload?.pullRequest?.number ?? null;
  return dispatchStanding(card.dispatch) === 'in-review' ? (card.dispatch?.pullRequest?.number ?? null) : null;
};

const whoActsOnCard = (card: BoardCard): Who => {
  switch (card.stage) {
    case 'to-refine':
    case 'ready-for-human':
    case 'ready-for-agent':
    case 'failed':
      return 'needs-a-person';
    case 'waiting-for-slot':
      return card.ticket.assignees.length > 0 ? 'needs-a-person' : 'with-forge';
    case 'blocked':
      return card.ticket.forgeReady && !card.ticket.forHuman && card.ticket.assignees.length === 0 ? 'with-forge' : 'neither';
    case 'running':
      return 'with-forge';
    case 'in-review':
    case 'done':
      return 'neither';
  }
};

export const readWhoActs = (store: Store, settings: WhoActsSettings, now: Date): WhoActs => {
  const { lanes, totals } = readBoard(store, settings, now);
  const items = new Map<string, Who>();
  const standsFor = new Map<string, string>();
  for (const { repository, number, autoMerge, working } of openPullRequests(store, settings, now.toISOString())) {
    items.set(ticketKey(repository, number), working !== null || FORGE_OUTLOOKS.has(autoMerge.outlook) ? 'with-forge' : 'needs-a-person');
  }
  for (const { repository, stages } of lanes) {
    for (const stage of STAGES) {
      for (const card of stages[stage]) {
        const key = ticketKey(repository, card.ticket.number);
        const pullRequest = pullRequestOf(card);
        if (pullRequest === null) {
          items.set(key, whoActsOnCard(card));
          continue;
        }
        const target = ticketKey(repository, pullRequest);
        standsFor.set(key, target);
        if (stage === 'running') items.set(target, 'with-forge');
      }
    }
  }
  const all = [...items.values()];
  return {
    of: (repository, number) => {
      const key = ticketKey(repository, number);
      return items.get(standsFor.get(key) ?? key) ?? 'neither';
    },
    counts: {
      needsAPerson: all.filter((value) => value === 'needs-a-person').length,
      withForge: all.filter((value) => value === 'with-forge').length,
      failed: totals.failed,
    },
  };
};
