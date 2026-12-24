import { createHash } from 'node:crypto';
import { FORGE_READY, type PullRequestRef, type PullRequestState } from './dispatch.ts';

export const GITHUB_GRAPHQL_API = 'https://api.github.com/graphql';

export const FRONTIER_PAGE_SIZE = 100;

export const READY_FOR_AGENT = 'ready-for-agent';

const FORGE_LABEL_PREFIX = 'forge:';

const READY_FOR_HUMAN = 'ready-for-human';

export const BLOCKERS_PAGE_SIZE = 50;

const ASSIGNEES_PAGE_SIZE = 10;

const READY_FOR_REFINEMENT = 'ready-for-refinement';

export const FRONTIER_QUERY = `
  query Frontier($owner: String!, $name: String!, $label: String!, $first: Int!, $after: String) {
    repository(owner: $owner, name: $name) {
      issues(
        first: $first
        after: $after
        states: OPEN
        labels: [$label]
        orderBy: { field: CREATED_AT, direction: ASC }
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          number
          title
          url
          body
          createdAt
          labels(first: 100) {
            nodes {
              name
            }
          }
          assignees(first: ${ASSIGNEES_PAGE_SIZE}) {
            nodes {
              login
              avatarUrl
            }
          }
          issueDependenciesSummary {
            blockedBy
          }
          blockedBy(first: ${BLOCKERS_PAGE_SIZE}) {
            nodes {
              number
              state
              url
              repository {
                nameWithOwner
              }
            }
          }
          parent {
            number
            title
            url
          }
        }
      }
    }
  }
`;

export const CLOSED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const CLOSED_QUERY = `
  query ClosedTickets($owner: String!, $name: String!, $label: String!, $since: DateTime!, $first: Int!, $after: String) {
    repository(owner: $owner, name: $name) {
      issues(
        first: $first
        after: $after
        states: CLOSED
        labels: [$label]
        filterBy: { since: $since }
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          number
          title
          url
          createdAt
          closedAt
          parent {
            number
            title
            url
          }
        }
      }
    }
  }
`;

export const LABELLED_QUERY = `
  query LabelledIssues($owner: String!, $name: String!, $label: String!, $first: Int!, $after: String) {
    repository(owner: $owner, name: $name) {
      issues(
        first: $first
        after: $after
        states: OPEN
        labels: [$label]
        orderBy: { field: CREATED_AT, direction: ASC }
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          number
          title
          url
          createdAt
        }
      }
    }
  }
`;

export const TICKET_QUERY = `
  query Ticket($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      issue(number: $number) {
        number
        title
        url
        state
        labels(first: 100) {
          nodes {
            name
          }
        }
        issueDependenciesSummary {
          blockedBy
        }
      }
    }
  }
`;

export const CLOSING_PULL_REQUESTS_QUERY = `
  query ClosingPullRequests($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      issue(number: $number) {
        closedByPullRequestsReferences(first: 100, includeClosedPrs: false) {
          nodes {
            number
            url
            state
            isCrossRepository
            repository {
              nameWithOwner
            }
          }
        }
      }
    }
  }
`;

export const PULL_REQUEST_CLOSING_ISSUES_QUERY = `
  query PullRequestClosingIssues($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        closingIssuesReferences(first: 50) {
          pageInfo {
            hasNextPage
          }
          nodes {
            number
            repository {
              nameWithOwner
            }
          }
        }
      }
    }
  }
`;

export const PULL_REQUEST_READINESS_QUERY = `
  query PullRequestReadiness($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        isDraft
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                contexts(first: 100) {
                  pageInfo {
                    hasNextPage
                  }
                  nodes {
                    __typename
                    ... on CheckRun {
                      name
                      status
                      conclusion
                      isRequired(pullRequestNumber: $number)
                    }
                    ... on StatusContext {
                      context
                      state
                      isRequired(pullRequestNumber: $number)
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

export const REVIEW_THREADS_QUERY = `
  query ReviewThreads($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        reviewThreads(first: 100) {
          pageInfo {
            hasNextPage
          }
          nodes {
            isResolved
          }
        }
      }
    }
  }
