import { html } from 'hono/html';
import type { RunSpend } from '@forge/shared';
import { formatTotal } from './format.ts';
import { SPEND_BASES } from './spend-chart.ts';
import { PARTIAL_BADGE, pendingBadge, renderTile, renderUnconfirmedTotal, type Rendered } from './views/shared.ts';

const SPEND_PENDING_TITLE = 'Includes running workloads, at their cost so far, and estimates for generations not yet billed';

const share = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

const sumOf = (spend: RunSpend[], of: (workload: RunSpend) => number): number => spend.reduce((total, workload) => total + of(workload), 0);

const renderSpendTile = (spend: RunSpend[], { basis, label, listPrice }: (typeof SPEND_BASES)[number]): Rendered => {
  const shown = spend.filter((workload) => workload.listPrice === listPrice);
  const merged = shown.filter((workload) => workload.pullRequestState === 'merged');
  const spentOf = ({ costUsd, unconfirmedUsd }: RunSpend): number => costUsd - unconfirmedUsd;
  const total = sumOf(shown, spentOf);
  const unconfirmed = sumOf(shown, ({ unconfirmedUsd }) => unconfirmedUsd);
  const pending = shown.some((workload) => workload.pending);
  const pullRequests = new Set(merged.map(({ pullRequestKey }) => pullRequestKey)).size;
  return renderTile(
    `spend-${basis}`,
    label,
    html`<span data-metric="total">${formatTotal(total)}</span>${renderUnconfirmedTotal(unconfirmed)}${pending ? pendingBadge(SPEND_PENDING_TITLE) : ''}${shown.some((workload) => workload.partial) ? PARTIAL_BADGE : ''}`,
    html`${listPrice ? 'Not billed · ' : ''}<span data-metric="merged-share">${total === 0 ? 'n/a' : share.format(sumOf(merged, spentOf) / total)} merged</span> · <span data-metric="per-merged-pr">${pullRequests === 0 ? 'n/a' : formatTotal(total / pullRequests)} all spend per merged PR</span>`,
  );
};

export const renderSpendTiles = (spend: RunSpend[]): Rendered =>
  html`<section class="mb-4" data-spend-tiles aria-label="Spend totals">
    <div class="flex flex-wrap items-stretch gap-3">${SPEND_BASES.map((basis) => renderSpendTile(spend, basis))}</div>
    <p class="m-0 mt-2 text-[0.8rem] text-muted" data-spend-tiles-note>All spend per merged PR divides a tile's total, from workloads of every Kind, by the merged pull requests those workloads worked on. The cohort table's cost per merged PR covers only the chosen Kind.</p>
  </section>`;
