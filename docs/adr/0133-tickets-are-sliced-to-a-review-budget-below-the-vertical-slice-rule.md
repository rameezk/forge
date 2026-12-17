# 0133. Tickets are sliced to a review budget below the vertical-slice rule

## Status

Accepted

## Context

The only size limit on a ticket was that it fit in a single fresh context window, and a spec that fit one became one ticket. With today's context windows that admits 2,000 to 3,000 line pull requests. Across 304 merged forge pull requests in six managed repositories up to 2026-12-17, the largest were mostly narrow tickets inflated by moved code, recorded test data or lockfiles, and three bundled 8 or 9 acceptance criteria. Anything over the 300 line auto-merge cap (ADR-0115) waits for a person, and ADR-0123 rules out stacking, so a ticket's size is set when it is sliced.

- Option 1: Keep the context-window limit.
- Option 2: A review budget of about 300 reviewable lines, guiding the slicer through acceptance criteria, bundled behaviours and modules touched, ranked below the vertical-slice rule so it only splits by behaviour, never written onto a ticket.
- Option 3: A hard line limit on tickets or pull requests, enforced while building or before opening the pull request.

## Decision

We will go with Option 2. A slice that is still over budget at its thinnest complete path stays one ticket and is marked so in the breakdown put to the user. Building a ticket ignores the budget: `work-on` gets no gate, no split and no size report.

## Consequences

Broad specs become more tickets, each still demoable. A ticket that overruns lands as one pull request and goes to human review, as before. The budget is judged, not measured, so whether it holds shows only in a look back over merged pull requests. Expand, migrate, contract stays the exception to vertical slicing.