`;

export const PULL_REQUEST_QUERY = `
  query PullRequest($owner: String!, $name: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        state
        headRefOid
        mergedAt
        closedAt
        commits(first: 100, after: $after) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            commit {
              author {
                email
              }
            }
          }
        }
      }
    }
  }
`;

export const PULL_REQUEST_HEAD_QUERY = `
  query PullRequestHead($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        number
        url
        state
        isCrossRepository
        headRefName
        headRefOid
        closingIssuesReferences(first: 20) {
          nodes {
            number
            repository {
              nameWithOwner
            }
          }
        }
      }
    }
  }
`;

export const PULL_REQUEST_CONFLICT_QUERY = `
  query PullRequestConflict($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      defaultBranchRef {
        name
        target {
          oid
        }
      }
      pullRequest(number: $number) {
        mergeable
        headRefOid
      }
    }
  }
`;

export type Fetch = typeof globalThis.fetch;

export interface SpecRef {
  number: number;
  title: string;
  url: string;
}

export interface Assignee {
  login: string;
  avatarUrl: string;
}

export interface Blocker {
  github: string;
  number: number;
  url: string;
}

export interface Ticket {
  number: number;
  title: string;
  url: string;
  parent: SpecRef | null;
  createdAt: string;
  forgeReady: boolean;
  forHuman: boolean;
  blocked: boolean;
  blockedBy: Blocker[];
  unreadableBlockers: number;
  assignees: Assignee[];
  version?: string;
  awaitingRedispatch?: boolean;
}

export interface PolledTicket extends Ticket {
  forgeLabelled: boolean;
}

export interface ClosedTicket {
  number: number;
  title: string;
  url: string;
  parent: SpecRef | null;
  createdAt: string;
  closedAt: string;
  forHuman: boolean;
}

export interface RefinementRequest {
  number: number;
  title: string;
  url: string;
  createdAt: string;
}

export const oldestFirst = (
  a: Pick<Ticket, 'createdAt' | 'number'>,
  b: Pick<Ticket, 'createdAt' | 'number'>,
): number => a.createdAt.localeCompare(b.createdAt) || a.number - b.number;

export interface PolledFrontier {
  repository: string;
  github: string;
  polledAt: string;
  tickets: Ticket[];
  closed: ClosedTicket[];
  requests: RefinementRequest[];
}

export interface PollFailure {
  message: string;
  failedAt: string;
}

export interface RepositoryProblems {
  repository: string;
  github: string;
  lastError: PollFailure | null;
  failingSince: string | null;
  branchRules: string[] | null;
  branchRulesSince: string | null;
}

export interface RepositoryFrontier extends Omit<PolledFrontier, 'polledAt'> {
  polledAt: string | null;
  lastError: PollFailure | null;
  branchRules: string[] | null;
}

interface IssueNode {
  number: number;
  title: string;
  url: string;
  body: string;
  createdAt: string;
  labels: { nodes: { name: string }[] };
  assignees: { nodes: Assignee[] };
  issueDependenciesSummary: { blockedBy: number };
  blockedBy: { nodes: BlockerNode[] };
  parent: SpecRef | null;
}

interface IssuePage<Node> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: Node[];
}

const GITHUB_REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

export const isGithubRepository = (github: string): boolean =>
  GITHUB_REPOSITORY.test(github) && !/\/\.{1,2}$/.test(github);

export const requireGithubRepository = (github: string): void => {
  if (!isGithubRepository(github)) {
    throw new Error(`'${github}' is not a GitHub owner/name`);
  }
};

export const isGithubUrl = (url: string): boolean =>
  url.startsWith('https://github.com/');

const ticketUrl = (url: string): string => {
  if (!isGithubUrl(url)) {
    throw new Error(`GitHub returned an unexpected issue URL '${url}'`);
  }
  return url;
};

export const pullRequestUrl = (url: string): string => {
  if (!isGithubUrl(url)) {
    throw new Error(`GitHub returned an unexpected pull request URL '${url}'`);
  }
  return url;
};

export const ticketVersion = ({ title, body }: { title: string; body: string }): string =>
  createHash('sha256').update(JSON.stringify([title, body])).digest('hex');

export interface BlockerNode {
  number: number;
  state: string;
  url: string;
  repository: { nameWithOwner: string };
}

export const isInRepository = ({ github }: Blocker, repository: string): boolean =>
  github.toLowerCase() === repository.toLowerCase();

export const openBlockers = (nodes: BlockerNode[]): Blocker[] =>
  nodes
    .filter((blocker) => blocker.state === 'OPEN')
    .map(({ repository, number, url }) => ({ github: repository.nameWithOwner, number, url: ticketUrl(url) }));

const toBlockers = ({ blockedBy, issueDependenciesSummary }: IssueNode): Pick<Ticket, 'blocked' | 'blockedBy' | 'unreadableBlockers'> => {
  const listed = openBlockers(blockedBy.nodes);
  return {
    blocked: issueDependenciesSummary.blockedBy > 0,
    blockedBy: listed,
    unreadableBlockers: Math.max(0, issueDependenciesSummary.blockedBy - listed.length),
  };
};

const toTicket = (issue: IssueNode): PolledTicket => ({
  number: issue.number,
  title: issue.title,
  url: ticketUrl(issue.url),
  parent:
    issue.parent === null
      ? null
      : {
          number: issue.parent.number,
          title: issue.parent.title,
          url: issue.parent.url,
        },
  createdAt: issue.createdAt,
  forgeReady: issue.labels.nodes.some((label) => label.name === FORGE_READY),
  forgeLabelled: issue.labels.nodes.some((label) => label.name.startsWith(FORGE_LABEL_PREFIX)),
  forHuman: issue.labels.nodes.some((label) => label.name === READY_FOR_HUMAN),
  ...toBlockers(issue),
  assignees: issue.assignees.nodes.map(({ login, avatarUrl }) => ({ login, avatarUrl })),
  version: ticketVersion(issue),
});

export const requestGraphql = (
  fetch: Fetch,
  token: string,
  query: string,
  github: string,
  variables: Record<string, string | number | null>,
): Promise<Response> => {
  requireGithubRepository(github);
  const [owner, name] = github.split('/');
  return fetch(GITHUB_GRAPHQL_API, {
    method: 'POST',
    headers: {
      authorization: `bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      query,
      variables: { owner, name, ...variables },
    }),
  });
};

