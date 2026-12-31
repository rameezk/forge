import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFLICT_INSTRUCTION, REVISION_INSTRUCTION, UNATTENDED_INSTRUCTION } from '../src/prompts.ts';

const INSTRUCTIONS = {
  dispatch: UNATTENDED_INSTRUCTION,
  revision: REVISION_INSTRUCTION,
  'conflict resolution': CONFLICT_INSTRUCTION,
};

type Kind = keyof typeof INSTRUCTIONS;

interface Expectation {
  says?: readonly string[];
  neverMatches?: readonly RegExp[];
}

const scopedChecks: Expectation = {
  says: [
    "Run only the checks the repository's own instructions name for the areas you changed, never its full suite.",
    "When the repository's instructions name no checks, run the narrowest checks that clearly fit the change and report them, rather than stopping.",
    'End your report with one line naming the local commands that passed, followed by "full suite: CI".',
    'When a required check is killed or cannot run, stop and report that instead of running a narrower or different check.',
    "A missing dependency install is something to do as the repository's instructions say, not a required command that cannot run.",
  ],
  neverMatches: [/make check-no-vm/, /AGENTS\.md/, /choose a narrower check/],
};

const ciRerun: Expectation = {
  says: [
    "You may re-run a CI run, and only through forge's `forge-rerun-ci <run-id>` command, which asks the runner to re-run it and prints its answer, and only under these rules.",
    'Never run `gh run rerun`: your token cannot touch Actions.',
    'Re-run only a failed run on the head of the pull request you work on.',
    'Re-run only when it failed for infrastructure reasons: no jobs created, a startup failure, a lost runner, or a cancellation you did not cause.',
    'A run queued with no jobs for 15 minutes is an infrastructure stall: ask `forge-rerun-ci` to re-run it.',
    'Re-run the same run at most twice; if it still fails or stalls for infrastructure reasons, leave the pull request a draft and name the run, the failure or stall and the attempts in your report.',
    'Never re-run a failing test or step, flaky or not: fix it.',
    'Never dispatch, disable, enable or delete anything in Actions.',
    'Never re-trigger CI with an empty commit or by closing and reopening the pull request.',
  ],
};

const noHumanAnswers: Expectation = {
  says: ['You are running unattended: no human will answer questions or confirm anything while you work.'],
};

const someoneAnswers: Expectation = { neverMatches: [/no human will answer/i] };

const repliesOnThePullRequest: Expectation = {
  says: [
    'Otherwise ask the question as a reply on the pull request',
    'If you stop because you are blocked or have a question, post that as a reply on the pull request.',
  ],
};

const neverAsksForAReply: Expectation = {
  neverMatches: [/reply on the pull request/i, /blocked or have a question/i, /comment/i],
};

const RULES: readonly ({ rule: string } & Partial<Record<Kind, Expectation>>)[] = [
  {
    rule: 'run scoped checks',
    dispatch: scopedChecks,
    revision: scopedChecks,
    'conflict resolution': scopedChecks,
  },
  {
    rule: 're-run CI only for infrastructure failures',
    dispatch: ciRerun,
    revision: ciRerun,
    'conflict resolution': ciRerun,
  },
  {
    rule: 'say whether a human will answer',
    dispatch: noHumanAnswers,
    revision: someoneAnswers,
    'conflict resolution': noHumanAnswers,
  },
  {
    rule: 'say whether a block or question goes in a reply on the pull request',
    dispatch: neverAsksForAReply,
    revision: repliesOnThePullRequest,
    'conflict resolution': neverAsksForAReply,
  },
  {
    rule: 'end the run at once after asking',
    revision: { says: ['end your run at once, without waiting or polling for an answer.'] },
  },
  {
    rule: 'only merge the named sha',
    'conflict resolution': {
      says: [
        "Merge only the default branch sha the task names into the pull request's branch",
        'never rebase',
        'never force-push',
      ],
    },
  },
];

for (const { rule, ...kinds } of RULES) {
  for (const [kind, { says = [], neverMatches = [] }] of Object.entries(kinds) as [Kind, Expectation][]) {
    test(`given the standing instruction of a ${kind}, when it is read, then it keeps the rule: ${rule}`, () => {
      const instruction = INSTRUCTIONS[kind];

      for (const wording of says) {
        assert.ok(instruction.includes(wording), `the ${kind} instruction no longer says: ${wording}`);
      }
      for (const pattern of neverMatches) {
        assert.doesNotMatch(instruction, pattern);
      }
    });
  }
}
