# 0138. A run directory is deleted once its work lands

## Status

Accepted

## Context

Every run directory was kept for 14 days. Each run installs its own dependencies (ADR-0072), so one can hold 1 GB and 87,000 files. On 30 December 2026 they held 35 GB and most of the box's files, and the box had 5% of its inodes left. A diagnosis reads the run directory of a failed workload (ADR-0102), and a run can end `success` while its outcome is `failed`.

- Option 1: Delete the whole run directory once its outcome is `done`, and keep every other one for 14 days.
- Option 2: Delete only the dependency folders of a `done` run. Keeps the checkout, but forge needs a list of folder names for every ecosystem its repositories use.
- Option 3: Keep every run directory for fewer days. Space still grows with the number of runs: three days at the rate seen on 29 December would hold 38 GB.
- Option 4: Delete the run directory of every run whose status is `success`. Loses the directories of failed workloads whose harness finished cleanly, which a diagnosis reads.

## Decision

We will go with Option 1. The outcome decides, not the run's status. Failed and interrupted workloads, and runs with no outcome such as diagnoses and manual worker runs, keep their run directory for 14 days.

## Consequences

The space run directories take follows failures rather than throughput. A landed run's checkout cannot be inspected afterwards, and anything it left unpushed is lost. Its transcript is kept.
