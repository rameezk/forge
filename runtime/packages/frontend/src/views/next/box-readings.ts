import { diskLevelOf, type BoxSample, type DiskLevel } from '@forge/shared';
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { gib, percentFree } from '../../format.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const TRIANGLE = 'M8 2.5 L14 13 H2 Z';
const OCTAGON = 'M5.5 2 H10.5 L14 5.5 V10.5 L10.5 14 H5.5 L2 10.5 V5.5 Z';

interface Cue {
  label: string;
  outline: string;
}

const LEVELS: Record<DiskLevel, { value: string; bar: string; cue: Cue | null }> = {
  ok: { value: 'text-fg', bar: 'bg-forge', cue: null },
  low: { value: 'text-held', bar: 'bg-held', cue: { label: 'Low', outline: TRIANGLE } },
  'very-low': { value: 'text-problem', bar: 'bg-problem', cue: { label: 'Very low', outline: OCTAGON } },
};

interface Reading {
  reading: string;
  name: string;
  value: string;
  share: number | null;
  level?: DiskLevel;
}

const cueIcon = ({ label, outline }: Cue): Html =>
  html`<svg viewBox="0 0 16 16" width="12" height="12" role="img" aria-label="${label}" class="mr-1 inline-block align-[-1px] fill-none stroke-current stroke-[1.5]"><path d="${outline}" /><path d="M8 6 V9" /><circle cx="8" cy="11.3" r="0.6" /></svg>`;

const renderReading = ({ reading, name, value, share, level = 'ok' }: Reading): Html => {
  const { value: tone, bar, cue } = LEVELS[level];
  return html`<span data-reading="${reading}" data-level="${level}" class="col-span-3 grid min-h-5 grid-cols-subgrid items-center">
    <span>${name}</span>
    <span data-meter aria-hidden="true" class="h-[5px] overflow-hidden rounded-full bg-raised">${share === null ? '' : html`<span class="block h-full rounded-full ${bar}" style="width: ${Math.min(100, share * 100)}%"></span>`}</span>
    <span data-value class="justify-self-end whitespace-nowrap tabular-nums ${tone}">${cue === null ? '' : cueIcon(cue)}${value}</span>
  </span>`;
};

const diskReading = (reading: string, name: string, free: number | undefined): Reading =>
  free === undefined
    ? { reading, name, value: 'No figure', share: null }
    : { reading, name, value: `${percentFree(free)}% free`, share: 1 - free, level: diskLevelOf(free) };

const readingsOf = ({ cpu, workloadMemory: { usedBytes, limitBytes }, disk }: BoxSample): Reading[] => [
  { reading: 'cpu', name: 'CPU', value: cpu === null ? 'No figure' : `${Math.round(cpu * 100)}%`, share: cpu },
  {
    reading: 'memory',
    name: 'Memory',
    value: limitBytes === null ? `${gib(usedBytes)} GiB` : `${gib(usedBytes)}/${gib(limitBytes)} GiB`,
    share: limitBytes === null ? null : usedBytes / limitBytes,
  },
  diskReading('space', 'Disk', disk?.space),
  diskReading('inodes', 'Inodes', disk?.inodes),
];

export const renderRailReadings = (latest: BoxSample | null): Html | '' =>
  latest === null
    ? ''
    : html`<a href="/insights?tab=box" data-box-readings data-sampled-at="${latest.sampledAt}" title="Open the Box view" class="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 gap-y-1 rounded-sm text-muted no-underline lg:-mx-5 lg:w-auto lg:rounded-none lg:focus-visible:-outline-offset-2 lg:self-stretch lg:border-b lg:border-line lg:px-5 lg:pb-3 lg:hover:bg-raised">
        <span class="col-span-3 text-[13px] font-bold text-fg">Box</span>
        ${readingsOf(latest).map(renderReading)}
      </a>`;
