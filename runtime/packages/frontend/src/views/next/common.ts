import type { RunStatus } from '@forge/shared';
import { html } from 'hono/html';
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
