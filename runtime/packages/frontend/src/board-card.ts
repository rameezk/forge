import { isGithubUrl } from '@forge/shared';
import { isUntracked, type BoardCard, type Stage } from './board.ts';

const HUMAN = 'Needs a human in the loop';

export type BoardGrouping = 'none' | 'spec';

export const boardGroupingOf = (value: string | undefined): BoardGrouping => (value === 'spec' ? 'spec' : 'none');

export const BOARD_GROUPINGS: readonly { value: BoardGrouping; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'spec', label: 'Spec' },
];

export const boardGroupingQuery = (grouping: BoardGrouping): string => (grouping === 'none' ? '' : `?group=${grouping}`);

export const BOARD_STAGES: Record<Stage, { title: string; subtitle: string; hint: string | null }> = {
  'to-refine': { title: 'To refine', subtitle: HUMAN, hint: null },
  blocked: { title: 'Blocked', subtitle: 'Waiting on open blockers', hint: null },
  'ready-for-human': { title: 'Ready for human', subtitle: HUMAN, hint: null },
  'ready-for-agent': { title: 'Ready for agent', subtitle: 'Not handed off yet', hint: 'Add forge:ready to hand off' },
  'waiting-for-slot': { title: 'Waiting for slot', subtitle: 'Handed off, waiting for a slot', hint: null },
  running: { title: 'Running', subtitle: 'An agent is working on it', hint: null },
  'in-review': { title: 'In review', subtitle: HUMAN, hint: null },
  failed: { title: 'Failed', subtitle: 'Agent run failed', hint: 'Set forge:ready to retry' },
  done: { title: 'Done', subtitle: 'Closed in the last 7 days', hint: null },
};

export const HOLD_TITLE = 'A maintainer put forge:hold on this pull request, so forge does not auto-merge it';

export const SAMPLED_TITLE = 'Forge would have auto-merged this pull request and left it for a maintainer to review';

export const PAUSED_TITLE = "Auto-merge is paused: this pull request would have auto-merged and waits for a maintainer's review";

export const REVIEW_HELD_TITLE = 'Held back until a pull request is merged or closed';

export const AUTO_MERGED_TITLE = "Merged by forge's Reviewer App without a person";

export const AWAITING_REDISPATCH_TITLE = 'The latest ready-for-agent came from someone without write access, or someone else edited the ticket or its spec after it. A maintainer applies ready-for-agent again to approve it.';

export type CardDestination =
  | { to: 'run'; runId: string; label: string }
  | { to: 'github'; href: string; label: string };

const workDestination = ({ stage, ticket, dispatch, runId }: BoardCard): CardDestination | null => {
  if (stage === 'running' || stage === 'failed') return runId === null ? null : { to: 'run', runId, label: `Open run for #${ticket.number}` };
  const pullRequest = dispatch?.pullRequest;
  if (stage !== 'in-review' || pullRequest == null || !isGithubUrl(pullRequest.url)) return null;
  return { to: 'github', href: pullRequest.url, label: `Open PR #${pullRequest.number}` };
};

export const cardDestination = (card: BoardCard): CardDestination | null => {
  const work = workDestination(card);
  if (work !== null) return work;
  const { stage, ticket } = card;
  if (!isGithubUrl(ticket.url)) return null;
  const subject = stage === 'running' && isUntracked(ticket) ? ticket.subject : 'issue';
  return { to: 'github', href: ticket.url, label: `Open ${subject} #${ticket.number}` };
};
