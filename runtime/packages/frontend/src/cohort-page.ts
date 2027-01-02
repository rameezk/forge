import { cohortHref, noFailures, UNKNOWN_COHORT, type CohortFailures, type ConfigFingerprint, type Store } from '@forge/shared';

export interface CohortConfig {
  hash: string;
  fingerprint: ConfigFingerprint;
}

export interface CohortPage {
  current: CohortConfig;
  against: CohortConfig | null;
  cohorts: CohortConfig[];
  failures: CohortFailures;
}

export const UNKNOWN_COHORT_NOTE = 'These workloads were recorded before fingerprints existed, so their config is not known and there is nothing to compare.';

export const UNKNOWN_COHORT_PATH = cohortHref(UNKNOWN_COHORT);

export const cohortPagePath = ({ current, against }: CohortPage): string =>
  `${cohortHref(current.hash)}${against === null ? '' : `?against=${against.hash}`}`;

export const readCohortPage = (store: Store, hash: string, againstHash: string): CohortPage | null => {
  const fingerprint = store.runs.getCohortFingerprint(hash);
  if (fingerprint === null) return null;
  const against = againstHash === hash ? null : store.runs.getCohortFingerprint(againstHash);
  return {
    current: { hash, fingerprint },
    against: against === null ? null : { hash: againstHash, fingerprint: against },
    cohorts: store.runs.listCohortFingerprints(),
    failures: store.insights.listCohorts({ kind: 'all', includeManual: false }).find((cohort) => cohort.hash === hash)?.failures ?? noFailures(),
  };
};
