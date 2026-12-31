import { statfsSync } from 'node:fs';

export interface DiskFree {
  space: number;
  inodes: number;
}

export type DiskReading = () => DiskFree;

const shareFree = (free: number, total: number): number => (total === 0 ? 1 : free / total);

export const diskReadingOf = (directory: string): DiskReading => () => {
  const { blocks, bavail, files, ffree } = statfsSync(directory);
  return { space: shareFree(bavail, blocks), inodes: shareFree(ffree, files) };
};

export const FREE_EARLY_BELOW = 0.15;

export const HOLD_BELOW = 0.1;

export type DiskLevel = 'ok' | 'low' | 'very-low';

export const diskLevelOf = (share: number): DiskLevel => (share < HOLD_BELOW ? 'very-low' : share < FREE_EARLY_BELOW ? 'low' : 'ok');

export const freeShareOf = (disk: DiskReading): number => {
  const { space, inodes } = disk();
  return Math.min(space, inodes);
};

export const holdsNewWork = (disk: DiskReading): boolean => freeShareOf(disk) < HOLD_BELOW;

export const LOW_DISK_HOLD = `disk storage is low: no new work starts while less than ${HOLD_BELOW * 100}% of its space or inodes is free`;

export const requireRoomForWork = (disk: DiskReading): void => {
  if (holdsNewWork(disk)) throw new Error(LOW_DISK_HOLD);
};
