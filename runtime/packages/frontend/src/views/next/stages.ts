import type { HtmlEscapedString } from 'hono/utils/html';
import type { Stage } from '../../board.ts';
import { anvilIcon, crossIcon, personIcon, tickIcon } from './icons.ts';

export type Tone = 'person' | 'forge' | 'problem' | 'landed' | 'neutral';

const STAGE_ICONS: Record<Tone, (() => HtmlEscapedString | Promise<HtmlEscapedString>) | null> = {
  person: () => personIcon('size-[11px] text-person', 'A person acts here'),
  forge: () => anvilIcon('size-3.5 text-forge', 'Forge acts here'),
  problem: () => crossIcon('size-[11px] text-problem'),
  landed: () => tickIcon('size-[11px] text-landed'),
  neutral: null,
};

export const stageIcon = (stage: Stage): HtmlEscapedString | Promise<HtmlEscapedString> | '' => STAGE_ICONS[STAGE_MARKS[stage].tone]?.() ?? '';

export const STAGE_MARKS: Record<Stage, { label: string; tone: Tone }> = {
  'to-refine': { label: 'To refine', tone: 'person' },
  blocked: { label: 'Blocked', tone: 'neutral' },
  'ready-for-human': { label: 'Ready for human', tone: 'person' },
  'ready-for-agent': { label: 'Ready for agent', tone: 'person' },
  'waiting-for-slot': { label: 'Waiting for slot', tone: 'forge' },
  running: { label: 'Running', tone: 'forge' },
  'in-review': { label: 'In review', tone: 'person' },
  failed: { label: 'Failed', tone: 'problem' },
  done: { label: 'Done', tone: 'landed' },
};
