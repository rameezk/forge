import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import type { Checkout } from './harness.ts';
import { finish, killOnAbort } from './setup.ts';

export const cloneCheckout = (
  github: string,
  dir: string,
  env: NodeJS.ProcessEnv,
  {
    branch,
    blobless,
    signal,
  }: { branch?: string | undefined; blobless: boolean; signal?: AbortSignal },
): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      'git',
      [
        'clone',
        '--quiet',
        ...(blobless ? ['--filter=blob:none'] : []),
        ...(branch === undefined ? [] : ['--branch', branch]),
        '--',
        `https://github.com/${github}.git`,
        dir,
      ],
      { env, stdio: ['ignore', 'ignore', 'pipe'], detached: signal !== undefined },
    );
    if (signal !== undefined) killOnAbort(child, signal);
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const reason = stderr.trim();
      reject(
        new Error(
          `git could not clone ${github}${reason.length === 0 ? '' : `: ${reason}`}`,
        ),
      );
    });
  });

export const headCommit = async (
  dir: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<string> => {
  const { code, stdout, stderr } = await finish('git', ['rev-parse', 'HEAD'], {
    cwd: dir,
    env,
    ...(signal === undefined ? {} : { signal }),
  });
  if (code !== 0) {
    throw new Error(`git rev-parse failed: ${stderr.trim() || `exited with ${code}`}`);
  }
  return stdout.trim();
};

export const resolveCheckout = (dir: string): Checkout => ({ root: realpathSync(dir) });

export class SkillNotFound extends Error {}
