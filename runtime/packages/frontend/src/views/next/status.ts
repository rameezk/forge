import type { RunStatus } from '@forge/shared';

export const CHIP = 'inline-flex shrink-0 items-center rounded-full bg-raised px-2 py-0.5 text-xs font-semibold';

export const STATUS_TEXT: Record<RunStatus, string> = {
  success: 'text-landed',
  error: 'text-problem',
  running: 'text-forge',
  interrupted: 'text-held',
  exceeded: 'text-held',
};
