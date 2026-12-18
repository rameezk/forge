import type { DispatchOrder } from '@forge/shared';
import { withEffort, type Worker } from './harness.ts';
import REASONING_EFFORTS from './reasoning-efforts.json' with { type: 'json' };
import HARNESS_PROVIDERS from './harness-providers.json' with { type: 'json' };
import {
  ALLOWED_PROVIDERS,
  DEFAULT_PROVIDER,
  isProvider,
} from './provider.ts';

export interface HarnessConfig {
  command: string;
  args?: string[];
}

export interface WorkerConfig {
  harness: string;
  model: string;
  prompt: string;
  provider?: string;
  reasoningEffort?: string;
  timeoutSeconds?: number | null;
  maxCostUsd?: number | null;
}

export interface RepositoryConfig {
  github: string;
  on?: { ticket?: string; feedback?: string; conflict?: string };
  grading?: boolean;
  autoMerge?: boolean;
  trackReviewableSize?: boolean;
  protectedPaths?: string[];
  testDataPaths?: string[];
  autoMergeSizeCap?: number;
  description?: string;
  autoApprove?: boolean;
  priority?: number;
  workflows?: boolean;
}

export interface DispatchConfig {
  maxConcurrent?: number;
  maxOpenPullRequests?: number | null;
  order?: DispatchOrder;
}

export const dispatchOrderOf = (config: RuntimeConfig): DispatchOrder => config.dispatch?.order ?? 'oldest';

export const repositoryPrioritiesOf = ({ repositories = {} }: RuntimeConfig): Map<string, number> =>
  new Map(Object.entries(repositories).map(([name, { priority }]) => [name, priority ?? 0]));

export const DEFAULT_MAX_CONCURRENT = 1;

export const DEFAULT_MAX_OPEN_PULL_REQUESTS = 5;

export const maxConcurrentOf = (config: RuntimeConfig): number =>
  config.dispatch?.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;

export const maxOpenPullRequestsOf = (config: RuntimeConfig): number | null =>
  config.dispatch?.maxOpenPullRequests === undefined
    ? DEFAULT_MAX_OPEN_PULL_REQUESTS
    : config.dispatch.maxOpenPullRequests;

export interface FeedbackConfig {
  quietPeriodSeconds?: number;
}

export const DEFAULT_QUIET_PERIOD_SECONDS = 600;

export const quietPeriodOf = (config: RuntimeConfig): number =>
  config.feedback?.quietPeriodSeconds ?? DEFAULT_QUIET_PERIOD_SECONDS;

export interface WorkloadConfig {
  setupTimeoutSeconds?: number;
  sharedMemoryMax?: string;
}

export const DEFAULT_SHARED_MEMORY_MAX = '80%';

export const sharedMemoryMaxOf = (config: RuntimeConfig): string =>
  config.workload?.sharedMemoryMax ?? DEFAULT_SHARED_MEMORY_MAX;

export const DEFAULT_SETUP_TIMEOUT_SECONDS = 1800;

export const setupTimeoutOf = (config: RuntimeConfig): number =>
  config.workload?.setupTimeoutSeconds ?? DEFAULT_SETUP_TIMEOUT_SECONDS;

export interface DiagnosisConfig {
  worker?: string | null;
}

export const diagnosisWorkerOf = (config: RuntimeConfig): string | null =>
  config.diagnosis?.worker ?? null;

export interface GradingConfig {
  model?: string;
  confidenceThreshold?: number;
}

export interface RuntimeConfig {
  harnesses: Record<string, HarnessConfig>;
  workers: Record<string, WorkerConfig>;
  repositories?: Record<string, RepositoryConfig>;
  dispatch?: DispatchConfig;
  feedback?: FeedbackConfig;
  workload?: WorkloadConfig;
  diagnosis?: DiagnosisConfig;
  grading?: GradingConfig;
}

const effortsOf = (harness: string): readonly string[] | undefined =>
  Object.hasOwn(REASONING_EFFORTS, harness)
    ? REASONING_EFFORTS[harness as keyof typeof REASONING_EFFORTS]
    : undefined;

const providerOf = (harness: string): string | undefined =>
  Object.hasOwn(HARNESS_PROVIDERS, harness)
    ? HARNESS_PROVIDERS[harness as keyof typeof HARNESS_PROVIDERS]
    : undefined;

export const resolveWorker = (
  config: RuntimeConfig,
  name: string,
): Worker => {
  const worker = config.workers[name];
  if (!Object.hasOwn(config.workers, name) || worker === undefined) {
    throw new Error(`unknown worker '${name}'`);
  }
  if (
    !Object.hasOwn(config.harnesses, worker.harness) ||
    config.harnesses[worker.harness] === undefined
  ) {
    throw new Error(
      `worker '${name}' references undeclared harness '${worker.harness}'`,
    );
  }
  if (/^[-@]/.test(worker.prompt)) {
    throw new Error(
      `worker '${name}' prompt must not start with '-' or '@': the harness would parse it as an option or a file`,
    );
  }
  const { reasoningEffort } = worker;
  const efforts = effortsOf(worker.harness);
  if (
    reasoningEffort !== undefined &&
    efforts !== undefined &&
    !efforts.includes(reasoningEffort)
  ) {
    throw new Error(
      `worker '${name}' reasoning effort '${reasoningEffort}' must be one of ${efforts.join(', ')} for harness '${worker.harness}'`,
    );
  }
  const takenProvider = providerOf(worker.harness);
  const provider = worker.provider ?? takenProvider ?? DEFAULT_PROVIDER;
  if (!isProvider(provider)) {
    throw new Error(
      `worker '${name}' provider '${provider}' must be one of ${ALLOWED_PROVIDERS.join(', ')}`,
    );
  }
  if (takenProvider !== undefined && provider !== takenProvider) {
    throw new Error(
      `worker '${name}' pairs harness '${worker.harness}' with provider '${provider}': harness '${worker.harness}' only takes provider ${takenProvider}`,
    );
  }
  return {
    name,
    harness: worker.harness,
    model: worker.model,
    prompt: worker.prompt,
    provider,
    ...withEffort(reasoningEffort),
    timeoutSeconds: worker.timeoutSeconds ?? null,
    maxCostUsd: worker.maxCostUsd ?? null,
  };
};

export const repositoryTriggeredBy = (
  repositories: Record<string, RepositoryConfig> | undefined,
  name: string,
  trigger: 'ticket' | 'feedback' | 'conflict',
): { github: string; worker: string; workflows: boolean; autoApprove: boolean } => {
  const repository =
    repositories !== undefined && Object.hasOwn(repositories, name)
      ? repositories[name]
      : undefined;
  if (repository === undefined) {
    throw new Error(`unknown repository '${name}'`);
  }
  const worker = repository.on?.[trigger];
  if (worker === undefined) {
    throw new Error(`repository '${name}' declares no on.${trigger} worker`);
  }
  return {
    github: repository.github,
    worker,
    workflows: repository.workflows === true,
    autoApprove: repository.autoApprove === true,
  };
};
