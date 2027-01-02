import type { RunRecord } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatBudget, formatCost, formatSpend } from '../../format.ts';
import { ESTIMATED_TITLE, PENDING_TITLE, SUBSCRIPTION_TITLE, UNBILLABLE_TITLE, UNCONFIRMED_ESTIMATE_TITLE, UNCONFIRMED_TITLE } from '../../run-wording.ts';
import { badge, pending } from './common.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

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
