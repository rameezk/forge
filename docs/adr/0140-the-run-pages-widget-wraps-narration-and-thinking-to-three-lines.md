# 0140. The run page's widget wraps narration and thinking to three lines

## Status

Accepted

Amends ADR-0059.

## Context

ADR-0059 shows the run page's latest events as one-line rows. A row of narration or thinking is then cut off mid-sentence, and on a running workload that text is what the operator most wants to read. The widget still has to be scannable, and the run page still has to fit the viewport.

- Option 1: Keep every row on one line and leave readable prose to the full transcript page. No change, but the operator leaves the run page to read what the agent just said.
- Option 2: Let a row of narration or thinking wrap to at most three lines, and keep a tool call on one line. More of the agent's words show, and fewer events fit in the widget at once.
- Option 3: Show narration and thinking in full. The most readable, but one long message pushes every other event out of view.

## Decision

We will go with Option 2. In the redesigned dashboard, a row of narration or thinking in the run page's widget wraps to at most three lines, and a tool call stays on one line. The rest of ADR-0059 stands: the widget shows only the latest events, newest first, the run page fits the viewport, and every way into the full transcript is a link to its page.

## Consequences

The agent's latest words can be read without leaving the run page. Rows are no longer one height, so the widget holds fewer events when the agent writes at length. The current run page keeps its one-line rows until the redesigned dashboard replaces it.
