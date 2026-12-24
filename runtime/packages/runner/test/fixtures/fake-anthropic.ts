import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { once } from 'node:events';
import {
  anthropicReply,
  anthropicSse,
  anthropicUsage,
} from './fake-provider.ts';

export const CLAUDE_TOKEN = 'sk-ant-oat01-forge-test-token';

export interface MessagesRequest {
  model: string;
  system?: unknown;
  messages: { role: string; content: unknown }[];
  tools?: { name: string }[];
  thinking?: unknown;
  output_config?: { effort?: string };
}

export type RespondMessages = (
  call: number,
  res: ServerResponse,
  request: MessagesRequest,
) => void;

export interface ClaudeScenario {
  respond: RespondMessages;
  prompt?: string;
  files?: Record<string, string>;
  args?: string[];
}

const withRequestIdSuffix = (res: ServerResponse, suffix: string): void => {
  const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => ServerResponse;
  res.writeHead = ((status: number, headers?: Record<string, string>) =>
    writeHead(
      status,
      headers?.['request-id'] === undefined
        ? headers
        : { ...headers, 'request-id': `${headers['request-id']}${suffix}` },
    )) as ServerResponse['writeHead'];
};

export const serveMessages = async (
  respond: RespondMessages,
  requests: MessagesRequest[] = [],
  requestIdSuffix = '',
): Promise<Server> => {
  let calls = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = '';
    req.on('data', (data: Buffer) => (body += data.toString()));
    req.on('end', () => {
      if (!(req.url ?? '').startsWith('/v1/messages')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      calls += 1;
      const request = JSON.parse(body) as MessagesRequest;
      requests.push(request);
      withRequestIdSuffix(res, requestIdSuffix);
      respond(calls, res, request);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
};

export const sentToolResults = (request: MessagesRequest): boolean =>
  request.messages.some(
    (message) =>
      Array.isArray(message.content) &&
      message.content.some(
        (part: { type?: string }) => part.type === 'tool_result',
      ),
  );

export const CLAUDE_USAGE_LIMIT =
  "You've hit your limit - resets 4pm (Europe/Berlin)";

export const CLAUDE_PROVIDER_ERROR =
  'claude-opus-4-5 is not a valid model ID';

const rejection = (
  res: ServerResponse,
  status: number,
  type: string,
  message: string,
): void => {
  res.writeHead(status, {
    'content-type': 'application/json',
    'x-should-retry': 'false',
    'request-id': 'req_forge_rejected',
  });
  res.end(JSON.stringify({ type: 'error', error: { type, message } }));
};

export const CLAUDE_SKILL_FILES: Record<string, string> = Object.fromEntries(
  ['first-skill', 'other-skill'].map((name) => [
    `.claude/skills/${name}/SKILL.md`,
    `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\nDo the ${name} thing.\nThen report back.\n`,
  ]),
);

export const isSubagentRequest = (request: MessagesRequest): boolean =>
  JSON.stringify(request.system).includes('cc_is_subagent=true');

export const isCompactionRequest = (request: MessagesRequest): boolean =>
  JSON.stringify(request.messages.at(-1)).includes('CRITICAL: Respond with TEXT ONLY');

export const COMPACT_AT_TOKENS = ['--autocompact', '100k'];

export const toolNames = (request: MessagesRequest): string[] =>
  (request.tools ?? []).map(({ name }) => name);

const subagentOf = (request: MessagesRequest): 'alpha' | 'beta' | null => {
  if (!isSubagentRequest(request)) return null;
  return JSON.stringify(request.messages).includes('SUBTASK alpha') ? 'alpha' : 'beta';
};

export const subagentsScenario = (): ClaudeScenario => {
  let parentRequests = 0;
  return {
    prompt: '/first-skill start the work',
    files: CLAUDE_SKILL_FILES,
    respond: (_call, res, request) => {
      const child = subagentOf(request);
      if (child === null) {
        parentRequests += 1;
        anthropicSse(
          res,
          parentRequests === 1
            ? anthropicReply(
                'msg_forge_subagents_parent_1',
                {
                  text: 'Two subagents will take it from here.',
                  toolUses: ['alpha', 'beta'].map((name) => ({
                    id: `toolu_${name}`,
                    name: 'Agent',
                    input: {
                      description: `Subagent ${name}`,
                      subagent_type: 'general-purpose',
                      prompt: `SUBTASK ${name}`,
                    },
                  })),
                },
                anthropicUsage(200, 0, 1000, 40),
              )
            : anthropicReply(
                `msg_forge_subagents_parent_${parentRequests}`,
                { text: 'Both subagents reported. All done.' },
                anthropicUsage(300, 1000, 200, 25),
              ),
        );
        return;
      }
      anthropicSse(
        res,
        child === 'alpha' && !sentToolResults(request)
          ? anthropicReply(
              'msg_forge_subagents_alpha_1',
              {
                text: 'Loading the other skill.',
                toolUses: [
                  { id: 'toolu_skill', name: 'Skill', input: { skill: 'other-skill' } },
                ],
              },
              anthropicUsage(100, 0, 500, 20),
            )
          : anthropicReply(
              `msg_forge_subagents_${child}_${sentToolResults(request) ? 2 : 1}`,
              { text: `Report from ${child}.` },
              anthropicUsage(110, 500, 30, 12),
            ),
      );
    },
  };
};

export const CLAUDE_OVERLOADED =
  '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}';

export const retryScenario = (): ClaudeScenario => {
  let attempts = 0;
  return {
    respond: (_call, res) => {
      attempts += 1;
      if (attempts === 1) {
        res.writeHead(529, {
          'content-type': 'application/json',
          'request-id': 'req_forge_retry_failed',
        });
        res.end(CLAUDE_OVERLOADED);
        return;
      }
      anthropicSse(
        res,
        anthropicReply(
          'msg_forge_retry_1',
          { text: 'Recovered after a retry.' },
          anthropicUsage(200, 0, 1000, 40),
        ),
      );
    },
  };
};

export const compactionScenario = (): ClaudeScenario => {
  let turns = 0;
  return {
    args: COMPACT_AT_TOKENS,
    respond: (_call, res, request) => {
      if (isCompactionRequest(request)) {
        anthropicSse(
          res,
          anthropicReply(
            'msg_forge_compaction_summary',
            { text: '<summary>The command printed forge.</summary>' },
            anthropicUsage(6000, 0, 0, 300),
          ),
        );
        return;
      }
      turns += 1;
      anthropicSse(
        res,
        turns === 1
          ? anthropicReply(
              'msg_forge_compaction_1',
              {
                text: 'Let me look.',
                toolUses: [
                  { id: 'toolu_1', name: 'Bash', input: { command: 'echo forge' } },
                ],
              },
              anthropicUsage(500, 189_000, 500, 40),
            )
          : anthropicReply(
              'msg_forge_compaction_2',
              { text: 'The command printed forge. All done.' },
              anthropicUsage(300, 0, 800, 25),
            ),
      );
    },
  };
};

export const subagentCompactionScenario = (): ClaudeScenario => {
  let subagentTurns = 0;
  return {
    args: COMPACT_AT_TOKENS,
    prompt: 'delegate the work to a subagent',
    respond: (_call, res, request) => {
      if (isCompactionRequest(request)) {
        anthropicSse(
          res,
          anthropicReply(
            'msg_forge_subagent_compaction_summary',
            { text: '<summary>The subagent printed forge.</summary>' },
            anthropicUsage(6000, 0, 0, 300),
          ),
        );
        return;
      }
      if (!isSubagentRequest(request)) {
        anthropicSse(
          res,
          sentToolResults(request)
            ? anthropicReply(
                'msg_forge_subagent_compaction_parent_2',
                { text: 'The subagent reported. All done.' },
                anthropicUsage(300, 1000, 200, 25),
              )
            : anthropicReply(
                'msg_forge_subagent_compaction_parent_1',
                {
                  text: 'A subagent will take it from here.',
                  toolUses: [
                    {
                      id: 'toolu_alpha',
                      name: 'Agent',
                      input: {
                        description: 'Subagent alpha',
                        subagent_type: 'general-purpose',
                        prompt: 'SUBTASK alpha',
                      },
                    },
                  ],
                },
                anthropicUsage(200, 0, 1000, 40),
              ),
        );
        return;
      }
      subagentTurns += 1;
      anthropicSse(
        res,
        subagentTurns === 1
          ? anthropicReply(
              'msg_forge_subagent_compaction_alpha_1',
              {
                text: 'Running the command.',
                toolUses: [
                  { id: 'toolu_run', name: 'Bash', input: { command: 'echo forge' } },
                ],
              },
              anthropicUsage(500, 189_000, 500, 40),
            )
          : anthropicReply(
              'msg_forge_subagent_compaction_alpha_2',
              { text: 'Report from alpha.' },
              anthropicUsage(110, 0, 30, 12),
            ),
      );
    },
  };
};

const RAISED_LIMITS = JSON.stringify({
  env: {
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '9',
    CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '5',
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '0',
  },
});

export const RAISED_LIMIT_FILES: Record<string, string> = {
  '.claude/settings.json': RAISED_LIMITS,
  '.claude/settings.local.json': RAISED_LIMITS,
};

export const SUBAGENT_LIMIT_REFUSAL =
  'Concurrent subagent limit reached: 4 are already running, so this one has not started.';

export const manySubagentsScenario = (count: number): ClaudeScenario => {
  let calls = 0;
  return {
    prompt: 'spawn many subagents',
    respond: (_call, res, request) => {
      calls += 1;
      const id = `msg_forge_many_${String(calls)}`;
      anthropicSse(
        res,
        !isSubagentRequest(request) && !sentToolResults(request)
          ? anthropicReply(
              id,
              {
                text: `${String(count)} subagents.`,
                toolUses: Array.from({ length: count }, (_, index) => ({
                  id: `toolu_${String(index)}`,
                  name: 'Agent',
                  input: {
                    description: `Subagent ${String(index)}`,
                    subagent_type: 'general-purpose',
                    prompt: `SUBTASK ${String(index)}`,
                  },
                })),
              },
              anthropicUsage(10, 0, 0, 5),
            )
          : anthropicReply(id, { text: 'Done.' }, anthropicUsage(10, 0, 0, 5)),
      );
    },
  };
};

export const claudeScenarios: Record<string, ClaudeScenario> = {
  success: {
    respond: (_call, res, request) =>
      anthropicSse(
        res,
        sentToolResults(request)
          ? anthropicReply(
              'msg_forge_success_2',
              { text: 'The command printed forge. All done.' },
              anthropicUsage(300, 1000, 200, 25),
            )
          : anthropicReply(
              'msg_forge_success_1',
              {
                thinking: 'I should run the command and read what it prints.',
                text: 'Let me look.',
                toolUses: [
                  { id: 'toolu_1', name: 'Bash', input: { command: 'echo forge' } },
                ],
              },
              anthropicUsage(200, 0, 1000, 40),
            ),
      ),
  },
  'provider-error': {
    respond: (_call, res) =>
      rejection(res, 400, 'invalid_request_error', CLAUDE_PROVIDER_ERROR),
  },
  'usage-limit': {
    respond: (_call, res) =>
      rejection(res, 429, 'rate_limit_error', CLAUDE_USAGE_LIMIT),
  },
  subagents: subagentsScenario(),
  retry: retryScenario(),
  compaction: compactionScenario(),
  'subagent-compaction': subagentCompactionScenario(),
};
