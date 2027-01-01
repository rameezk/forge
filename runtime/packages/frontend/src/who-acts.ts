import { dispatchStanding, ticketKey, type AutoMergeOutlook, type OpenPullRequestView, type Store, type Ticket } from '@forge/shared';
import { readBoard, runningPullRequestOf, STAGES, type Board, type BoardCard, type BoardSettings } from './board.ts';
import { openPullRequests } from './open-pull-requests.ts';

export type Who = 'needs-a-person' | 'with-forge' | 'neither';

export interface WhoActsCounts {
  needsAPerson: number;
  withForge: number;
  failed: number;
}

export type PersonTurn = 'to-review' | 'failed' | 'to-do-by-hand' | 'to-hand-off' | 'to-refine';

export type Turn = PersonTurn | 'with-forge' | 'neither';

export interface WhoActs {
  of(repository: string, number: number): Who;
  turnOf(repository: string, number: number): Turn;
  counts: WhoActsCounts;
  turns: Record<PersonTurn, number>;
  waitingForSlot: number;
  openPullRequests: readonly OpenPullRequestView[];
}

export type WhoActsSettings = BoardSettings & { feedbackRepositories: readonly string[] };

const FORGE_OUTLOOKS: ReadonlySet<AutoMergeOutlook> = new Set(['undecided', 'will-auto-merge']);

const pullRequestOf = (card: BoardCard): number | null => {
  if (card.stage === 'running') return runningPullRequestOf(card);
  return dispatchStanding(card.dispatch) === 'in-review' ? (card.dispatch?.pullRequest?.number ?? null) : null;
};

export const isQueued = ({ forgeReady, forHuman, assignees }: Ticket): boolean => forgeReady && !forHuman && assignees.length === 0;

const turnOnCard = (card: BoardCard): Turn => {
  switch (card.stage) {
    case 'to-refine':
    case 'failed':
      return card.stage;
    case 'ready-for-human':
      return 'to-do-by-hand';
    case 'ready-for-agent':
      return card.ticket.assignees.length > 0 ? 'to-do-by-hand' : 'to-hand-off';
    case 'waiting-for-slot':
      return card.ticket.assignees.length > 0 ? 'to-do-by-hand' : 'with-forge';
    case 'blocked':
      return isQueued(card.ticket) ? 'with-forge' : 'neither';
    case 'running':
      return 'with-forge';
    case 'in-review':
    case 'done':
      return 'neither';
  }
};

const whoOf = (turn: Turn): Who => (turn === 'with-forge' || turn === 'neither' ? turn : 'needs-a-person');

export const readWhoActs = (store: Store, settings: WhoActsSettings, now: Date, board: Board = readBoard(store, settings, now)): WhoActs => {
  const { lanes, totals } = board;
  const items = new Map<string, Turn>();
  const standsFor = new Map<string, string>();
  const open = openPullRequests(store, settings, now.toISOString());
  for (const { repository, number, autoMerge, working } of open) {
    items.set(ticketKey(repository, number), working !== null || FORGE_OUTLOOKS.has(autoMerge.outlook) ? 'with-forge' : 'to-review');
  }
  for (const { repository, stages } of lanes) {
    for (const stage of STAGES) {
      for (const card of stages[stage]) {
        const key = ticketKey(repository, card.ticket.number);
        const pullRequest = pullRequestOf(card);
        if (pullRequest === null) {
          items.set(key, turnOnCard(card));
          continue;
        }
        const target = ticketKey(repository, pullRequest);
        standsFor.set(key, target);
        if (stage === 'running') items.set(target, 'with-forge');
      }
    }
  }
  const all = [...items.values()];
  const count = (turn: Turn): number => all.filter((value) => value === turn).length;
  const turns: WhoActs['turns'] = {
    'to-review': count('to-review'),
    failed: count('failed'),
    'to-do-by-hand': count('to-do-by-hand'),
    'to-hand-off': count('to-hand-off'),
    'to-refine': count('to-refine'),
  };
  const turnOf = (repository: string, number: number): Turn => {
    const key = ticketKey(repository, number);
    return items.get(standsFor.get(key) ?? key) ?? 'neither';
  };
  return {
    of: (repository, number) => whoOf(turnOf(repository, number)),
    turnOf,
    counts: {
      needsAPerson: Object.values(turns).reduce((sum, value) => sum + value, 0),
      withForge: count('with-forge'),
      failed: totals.failed,
    },
    turns,
    openPullRequests: open,
    waitingForSlot: lanes.flatMap(({ stages }) => stages['waiting-for-slot']).filter((card) => turnOnCard(card) === 'with-forge').length,
  };
};