const QUERY_NAME = /\b(?:query|mutation)\s+(\w+)/;

export const readGraphql = async <Data>(
  response: Response,
  query: string,
  where: string,
): Promise<Data | undefined> => {
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status} for ${where}`);
  }
  const { data, errors } = (await response.json()) as {
    data?: Data;
    errors?: { message: string }[];
  };
  if (errors !== undefined && errors.length > 0) {
    throw new Error(
      `GitHub rejected the ${QUERY_NAME.exec(query)?.[1] ?? 'GraphQL'} query for ${where}: ${errors.map((error) => error.message).join('; ')}`,
    );
  }
  return data;
};

export const requestFrontierPage = (
  fetch: Fetch,
  token: string,
  github: string,
  label: string,
  { first, after }: { first: number; after: string | null },
): Promise<Response> =>
  requestGraphql(fetch, token, FRONTIER_QUERY, github, { label, first, after });

export const requestTicket = (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<Response> =>
  requestGraphql(fetch, token, TICKET_QUERY, github, { number });

export const requestClosingPullRequests = (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<Response> =>
  requestGraphql(fetch, token, CLOSING_PULL_REQUESTS_QUERY, github, { number });

const queryPage = async <Node>(
  query: string,
  request: (after: string | null) => Promise<Response>,
  github: string,
  after: string | null,
): Promise<IssuePage<Node>> => {
  const data = await readGraphql<{ repository: { issues: IssuePage<Node> } | null }>(
    await request(after),
    query,
    github,
  );
  const repository = data?.repository;
  if (repository === undefined || repository === null) {
    throw new Error(`GitHub found no repository ${github}`);
  }
  return repository.issues;
};

const queryIssues = async <Node>(
  query: string,
  github: string,
  request: (after: string | null) => Promise<Response>,
): Promise<Node[]> => {
  const issues: Node[] = [];
  const cursors = new Set<string>();
  let after: string | null = null;
  do {
    const page: IssuePage<Node> = await queryPage<Node>(query, request, github, after);
    issues.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    if (after !== null && cursors.has(after)) {
      throw new Error(`GitHub paging did not advance for ${github}`);
    }
    if (after !== null) cursors.add(after);
  } while (after !== null);
  return issues;
};

const queryTicketsLabelled = async (
  fetch: Fetch,
  token: string,
  github: string,
  label: string,
): Promise<PolledTicket[]> =>
  (
    await queryIssues<IssueNode>(FRONTIER_QUERY, github, (after) =>
      requestFrontierPage(fetch, token, github, label, {
        first: FRONTIER_PAGE_SIZE,
        after,
      }),
    )
  ).map(toTicket);

export const queryFrontier = async (
  fetch: Fetch,
  token: string,
  github: string,
): Promise<PolledTicket[]> => {
  const agent = await queryTicketsLabelled(fetch, token, github, READY_FOR_AGENT);
  const human = await queryTicketsLabelled(fetch, token, github, READY_FOR_HUMAN);
  const stored = new Set(human.map((ticket) => ticket.number));
  return [...agent.filter((ticket) => !stored.has(ticket.number)), ...human].sort(oldestFirst);
};

interface ClosedNode {
  number: number;
  title: string;
  url: string;
  createdAt: string;
  closedAt: string | null;
  parent: SpecRef | null;
}

export const requestClosedPage = (
  fetch: Fetch,
  token: string,
  github: string,
  label: string,
  since: string,
  { first, after }: { first: number; after: string | null },
): Promise<Response> =>
  requestGraphql(fetch, token, CLOSED_QUERY, github, { label, since, first, after });

const queryClosedLabelled = async (
  fetch: Fetch,
  token: string,
  github: string,
  label: string,
  since: string,
): Promise<ClosedTicket[]> =>
  (
    await queryIssues<ClosedNode>(CLOSED_QUERY, github, (after) =>
      requestClosedPage(fetch, token, github, label, since, {
        first: FRONTIER_PAGE_SIZE,
        after,
      }),
    )
  )
    .filter((issue) => issue.closedAt !== null && issue.closedAt >= since)
    .map((issue) => ({
      number: issue.number,
      title: issue.title,
      url: ticketUrl(issue.url),
      parent:
        issue.parent === null
          ? null
          : { number: issue.parent.number, title: issue.parent.title, url: issue.parent.url },
      createdAt: issue.createdAt,
      closedAt: issue.closedAt as string,
      forHuman: label === READY_FOR_HUMAN,
    }));

export const newestClosedFirst = (a: Pick<ClosedTicket, 'closedAt' | 'number'>, b: Pick<ClosedTicket, 'closedAt' | 'number'>): number =>
  b.closedAt.localeCompare(a.closedAt) || b.number - a.number;

export const queryClosed = async (
  fetch: Fetch,
  token: string,
  github: string,
  now: number = Date.now(),
): Promise<ClosedTicket[]> => {
  const since = new Date(now - CLOSED_WINDOW_MS).toISOString();
  const agent = await queryClosedLabelled(fetch, token, github, READY_FOR_AGENT, since);
  const human = await queryClosedLabelled(fetch, token, github, READY_FOR_HUMAN, since);
  const byHuman = new Set(human.map((ticket) => ticket.number));
  return [...agent.filter((ticket) => !byHuman.has(ticket.number)), ...human].sort(newestClosedFirst);
};

export type LabelledIssue = RefinementRequest;

export const requestLabelledPage = (
  fetch: Fetch,
  token: string,
  github: string,
  label: string,
  { first, after }: { first: number; after: string | null },
): Promise<Response> =>
  requestGraphql(fetch, token, LABELLED_QUERY, github, { label, first, after });

export const queryLabelled = async (
  fetch: Fetch,
  token: string,
  github: string,
  label: string,
): Promise<LabelledIssue[]> =>
  (
    await queryIssues<LabelledIssue>(LABELLED_QUERY, github, (after) =>
      requestLabelledPage(fetch, token, github, label, {
        first: FRONTIER_PAGE_SIZE,
        after,
      }),
    )
  ).map((issue) => ({
    number: issue.number,
    title: issue.title,
    url: ticketUrl(issue.url),
    createdAt: issue.createdAt,
  }));

export const queryRequests = (
  fetch: Fetch,
  token: string,
  github: string,
): Promise<RefinementRequest[]> =>
  queryLabelled(fetch, token, github, READY_FOR_REFINEMENT);

export interface TicketState {
  number: number;
  title: string;
  url: string;
  open: boolean;
  labels: string[];
  blockedBy: number;
}

interface TicketNode {
  number: number;
  title: string;
  url: string;
  state: string;
  labels: { nodes: { name: string }[] };
  issueDependenciesSummary: { blockedBy: number };
}

interface TicketResponse {
  repository: { issue: TicketNode | null } | null;
}

export const queryTicket = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<TicketState> => {
  const data = await readGraphql<TicketResponse>(
    await requestTicket(fetch, token, github, number),
    TICKET_QUERY,
    `${github}#${number}`,
  );
  const issue = data?.repository?.issue;
  if (issue === undefined || issue === null) {
    throw new Error(`GitHub found no ticket ${github}#${number}`);
  }
  return {
    number: issue.number,
    title: issue.title,
    url: ticketUrl(issue.url),
    open: issue.state === 'OPEN',
    labels: issue.labels.nodes.map((label) => label.name),
    blockedBy: issue.issueDependenciesSummary.blockedBy,
  };
};

