import { ticketKey, type Queue, type QueueHold, type SpecRef, type UrgencyLevel, type UrgencySource } from '@forge/shared';
import { runningPullRequestOf, type Board, type BoardCard, type CardUrgency, type Stage } from './board.ts';
import { urgencyWorthShowing, type BlockedRow, type ByHandRow, type DoneRow, type FailedRow, type HandOffRow, type InReviewRow, type OverviewList, type RowSubject, type WaitingRow } from './overview-list.ts';

export type Grouping = 'stage' | 'repository' | 'spec';

export const groupingOf = (value: string | undefined): Grouping => (value === 'repository' || value === 'spec' ? value : 'stage');

export interface RaisedUrgency {
  level: UrgencyLevel;
  source: Extract<UrgencySource, { from: 'blocked-ticket' }>;
}

export type QueuedRow = RowSubject & { createdAt: string; holds: QueueHold[]; raised: RaisedUrgency | null };

export type RunningRow = RowSubject & Pick<Queue['running'][number], 'kind' | 'since' | 'runId'> & { pullRequestNumber: number | null };

export type OverviewEntry =
  | { stage: 'in-review'; row: InReviewRow }
  | { stage: 'failed'; row: FailedRow }
  | { stage: 'ready-for-human'; row: ByHandRow }
  | { stage: 'ready-for-agent'; row: HandOffRow }
  | { stage: 'to-refine'; row: WaitingRow }
  | { stage: 'running'; row: RunningRow }
  | { stage: 'waiting-for-slot'; row: QueuedRow }
  | { stage: 'blocked'; row: BlockedRow }
  | { stage: 'done'; row: DoneRow };

export interface OverviewGroup {
  id: string;
  name: string;
  entries: OverviewEntry[];
}

const cardsIn = ({ lanes }: Board, stage: Stage): Map<string, BoardCard> =>
  new Map(
    lanes.flatMap(({ repository, stages }) =>
      stages[stage].map((card) => [ticketKey(repository, runningPullRequestOf(card) ?? card.ticket.number), card] as const).toReversed(),
    ),
  );

const runningRows = ({ running }: Queue, board: Board): RunningRow[] => {
  const cards = cardsIn(board, 'running');
  return running.map(({ kind, repository, number, url, title, since, runId }) => {
    const card = cards.get(ticketKey(repository, number));
    const dispatch = kind === 'dispatch';
    return {
      repository,
      number: dispatch ? number : null,
      title,
      url,
      spec: card === undefined || card.stage === 'to-refine' ? null : card.ticket.parent,
      urgency: urgencyWorthShowing(card?.urgency ?? null),
      kind,
      since,
      runId,
      pullRequestNumber: dispatch ? null : number,
    };
  });
};

type QueuedTicket = Extract<Queue['entries'][number] | Queue['held'][number], { kind: 'dispatch' }>;

const urgencyOfQueued = ({ standing }: QueuedTicket, own: CardUrgency): Pick<QueuedRow, 'urgency' | 'raised'> => {
  if (standing.order !== 'urgency' || standing.source.from !== 'blocked-ticket') return { urgency: urgencyWorthShowing(own), raised: null };
  const { level, source } = standing;
  return { urgency: null, raised: level === 'normal' ? null : { level, source } };
};

const queuedRows = ({ entries, held }: Queue, board: Board): QueuedRow[] => {
  const cards = cardsIn(board, 'waiting-for-slot');
  const row = (ticket: QueuedTicket, holds: QueueHold[]): QueuedRow => {
    const { repository, number, title, url, parent, createdAt } = ticket;
    const own = cards.get(ticketKey(repository, number))?.urgency ?? null;
    return { repository, number, title, url, spec: parent, createdAt, holds, ...urgencyOfQueued(ticket, own) };
  };
  return [
    ...entries.flatMap((entry) => (entry.kind === 'dispatch' ? [row(entry, [])] : [])),
    ...held.flatMap((entry) => (entry.kind === 'dispatch' ? [row(entry, entry.holds)] : [])),
  ];
};

const entriesOf = (list: OverviewList, queue: Queue, board: Board): OverviewEntry[] => [
  ...list.inReview.map((row) => ({ stage: 'in-review' as const, row })),
  ...list.failed.map((row) => ({ stage: 'failed' as const, row })),
  ...list.readyForHuman.map((row) => ({ stage: 'ready-for-human' as const, row })),
  ...list.readyForAgent.map((row) => ({ stage: 'ready-for-agent' as const, row })),
  ...list.toRefine.map((row) => ({ stage: 'to-refine' as const, row })),
  ...runningRows(queue, board).map((row) => ({ stage: 'running' as const, row })),
  ...queuedRows(queue, board).map((row) => ({ stage: 'waiting-for-slot' as const, row })),
  ...list.blocked.map((row) => ({ stage: 'blocked' as const, row })),
  ...list.done.map((row) => ({ stage: 'done' as const, row })),
];

type Heading = Pick<OverviewGroup, 'id' | 'name'> & { spec: SpecRef | null };

const repositoryHeading = (repository: string): Heading => ({ id: `repository-${repository}`, name: repository, spec: null });

const specHeading = (spec: SpecRef | null): Heading =>
  spec === null
    ? { id: 'no-spec', name: 'No spec', spec }
    : { id: `spec-${encodeURIComponent(spec.url)}`, name: `Spec #${spec.number} ${spec.title}`, spec };

const bySpec = ({ spec: a }: Heading, { spec: b }: Heading): number => {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return a.number - b.number || a.url.localeCompare(b.url);
};

export const groupOverview = (list: OverviewList, queue: Queue, board: Board, grouping: Exclude<Grouping, 'stage'>): OverviewGroup[] => {
  const headingOf = ({ repository, spec }: RowSubject): Heading => (grouping === 'spec' ? specHeading(spec) : repositoryHeading(repository));
  const known = grouping === 'spec' ? [] : board.lanes.map(({ repository }) => repositoryHeading(repository));
  const groups = new Map(known.map((heading): [string, Heading & OverviewGroup] => [heading.id, { ...heading, entries: [] }]));
  for (const entry of entriesOf(list, queue, board)) {
    const heading = headingOf(entry.row);
    const group = groups.get(heading.id) ?? { ...heading, entries: [] };
    groups.set(heading.id, group);
    group.entries.push(entry);
  }
  const filled = [...groups.values()].filter(({ entries }) => entries.length > 0);
  return grouping === 'spec' ? filled.toSorted(bySpec) : filled;
};
