# 0137. A pi subagent's generations are accounted from its forwarded events

## Status

Accepted

Amends ADR-0009. Follows ADR-0052.

## Context

ADR-0009 has the subagent extension return each child's response ids and usage in the tool result `details`, and the adapter price them from `tool_execution_end`. The adapter has never done that: it reads the child events the extension forwards in `tool_execution_update`. The extension still builds the `details` copy, which nothing reads.

- Option 1: Account from the forwarded child events and drop the copy. They carry every assistant message, compaction and cache-warm call as it happens.
- Option 2: Price from the tool result as ADR-0009 says. It holds only assistant messages, so a subagent's compaction and cache-warm spend (ADR-0052) would be lost, and it arrives only when the child ends, too late for the budget check after each generation (ADR-0045).
- Option 3: Account from the events and keep the copy as a debugging aid. It repeats what the events already say and invites a reader to price from it.

## Decision

We will go with Option 1. The adapter records a subagent's generations from the child events forwarded in `tool_execution_update`, in the same workload and tagged as that subagent's. The tool result `details` carry only the error of a subagent that failed. The rest of ADR-0009 stands.

## Consequences

A subagent's spend counts towards its workload's cost and budget while the child is still running, and what a failed or aborted child had already reported still counts. The forwarded events are the only source of a subagent's usage, so the extension's tests must hold that a child's response ids and usage are forwarded however the child ends.
