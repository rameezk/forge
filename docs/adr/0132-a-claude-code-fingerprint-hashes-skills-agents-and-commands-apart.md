# 0132. A Claude Code fingerprint hashes the repository's skills, agents and commands apart

## Status

Accepted

Amends ADR-0034 and ADR-0057.

## Context

A Claude Code fingerprint hashes the repository's skills, agents and commands together in `plugin`, and the runner also records pi's skills hash in `skills`. A cohort diff can only say the plugin directory changed, never that a skill did, while edits Claude Code never loads still split its cohorts.

- Option 1: Leave `skills` out on Claude Code and keep `plugin`. Nothing is hashed twice, but no field names a skill change.
- Option 2: Record `.claude/skills` in `skills` and keep `plugin` over all three. Skills are hashed twice.
- Option 3: Record `.claude/skills` in `skills`, `.claude/agents` in `agents` and `.claude/commands` in `commands`, and stop writing `plugin`.

## Decision

We will go with Option 3. Each harness supplies its own `skills` hash. On Claude Code the three hashes follow the plugin dir's links as the plugin hash did. Fingerprints already recorded keep their `plugin` field.

## Consequences

A skill edit shows as a changed skills row on either harness, and an agent or command edit as its own row. Adding the fields starts new cohorts for every Claude Code worker. The cohort page keeps a plugin directory row for old fingerprints.
