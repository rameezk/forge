import { html } from 'hono/html';
import { isGithubUrl, type DispatchRecord, type PullRequestWorkloadRecord, type RunPullRequestWorkload, type RunTicket, type TicketTitle } from '@forge/shared';
import { workloadKindOf } from '../workload-kind.ts';
import { externalLink, renderRunTicket, type Rendered } from './shared.ts';

export interface RunNames {
  pullRequestWorkloads: ReadonlyMap<string, RunPullRequestWorkload>;
  dispatches: ReadonlyMap<string, DispatchRecord>;
  diagnoses: ReadonlySet<string>;
  titles: ReadonlyMap<string, TicketTitle>;
}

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
