import type { DispatchRecord, RunPullRequestWorkload } from '@forge/shared';

const WORKLOAD_KIND_LABEL = { revision: 'revision', 'conflict-resolution': 'conflict resolution' } as const;

export const workloadKindOf = (runWorkload: RunPullRequestWorkload | undefined, dispatch: DispatchRecord | undefined, diagnosis: boolean): string | null =>
  diagnosis ? 'diagnosis' : runWorkload !== undefined ? WORKLOAD_KIND_LABEL[runWorkload.kind] : dispatch !== undefined ? 'dispatch' : null;