interface ClosingPullRequestsResponse {
  repository: {
    issue: {
      closedByPullRequestsReferences: {
        nodes: {
          number: number;
          url: string;
          state: string;
          isCrossRepository: boolean;
          repository: { nameWithOwner: string };
        }[];
      };
    } | null;
  } | null;
}

export const findOpenClosingPullRequest = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<PullRequestRef | null> => {
  const data = await readGraphql<ClosingPullRequestsResponse>(
    await requestClosingPullRequests(fetch, token, github, number),
    CLOSING_PULL_REQUESTS_QUERY,
    `${github}#${number}`,
  );
  const issue = data?.repository?.issue;
  if (issue === undefined || issue === null) {
    throw new Error(`GitHub found no pull requests closing ${github}#${number}`);
  }
  const pullRequest = issue.closedByPullRequestsReferences.nodes.find(
    (node) =>
      node.state === 'OPEN' &&
      !node.isCrossRepository &&
      node.repository.nameWithOwner.toLowerCase() === github.toLowerCase(),
  );
  return pullRequest === undefined
    ? null
    : { number: pullRequest.number, url: pullRequestUrl(pullRequest.url) };
};

export interface PullRequestReadiness {
  draft: boolean;
  failing: string[];
  pending: string[];
}

interface CheckContextNode {
  __typename: 'CheckRun' | 'StatusContext';
  name?: string;
  status?: string;
  conclusion?: string | null;
  context?: string;
  state?: string;
  isRequired: boolean;
}

