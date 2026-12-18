import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLockfileOrGenerated, measure } from '../src/measure.ts';
import { git, lines, newRepository } from './git-repository.ts';

test('a pull request that changes code and a lockfile leaves the lockfile out of the reviewable lines', () => {
  const repository = newRepository({ 'src/app.ts': lines('app', 10) });
  const base = repository.head();
  repository.write({
    'src/app.ts': lines('app', 10) + lines('feature', 40),
    'package-lock.json': lines('lock', 1500),
  });
  const head = repository.commit('feature');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 40,
    lockfileGeneratedLines: 1500,
    movedLines: 0,
  });
});

test('deleted lines count beside added ones', () => {
  const repository = newRepository({ 'a.ts': lines('a', 30), 'b.ts': lines('b', 5) });
  const base = repository.head();
  repository.write({ 'a.ts': lines('a', 10), 'b.ts': lines('b', 5) + lines('c', 2) });
  const head = repository.commit('trim');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 22,
    lockfileGeneratedLines: 0,
    movedLines: 0,
  });
});

test('a pull request is measured against the commit its branch left, not the base branch tip', () => {
  const repository = newRepository({ 'a.ts': lines('a', 5) });
  const fork = repository.head();
  repository.write({ 'other.ts': lines('other', 100) });
  repository.commit('base moves on');
  repository.checkout(fork);
  repository.write({ 'a.ts': lines('a', 5) + lines('more', 3) });
  const head = repository.commit('branch work');
  const tip = repository.revision('main');
  assert.deepEqual(measure(repository.path, tip, head), {
    reviewableLines: 3,
    lockfileGeneratedLines: 0,
    movedLines: 0,
  });
});

test('a renamed file counts only the lines that changed with it', () => {
  const repository = newRepository({ 'old name.ts': lines('body', 20) });
  const base = repository.head();
  git(repository.path, 'mv', 'old name.ts', 'new.ts');
  repository.write({ 'new.ts': lines('body', 20) + lines('extra', 3) });
  const head = repository.commit('rename');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 3,
    lockfileGeneratedLines: 0,
    movedLines: 0,
  });
});

test('a binary file adds no lines', () => {
  const repository = newRepository({ 'a.ts': lines('a', 1) });
  const base = repository.head();
  repository.write({ 'logo.png': Buffer.from([0, 1, 2, 3, 0, 255]) });
  const head = repository.commit('logo');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 0,
    lockfileGeneratedLines: 0,
    movedLines: 0,
  });
});

test('a file with an unusual name is classified by its path', () => {
  const repository = newRepository({ 'a.ts': lines('a', 1) });
  const base = repository.head();
  repository.write({ 'dir with space/yarn.lock': lines('y', 7), 'ünï.ts': lines('u', 4) });
  const head = repository.commit('names');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 4,
    lockfileGeneratedLines: 7,
    movedLines: 0,
  });
});

test('lockfiles and generated files are recognised by path', () => {
  for (const path of ['package-lock.json', 'a/b/yarn.lock', 'Cargo.lock', 'src/generated/x.ts', 'api.pb.go', 'dist/app.min.js']) {
    assert.equal(isLockfileOrGenerated(path), true, path);
  }
  for (const path of ['src/lock.ts', 'docs/generated-notes.md', 'package.json']) {
    assert.equal(isLockfileOrGenerated(path), false, path);
  }
});

test('a block moved unchanged from one file to another counts once as moved lines', () => {
  const repository = newRepository({ 'a.ts': lines('keep', 5) + lines('block', 200), 'b.ts': lines('other', 5) });
  const base = repository.head();
  repository.write({ 'a.ts': lines('keep', 5), 'b.ts': lines('other', 5) + lines('block', 200) });
  const head = repository.commit('move');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 0,
    lockfileGeneratedLines: 0,
    movedLines: 200,
  });
});

test('a block moved to another place in the same file counts once as moved lines', () => {
  const repository = newRepository({ 'a.ts': lines('first', 100) + lines('second', 100) + lines('third', 20) });
  const base = repository.head();
  repository.write({ 'a.ts': lines('second', 100) + lines('third', 20) + lines('first', 100) });
  const head = repository.commit('reorder');
  const breakdown = measure(repository.path, base, head);
  assert.equal(breakdown.movedLines, 100);
  assert.equal(breakdown.reviewableLines, 0);
});

