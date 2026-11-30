import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { claudeCodeCatalog } from '../src/claude-code-checkout.ts';

const checkout = (): { root: string; outside: string } => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'forge-catalog-')));
  const root = join(base, 'work');
  const outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  return { root, outside };
};

const write = (path: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'skill\n');
};

const link = (target: string, path: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path);
};

test('given .claude/skills is a symlink to .agents/skills inside the checkout, when the catalogue is built, then every skill under it is listed', () => {
  const { root } = checkout();
  write(join(root, '.agents', 'skills', 'one', 'SKILL.md'));
  write(join(root, '.agents', 'skills', 'two', 'SKILL.md'));
  link('../.agents/skills', join(root, '.claude', 'skills'));

  assert.deepEqual([...claudeCodeCatalog(root).skills.keys()], ['one', 'two']);
});

test('given each .claude/skills entry is a symlink to a skill directory inside the checkout, when the catalogue is built, then those skills are listed', () => {
  const { root } = checkout();
  write(join(root, '.agents', 'skills', 'one', 'SKILL.md'));
  link('../../.agents/skills/one', join(root, '.claude', 'skills', 'one'));

  assert.deepEqual([...claudeCodeCatalog(root).skills.keys()], ['one']);
});

test('given a .claude/skills entry that is a symlink resolving outside the checkout, when the catalogue is built, then it is not listed', () => {
  const { root, outside } = checkout();
  write(join(outside, 'escaped', 'SKILL.md'));
  link(join(outside, 'escaped'), join(root, '.claude', 'skills', 'escaped'));

  assert.deepEqual([...claudeCodeCatalog(root).skills.keys()], []);
});

test('given .claude/skills is a symlink to a directory outside the checkout, when the catalogue is built, then none of its skills is listed', () => {
  const { root, outside } = checkout();
  write(join(outside, 'skills', 'escaped', 'SKILL.md'));
  link(join(outside, 'skills'), join(root, '.claude', 'skills'));

  assert.deepEqual([...claudeCodeCatalog(root).skills.keys()], []);
});