interface PullRequestReadinessResponse {
  repository: {
    pullRequest: {
      isDraft: boolean;
      commits: {
        nodes: {
          commit: {
            statusCheckRollup: {
              contexts: {
                pageInfo: { hasNextPage: boolean };
                nodes: CheckContextNode[];
              };
            } | null;
          };
        }[];
      };
    } | null;
  } | null;
}

const PASSING_CONCLUSIONS = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

const PENDING_STATES = new Set(['PENDING', 'EXPECTED']);

const checkOutcome = (node: CheckContextNode): 'passing' | 'failing' | 'pending' => {
  if (node.__typename === 'StatusContext') {
    if (node.state === 'SUCCESS') return 'passing';
    return PENDING_STATES.has(node.state ?? '') ? 'pending' : 'failing';
  }
  if (node.status !== 'COMPLETED') return 'pending';
  return PASSING_CONCLUSIONS.has(node.conclusion ?? '') ? 'passing' : 'failing';
};

export const queryPullRequestReadiness = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<PullRequestReadiness> => {
  const subject = `${github}#${number}`;
  const data = await readGraphql<PullRequestReadinessResponse>(
    await requestGraphql(fetch, token, PULL_REQUEST_READINESS_QUERY, github, { number }),
    PULL_REQUEST_READINESS_QUERY,
    subject,
  );
  const pullRequest = data?.repository?.pullRequest;
  if (pullRequest === undefined || pullRequest === null) {
    throw new Error(`GitHub found no pull request ${subject}`);
  }
  const contexts = pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.contexts;
  if (contexts?.pageInfo.hasNextPage === true) {
    throw new Error(`${subject} has more checks than forge reads`);
  }
  const required = (contexts?.nodes ?? []).filter((node) => node.isRequired);
  const named = (outcome: 'failing' | 'pending'): string[] =>
    required
      .filter((node) => checkOutcome(node) === outcome)
      .map((node) => (node.__typename === 'CheckRun' ? node.name : node.context) ?? 'unnamed');
  return { draft: pullRequest.isDraft, failing: named('failing'), pending: named('pending') };
};

