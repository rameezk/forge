import type { ConflictResolutionFailure, DispatchFailure, DispatchRecord, DispatchState, PullRequestWorkloadRecord, RevisionFailure, RunRecord, RunStatus } from '@forge/shared';
import { firstLine } from './format.ts';

const FAILURE_LABEL: Record<RevisionFailure | ConflictResolutionFailure, string> = {
  unanswered: 'Unanswered',
  crashed: 'Crashed',
  errored: 'Errored',
  'not-merged': 'Not merged',
  'still-conflicting': 'Still conflicting',
  'check-failed': 'Required check failed',
  'check-pending': 'Required check pending',
  'not-started': 'Did not start',
  interrupted: 'Interrupted',
  exceeded: 'Exceeded',
};

const DISPATCH_FAILURE_LABEL: Record<DispatchFailure, string> = {
  errored: 'Run errored',
  'no-pull-request': 'No pull request',
  draft: 'Pull request still a draft',
  'check-failed': 'Required check failed',
  'check-pending': 'Required check pending',
  'skill-not-found': 'Skill not found',
  'devshell-failed': 'devShell failed',
  interrupted: 'Interrupted',
  exceeded: 'Exceeded',
  'not-started': 'Did not start',
};

export const repeatedStart = ({ reason, failedStarts }: DispatchRecord): number | null =>
  reason === 'not-started' && failedStarts !== null && failedStarts > 1 ? failedStarts : null;

export const detailSuffix = ({ detail }: DispatchRecord): string =>
  detail === null || detail.trim() === '' ? '' : `: ${detail}`;

export interface FailureReason {
  label: string | null;
  detail: string | null;
}

const trimmed = (detail: string | null): string | null => (detail === null || detail.trim() === '' ? null : detail);

export const dispatchFailureReason = (dispatch: DispatchRecord): FailureReason | null => {
  const { reason, detail } = dispatch;
  if (reason === null) return null;
  const times = repeatedStart(dispatch);
  return { label: times === null ? DISPATCH_FAILURE_LABEL[reason] : `${DISPATCH_FAILURE_LABEL[reason]} (${times} times)`, detail: trimmed(detail) };
};

export const dispatchFailureText = (dispatch: DispatchRecord): string | null => {
  const reason = dispatchFailureReason(dispatch);
  if (reason === null) return null;
  const { label, detail } = reason;
  if (dispatch.reason === 'exceeded') return detail === null ? label : `${label} ${detail}`;
  return `${label}${detailSuffix(dispatch)}`;
};

const CLOSED_PULL_REQUEST = 'Pull request closed';

export const failedTicketText = (dispatch: DispatchRecord | undefined): string | null =>
  dispatch?.state === 'failed' ? dispatchFailureText(dispatch) : CLOSED_PULL_REQUEST;

export const pullRequestFailureReason = (workload: PullRequestWorkloadRecord): FailureReason | null => {
  const { reason, detail } = workload;
  if (reason === null) return null;
  const times = 'failedStarts' in workload ? workload.failedStarts : null;
  return { label: times !== null && times > 1 ? `${FAILURE_LABEL[reason]} (${times} times)` : FAILURE_LABEL[reason], detail: trimmed(detail) };
};

export const pullRequestFailureText = (workload: PullRequestWorkloadRecord): string | null => {
  const reason = pullRequestFailureReason(workload);
  return reason === null ? null : reason.detail === null ? reason.label : `${reason.label}: ${reason.detail}`;
};

const NO_REASON_RECORDED = 'no reason recorded';

export interface RunOutcome {
  state: DispatchState;
  reason: FailureReason | null;
}

export const runOutcomeOf = (workload: PullRequestWorkloadRecord | undefined, dispatch: DispatchRecord | undefined): RunOutcome | null => {
  if (workload !== undefined) return { state: workload.state, reason: pullRequestFailureReason(workload) };
  if (dispatch === undefined) return null;
  return { state: dispatch.state, reason: dispatchFailureReason(dispatch) };
};

export interface RunReason extends FailureReason {
  stopped: boolean;
}

export const runReasonOf = (run: Pick<RunRecord, 'status' | 'error'>, outcome: RunOutcome | null): RunReason | null => {
  const stopped = run.status === 'interrupted' || run.status === 'exceeded';
  if (outcome?.reason != null) return { ...outcome.reason, stopped };
  if (run.error !== null && run.error.trim() !== '') return { label: null, detail: run.error, stopped };
  return outcome?.state === 'failed' ? { label: NO_REASON_RECORDED, detail: null, stopped } : null;
};

export const reasonLine = ({ label, detail }: FailureReason): string => {
  const line = detail === null ? null : firstLine(detail);
  return label === null ? (line ?? '') : line === null || line === '' ? label : `${label}: ${line}`;
};

export const runStateOf = (status: RunStatus, outcome: RunOutcome | null): DispatchState =>
  outcome !== null ? outcome.state : status === 'running' ? 'running' : status === 'success' ? 'done' : 'failed';

const STATUS_BESIDE_OUTCOME: Partial<Record<RunStatus, string>> = { error: 'harness error', interrupted: 'interrupted', exceeded: 'exceeded' };

export const statusBesideOutcome = (status: RunStatus): string | null => STATUS_BESIDE_OUTCOME[status] ?? null;
