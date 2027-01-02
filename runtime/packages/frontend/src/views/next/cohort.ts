import { cohortHref, cohortLabel, DIAGNOSIS_CATEGORIES, DIAGNOSIS_CATEGORY_LABELS, type CohortFailures, type ConfigFingerprint } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { cohortPagePath, UNKNOWN_COHORT_NOTE, UNKNOWN_COHORT_PATH, type CohortConfig, type CohortPage } from '../../cohort-page.ts';
import type { NextDisplay } from '../../display.ts';
import { FINGERPRINT_FIELDS } from '../../fingerprint-fields.ts';
import { workloadsHref } from '../../workload-filter.ts';
import { CHIP, LINK } from './common.ts';
import { nextLayout } from './layout.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const CARD = 'min-w-0 rounded-xl border border-line bg-surface';
const HEAD_CELL = 'border-b border-line-strong px-3.5 py-2.5 align-bottom text-xs font-semibold text-muted';
const COUNT_HEAD = `${HEAD_CELL} text-right whitespace-nowrap`;
const COUNT_CELL = 'px-3.5 py-2.5 text-right font-bold whitespace-nowrap tabular-nums';
const ROW_HEAD = 'border-t border-line px-3.5 py-2 text-left align-baseline font-normal text-muted';
const VALUE_CELL = 'border-t border-line px-3.5 py-2 align-baseline break-all tabular-nums';
const DIVIDER = 'border-l border-l-line';

const cohortLink = ({ hash, fingerprint }: CohortConfig): Html =>
  html`<a href="/next${cohortHref(hash)}" class="${LINK}">${cohortLabel(fingerprint, hash)}</a>`;

const countLink = (href: string, count: number): Html =>
  html`<a href="${href}" class="${LINK}${count === 0 ? ' font-normal text-muted' : ''}">${count}</a>`;

const renderFailures = (hash: string, { failed, diagnosed, categories }: CohortFailures): Html =>
  html`<h2 class="m-0 mb-2 text-sm font-extrabold">Failures</h2>
  <div class="${CARD} mb-4 overflow-x-auto" data-failures role="region" aria-label="Failures" tabindex="0">
    <table class="w-full border-separate border-spacing-0">
      <thead>
        <tr>
          <th class="${COUNT_HEAD}">Failed</th>
          <th class="${COUNT_HEAD}">Diagnosed</th>
          ${DIAGNOSIS_CATEGORIES.map((category, index) => html`<th class="${COUNT_HEAD}${index === 0 ? ` ${DIVIDER}` : ''}">${DIAGNOSIS_CATEGORY_LABELS[category]}</th>`)}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="${COUNT_CELL}" data-metric="failed">${countLink(workloadsHref({ cohort: hash, status: 'failed' }), failed)}</td>
          <td class="${COUNT_CELL}${failed === 0 ? ' font-normal text-muted' : ''}" data-metric="diagnosed">${diagnosed} of ${failed}</td>
          ${DIAGNOSIS_CATEGORIES.map(
            (category, index) => html`<td class="${COUNT_CELL}${index === 0 ? ` ${DIVIDER}` : ''}" data-metric="cause-${category}">${countLink(workloadsHref({ cohort: hash, category }), categories[category])}</td>`,
          )}
        </tr>
      </tbody>
    </table>
  </div>`;

const renderCompareForm = ({ current, against, cohorts }: CohortPage): Html =>
  html`<form method="get" action="/next${cohortHref(current.hash)}" class="mb-4 flex flex-wrap items-end gap-3" data-compare>
    <label class="flex max-w-full min-w-0 flex-col gap-1 text-xs text-muted max-sm:w-full">Compare against
      <select name="against" class="min-h-11 w-full max-w-full rounded-md border border-line-strong bg-surface px-2 text-[13px] text-fg lg:min-h-8">
        <option value="">No comparison</option>
        ${cohorts
          .filter(({ hash }) => hash !== current.hash)
          .map(({ hash, fingerprint }) => html`<option value="${hash}"${hash === against?.hash ? html` selected` : ''}>${cohortLabel(fingerprint, hash)}</option>`)}
      </select>
    </label>
    <button type="submit" class="min-h-11 cursor-pointer rounded-md border border-line-strong bg-raised px-3.5 font-semibold text-fg lg:min-h-8">Compare</button>
  </form>`;

const renderFingerprintRow = (
  { key, label, valueOf }: (typeof FINGERPRINT_FIELDS)[number],
  fingerprint: ConfigFingerprint,
  against: ConfigFingerprint | null,
): Html => {
  const value = valueOf(fingerprint);
  if (against === null) {
    return html`<tr data-field="${key}"><th scope="row" class="${ROW_HEAD}">${label}</th><td class="${VALUE_CELL}">${value}</td></tr>`;
  }
  const other = valueOf(against);
  const changed = value !== other;
  return html`<tr class="${changed ? 'bg-raised' : ''}" data-field="${key}" data-changed="${String(changed)}">
    <th scope="row" class="${ROW_HEAD}">${label}${changed ? html` <span class="${CHIP} border border-line-strong text-fg">changed</span>` : ''}</th>
    <td class="${VALUE_CELL}${changed ? ' font-bold' : ''}">${value}</td>
    <td class="${VALUE_CELL}${changed ? ' font-bold' : ''}">${other}</td>
  </tr>`;
};

const renderFingerprint = ({ current, against }: CohortPage): Html =>
  html`<div class="${CARD} overflow-x-auto" data-fingerprint role="region" aria-label="Config fingerprint" tabindex="0">
    <table class="w-full table-fixed border-separate border-spacing-0">
      <colgroup><col class="w-[30%] lg:w-56" />${against === null ? html`<col />` : html`<col /><col />`}</colgroup>
      ${against === null
        ? ''
        : html`<thead>
            <tr>
              <th class="${HEAD_CELL} text-left">Field</th>
              <th class="${HEAD_CELL} text-left">This cohort</th>
              <th class="${HEAD_CELL} text-left break-words">Compared with ${cohortLink(against)}</th>
            </tr>
          </thead>`}
      <tbody>${FINGERPRINT_FIELDS.map((field) => renderFingerprintRow(field, current.fingerprint, against?.fingerprint ?? null))}</tbody>
    </table>
  </div>`;

const renderHead = (label: string): Html =>
  html`<p class="m-0 mb-2 text-xs"><a href="/insights" class="${LINK}">&larr; Insights</a></p>
    <h1 class="m-0 mb-1 text-xl font-extrabold tracking-tight break-words" data-cohort-label>${label}</h1>`;

export const nextCohortPage = (page: CohortPage, display: NextDisplay): Html => {
  const { current: { hash, fingerprint }, failures } = page;
  const label = cohortLabel(fingerprint, hash);
  const body = html`<div class="max-w-[100rem] min-w-0">
    ${renderHead(label)}
    <p class="m-0 mb-4 text-xs break-all text-muted tabular-nums" data-cohort-hash>${hash}</p>
    ${renderFailures(hash, failures)}
    ${renderCompareForm(page)}
    ${renderFingerprint(page)}
  </div>`;
  return nextLayout(label, 'insights', cohortPagePath(page), display, body);
};

export const nextUnknownCohortPage = (display: NextDisplay): Html => {
  const label = cohortLabel(null, null);
  const body = html`<div class="min-w-0">
    ${renderHead(label)}
    <p class="m-0 mt-3 text-muted italic" data-unknown-cohort>${UNKNOWN_COHORT_NOTE}</p>
  </div>`;
  return nextLayout(label, 'insights', UNKNOWN_COHORT_PATH, display, body);
};
