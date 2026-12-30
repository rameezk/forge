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
