import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const accessibility = (label: string | undefined): Html =>
  label === undefined ? html`aria-hidden="true"` : html`role="img" aria-label="${label}"`;

export const personIcon = (classes: string, label?: string): Html =>
  html`<svg data-icon="person" viewBox="0 0 16 16" ${accessibility(label)} class="${classes} fill-current"><circle cx="8" cy="5" r="3" /><path d="M2 14c0-3.3 2.7-5 6-5s6 1.7 6 5z" /></svg>`;

export const anvilIcon = (classes: string, label?: string): Html =>
  html`<svg data-icon="anvil" viewBox="4 12 108 108" ${accessibility(label)} class="${classes} fill-current"><path d="M104 42 H38 C26 42 16 45 8 50 C18 55 28 58 38 58 H104 Z" /><path d="M48 58 H94 L86 76 H56 Z" /><path d="M40 76 H102 L108 90 H34 Z" /></svg>`;

export const crossIcon = (classes: string): Html =>
  html`<svg data-icon="cross" viewBox="0 0 16 16" aria-hidden="true" class="${classes} fill-none stroke-current stroke-[2.2]" stroke-linecap="round"><path d="M4 4 L12 12" /><path d="M12 4 L4 12" /></svg>`;

export const tickIcon = (classes: string): Html =>
  html`<svg data-icon="tick" viewBox="0 0 16 16" aria-hidden="true" class="${classes} fill-none stroke-current stroke-[2.2]" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 L6.5 11.5 L12.5 4.5" /></svg>`;

export const lockIcon = (classes: string): Html =>
  html`<svg data-icon="lock" viewBox="0 0 16 16" aria-hidden="true" class="${classes} fill-none stroke-current stroke-[1.6]"><rect x="3" y="7" width="10" height="6.5" rx="1.5" /><path d="M5.5 7 V5 a2.5 2.5 0 0 1 5 0 V7" /></svg>`;

export const searchIcon = (classes: string): Html =>
  html`<svg data-icon="search" viewBox="0 0 16 16" aria-hidden="true" class="${classes} fill-none stroke-current stroke-[1.6]" stroke-linecap="round"><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2 L13.5 13.5" /></svg>`;

const SMALL_ICON = 'size-[52%]';

export const PERSON_ICON = personIcon(SMALL_ICON);

export const ANVIL_ICON = anvilIcon('size-[66%]');

export const CROSS_ICON = crossIcon(SMALL_ICON);

export const TICK_ICON = tickIcon(SMALL_ICON);
