import type { RevisedPullRequest, RevisionFailure } from './revision.ts';
import type { ConflictResolutionFailure } from './conflict-resolution.ts';
import type { DiagnosisCategory, DiagnosisEvidence, DiagnosisRecord, DiagnosisState } from './diagnosis.ts';
import type { Assignee, Blocker, PollFailure } from './frontier.ts';
import type { RiskLevel } from './store/grades.ts';
import type { UrgencyGrade } from './store/urgency.ts';
import type { QueueEntry, QueueHold, QueueNewWorkHold, QueueWait } from './queue.ts';
import type { QueueBlocker } from './queue-blockers.ts';
import type { Unblocked } from './queue-chains.ts';
import type { FailingGate } from './auto-merge-verdict.ts';
import type { GradingFailure } from './store/grading-policy.ts';
import type { DispatchFailure, DispatchState, DispatchTicket, PullRequestRecord } from './dispatch.ts';

export const BOX_API_PREFIX = '/api';

export const QUEUE_ROUTE = `${BOX_API_PREFIX}/queue`;

export const QUEUE_PATH = '/queue';

export const RUNNING_ROUTE = `${BOX_API_PREFIX}/running`;

export const FRONTIER_ROUTE = `${BOX_API_PREFIX}/frontier`;

export const PULL_REQUESTS_ROUTE = `${BOX_API_PREFIX}/pull-requests`;

export const REVIEW_LIMIT_ROUTE = `${BOX_API_PREFIX}/review-limit`;
export const FAILED_TICKETS_ROUTE = `${BOX_API_PREFIX}/failed-tickets`;

export const ATTENTION_ROUTE = `${BOX_API_PREFIX}/attention`;

export const REPOSITORIES_ROUTE = `${BOX_API_PREFIX}/repositories`;

export const repositoryRoute = (repository: string): string =>
  `${BOX_API_PREFIX}/repositories/${encodeURIComponent(repository)}`;

export const ticketRoute = (repository: string, number: number): string =>
  `${BOX_API_PREFIX}/tickets/${encodeURIComponent(repository)}/${number}`;

export const ticketPath = (repository: string, number: number): string =>
  `/tickets/${encodeURIComponent(repository)}/${number}`;

export const runPath = (runId: string): string => `/runs/${encodeURIComponent(runId)}`;

export interface DiagnosisView {
  state: DiagnosisState;
  category: DiagnosisCategory | null;
  evidence: DiagnosisEvidence[];
  suggestedFix: string | null;
  detail: string | null;
}

export const diagnosisView = ({ state, verdict, detail }: DiagnosisRecord): DiagnosisView => ({
  state,
  category: verdict?.category ?? null,
  evidence: verdict?.evidence ?? [],
  suggestedFix: verdict?.suggestedFix ?? null,
  detail,
});

export type PullRequestView = Pick<PullRequestRecord, 'number' | 'url' | 'state'>;

export interface AttemptView {
  runId: string;
  startedAt: string;
  endedAt: string | null;
  outcome: DispatchState;
  failureReason: DispatchFailure | null;
  failureDetail: string | null;
  pullRequest: PullRequestView | null;
  diagnosis: DiagnosisView | null;
  dashboard: string;
}

export interface TicketView {
  repository: string;
  number: number;
  url: string | null;
  dashboard: string;
  outcome: DispatchState | null;
  failureReason: DispatchFailure | null;
  failureDetail: string | null;
  pullRequest: PullRequestView | null;
  diagnosis: DiagnosisView | null;
  attempts: AttemptView[];
}

export interface RunningWorkload {
  runId: string | null;
  startedAt: string;
  runningSeconds: number;
  dashboard: string | null;
}

export interface RunningDispatchTicket extends DispatchTicket {
  title: string | null;
}

export interface RunningDispatch extends RunningWorkload {
  ticket: RunningDispatchTicket;
}

export interface RunningPullRequestWorkload extends RunningWorkload {
  pullRequest: RevisedPullRequest;
}

export interface RunningView {
  dispatches: RunningDispatch[];
  revisions: RunningPullRequestWorkload[];
  conflictResolutions: RunningPullRequestWorkload[];
}

export interface ManagedRepositoryView {
  name: string;
  github: string;
  ticketPrompt: string | null;
}

export type ManagedRepositoriesView = ManagedRepositoryView[];

