# Mock-up of the new dashboard UI

Static pages that show how the new UI under `/next` looks and is laid out. Builders work from these pages and from the spec in [#1215](https://github.com/rameezk/forge/issues/1215). Where the two disagree, the spec wins.

## Pages

| Page | File |
|---|---|
| Overview | `overview.html` |
| Board | `board.html` |
| Queue | `queue.html` |
| Workloads | `workloads.html` |
| Run page | `run.html` |
| Insights | `insights-delivery.html`, `insights-cost.html`, `insights-failures.html`, `insights-risk.html`, `insights-size.html`, `insights-box.html` |

The full transcript, All attempts and cohort pages are not drawn. They get the same frame and are built from the same pieces.

## How to read it

- Open `overview.html` in a browser and follow the menu bar.
- Each page is drawn once. `mockup.css` arranges it for the three sizes: the phone layout up to 1023px wide, the laptop layout from 1024px, the ultrawide layout from 2400px.
- The pages were checked at 393 by 852, 1728 by 1000 and 3840 by 1500. None scrolls sideways.
- Below 1440px the activity strip drops the words under its three counts to make room.
- Charts are drawn at several fixed widths and the stylesheet shows the one that fits, as the dashboard does today.
- The colours, sizes and spacing are in `mockup.css`. The colour tokens are at the top, named for their role: `--person` where a person acts, `--forge` where forge acts, `--landed`, `--problem` and `--held`.
- Class names beginning `tone-` set a role's colour. Class names beginning `is-` mark a state.

## What is sample data

- The `forge` repository's tickets are real, as they stood on 31 December 2026.
- The repositories `ledger`, `trailhead` and `almanac` and their tickets are invented.
- Every workload, run, cost, duration, transcript, chart and box reading is invented.

## What a static page cannot show

- There is no script. Links that would change what a page shows (grouping, finding, filters, ranges, paging, choosing a workload) lead back to the same page or nowhere.
- Every link to a run opens the one sample run.
- The switch at the foot of the rail leads nowhere.
- The stylesheet names JetBrains Mono and does not carry the font file. Without the font installed the browser falls back to another fixed-width face. The dashboard serves the font itself.

## States the sample data does not reach

These are described in the spec and styled in `mockup.css`, but not drawn.

- **Frame:** nothing running, no failed ticket, disk space or inodes in red, a box with no samples yet (the rail then shows no readings), and no attention band.
- **Overview:** a ticket to hand off (Ready for agent is empty), a paused or ungraded pull request, the list grouped by Repository or Spec, a find result, and a box that starts tickets oldest first. A conflict resolution is due in the sample, so no ticket carries the mark for "starts next" (`.tl-row.is-next`).
- **Board:** grouping by Spec, tickets held by a full review limit (`.bcard-held`), assignees, failing gates, a repository whose poll failed, and an empty lane.
- **Queue:** the low disk line, the "Not handed off" and "Outside forge" groups, a revision that closes no known ticket, and an empty queue.
- **Workloads:** a second page. The list is the first 26 of 61.
- **Run page:** a done or failed run (`.outcome.is-done`, `.outcome.is-failed`), a worker with no budget or timeout (no meter), and the trace's Cost view.
- **Insights:** Cost draws two of the typical cost panels and groups by day only. Box draws the 24 hour range only. No view draws its empty state.
