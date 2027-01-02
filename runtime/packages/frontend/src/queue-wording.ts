import type { QueueHold } from '@forge/shared';

export const holdLine = (hold: QueueHold): string => {
  switch (hold.reason) {
    case 'poll-failed':
      return "Its repository's last poll failed";
    case 'no-ticket-worker':
      return 'Its repository has no worker for tickets';
    case 'branch-rules':
      return `Its repository's default branch rules ${hold.failures === null ? 'have not been checked yet' : 'are not passing'}`;
  }
};

export const holdSentences = (holds: readonly Parameters<typeof holdLine>[0][]): string => holds.map(holdLine).join('. ');