export interface FrontierTicketView {
  number: number;
  title: string;
  url: string;
  readyFor: 'agent' | 'human';
  blockedBy: Blocker[];
  unreadableBlockers: number;
  assignees: Assignee[];
}

export interface RepositoryFrontierView {
  repository: string;
  github: string;
  requests: number;
  frontier: FrontierTicketView[];
  queued: FrontierTicketView[];
  assigned: FrontierTicketView[];
}

export interface FrontierView {
  repositories: RepositoryFrontierView[];
}

export interface RepositoryView {
  repository: string;
  github: string;
  polling: boolean;
  polledAt: string | null;
  lastError: PollFailure | null;
  rulesPass: boolean | null;
  ruleFailures: string[];
}

export interface ReviewLimitView {
  limit: number | null;
  taken: number;
  openPullRequests: number;
  onTheWay: number;
  full: boolean;
  heldBack: number;
}

export type PullRequestRiskView =
  | { state: 'graded'; level: RiskLevel; confidence: number; uncertain: boolean; gradedAt: string; runnerUp?: RiskLevel }
  | { state: 'pending' }
  | { state: 'not-graded'; category: GradingFailure }
  | { state: 'off' };

export const AUTO_MERGE_OUTLOOKS = ['held', 'sampled', 'paused', 'undecided', 'will-auto-merge', 'none'] as const;

export type AutoMergeOutlook = (typeof AUTO_MERGE_OUTLOOKS)[number];

export interface PullRequestAutoMergeView {
  outlook: AutoMergeOutlook;
  gates: FailingGate[];
}

export interface PullRequestTicketView {
  number: number;
  title: string | null;
}

export type PullRequestFailureKind = 'revision' | 'conflict-resolution';

export interface PullRequestFailureView {
  kind: PullRequestFailureKind;
  reason: RevisionFailure | ConflictResolutionFailure | null;
  detail: string | null;
  diagnosis: FailedTicketDiagnosisView | null;
  dashboard: string | null;
  failedStarts: number;
}

export type PullRequestWorkingView = 'revision' | 'conflict-resolution' | 'feedback';

export interface OpenPullRequestView {
  repository: string;
  number: number;
  url: string;
  draft: boolean | null;
  tickets: PullRequestTicketView[];
  risk: PullRequestRiskView;
  autoMerge: PullRequestAutoMergeView;
  failure: PullRequestFailureView | null;
  working: PullRequestWorkingView | null;
}

export interface PullRequestsView {
  pullRequests: OpenPullRequestView[];
}

export type FailedTicketDiagnosisView = Pick<DiagnosisView, 'state' | 'category' | 'suggestedFix'>;

export const failedTicketDiagnosisView = (record: DiagnosisRecord | undefined): FailedTicketDiagnosisView | null => {
  if (record === undefined) return null;
  const { state, category, suggestedFix } = diagnosisView(record);
  return { state, category, suggestedFix };
};

export interface FailedTicketView {
  repository: string;
  number: number;
  title: string;
  url: string;
  dashboard: string;
  failureReason: DispatchFailure | null;
  failureDetail: string | null;
  attempts: number;
  failedStarts: number;
  diagnosis: FailedTicketDiagnosisView | null;
}

export interface FailedTicketsView {
  tickets: FailedTicketView[];
}

export type AttentionKind = 'low-disk' | 'deploy-failed' | 'forge-bump-failed' | 'grading-failing' | 'auto-merge-paused' | 'poll-failed' | 'branch-rules-failing';

export interface AttentionItemView {
  kind: AttentionKind;
  repository: string | null;
  message: string;
  since: string | null;
  dashboard: string;
}

export type AttentionView = AttentionItemView[];

export interface QueueWorkView extends Unblocked {
  kind: QueueEntry['kind'];
  repository: string;
  number: number;
  url: string;
  title: string | null;
  urgency: Pick<UrgencyGrade, 'level' | 'confidence' | 'uncertain'> | null;
}

export interface QueueEntryView extends QueueWorkView {
  position: number;
  reason: string;
  wait: QueueWait | null;
}

export interface QueueHeldView extends QueueWorkView {
  holds: QueueHold[];
}

export interface QueueView {
  dashboard: string;
  newWorkHeld: QueueNewWorkHold | null;
  running: QueueWorkView[];
  entries: QueueEntryView[];
  reviewLimitAfter: number | null;
  held: QueueHeldView[];
  blockers: QueueBlocker[];
}
