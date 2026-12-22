# 0136. The JSON interface serves one route per concept, with forge's own derivations

## Status

Accepted

## Context

hud, the operator's personal dashboard, reads the box's JSON interface (ADR-0126) to show what forge is waiting on the operator for. Much of that, such as whether a pull request will auto-merge or how many tickets the review limit holds back, is stored nowhere and is worked out inside the dashboard's rendering code. Some of it forge cannot know yet: before the gates have run, nothing says whether a pull request will auto-merge.

- Option 1: One route shaped for hud, returning everything it shows. One fetch, but the contract follows one client's screen.
- Option 2: One route per concept, returning stored facts only. Each client derives the rest, so clients and the dashboard can disagree.
- Option 3: One route per concept, returning forge's own derivations from the modules the dashboard also renders from.

For a pull request whose auto-merge is not known yet:

- Option A: Report that it will not auto-merge. Pull requests that are about to merge themselves flash as needing review.
- Option B: Report that it will. A pull request that needs review can stay hidden for as long as the auto-merge service is broken.
- Option C: Report that it is undecided.

## Decision

We will go with Option 3 and Option C. The dashboard's HTML and the JSON are two adapters over the same modules, which only read the auto-merge selection rules and never restate them (ADR-0120). What to show, hide or dim is each client's choice.

## Consequences

The dashboard and local clients cannot disagree about what forge is waiting on. A client polls several routes, and answers fetched on either side of a sync can briefly differ. Clients must handle an undecided pull request. A pull request reported as due to auto-merge can still be drawn for the audit sample later. Changing how the dashboard derives one of these answers now also changes the contract.
