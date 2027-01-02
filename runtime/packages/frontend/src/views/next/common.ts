import { isGithubUrl, type DispatchState, type PullRequestRecord, type PullRequestState, type RunStatus, type TicketTitle } from '@forge/shared';
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { STATUS_TITLE } from '../../run-wording.ts';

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
