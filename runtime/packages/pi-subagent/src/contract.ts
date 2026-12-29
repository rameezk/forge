export const SUBAGENT_TOOL = 'subagent';

export const SUBAGENT_INVOCATION_ENV = 'FORGE_PI_SUBAGENT_INVOCATION';

export interface SubagentInvocation {
  argv: string[];
  systemPrompt: string;
  requestRecordFd: number;
}

export const childArgs = (
  invocation: SubagentInvocation,
  task: string,
): string[] => [
  ...invocation.argv.slice(1),
  '--append-system-prompt',
  invocation.systemPrompt,
  `Task: ${task}`,
];

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type SubagentDetails = {
  error?: string;
};

export type SubagentUpdate = {
  event: JsonValue;
};