test('a moved block with edits keeps the edited lines reviewable and counts the unchanged rest as moved', () => {
  const original = Array.from({ length: 60 }, (_, index) => `move ${index}\n`);
  const edited = original.map((line, index) => (index % 6 === 0 ? `edited ${index}\n` : line));
  const repository = newRepository({ 'a.ts': lines('keep', 5) + original.join(''), 'b.ts': lines('other', 5) });
  const base = repository.head();
  repository.write({ 'a.ts': lines('keep', 5), 'b.ts': lines('other', 5) + edited.join('') });
  const head = repository.commit('move and edit');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 20,
    lockfileGeneratedLines: 0,
    movedLines: 50,
  });
});

test('short repeated lines scattered through a change are not moved code', () => {
  const repository = newRepository({ 'a.ts': '}\n}\n}\n' + lines('a', 10), 'b.ts': lines('b', 3) });
  const base = repository.head();
  repository.write({ 'a.ts': lines('a', 10), 'b.ts': lines('b', 3) + '}\n}\n}\n' });
  const head = repository.commit('braces');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 6,
    lockfileGeneratedLines: 0,
    movedLines: 0,
  });
});

test('lines moved into a lockfile are not counted as moved code', () => {
  const repository = newRepository({ 'a.ts': lines('block', 30), 'yarn.lock': lines('lock', 3) });
  const base = repository.head();
  repository.write({ 'a.ts': '', 'yarn.lock': lines('lock', 3) + lines('block', 30) });
  const head = repository.commit('into lockfile');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 30,
    lockfileGeneratedLines: 30,
    movedLines: 0,
  });
});

test('a removed line that starts with dashes is a changed line, not a diff header', () => {
  const repository = newRepository({ 'q.sql': '-- drop\n' + lines('row', 3) });
  const base = repository.head();
  repository.write({ 'q.sql': lines('row', 3) });
  const head = repository.commit('drop comment');
  assert.deepEqual(measure(repository.path, base, head), {
    reviewableLines: 1,
    lockfileGeneratedLines: 0,
    movedLines: 0,
  });
});

test('a diff of many identical short lines is measured quickly and counts none as moved', () => {
  const repository = newRepository({ 'a.ts': '{\n'.repeat(60000), 'b.ts': lines('b', 3) });
  const base = repository.head();
  repository.write({ 'a.ts': '', 'b.ts': lines('b', 3) + '{\n'.repeat(60000) });
  const head = repository.commit('braces');
  const started = Date.now();
  const breakdown = measure(repository.path, base, head);
  assert.ok(Date.now() - started < 5000);
  assert.equal(breakdown.movedLines, 0);
  assert.equal(breakdown.reviewableLines, 120000);
});

test('a moved block that starts with a line removed many times elsewhere is still found', () => {
  const spaced = Array.from({ length: 70 }, (_, index) => `spaced ${index}\n\n`).join('');
  const kept = Array.from({ length: 70 }, (_, index) => `spaced ${index}\n`).join('');
  const repository = newRepository({ 'a.ts': spaced + '\n' + lines('block', 40), 'b.ts': lines('b', 3) });
  const base = repository.head();
  repository.write({ 'a.ts': kept, 'b.ts': lines('b', 3) + '\n' + lines('block', 40) });
  const head = repository.commit('move');
  assert.equal(measure(repository.path, base, head).movedLines, 41);
});

test('a short removed block repeated against a huge added block is measured quickly', () => {
  const repository = newRepository({ 'a.ts': 'x\n'.repeat(1000), 'b.ts': lines('b', 3) });
  const base = repository.head();
  repository.write({ 'a.ts': '', 'b.ts': lines('b', 3) + 'x\n'.repeat(200000) });
  const head = repository.commit('many');
  const started = Date.now();
  const breakdown = measure(repository.path, base, head);
  assert.ok(Date.now() - started < 5000);
  assert.equal(breakdown.movedLines + breakdown.reviewableLines / 2, 100500);
});

test('overlapping candidate runs still find the longer significant move', () => {
  const repository = newRepository({
    'a.ts': 'xx\n' + lines('alpha', 1) + 'yy\n' + lines('zz', 1) + lines('mid', 30),
    'b.ts': lines('b', 3),
  });
  const base = repository.head();
  repository.write({ 'a.ts': 'xx\n', 'b.ts': lines('b', 3) + lines('alpha', 1) + lines('mid', 30) });
  const head = repository.commit('move');
  assert.ok(measure(repository.path, base, head).movedLines >= 30);
});
