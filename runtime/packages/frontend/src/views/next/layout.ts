import { QUEUE_PATH } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { NextDisplay } from '../../display.ts';
import { INSIGHTS_TABS, TAB_LABELS } from '../../insights-tabs.ts';
import { renderAttentionBand } from './attention-band.ts';
import { renderForgeStatus } from './forge-status.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export type NextPage = 'overview';

const PAGES: { page: NextPage | null; href: string; label: string }[] = [
  { page: 'overview', href: '/next', label: 'Overview' },
  { page: null, href: '/', label: 'Board' },
  { page: null, href: QUEUE_PATH, label: 'Queue' },
  { page: null, href: '/workloads', label: 'Workloads' },
  { page: null, href: '/insights', label: 'Insights' },
];

const MENU_LINK = 'block rounded-md px-3 py-1.5 no-underline hover:bg-raised';

const menuLink = (href: string, label: string, current: boolean): Html =>
  current
    ? html`<a href="${href}" aria-current="page" class="${MENU_LINK} bg-raised font-semibold text-fg">${label}</a>`
    : html`<a href="${href}" class="${MENU_LINK} text-muted hover:text-fg">${label}</a>`;

const renderInsightsViews = (): Html =>
  html`<ul aria-label="Insights views" class="m-0 mt-0.5 ml-3 flex list-none flex-col gap-0.5 border-l border-line p-0 pl-1.5 text-[0.95em]">
    ${INSIGHTS_TABS.map((tab) => html`<li>${menuLink(`/insights?tab=${tab}`, TAB_LABELS[tab], false)}</li>`)}
  </ul>`;

const renderMenuBar = (current: NextPage): Html =>
  html`<nav data-menu-bar aria-label="Main" class="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
    <ul class="m-0 flex list-none flex-col gap-0.5 p-0">
      ${PAGES.map(({ page, href, label }) => html`<li>${menuLink(href, label, page === current)}${href === '/insights' ? renderInsightsViews() : ''}</li>`)}
    </ul>
  </nav>`;

const LIVE_INDICATOR = "inline-flex items-center gap-1.5 before:size-1.5 before:rounded-full before:bg-current before:content-[''] data-[state=live]:before:bg-landed data-[state=reconnecting]:before:bg-held";

const renderRailFoot = ({ timeZone, version, deploy }: NextDisplay, currentUiHref: string): Html =>
  html`<div data-rail-foot class="flex shrink-0 flex-col items-start gap-1.5 border-t border-line px-5 py-4 text-xs text-muted">
    <span id="live" role="status" data-live${version === undefined ? '' : html` data-version="${version}"`} hidden class="${LIVE_INDICATOR}"></span>
    <span>Times in <span class="text-fg">${timeZone}</span></span>
    ${renderForgeStatus(deploy ?? null)}
    <a href="${currentUiHref}" data-ui-switch class="rounded-sm text-fg underline decoration-line-strong underline-offset-3">Back to the current UI</a>
  </div>`;

const renderRail = (current: NextPage, display: NextDisplay, currentUiHref: string): Html =>
  html`<aside data-rail class="flex flex-col border-line bg-surface lg:sticky lg:top-0 lg:h-dvh lg:self-start lg:border-r">
    <a href="/next" class="flex shrink-0 items-center gap-2.5 px-5 py-4 text-base font-extrabold tracking-tight text-fg no-underline"><img src="${display.assets.logo}" alt="" width="28" height="28" class="size-7" />Forge</a>
    ${renderMenuBar(current)}
    ${renderRailFoot(display, currentUiHref)}
  </aside>`;

export const nextLayout = (title: string, current: NextPage, currentUiHref: string, display: NextDisplay, body: Html): Html =>
  html`<!doctype html>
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
      <body class="min-h-dvh bg-bg text-[13px] text-fg lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] min-[150rem]:grid-cols-[15rem_minmax(0,1fr)]">
        ${renderRail(current, display, currentUiHref)}
        <div class="min-w-0">
          <main>
            ${renderAttentionBand(display)}
            <div class="px-4 py-5 lg:px-6">${body}</div>
          </main>
        </div>
      </body>
    </html>`;
