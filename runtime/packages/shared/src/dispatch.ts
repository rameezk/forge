export const FORGE_READY = 'forge:ready';
export const FORGE_RUNNING = 'forge:running';
export const FORGE_DONE = 'forge:done';
export const FORGE_FAILED = 'forge:failed';

export const DISPATCH_DETAIL_LIMIT = 2000;

export type DispatchState = 'running' | 'done' | 'failed';

export type DispatchFailure =
  | 'errored'
  | 'no-pull-request'
  | 'draft'
  | 'check-failed'
  | 'check-pending'
  | 'skill-not-found'
  | 'devshell-failed'
  | 'interrupted'
  | 'exceeded'
  | 'not-started';

export const ticketKey = (repository: string, number: number): string =>
  `${repository}#${number}`;

export interface DispatchTicket {
  repository: string;
  number: number;
  url: string;
}

export interface TicketTitle {
  title: string;
  spec: { number: number; title: string; url: string } | null;
}

export type PullRequestState = 'open' | 'merged' | 'closed';

export interface PullRequestRef {
  number: number;
  url: string;
}

export interface PullRequestRecord extends PullRequestRef {
  state: PullRequestState;
  settledAt: string | null;
  rework: number | null;
}

export interface DispatchRecord extends DispatchTicket {
  id: number;
  runId: string | null;
  state: DispatchState;
  reason: DispatchFailure | null;
  detail: string | null;
  failedStarts: number | null;
  startedAt: string;
  aliveAt: string;
  endedAt: string | null;
  pullRequest: PullRequestRecord | null;
}

export type DispatchStart =
  | { started: number }
  | { refused: 'dispatching' }
  | { refused: 'full'; live: number }
  | { refused: 'review-limit'; open: number };

export const dispatchStanding = (dispatch: Pick<DispatchRecord, 'state' | 'pullRequest'> | undefined): 'in-review' | 'failed' | null => {
  if (dispatch?.state === 'failed') return 'failed';
  if (dispatch?.state !== 'done') return null;
  if (dispatch.pullRequest?.state === 'open') return 'in-review';
  return dispatch.pullRequest?.state === 'closed' ? 'failed' : null;
};

export type DispatchOutcome =
  | { state: 'done'; pullRequest: PullRequestRef }
  | { state: 'failed'; reason: DispatchFailure; detail: string | null };
