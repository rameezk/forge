import { autoMergeStateOf, PAUSE_WINDOW, type AutoMergeState, type AutoMergeStatus } from './auto-merge-status.ts';
import { riskGradeFromRow, type RecordedRiskGrade, type RiskGradeRow } from './store/grades.ts';
import type { Store } from './store/store.ts';

export interface CandidateFacts {
  grade: RecordedRiskGrade;
  draft: boolean;
  mergeable: boolean;
  feedbackOpen: boolean;
  workloadRunning: boolean;
}

export const candidatesWithFacts = (store: Store, repositories: readonly string[], now: string): CandidateFacts[] =>
  store
    .read<RiskGradeRow & { watch_draft: number | null; watch_mergeable: string | null; watch_newest: string | null }>(
      `SELECT risk_grades.*,
        feedback_watches.draft AS watch_draft,
        feedback_watches.mergeable AS watch_mergeable,
        feedback_watches.newest AS watch_newest
      FROM risk_grades
      JOIN feedback_watches USING (repository, number, head_sha)
      WHERE risk_grades.outcome = 'open'
        AND risk_grades.level IN ('trivial', 'low')
        AND risk_grades.uncertain = 0
        AND risk_grades.repository IN (SELECT value FROM json_each($repositories))
        AND NOT EXISTS (
          SELECT 1 FROM auto_merge_samples
          WHERE auto_merge_samples.repository = risk_grades.repository
            AND auto_merge_samples.number = risk_grades.number
            AND auto_merge_samples.sampled = 1
            AND auto_merge_samples.announced = 1
        )
      ORDER BY risk_grades.repository, risk_grades.number`,
      { repositories: JSON.stringify(repositories) },
    )
    .map((row) => {
      const grade = riskGradeFromRow(row);
      return {
        grade,
        draft: row.watch_draft === 1,
        mergeable: row.watch_mergeable !== null && row.watch_draft !== null,
        feedbackOpen: row.watch_newest !== null,
        workloadRunning: store.autoMerge.workloadRunning(grade.repository, grade.number, now),
      };
    });

export const awaitsAPerson = ({ draft, feedbackOpen }: Pick<CandidateFacts, 'draft' | 'feedbackOpen'>): boolean => draft || feedbackOpen;

export const autoMergeCandidates = (store: Store, repositories: readonly string[], now: string): RecordedRiskGrade[] =>
  candidatesWithFacts(store, repositories, now)
    .filter((facts) => !awaitsAPerson(facts) && facts.mergeable && !facts.workloadRunning)
    .map(({ grade }) => grade);

export const pullRequestSampled = (store: Store, repository: string, number: number): boolean | null => {
  const [row] = store.read<{ sampled: number }>(
    `SELECT sampled FROM auto_merge_samples WHERE repository = $repository AND number = $number`,
    { repository, number },
  );
  return row === undefined ? null : row.sampled === 1;
};

export const drawSample = (
  store: Store,
  repository: string,
  number: number,
  draw: () => boolean,
  at: string,
  forced = false,
): boolean => {
  const known = pullRequestSampled(store, repository, number);
  if (known === true || (known === false && !forced)) return known;
  const sampled = forced || draw();
  store.autoMerge.recordSample(repository, number, sampled, at);
  return sampled;
};

interface SettledOutcome {
  outcome: string;
  supersede_cause: string | null;
  outcome_at: string;
}

const judgedOutcome = ({ outcome, supersede_cause }: SettledOutcome): boolean =>
  outcome === 'merged' || outcome === 'closed' || (outcome === 'superseded' && supersede_cause !== 'conflict-resolution');

export const autoMergeStatus = (store: Store): AutoMergeStatus => {
  const [current] = store.read<{ fingerprint: string }>(
    'SELECT fingerprint FROM risk_grades ORDER BY graded_at DESC, rowid DESC LIMIT 1',
  );
  const fingerprint = current?.fingerprint ?? null;
  const settled = store.read<SettledOutcome>(
    `SELECT outcome, supersede_cause, outcome_at FROM risk_grades
    WHERE fingerprint = $fingerprint AND level IN ('trivial', 'low') AND outcome <> 'open'
    ORDER BY outcome_at ASC, rowid ASC`,
    { fingerprint },
  );
  const window: boolean[] = [];
  let heldUp = 0;
  let began: string | null = null;
  let counts = { settled: 0, heldUp: 0, judged: 0 };
  let state: AutoMergeState = 'warming-up';
  for (const outcome of settled) {
    if (judgedOutcome(outcome)) {
      const merged = outcome.outcome === 'merged';
      window.push(merged);
      if (merged) heldUp += 1;
      if (window.length > PAUSE_WINDOW && window.shift() === true) heldUp -= 1;
    }
    counts = { settled: counts.settled + 1, heldUp, judged: window.length };
    const before = state;
    state = autoMergeStateOf(counts);
    if (state !== 'paused') began = null;
    else if (before !== 'paused') began = outcome.outcome_at;
  }
  return { ...counts, state, since: state === 'paused' ? began : null };
};
