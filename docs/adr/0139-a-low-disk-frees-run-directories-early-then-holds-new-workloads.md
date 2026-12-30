# 0139. A low disk frees run directories early, then holds new workloads

## Status

Accepted

Builds on ADR-0138.

## Context

Nothing guarded the box against a full disk, which would break the store, deploys and running workloads. Inodes can run out before space does. Deleting landed run directories (ADR-0138) removes the known cause, but kept directories and the Nix store can still grow. `systemd-tmpfiles` aged run directories out file by file, which left partly emptied ones.

- Option 1: Hold new workloads when the disk is low and leave the clean-up to the operator.
- Option 2: Delete the oldest ended run directories early, and hold new workloads only if that is not enough. One threshold for both could hold work moments before a clean-up fixes it.
- Option 3: As Option 2, with a separate, lower threshold for holding.
- Option 4: As Option 3, and also start Nix garbage collection when the disk is low. The service would need permission to start a root unit.
- Option 5: Run the clean-up at the end of each run, or in the dispatch pass. A crash skips the first, and long deletions delay the second.

## Decision

We will go with Option 3, in a unit of its own on a 5 minute timer that is the only thing deleting run directories. It deletes each one whole, and only when its run has ended, its outcome, if it has one, is recorded, and no diagnosis of it is running. Below 15% free space or inodes it deletes the oldest first until 20% is free. Below 10% of either, forge starts no workload of any kind, by hand included, and the Board says why. Running workloads and deploys carry on. Nix garbage collection stays on its own schedule, daily instead of weekly.

## Consequences

A failed run's directory can go before its 14 days, so a later diagnosis may have only the transcript. If the Nix store alone fills the disk, work waits for the next garbage collection or the operator. The thresholds are fixed until a box needs others.
