import { QUEUE_PATH } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { NextDisplay } from '../../display.ts';
import { INSIGHTS_TABS, TAB_LABELS } from '../../insights-tabs.ts';
import { renderActivityStrip } from './activity-strip.ts';
import { renderAttentionBand } from './attention-band.ts';
import { renderRailReadings } from './box-readings.ts';
import { renderForgeStatus } from './forge-status.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export type NextPage = 'overview' | 'board' | 'workloads';

const PAGES: { page: NextPage | null; href: string; label: string }[] = [
  { page: 'overview', href: '/next', label: 'Overview' },
  { page: 'board', href: '/next/board', label: 'Board' },
  { page: null, href: QUEUE_PATH, label: 'Queue' },
  { page: 'workloads', href: '/workloads', label: 'Workloads' },
  { page: null, href: '/insights', label: 'Insights' },
];

const MENU_LINK = 'flex h-tabs items-center justify-center whitespace-nowrap text-[12.5px] no-underline lg:block lg:h-auto lg:rounded-md lg:px-3 lg:py-1.5 lg:text-[length:inherit] lg:hover:bg-raised';
const CURRENT_LINK = 'font-bold text-fg shadow-[inset_0_-2px_0_var(--color-fg)] lg:bg-raised lg:font-semibold lg:shadow-none';
const OTHER_LINK = 'font-medium text-muted hover:text-fg lg:font-normal';

const menuLink = (href: string, label: string, current: boolean): Html =>
  current
    ? html`<a href="${href}" aria-current="page" class="${MENU_LINK} ${CURRENT_LINK}">${label}</a>`
    : html`<a href="${href}" class="${MENU_LINK} ${OTHER_LINK}">${label}</a>`;

const renderInsightsViews = (): Html =>
  html`<ul aria-label="Insights views" class="m-0 mt-0.5 ml-3 hidden list-none flex-col gap-0.5 border-l border-line p-0 pl-1.5 text-[0.95em] lg:flex">
    ${INSIGHTS_TABS.map((tab) => html`<li>${menuLink(`/insights?tab=${tab}`, TAB_LABELS[tab], false)}</li>`)}
  </ul>`;

const renderMenuBar = (current: NextPage): Html =>
  html`<nav data-menu-bar aria-label="Main" class="px-1 max-lg:sticky max-lg:top-masthead max-lg:z-10 max-lg:border-b max-lg:border-line max-lg:bg-surface lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:px-2.5 lg:py-2">
    <ul class="m-0 flex list-none p-0 max-lg:*:flex-auto lg:flex-col lg:gap-0.5">
      ${PAGES.map(({ page, href, label }) => html`<li>${menuLink(href, label, page === current)}${href === '/insights' ? renderInsightsViews() : ''}</li>`)}
    </ul>
  </nav>`;

const RAIL_BACKDROP = "lg:before:col-start-1 lg:before:row-start-1 lg:before:border-r lg:before:border-line lg:before:bg-surface lg:before:content-['']";

const renderPageHeader = (current: NextPage, { assets, counts, activity, version }: NextDisplay): Html =>
  html`<header class="max-lg:contents lg:sticky lg:top-0 lg:z-10 lg:col-start-1 lg:row-start-1 lg:flex lg:h-[calc(100dvh-var(--spacing-rail-foot))] lg:flex-col lg:self-start lg:border-r lg:border-line lg:bg-surface">
    <a href="/next" class="flex h-masthead shrink-0 items-center gap-2 px-3.5 text-base font-extrabold tracking-tight text-fg no-underline max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:self-start lg:h-strip lg:gap-2.5 lg:px-5"><img src="${assets.logo}" alt="" width="28" height="28" class="size-6 lg:size-7" />Forge</a>
    ${renderActivityStrip(counts, activity, version)}
    ${renderMenuBar(current)}
  </header>`;

const renderPageFooter = ({ timeZone, deploy, box }: NextDisplay, currentUiHref: string): Html =>
  html`<footer data-rail-foot class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-3.5 pt-4 pb-5 text-xs text-muted lg:sticky lg:bottom-0 lg:col-start-1 lg:row-start-1 lg:max-h-rail-foot lg:flex-col lg:self-end lg:overflow-y-auto lg:border-r lg:bg-surface lg:flex-nowrap lg:items-start lg:justify-start lg:gap-1.5 lg:px-5 lg:py-4">
    ${renderRailReadings(box)}
    <span>Times in <span class="text-fg">${timeZone}</span></span>
    ${renderForgeStatus(deploy ?? null)}
    <a href="${currentUiHref}" data-ui-switch class="rounded-sm text-fg underline decoration-line-strong underline-offset-3">Back to the current UI</a>
  </footer>`;

const FITS = {
  none: { body: '', column: '', box: '' },
  lg: {
    body: 'lg:h-dvh lg:grid-rows-[minmax(0,1fr)]',
    column: 'lg:flex lg:min-h-0 lg:flex-col',
    box: 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col',
  },
  laptop: {
    body: 'lg:max-ultrawide:h-dvh lg:max-ultrawide:grid-rows-[minmax(0,1fr)]',
    column: 'lg:max-ultrawide:flex lg:max-ultrawide:min-h-0 lg:max-ultrawide:flex-col',
    box: 'lg:max-ultrawide:flex lg:max-ultrawide:min-h-0 lg:max-ultrawide:flex-1 lg:max-ultrawide:flex-col',
  },
  ultrawide: {
    body: '',
    column: 'ultrawide:flex ultrawide:flex-col',
    box: 'ultrawide:flex ultrawide:flex-1 ultrawide:flex-col',
  },
};

export const nextLayout = (title: string, current: NextPage, currentUiHref: string, display: NextDisplay, body: Html, { fits = 'none' }: { fits?: 'lg' | 'laptop' | 'ultrawide' | 'none' } = {}): Html => {
  const fit = FITS[fits];
  return html`<!doctype html>
    <html lang="en" class="scheme-dark">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="dark" />
        <title>${title} | Forge</title>
        <link rel="icon" type="image/svg+xml" href="${display.assets.logo}" />
        <link rel="stylesheet" href="${display.assets.stylesheet}" />
        <style>@font-face{font-family:"JetBrains Mono";src:url("${display.assets.font}") format("woff2");font-weight:100 800}</style>
        <script src="${display.assets.idiomorph}" defer></script>
        <script src="${display.assets.client}" defer></script>
      </head>
      <body class="flex min-h-dvh flex-col bg-bg text-[13px] text-fg lg:grid lg:grid-cols-[var(--spacing-rail)_minmax(0,1fr)] has-data-box-readings:[--spacing-rail-foot:19rem] ${RAIL_BACKDROP} ${fit.body}">
        ${renderPageHeader(current, display)}
        <div class="min-w-0 flex-1 lg:col-start-2 lg:row-start-1 lg:pt-strip ${fit.column}">
          <main class="${fit.box}">
            ${renderAttentionBand(display)}
            <div class="px-4 py-5 lg:px-6 ${fit.box}">${body}</div>
          </main>
        </div>
        ${renderPageFooter(display, currentUiHref)}
      </body>
    </html>`;
};
