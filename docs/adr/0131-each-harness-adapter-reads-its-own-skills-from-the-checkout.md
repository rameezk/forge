# 0131. Each harness adapter reads its own skills from the checkout

## Status

Accepted

Amends ADR-0023 and ADR-0034. Follows ADR-0055.

## Context

The runner resolves every checkout through pi's `loadSkills` before any harness starts, so the shared `Checkout` carries pi's skill dirs, `.pi/SYSTEM.md`, `.pi/APPEND_SYSTEM.md` and pi's choice of instructions file, and the runner hashes pi's skill dirs into every fingerprint. A Claude Code run gets pi's catalogue for its skill-load tracker, is refused over links under `.pi/skills` it never loads, and starts a new cohort when they change. ADR-0055 puts skill loads behind the adapter.

- Option 1: Each adapter reads the checkout in one async `prepare` on its harness run, called by the runner inside the setup timeout once the workspace is open. It refuses there if it must, keeps its catalogue for the run and returns its fingerprint basis, skills hash included. A refusal comes after the devShell is built.
- Option 2: Keep `fingerprintBasis` and add a separate preparation call. Two calls the runner must order, for nothing more.
- Option 3: Hand the harness run to the workspace setup so pi's checks still run before the devShell. Refusals stay early, but the checkout setup learns about harnesses.
- Option 4: Amend ADR-0055 to say a checkout's skills are always seen through pi's loader.

## Decision

We will go with Option 1. `Checkout` holds only the checkout's real root. pi's `prepare` runs pi's loader, the ADR-0023 link walk and entry cap over pi's skill dirs only, and its `/name` check. Claude Code's `prepare` builds a catalogue of `.claude/skills` as Claude Code names them, and refuses a `/name` prompt as `skill-not-found` when no `.claude` skill or command answers to it.

## Consequences

A harness's cohorts, skill loads and refusals follow only what that harness loads. An unknown skill or unsafe link is refused after the devShell is built rather than before, still before the harness starts. A Claude Code run no longer fails over links it never follows; bwrap stays its boundary. Every Claude Code worker starts a new cohort on the deploy that ships it.
