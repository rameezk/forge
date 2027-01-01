import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const SMALL_ICON = 'size-[52%]';

export const PERSON_ICON = html`<svg data-icon="person" viewBox="0 0 16 16" aria-hidden="true" class="${SMALL_ICON} fill-current"><circle cx="8" cy="5" r="3" /><path d="M2 14c0-3.3 2.7-5 6-5s6 1.7 6 5z" /></svg>`;

export const ANVIL_ICON = html`<svg data-icon="anvil" viewBox="4 12 108 108" aria-hidden="true" class="size-[66%] fill-current"><path d="M104 42 H38 C26 42 16 45 8 50 C18 55 28 58 38 58 H104 Z" /><path d="M48 58 H94 L86 76 H56 Z" /><path d="M40 76 H102 L108 90 H34 Z" /></svg>`;

export const CROSS_ICON = html`<svg data-icon="cross" viewBox="0 0 16 16" aria-hidden="true" class="${SMALL_ICON} fill-none stroke-current stroke-[2.2]" stroke-linecap="round"><path d="M4 4 L12 12" /><path d="M12 4 L4 12" /></svg>`;

export const TICK_ICON = html`<svg data-icon="tick" viewBox="0 0 16 16" aria-hidden="true" class="${SMALL_ICON} fill-none stroke-current stroke-[2.2]" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5 L6.5 12 L13 4.5" /></svg>`;
