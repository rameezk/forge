import { autoMergeCandidates, autoMergeStatus, pullRequestSampled, RISK_LEVELS, ticketKey, type FailingGate, type GradingAttempt, type RecordedRiskGrade, type RiskLevel, type Store } from '@forge/shared';

export type PullRequestRisk = RecordedRiskGrade | GradingAttempt | 'grading' | null;

export interface PullRequestReview {
  risk: PullRequestRisk;
  held: boolean;
  sampled: boolean;
  paused: boolean;
  gates: readonly FailingGate[];
}

export interface PullRequestReviewSettings {
  gradingRepositories: readonly string[];
  autoMergeRepositories: readonly string[];
}

export interface PullRequestReviews {
  of(repository: string, number: number): PullRequestReview;
  recordedGrade(repository: string, number: number): RecordedRiskGrade | null;
}

export const runnerUpOf = ({ level, probabilities }: RecordedRiskGrade): RiskLevel =>
  RISK_LEVELS.filter((other) => other !== level).reduce((best, other) => (probabilities[other] > probabilities[best] ? other : best));

export const NO_REVIEW: PullRequestReview = { risk: null, held: false, sampled: false, paused: false, gates: [] };

const keyed = <T extends { repository: string; number: number }>(records: readonly T[]): Map<string, T> =>
  new Map(records.map((record) => [ticketKey(record.repository, record.number), record]));

const keysOf = (records: readonly { repository: string; number: number }[]): Set<string> =>
  new Set(records.map(({ repository, number }) => ticketKey(repository, number)));

const pausedPullRequests = (store: Store, repositories: readonly string[], now: string): Set<string> => {
  if (repositories.length === 0 || autoMergeStatus(store).state !== 'paused') return new Set();
  return keysOf(autoMergeCandidates(store, repositories, now).filter(({ repository, number }) => pullRequestSampled(store, repository, number) !== true));
};

export const pullRequestReviews = (store: Store, settings: PullRequestReviewSettings, at: string): PullRequestReviews => {
  const grading = new Set(settings.gradingRepositories);
  const grades = keyed(store.grades.currentRiskGrades());
  const attempts = keyed(store.grades.currentGradingAttempts());
  const holds = keysOf(store.autoMerge.heldPullRequests());
  const sampled = keysOf(store.autoMerge.sampledPullRequests());
  const paused = pausedPullRequests(store, settings.autoMergeRepositories, at);
  const gates = new Map(
    store.autoMerge
      .currentFailingGates()
      .filter(({ repository }) => settings.autoMergeRepositories.includes(repository))
      .map(({ repository, number, gates: failing }) => [ticketKey(repository, number), failing]),
  );
  return {
    of: (repository, number) => {
      const key = ticketKey(repository, number);
      return {
        risk: grading.has(repository) ? (grades.get(key) ?? attempts.get(key) ?? 'grading') : null,
        held: holds.has(key),
        sampled: sampled.has(key),
        paused: paused.has(key),
        gates: gates.get(key) ?? [],
      };
    },
    recordedGrade: (repository, number) => grades.get(ticketKey(repository, number)) ?? null,
  };
};