interface PullRequestClosingIssuesResponse {
  repository: {
    pullRequest: {
      closingIssuesReferences: {
        pageInfo: { hasNextPage: boolean };
        nodes: { number: number; repository: { nameWithOwner: string } }[];
      };
    } | null;
  } | null;
}

export const queryPullRequestClosingIssues = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<number[]> => {
  const subject = `${github}#${number}`;
  const data = await readGraphql<PullRequestClosingIssuesResponse>(
    await requestGraphql(fetch, token, PULL_REQUEST_CLOSING_ISSUES_QUERY, github, { number }),
    PULL_REQUEST_CLOSING_ISSUES_QUERY,
    subject,
  );
  const references = data?.repository?.pullRequest?.closingIssuesReferences;
  if (references === undefined) {
    throw new Error(`GitHub found no pull request ${subject}`);
  }
  if (references.pageInfo.hasNextPage) {
    throw new Error(`${subject} closes more issues than forge reads`);
  }
  return references.nodes
    .filter((issue) => issue.repository.nameWithOwner.toLowerCase() === github.toLowerCase())
    .map((issue) => issue.number);
};

interface ReviewThreadsResponse {
  repository: {
    pullRequest: {
      reviewThreads: { pageInfo: { hasNextPage: boolean }; nodes: { isResolved: boolean }[] };
    } | null;
  } | null;
}

export const queryUnresolvedThreads = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<number> => {
  const subject = `${github}#${number}`;
  const data = await readGraphql<ReviewThreadsResponse>(
    await requestGraphql(fetch, token, REVIEW_THREADS_QUERY, github, { number }),
    REVIEW_THREADS_QUERY,
    subject,
  );
  const threads = data?.repository?.pullRequest?.reviewThreads;
  if (threads === undefined) {
    throw new Error(`GitHub found no pull request ${subject}`);
  }
  if (threads.pageInfo.hasNextPage) {
    throw new Error(`${subject} has more review threads than forge reads`);
  }
  return threads.nodes.filter(({ isResolved }) => !isResolved).length;
};

export interface PullRequestSnapshot {
  state: PullRequestState;
  headSha: string;
  settledAt: string | null;
  commitAuthors: (string | null)[];
}

interface PullRequestNode {
  state: string;
  headRefOid: string;
  mergedAt: string | null;
  closedAt: string | null;
  commits: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { commit: { author: { email: string | null } | null } }[];
  };
}

interface PullRequestResponse {
  repository: { pullRequest: PullRequestNode | null } | null;
}

export const requestPullRequest = (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
  after: string | null,
): Promise<Response> =>
  requestGraphql(fetch, token, PULL_REQUEST_QUERY, github, { number, after });

const queryPullRequestPage = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
  after: string | null,
): Promise<PullRequestNode> => {
  const data = await readGraphql<PullRequestResponse>(
    await requestPullRequest(fetch, token, github, number, after),
    PULL_REQUEST_QUERY,
    `${github}#${number}`,
  );
  const pullRequest = data?.repository?.pullRequest;
  if (pullRequest === undefined || pullRequest === null) {
    throw new Error(`GitHub found no pull request ${github}#${number}`);
  }
  return pullRequest;
};

const PULL_REQUEST_STATES: Record<string, PullRequestState> = {
  OPEN: 'open',
  MERGED: 'merged',
  CLOSED: 'closed',
};

