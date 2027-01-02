import type { RunRecord } from '@forge/shared';
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatBudget, formatCost, formatSpend } from '../../format.ts';
import { ESTIMATED_TITLE, PENDING_TITLE, SUBSCRIPTION_TITLE, UNBILLABLE_TITLE, UNCONFIRMED_ESTIMATE_TITLE, UNCONFIRMED_TITLE } from '../../run-wording.ts';
import { CHIP } from './common.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export const pending = html`<span class="font-normal italic text-muted">pending</span>`;

export const notRecorded = html`<span class="font-normal italic text-muted">not recorded</span>`;

export const badge = (name: string, title: string): Html =>
  html`<wbr><span class="${CHIP} ${name === 'unconfirmed' ? 'text-held' : 'text-fg'}" data-badge="${name}" title="${raw(title)}">${name}</span>`;

export const renderCostValue = (run: RunRecord, unbillable = false): Html => {
  if (run.costStatus === 'subscription') return badge('subscription', SUBSCRIPTION_TITLE);
  const withBudget = run.endTime === null && run.maxCostUsd !== null ? run.maxCostUsd : null;
  if (withBudget === null && run.costStatus === 'pending' && !run.costEstimated && run.costUsd === 0) return pending;
  const estimate = run.unconfirmedEstimateUsd > 0
    ? html` <wbr>+ <span data-unconfirmed-estimate title="${UNCONFIRMED_ESTIMATE_TITLE}">~${formatCost(run.unconfirmedEstimateUsd)} unconfirmed estimate</span>`
    : '';
  const billed = withBudget !== null
    ? html`<span data-spend>${formatSpend(run.costUsd)} / ${formatBudget(withBudget)}</span>`
    : estimate === '' ? formatCost(run.costUsd) : html`${formatCost(run.costUsd)} billed`;
  return html`${billed}${estimate}${run.costEstimated ? badge('estimated', ESTIMATED_TITLE) : run.costStatus === 'pending' ? badge('pending', PENDING_TITLE) : ''}${run.costStatus === 'unconfirmed' ? badge('unconfirmed', unbillable ? UNBILLABLE_TITLE : UNCONFIRMED_TITLE) : ''}`;
};
