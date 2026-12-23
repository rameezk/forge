import { autoMergeCandidates, autoMergeStatus, awaitsAPerson, candidatesWithFacts, pullRequestSampled, RETRIED_GRADING_FAILURES, RISK_LEVELS, ticketKey, type AutoMergeOutlook, type FailingGate, type GateKey, type GradingAttempt, type RecordedRiskGrade, type RiskLevel, type Store } from '@forge/shared';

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
  feedbackRepositories: readonly string[];
}

export interface PullRequestReviews {
  of(repository: string, number: number): PullRequestReview;
  recordedGrade(repository: string, number: number): RecordedRiskGrade | null;
  outlook(repository: string, number: number): AutoMergeOutlook;
}

const WAITS_ONLY_ON: readonly GateKey[] = ['checks-pending', 'mergeability', 'working'];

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
  const optedIn = new Set(settings.autoMergeRepositories);
  let live: boolean | undefined;
  let candidates: Map<string, ReturnType<typeof candidatesWithFacts>[number]> | undefined;
  const candidateOf = (repository: string, number: number) => {
    candidates ??= new Map(candidatesWithFacts(store, settings.autoMergeRepositories, at).map((facts) => [ticketKey(facts.grade.repository, facts.grade.number), facts]));
    return candidates.get(ticketKey(repository, number));
  };
  const review = (repository: string, number: number): PullRequestReview => {
    const key = ticketKey(repository, number);
    return {
      risk: grading.has(repository) ? (grades.get(key) ?? attempts.get(key) ?? 'grading') : null,
      held: holds.has(key),
      sampled: sampled.has(key),
      paused: paused.has(key),
      gates: gates.get(key) ?? [],
    };
  };
  return {
    outlook: (repository, number) => {
      const { risk, held, sampled: drawn, paused: isPaused, gates: failing } = review(repository, number);
      if (held) return 'held';
      if (drawn) return 'sampled';
      if (isPaused) return 'paused';
      if (!optedIn.has(repository)) return 'none';
      const facts = candidateOf(repository, number);
      if (risk === 'grading' || (risk !== null && 'category' in risk && RETRIED_GRADING_FAILURES.includes(risk.category))) return 'undecided';
      if (facts === undefined || awaitsAPerson(facts)) return 'none';
      const verdict = store.autoMerge.autoMergeVerdict(repository, number, facts.grade.headSha);
      if (verdict === null) return 'undecided';
      if (verdict.verdict.kind !== 'waits') return 'none';
      if (!failing.every(({ key: gate }) => WAITS_ONLY_ON.includes(gate))) return 'none';
      live ??= autoMergeStatus(store).state === 'live';
      return live ? 'will-auto-merge' : 'none';
    },
    of: review,
    recordedGrade: (repository, number) => grades.get(ticketKey(repository, number)) ?? null,
  };
};
