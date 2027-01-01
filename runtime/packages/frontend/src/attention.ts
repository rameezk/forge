import { PAUSE_BAR_PERCENT, type AttentionItemView, type AutoMergeStatus, type RepositoryProblems } from '@forge/shared';
import type { DeployStatus } from './deploy-status.ts';
import { formatRate } from './format.ts';
import { needsOperator, type GradingAttention } from './grading.ts';

export const GRADING_STATUS_HREF = '/insights?tab=risk#grading-status';

export const AUTO_MERGE_STATUS_HREF = '/insights?tab=risk#auto-merge';

export const LOW_DISK_HREF = '/#low-disk';

export const DEPLOY_ERROR_HREF = '/#deploy-error';

export const BUMP_ERROR_HREF = '/#bump-error';

export const areBranchRulesFailing = (branchRules: string[] | null): branchRules is string[] => branchRules !== null && branchRules.length > 0;

export const laneId = (repository: string): string => `lane-${repository}`;

export const laneHref = (repository: string): string => `/#${encodeURIComponent(laneId(repository))}`;

export interface AttentionInput {
  lowDisk: boolean;
  deploy: DeployStatus | null;
  grading: GradingAttention | null;
  autoMergePause: AutoMergeStatus | null;
  repositories: readonly RepositoryProblems[];
}

export const attentionItems = ({ lowDisk, deploy, grading, autoMergePause, repositories }: AttentionInput): AttentionItemView[] => {
  const failure = grading === null ? null : needsOperator(grading);
  return [
    ...(lowDisk ? [{ kind: 'low-disk' as const, repository: null, message: 'New work is held because disk storage is low.', since: null, dashboard: LOW_DISK_HREF }] : []),
    ...(deploy?.error == null ? [] : [{ kind: 'deploy-failed' as const, repository: null, message: deploy.error, since: deploy.errorSince, dashboard: DEPLOY_ERROR_HREF }]),
    ...(deploy?.bumpError == null ? [] : [{ kind: 'forge-bump-failed' as const, repository: null, message: `Forge bump: ${deploy.bumpError}`, since: deploy.bumpErrorSince, dashboard: BUMP_ERROR_HREF }]),
    ...(grading === null || failure === null
      ? []
      : [{ kind: 'grading-failing' as const, repository: null, message: `Grading needs attention - ${failure.category}: ${failure.message}`, since: grading.status.failingSince, dashboard: GRADING_STATUS_HREF }]),
    ...(autoMergePause === null
      ? []
      : [
          {
            kind: 'auto-merge-paused' as const,
            repository: null,
            message: `Auto-merge is paused - ${formatRate(autoMergePause.heldUp / autoMergePause.judged)} held up (${autoMergePause.heldUp} of ${autoMergePause.judged} human-reviewed trivial and low grades), below the ${PAUSE_BAR_PERCENT}% bar. Eligible pull requests wait for review.`,
            since: autoMergePause.since,
            dashboard: AUTO_MERGE_STATUS_HREF,
          },
        ]),
    ...repositories.flatMap(({ repository, github, lastError, failingSince, branchRules, branchRulesSince }): AttentionItemView[] => [
      ...(lastError === null ? [] : [{ kind: 'poll-failed' as const, repository, message: `${github}: last poll failed: ${lastError.message}`, since: failingSince, dashboard: laneHref(repository) }]),
      ...(!areBranchRulesFailing(branchRules)
        ? []
        : [{ kind: 'branch-rules-failing' as const, repository, message: `${github}: no new work starts until a sync finds its default branch rules passing: ${branchRules.join('; ')}`, since: branchRulesSince, dashboard: laneHref(repository) }]),
    ]),
  ];
};
