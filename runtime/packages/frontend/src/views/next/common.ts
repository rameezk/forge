import { isGithubUrl, type DispatchState, type PullRequestRecord, type PullRequestState, type RunRecord, type RunStatus, type TicketTitle } from '@forge/shared';
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatBudget, formatCost, formatSpend } from '../../format.ts';
import type { Cost } from '../../run-page.ts';
import { ESTIMATED_TITLE, PENDING_TITLE, STATUS_TITLE, SUBSCRIPTION_TITLE, UNBILLABLE_TITLE, UNCONFIRMED_ESTIMATE_TITLE, UNCONFIRMED_TITLE } from '../../run-wording.ts';

export const LINK = 'rounded-sm text-fg underline decoration-line-strong underline-offset-3 hover:decoration-fg';

export const CHIP = 'inline-flex shrink-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold';

export const STATUS_TEXT: Record<RunStatus, string> = {
  success: 'text-landed',
  error: 'text-problem',
  running: 'text-forge',
  interrupted: 'text-held',
  exceeded: 'text-held',
};

export const renderStatusChip = (status: RunStatus, label: string = status): HtmlEscapedString | Promise<HtmlEscapedString> =>
  html`<span class="${CHIP} ${STATUS_TEXT[status]}" data-status="${status}" title="${STATUS_TITLE[status]}">${label}</span>`;

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export const OUTCOME_TEXT: Record<DispatchState, string> = {
  running: 'text-forge',
  done: 'text-landed',
  failed: 'text-problem',
};

export const externalLink = (url: string, label: string): Html | string =>
  isGithubUrl(url) ? html`<a href="${url}" target="_blank" rel="noopener noreferrer" class="${LINK}">${label}</a>` : label;

const PULL_REQUEST_TEXT: Record<PullRequestState, string> = { open: 'text-fg', merged: 'text-landed', closed: 'text-held' };

export const renderPullRequestState = ({ url, number, state }: Pick<PullRequestRecord, 'url' | 'number' | 'state'>): Html =>
  html`${externalLink(url, `#${number}`)} <span class="${CHIP} ${PULL_REQUEST_TEXT[state]}" data-pull-request-state="${state}">${state}</span>`;

export const renderSpecLine = ({ title, spec }: TicketTitle): Html | '' => {
  if (spec === null) return '';
  const label = spec.title === title ? `Spec #${spec.number}` : `Spec #${spec.number} ${spec.title}`;
  return html`<p class="m-0 mt-1 break-words text-xs text-muted" data-ticket-spec>${externalLink(spec.url, label)}</p>`;
};

export const runHref = (runId: string): string => `/next/runs/${encodeURIComponent(runId)}`;

export const pending = html`<span class="font-normal italic text-muted">pending</span>`;

export const notRecorded = html`<span class="font-normal italic text-muted">not recorded</span>`;

export const badge = (name: string, title: string): Html =>
  html`<wbr><span class="${CHIP} ${name === 'unconfirmed' ? 'text-held' : 'text-fg'}" data-badge="${name}" title="${raw(title)}">${name}</span>`;

export const renderCost = (cost: Cost, { unbillable = false, budget = null }: { unbillable?: boolean; budget?: number | null } = {}): Html => {
  if (cost.costStatus === 'subscription') return badge('subscription', SUBSCRIPTION_TITLE);
  if (budget === null && cost.costStatus === 'pending' && !cost.costEstimated && cost.costUsd === 0) return pending;
  const estimate = cost.unconfirmedEstimateUsd > 0
    ? html` <wbr>+ <span data-unconfirmed-estimate title="${UNCONFIRMED_ESTIMATE_TITLE}">~${formatCost(cost.unconfirmedEstimateUsd)} unconfirmed estimate</span>`
    : '';
  const billed = budget !== null
    ? html`<span data-spend>${formatSpend(cost.costUsd)} / ${formatBudget(budget)}</span>`
    : estimate === '' ? formatCost(cost.costUsd) : html`${formatCost(cost.costUsd)} billed`;
  return html`${billed}${estimate}${cost.costEstimated ? badge('estimated', ESTIMATED_TITLE) : cost.costStatus === 'pending' ? badge('pending', PENDING_TITLE) : ''}${cost.costStatus === 'unconfirmed' ? badge('unconfirmed', unbillable ? UNBILLABLE_TITLE : UNCONFIRMED_TITLE) : ''}`;
};

export const renderRunCost = (run: RunRecord, unbillable = false): Html =>
  renderCost(run, { unbillable, budget: run.endTime === null ? run.maxCostUsd : null });
