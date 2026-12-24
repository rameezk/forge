export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface MessageEvent {
  type: 'message';
  role: 'assistant' | 'user' | 'system' | 'tool';
  text: string;
  thinking?: string;
  timestamp?: string;
  stopReason?: string;
  error?: string;
  usage: TokenUsage;
  generationId: string | null;
  model?: string;
  subagent?: string;
}

export interface ToolCallEvent {
  type: 'tool_call';
  id: string;
  name: string;
  arguments: unknown;
  subagent?: string;
}

export interface ToolResultEvent {
  type: 'tool_result';
  id: string;
  isError: boolean;
  text: string;
  subagent?: string;
}

export interface RetryEvent {
  type: 'retry';
  attempt: number | null;
  maxAttempts: number | null;
  delayMs: number | null;
  error: string | null;
  subagent?: string;
}

export interface CompactionCall {
  generationId: string | null;
  usage: TokenUsage;
  model?: string;
}

export interface CompactionEvent {
  type: 'compaction';
  reason: string | null;
  tokensBefore: number | null;
  tokensAfter: number | null;
  summary: string | null;
  error: string | null;
  calls?: CompactionCall[];
  subagent?: string;
}

export interface CacheWarmEvent {
  type: 'cache_warm';
  generationId: string | null;
  usage: TokenUsage;
  model?: string;
  subagent?: string;
}

export interface SignalDeath {
  signal: string;
  toolCallId: string | null;
}

export interface ResultEvent {
  type: 'result';
  status: 'success' | 'error';
  sessionId: string | null;
  error: string | null;
  signalDeath?: SignalDeath;
}

export type SkillSource = 'prompt' | 'read';

export interface SkillCoverage {
  coveredLines: number;
  totalLines: number;
}

export interface SkillLoadEvent {
  type: 'skill_load';
  skill: string;
  source: SkillSource;
  subagent: string | null;
  coverage: SkillCoverage | null;
}

export interface UnrecognizedModelEvent {
  type: 'unrecognized_model';
  model: string;
}

export type HarnessEvent = (
  | MessageEvent
  | ToolCallEvent
  | ToolResultEvent
  | RetryEvent
  | CompactionEvent
  | CacheWarmEvent
  | ResultEvent
) & { at?: string };

export type HarnessOutput = HarnessEvent | SkillLoadEvent | UnrecognizedModelEvent;
