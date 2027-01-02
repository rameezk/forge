import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { AttentionItemView } from '@forge/shared';
import { attentionItems, type AttentionInput } from '../../attention.ts';
import type { Display } from '../../display.ts';
import { formatElapsed, formatStarted } from '../../format.ts';
import { needsOperator } from '../../grading.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const ROW = 'm-0 flex scroll-mt-4 items-start gap-2.5';

const ALERT_ICON = html`<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" class="mt-0.5 shrink-0 fill-none stroke-problem stroke-[1.5]"><path d="M8 2.5 L14 13 H2 Z" /><path d="M8 6.5 V9.5" /><circle cx="8" cy="11.3" r="0.6" /></svg>`;

const row = (attributes: Html, message: Html): Html =>
  html`<p ${attributes} class="${ROW}">${ALERT_ICON}<span class="min-w-0 break-words whitespace-pre-line">${message}</span></p>`;

const timestamp = (iso: string, timeZone: string): Html =>
  html`<time datetime="${iso}" title="${iso}" class="whitespace-nowrap">${formatStarted(iso, timeZone)}</time>`;

const gradingSucceeded = ({ grading }: AttentionInput): Html | string => {
  const lastSucceededAt = grading?.status.lastSucceededAt ?? null;
  return lastSucceededAt === null
    ? 'Grading has not succeeded yet'
    : html`Grading last succeeded <span data-elapsed-since="${lastSucceededAt}">${formatElapsed((grading?.now ?? 0) - Date.parse(lastSucceededAt))}</span> ago`;
};

const renderRow = (item: AttentionItemView, input: AttentionInput, timeZone: string): Html => {
  const began = item.since === null ? '' : html` Began ${timestamp(item.since, timeZone)}.`;
  const href = item.dashboard.startsWith('/#') ? `/next/board${item.dashboard.slice(1)}` : item.dashboard;
  const link = (label: string): Html => html`<a href="${href}" class="rounded-sm font-semibold text-problem underline">${label}</a>`;
  switch (item.kind) {
    case 'low-disk':
      return row(html`id="low-disk" data-low-disk`, html`${item.message}`);
    case 'deploy-failed':
      return row(html`id="deploy-error" data-deploy-error`, html`${item.message}${began}`);
    case 'forge-bump-failed':
      return row(html`id="bump-error" data-bump-error`, html`${item.message}${began}`);
    case 'grading-failing': {
      const failure = input.grading == null ? null : needsOperator(input.grading);
      return row(html`data-grading-attention data-grading-failing="${failure?.category ?? ''}"`, html`${item.message}. ${gradingSucceeded(input)}.${began} ${link('See grading')}`);
    }
    case 'auto-merge-paused':
      return row(html`data-auto-merge-paused`, html`${item.message}${began} ${link('See auto-merge')}`);
    case 'poll-failed': {
      const problems = input.repositories.find(({ repository }) => repository === item.repository);
      const error = problems?.lastError;
      return row(html`data-poll-failed="${item.repository}"`, html`${problems?.github}: last poll failed ${error == null ? '' : timestamp(error.failedAt, timeZone)}: ${error?.message}${began} ${link('See lane')}`);
    }
    case 'branch-rules-failing':
      return row(html`data-branch-rules-failing="${item.repository}"`, html`${item.message}${began} ${link('See lane')}`);
  }
};

export const renderAttentionBand = ({ timeZone, lowDisk = false, deploy = null, grading = null, autoMergePause = null, repositories = [] }: Display): Html | '' => {
  const input: AttentionInput = { lowDisk, deploy, grading, autoMergePause, repositories };
  const rows = attentionItems(input).map((item) => renderRow(item, input, timeZone));
  return rows.length === 0 ? '' : html`<section data-attention-band aria-label="Needs attention" class="flex flex-col gap-1 border-b border-line bg-problem-soft px-4 py-2.5 text-xs leading-5 text-fg lg:px-6">${rows}</section>`;
};
