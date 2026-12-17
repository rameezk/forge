# 0134. Forge tracks the reviewable size of every ticket pull request

## Status

Accepted

Builds on ADR-0133.

## Context

The review budget (ADR-0133) is judged when a spec is sliced, not measured, so whether it holds shows only in what merges. Raw lines mislead: moved code counts twice and lockfiles dwarf the change, as in forge#919 and patient-folio#19.

- Option 1: Look back over merged pull requests by hand when reviews feel heavy.
- Option 2: Track it in forge, approximating from GitHub's file list, which counts code moved between files twice.
- Option 3: Track it in forge, measuring exactly from a git checkout: lockfiles and generated files left out, moved code counted once, recorded test data counted apart.

## Decision

We will go with Option 3. A `forge-pr-size` pass, on its own timer, measures each ticket pull request forge opened once it closes, merged or not, on its final head against its base, through one measure module that also owns the lockfile and generated-file classification grading uses. It records the size and the ticket's acceptance-criteria count in a store concern of its own, and Insights charts both against the budget. Every managed repository is measured unless its config opts out.

## Consequences

Drift from the review budget shows without anyone running an analysis, and the acceptance-criteria count tests the budget's main signal. Forge keeps a clone per managed repository under its state directory and fetches each closed pull request into it. Tracking does not depend on grading being on. Pull requests forge did not open from a ticket are not measured.
