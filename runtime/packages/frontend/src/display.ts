import type { AutoMergeStatus, BoxSample, Queue, RepositoryProblems } from '@forge/shared';
import type { DeployStatus } from './deploy-status.ts';
import type { GradingAttention } from './grading.ts';
import type { ReviewSlots } from './review-limit.ts';
import type { WhoActsCounts } from './who-acts.ts';

export interface AssetHrefs {
  stylesheet: string;
  logo: string;
  idiomorph: string;
  client: string;
}

export interface NextAssetHrefs extends AssetHrefs {
  font: string;
}

export interface Display {
  assets: AssetHrefs;
  timeZone: string;
  version?: string;
  deploy?: DeployStatus | null;
  grading?: GradingAttention | null;
  autoMergePause?: AutoMergeStatus | null;
  repositories?: readonly RepositoryProblems[];
  lowDisk?: boolean;
}

export interface Activity {
  running: Queue['running'];
  runningLimit: number;
  review: ReviewSlots;
  now: number;
}

export interface NextDisplay extends Display {
  assets: NextAssetHrefs;
  activity: Activity;
  box: BoxSample | null;
  counts: WhoActsCounts;
}
