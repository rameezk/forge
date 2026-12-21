# 0135. The frontier poll interval counts from the end of a sync and the dispatch pass stays its own isolated unit

## Status

Accepted

Builds on ADR-0010.

## Context

The frontier sync's timer used `OnUnitActiveSec`, counting from when a sync started, and the sync pulls in the dispatch pass ordered after it. Once a sync outlasted `frontier.pollInterval`, syncs ran back to back and the dispatch pass's queued start job never ran, so nothing was dispatched and nothing said so (forge#1015). The dispatch pass runs without network and without forge's App key; the sync has both.

- Option 1: Count the interval from the end of a sync (`OnUnitInactiveSec`), keeping the dispatch pass ordered after the sync it is pulled in by.
- Option 2: Start the dispatch pass with `OnSuccess=` and no ordering, letting it overlap the next sync. Syncs still run back to back and a failed sync no longer leads to a dispatch pass.
- Option 3: Run the dispatch pass at the end of the sync process. One process, but the dispatch pass gains network and the App key.
- Option 4: Have the sync start the dispatch pass itself with `systemctl start --no-block`. Still a queued job, plus a polkit rule, for what Option 1 does by configuration.

## Decision

We will go with Option 1. `frontier.pollInterval` is the gap between the end of one sync and the start of the next, and the dispatch pass stays a separate unit with its own isolation, started after every sync whether it succeeded or not.

## Consequences

A sync can never starve the dispatch pass, however long it runs. The time between sync starts is the sync's duration plus the interval, so it stretches as repositories are added; each sync logs how long it and each repository took so a slow cadence can be explained. The dispatch pass keeps no network and no App key.
