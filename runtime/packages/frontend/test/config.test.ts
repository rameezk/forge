import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveServeConfig } from '../src/index.ts';

test('given state dir and socket, when resolved, then they are used', () => {
  assert.deepEqual(
    resolveServeConfig({
      FORGE_STATE_DIR: '/var/lib/forge',
      FORGE_FRONTEND_SOCKET: '/run/forge-frontend/dashboard.sock',
      FORGE_MAX_CONCURRENT: '3',
    }),
    { stateDir: '/var/lib/forge', socketPath: '/run/forge-frontend/dashboard.sock', maxConcurrent: 3, maxOpenPullRequests: 5, dispatchOrder: 'oldest', repositoryPriorities: {}, gradingRepositories: [], autoMergeRepositories: [], feedbackRepositories: [], ticketRepositories: [], conflictRepositories: [], quietPeriodSeconds: 600, timeZone: 'UTC', deployStatusFile: null, repositoriesFile: null },
  );
});

test('given the repositories with a feedback worker, when resolved, then they are listed', () => {
  const base = { FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' };
  assert.deepEqual(resolveServeConfig({ ...base, FORGE_FEEDBACK_REPOSITORIES: 'forge,site' }).feedbackRepositories, ['forge', 'site']);
  assert.deepEqual(resolveServeConfig(base).feedbackRepositories, []);
});

test('given the repositories with grading on, when resolved, then they are listed', () => {
  const base = { FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' };
  assert.deepEqual(resolveServeConfig({ ...base, FORGE_GRADING_REPOSITORIES: 'forge,site' }).gradingRepositories, ['forge', 'site']);
  assert.deepEqual(resolveServeConfig({ ...base, FORGE_AUTO_MERGE_REPOSITORIES: 'forge,site' }).autoMergeRepositories, ['forge', 'site']);
});

test('given no socket, when resolved, then it throws naming FORGE_FRONTEND_SOCKET', () => {
  assert.throws(() => resolveServeConfig({ FORGE_STATE_DIR: '/s' }), /FORGE_FRONTEND_SOCKET/);
});

test('given a socket that is not an absolute path, when resolved, then it throws naming FORGE_FRONTEND_SOCKET', () => {
  for (const value of ['', '7787', 'dashboard.sock']) {
    assert.throws(
      () => resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: value }),
      /FORGE_FRONTEND_SOCKET/,
    );
  }
});