export const queryPullRequest = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<PullRequestSnapshot> => {
  const commitAuthors: (string | null)[] = [];
  const cursors = new Set<string>();
  let after: string | null = null;
  let first: PullRequestNode | null = null;
  do {
    const page: PullRequestNode = await queryPullRequestPage(fetch, token, github, number, after);
    first ??= page;
    commitAuthors.push(...page.commits.nodes.map(({ commit }) => commit.author?.email ?? null));
    after = page.commits.pageInfo.hasNextPage ? page.commits.pageInfo.endCursor : null;
    if (after !== null && cursors.has(after)) {
      throw new Error(`GitHub paging did not advance for ${github}#${number}`);
    }
    if (after !== null) cursors.add(after);
  } while (after !== null);
  const state = Object.hasOwn(PULL_REQUEST_STATES, first.state)
    ? PULL_REQUEST_STATES[first.state]
    : undefined;
  if (state === undefined) {
    throw new Error(`GitHub reported ${github}#${number} in an unknown state '${first.state}'`);
  }
  return {
    state,
    headSha: first.headRefOid,
    settledAt: state === 'merged' ? first.mergedAt : state === 'closed' ? first.closedAt : null,
    commitAuthors,
  };
};

export interface PullRequestHead extends PullRequestRef {
  open: boolean;
  fromFork: boolean;
  branch: string;
  headSha: string;
  closes: number[];
}

interface PullRequestHeadResponse {
  repository: {
    pullRequest: {
      number: number;
      url: string;
      state: string;
      isCrossRepository: boolean;
      headRefName: string;
      headRefOid: string;
      closingIssuesReferences: {
        nodes: { number: number; repository: { nameWithOwner: string } }[];
      };
    } | null;
  } | null;
}

export const queryPullRequestHead = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<PullRequestHead> => {
  const data = await readGraphql<PullRequestHeadResponse>(
    await requestGraphql(fetch, token, PULL_REQUEST_HEAD_QUERY, github, { number }),
    PULL_REQUEST_HEAD_QUERY,
    `${github}#${number}`,
  );
  const pullRequest = data?.repository?.pullRequest;
  if (pullRequest === undefined || pullRequest === null) {
    throw new Error(`GitHub found no pull request ${github}#${number}`);
  }
  return {
    number: pullRequest.number,
    url: pullRequestUrl(pullRequest.url),
    open: pullRequest.state === 'OPEN',
    fromFork: pullRequest.isCrossRepository,
    branch: pullRequest.headRefName,
    headSha: pullRequest.headRefOid,
    closes: pullRequest.closingIssuesReferences.nodes
      .filter((issue) => issue.repository.nameWithOwner.toLowerCase() === github.toLowerCase())
      .map((issue) => issue.number),
  };
};

export type Mergeable = 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';

export interface PullRequestConflict {
  defaultBranch: string;
  defaultSha: string;
  mergeable: Mergeable;
  headSha: string;
}

interface PullRequestConflictResponse {
  repository: {
    defaultBranchRef: { name: string; target: { oid: string } | null } | null;
    pullRequest: {
      mergeable: Mergeable;
      headRefOid: string;
    } | null;
  } | null;
}

export const queryPullRequestConflict = async (
  fetch: Fetch,
  token: string,
  github: string,
  number: number,
): Promise<PullRequestConflict> => {
  const data = await readGraphql<PullRequestConflictResponse>(
    await requestGraphql(fetch, token, PULL_REQUEST_CONFLICT_QUERY, github, { number }),
    PULL_REQUEST_CONFLICT_QUERY,
    `${github}#${number}`,
  );
  const pullRequest = data?.repository?.pullRequest;
  if (pullRequest === undefined || pullRequest === null) {
    throw new Error(`GitHub found no pull request ${github}#${number}`);
  }
  const branch = data?.repository?.defaultBranchRef;
  if (branch === undefined || branch === null || branch.target === null) {
    throw new Error(`GitHub reported no default branch for ${github}`);
  }
  return {
    defaultBranch: branch.name,
    defaultSha: branch.target.oid,
    mergeable: pullRequest.mergeable,
    headSha: pullRequest.headRefOid,
  };
};

export const reworkOf = (commitAuthors: (string | null)[], forgeEmail: string): number =>
  commitAuthors.filter((email) => email?.toLowerCase() !== forgeEmail.toLowerCase()).length;

export const offFrontier = (ticket: TicketState): string | null => {
  if (!ticket.open) return 'it is closed';
  if (!ticket.labels.includes(READY_FOR_AGENT)) {
    return `it is not labelled ${READY_FOR_AGENT}`;
  }
  if (ticket.blockedBy > 0) return 'it has open blockers';
  return null;
};
