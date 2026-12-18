import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...IDENTITY },
  }).trim();

export const lines = (label: string, count: number): string =>
  Array.from({ length: count }, (_, index) => `${label} ${index}\n`).join('');

export interface TestRepository {
  path: string;
  write: (files: Record<string, string | Buffer>) => void;
  commit: (message: string) => string;
  head: () => string;
  revision: (name: string) => string;
  checkout: (revision: string) => void;
  branch: (name: string) => void;
}

export const commitAll = (path: string, message: string): string => {
  git(path, 'add', '-A');
  git(path, 'commit', '--allow-empty', '-q', '-m', message);
  return git(path, 'rev-parse', 'HEAD');
};

export const newRepository = (files: Record<string, string | Buffer>): TestRepository => {
  const path = mkdtempSync(join(tmpdir(), 'forge-measure-'));
  git(path, 'init', '-q', '-b', 'main');
  const repository: TestRepository = {
    path,
    write: (changes) => {
      for (const [name, content] of Object.entries(changes)) {
        mkdirSync(dirname(join(path, name)), { recursive: true });
        writeFileSync(join(path, name), content);
      }
    },
    commit: (message) => commitAll(path, message),
    head: () => git(path, 'rev-parse', 'HEAD'),
    revision: (name) => git(path, 'rev-parse', name),
    checkout: (revision) => {
      git(path, 'checkout', '-q', '--detach', revision);
    },
    branch: (name) => {
      git(path, 'branch', '-f', name, 'HEAD');
    },
  };
  repository.write(files);
  repository.commit('initial');
  return repository;
};
