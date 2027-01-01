import type { UrgencyLevel } from '@forge/shared';

export const URGENCY_TONE: Record<UrgencyLevel, string> = {
  critical: 'text-problem',
  high: 'text-held',
  normal: 'text-fg',
  low: 'text-muted',
};

export const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;