test('given no running limit, when resolved, then it defaults to 1', () => {
  assert.equal(resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' }).maxConcurrent, 1);
});

test('given a running limit that is not a positive integer, when resolved, then it throws', () => {
  for (const value of ['nope', '0', '-1', '1.5']) {
    assert.throws(
      () => resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock', FORGE_MAX_CONCURRENT: value }),
      /FORGE_MAX_CONCURRENT/,
    );
  }
});

test('given no state dir, when resolved, then it throws', () => {
  assert.throws(() => resolveServeConfig({}), /FORGE_STATE_DIR/);
});

test('given no display time zone, when resolved, then it is UTC', () => {
  assert.equal(resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' }).timeZone, 'UTC');
});

test('given a display time zone, when resolved, then it is used', () => {
  assert.equal(
    resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock', FORGE_DASHBOARD_TIME_ZONE: 'Africa/Johannesburg' }).timeZone,
    'Africa/Johannesburg',
  );
});

test('given an invalid display time zone, when resolved, then it throws', () => {
  assert.throws(
    () => resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock', FORGE_DASHBOARD_TIME_ZONE: 'Mars/Olympus' }),
    /FORGE_DASHBOARD_TIME_ZONE.*Mars\/Olympus/,
  );
});

test('given a review limit, when resolved, then it is used, and null turns it off', () => {
  const base = { FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' };
  assert.equal(resolveServeConfig({ ...base, FORGE_MAX_OPEN_PULL_REQUESTS: '3' }).maxOpenPullRequests, 3);
  assert.equal(resolveServeConfig({ ...base, FORGE_MAX_OPEN_PULL_REQUESTS: 'null' }).maxOpenPullRequests, null);
});

test('given no review limit, when resolved, then it defaults to 5', () => {
  assert.equal(resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' }).maxOpenPullRequests, 5);
});

test('given a review limit that is not a positive integer or null, when resolved, then it throws', () => {
  for (const value of ['nope', '0', '-1', '1.5', '']) {
    assert.throws(
      () => resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock', FORGE_MAX_OPEN_PULL_REQUESTS: value }),
      /FORGE_MAX_OPEN_PULL_REQUESTS/,
    );
  }
});

test('given a deploy status file, when resolved, then it is used', () => {
  const config = resolveServeConfig({
    FORGE_STATE_DIR: '/s',
    FORGE_FRONTEND_SOCKET: '/run/d.sock',
    FORGE_PULL_DEPLOY_STATUS_FILE: '/var/lib/forge-pull-deploy/status.json',
  });
  assert.equal(config.deployStatusFile, '/var/lib/forge-pull-deploy/status.json');
});

test('given a deploy status file that is not an absolute path, when resolved, then it throws naming FORGE_PULL_DEPLOY_STATUS_FILE', () => {
  assert.throws(
    () => resolveServeConfig({ FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/run/d.sock', FORGE_PULL_DEPLOY_STATUS_FILE: 'status.json' }),
    /FORGE_PULL_DEPLOY_STATUS_FILE/,
  );
});

test('given a repositories file, when resolved, then it is used, and one that is not an absolute path throws naming FORGE_REPOSITORIES_FILE', () => {
  const base = { FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/run/d.sock' };
  assert.equal(resolveServeConfig({ ...base, FORGE_REPOSITORIES_FILE: '/nix/store/x-repositories.json' }).repositoriesFile, '/nix/store/x-repositories.json');
  assert.throws(() => resolveServeConfig({ ...base, FORGE_REPOSITORIES_FILE: 'repositories.json' }), /FORGE_REPOSITORIES_FILE/);
});

test('given the dispatch order and repository priorities, when resolved, then they are used, and a bad order or priority throws', () => {
  const base = { FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' };
  const config = resolveServeConfig({ ...base, FORGE_DISPATCH_ORDER: 'urgency', FORGE_REPOSITORY_PRIORITIES: 'forge=10,site=-2' });
  assert.equal(config.dispatchOrder, 'urgency');
  assert.deepEqual(config.repositoryPriorities, { forge: 10, site: -2 });
  assert.throws(() => resolveServeConfig({ ...base, FORGE_DISPATCH_ORDER: 'newest' }), /FORGE_DISPATCH_ORDER/);
  assert.throws(() => resolveServeConfig({ ...base, FORGE_REPOSITORY_PRIORITIES: 'forge=high' }), /FORGE_REPOSITORY_PRIORITIES/);
  assert.throws(() => resolveServeConfig({ ...base, FORGE_REPOSITORY_PRIORITIES: 'forge=' }), /FORGE_REPOSITORY_PRIORITIES/);
});

test('given the repositories with a ticket or conflict worker and a quiet period, when resolved, then the dashboard holds each list and that period', () => {
  const base = { FORGE_STATE_DIR: '/s', FORGE_FRONTEND_SOCKET: '/s.sock' };
  const config = resolveServeConfig({ ...base, FORGE_TICKET_REPOSITORIES: 'forge,site', FORGE_CONFLICT_REPOSITORIES: 'site', FORGE_QUIET_PERIOD_SECONDS: '120' });

  assert.deepEqual([config.ticketRepositories, config.conflictRepositories, config.quietPeriodSeconds], [['forge', 'site'], ['site'], 120]);
  for (const value of ['', '-1', '1.5', 'soon']) {
    assert.throws(() => resolveServeConfig({ ...base, FORGE_QUIET_PERIOD_SECONDS: value }), /FORGE_QUIET_PERIOD_SECONDS/);
  }
});
