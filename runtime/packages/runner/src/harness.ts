import type { HarnessOutput } from '@forge/shared';
import type { DevShell } from './devshell.ts';
import type { ListedModel } from './openrouter.ts';
import type { Provider } from './provider.ts';
import type { Setup } from './setup.ts';

export interface Checkout {
  root: string;
}

export interface Workspace {
  workDir: string;
  readOnlyPaths?: string[];
  instruction: string;
  baseCommit?: string;
  checkout?: Checkout;
  devShell?: DevShell;
}

export interface HarnessInvocation extends Workspace {
  model: string;
  prompt: string;
  reasoningEffort?: string;
}

export type RawEventSink = (event: unknown) => void;

export type RequestRecordSink = (line: unknown) => void;

export interface HarnessSinks {
  rawEvent: RawEventSink;
  requestRecord: RequestRecordSink;
  stop: AbortSignal;
}

export interface HarnessIdentity {
  version: string | null;
  args: string[];
}

export interface FingerprintBasis {
  settings: string | null;
  skills: string | null;
  agents?: string;
  commands?: string;
  instructions?: { hash: string | null };
  normalize(text: string): string;
}

export interface HarnessRunSetup {
  runId: string;
  model: string;
  listedModel: ListedModel | null;
}

export interface HarnessRun {
  identity(): Promise<HarnessIdentity>;
  prepare(invocation: HarnessInvocation, setup: Setup): Promise<FingerprintBasis>;
  run(
    invocation: HarnessInvocation,
    sinks: HarnessSinks,
  ): AsyncIterable<HarnessOutput>;
}

export interface Harness {
  open(setup: HarnessRunSetup): HarnessRun;
}

export interface Worker {
  name: string;
  harness: string;
  provider: Provider;
  model: string;
  prompt: string;
  promptTemplate?: string;
  reasoningEffort?: string;
  timeoutSeconds?: number | null;
  maxCostUsd?: number | null;
}

export const withEffort = (
  effort: string | undefined,
): { reasoningEffort?: string } =>
  effort === undefined ? {} : { reasoningEffort: effort };

export const invocationFor = (
  worker: Worker,
  workspace: Workspace,
): HarnessInvocation => ({
  model: worker.model,
  prompt: worker.prompt,
  ...workspace,
  ...withEffort(worker.reasoningEffort),
});
