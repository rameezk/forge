import type { DispatchState, GradingAttempt, RunPullRequestWorkload, RunStatus, SkillCoverage, RunCounters } from '@forge/shared';
import type { SkillSummary } from './skills.ts';

export const UNCONFIRMED_TITLE = "forge could not confirm OpenRouter's billed cost for every generation, so this may not be the whole cost";

export const UNBILLABLE_TITLE = `${UNCONFIRMED_TITLE}. The harness returned generation ids that are not OpenRouter generation ids, so they cannot be billed.`;

export const ESTIMATED_TITLE = "Includes forge's estimate at OpenRouter's list price for generations not yet billed, replaced as generations are billed";

export const PENDING_TITLE = "Billed by OpenRouter so far. Rises as the run's generations are billed, trailing them by a minute or two.";

export const UNCONFIRMED_ESTIMATE_TITLE = "forge's estimate at OpenRouter's list price for generations billing gave up on. Not billed, and kept apart from the billed cost";

export const SUBSCRIPTION_TITLE = 'Run on a Claude subscription, so not billed per generation';

export const PARTIAL_TITLE = 'Some generations have no list-price equivalent, so the total is understated';

export const LIST_PRICE_TITLE = "What this workload would have cost at the model's list price. Not billed.";

export const UNBILLABLE_IDS_WARNING = 'The harness returned ids that cannot be billed: some generations carry ids that are not OpenRouter generation ids, so their cost is unconfirmed.';

export const unrecognizedModelWarning = (model: string): string =>
  `The pinned Claude Code does not recognize the model ${model}, so this run may have had a smaller context window and output limit.`;

export const OUTCOME_TITLE: Record<DispatchState, string> = {
  running: 'The work is still in progress',
  done: 'The work finished and landed',
  failed: 'The work did not land. The reason is shown below.',
};

export const STATUS_TITLE: Record<RunStatus, string> = {
  success: 'The harness finished cleanly',
  error: 'The harness itself failed before it could finish',
  running: 'The harness is still running',
  interrupted: 'The harness was stopped before it finished',
  exceeded: 'The harness was stopped at its budget or timeout',
};

export const NOT_GRADED_TEXT: Record<GradingAttempt['category'], string> = {
  temporary: 'not graded',
  setup: 'not graded',
  bug: 'not graded',
  declined: 'declined',
  'too-large': 'too large',
};

export const DOWNLOADS = [
  { key: 'transcript', path: 'transcript.jsonl', label: 'Transcript' },
  { key: 'rawEvents', path: 'raw-events', label: 'Raw events' },
  { key: 'requestRecord', path: 'request-record', label: 'Request record' },
] as const;

export const COUNTER_ROWS = [
  { key: 'toolCalls', label: 'Tool calls', attribute: 'data-tool-calls' },
  { key: 'failedToolResults', label: 'Failed tool results', attribute: 'data-failed-tool-results' },
  { key: 'retries', label: 'Retries', attribute: 'data-retries' },
  { key: 'compactions', label: 'Compactions', attribute: 'data-compactions' },
] as const;

export const PULL_REQUEST_WORKLOAD_TERMS: Record<RunPullRequestWorkload['kind'], { term: string; attribute: string }> = {
  revision: { term: 'Revises', attribute: 'data-revised-pull-request' },
  'conflict-resolution': { term: 'Conflict resolution of', attribute: 'data-resolved-pull-request' },
};

export const skillWhere = ({ prompt, parent, subagents }: SkillSummary): string =>
  [
    ...(prompt ? ['prompt'] : []),
    ...(parent ? ['parent'] : []),
    ...(subagents === 0 ? [] : [`${subagents} ${subagents === 1 ? 'subagent' : 'subagents'}`]),
  ].join(', ');

export const partialSkillTitle = ({ coveredLines, totalLines }: SkillCoverage): string =>
  `This load read ${coveredLines} of the skill file's ${totalLines} lines`;

export const partialSkillLabel = ({ coveredLines, totalLines }: SkillCoverage): string =>
  `partial · ${coveredLines}/${totalLines}`;

export const NO_ATTEMPTS_TEXT = 'No attempts have run against this ticket.';

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export const attemptCounterTexts = ({ toolCalls, failedToolResults, retries, compactions }: RunCounters): string[] => [
  plural(toolCalls, 'tool call', 'tool calls'),
  `${failedToolResults} failed`,
  plural(retries, 'retry', 'retries'),
  plural(compactions, 'compaction', 'compactions'),
];
