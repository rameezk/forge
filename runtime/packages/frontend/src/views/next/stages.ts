import type { HtmlEscapedString } from 'hono/utils/html';
import { BOARD_STAGES } from '../../board-card.ts';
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
  'to-refine': { label: BOARD_STAGES['to-refine'].title, tone: 'person' },
  blocked: { label: BOARD_STAGES.blocked.title, tone: 'neutral' },
  'ready-for-human': { label: BOARD_STAGES['ready-for-human'].title, tone: 'person' },
  'ready-for-agent': { label: BOARD_STAGES['ready-for-agent'].title, tone: 'person' },
  'waiting-for-slot': { label: BOARD_STAGES['waiting-for-slot'].title, tone: 'forge' },
  running: { label: BOARD_STAGES.running.title, tone: 'forge' },
  'in-review': { label: BOARD_STAGES['in-review'].title, tone: 'person' },
  failed: { label: BOARD_STAGES.failed.title, tone: 'problem' },
  done: { label: BOARD_STAGES.done.title, tone: 'landed' },
};
