import { html } from 'hono/html';
import { isGithubUrl, type DispatchRecord, type PullRequestWorkloadRecord, type RunPullRequestWorkload, type RunTicket, type TicketTitle } from '@forge/shared';
import { externalLink, renderRunTicket, type Rendered } from './shared.ts';

export interface RunNames {
  pullRequestWorkloads: ReadonlyMap<string, RunPullRequestWorkload>;
  dispatches: ReadonlyMap<string, DispatchRecord>;
  diagnoses: ReadonlySet<string>;
  titles: ReadonlyMap<string, TicketTitle>;
}

const WORKLOAD_KIND_LABEL = { revision: 'revision', 'conflict-resolution': 'conflict resolution' } as const;

export const workloadKindOf = (runWorkload: RunPullRequestWorkload | undefined, dispatch: DispatchRecord | undefined, diagnosis: boolean): string | null =>
  diagnosis ? 'diagnosis' : runWorkload !== undefined ? WORKLOAD_KIND_LABEL[runWorkload.kind] : dispatch !== undefined ? 'dispatch' : null;

const renderRunPullRequest = (pullRequestWorkload: PullRequestWorkloadRecord | undefined): Rendered =>
  pullRequestWorkload === undefined
    ? ''
    : html`<span class="text-muted">${pullRequestWorkload.repository}</span> ${isGithubUrl(pullRequestWorkload.url)
    ? externalLink(pullRequestWorkload.url, `PR #${pullRequestWorkload.number}`)
    : html`PR #${pullRequestWorkload.number}`}`;

export const renderWorkloadCell = (
  ticket: RunTicket | null,
  runWorkload: RunPullRequestWorkload | undefined,
  dispatch: DispatchRecord | undefined,
  diagnosis: boolean,
  { beside = '', title = '' }: { beside?: Rendered; title?: Rendered } = {},
): Rendered => {
  const pullRequestWorkload = runWorkload?.workload;
  if (ticket === null && pullRequestWorkload === undefined) return html`<span class="text-muted">manual</span>`;
  const kind = workloadKindOf(runWorkload, dispatch, diagnosis);
  return html`<span class="block">${renderRunTicket(ticket)} ${renderRunPullRequest(pullRequestWorkload)}${beside}</span>${title}${kind === null ? '' : html`<span class="block text-[0.85rem] text-muted" data-workload-kind>${kind}</span>`}`;
};
