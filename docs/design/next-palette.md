# New UI palette

The palette of the new UI under `/next`. It is always dark, whatever the operating system's setting. The current UI keeps [its own palette](dashboard-palette.md) until the new UI replaces it.

The values live in the `@theme` block of `runtime/packages/frontend/src/next.css` and the rules live here. A palette change updates both.

## Tokens

Each token is a Tailwind colour. Tailwind's default palette is switched off, so these are the only colours a template can reach.

| Token | Value | Use |
|---|---|---|
| bg | #0F1115 | Page background |
| surface | #171A20 | The rail |
| raised | #20242C | The current and hovered menu entries, chips |
| line | #2A2F39 | Borders and dividers |
| line-strong | #444C5B | Link underlines |
| fg | #ECEEF2 | Body text and the keyboard focus ring |
| muted | #A6ADBA | Secondary text |
| person | #FF9A5C | Where a person acts |
| forge | #93A6FF | Where forge acts |
| landed | #7AD3A2 | Landed work, and the live dot while connected |
| problem | #FF8D85 | A problem |
| problem-soft | #3A1917 | The attention band and the deploy failed chip |
| held | #EBC46A | Held or low, and the live dot while reconnecting |

## Usage rules

- Colour carries a role: orange where a person acts, blue where forge acts, green for landed work, red for a problem, amber for held or low. No other use takes a role colour.
- Colour is never the only cue.
- Text keeps a contrast of at least 4.5:1 against its surface, and graphics at least 3:1. `runtime/packages/frontend/test/next-colors.test.ts` checks the text pairings.
- Every focusable element shows a 2px `fg` outline when focused from the keyboard.
- The logo is served in its dark form.
