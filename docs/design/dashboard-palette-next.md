# Dashboard palette for the new UI

This is the palette of the new UI under `/next`. The current UI keeps [its own palette](dashboard-palette.md) until the cut-over. The new look is always dark, whatever the operating system's setting, and colour in it carries a meaning.

The values live in the `@theme` block of `runtime/packages/frontend/src/next.css` and the rules live here. A palette change updates both.

## Roles

| Role | Token | Value | Means |
|---|---|---|---|
| Orange | person | #FF9A5C | A person acts |
| Blue | forge | #93A6FF | Forge acts |
| Green | landed | #7AD3A2 | Landed work |
| Dim green | landed-dim | #4E8A69 | Landed work before today, in the Overview's day bars |
| Red | problem | #FF8D85 | A problem |
| Amber | held | #EBC46A | Held or low |

## Neutrals

| Token | Value | Use |
|---|---|---|
| bg | #0F1115 | Page background |
| surface | #171A20 | The header, the rail and cards |
| raised | #20242C | Hovered and current menu entries, pills |
| line | #2A2F39 | Borders and dividers |
| line-strong | #444C5B | Link underlines |
| fg | #ECEEF2 | Body text, the focus ring and the current page's underline |
| muted | #A6ADBA | Secondary text |
| problem-soft | #3A1917 | The background behind a problem |
| held-soft | #33290F | The background behind a hold |

## Usage rules

- Colour is never the only cue. Wherever a colour says something, words, an icon or a shape say it too.
- Every focusable element shows a 2px outline in the text colour, `fg`, when focused from the keyboard. Orange means a person acts, so it does not mark focus.
- Charts use the forge blue as their main colour. Their other series colours measure at least 3:1 against the card they are drawn on, and every pair of series colours differs by at least 15 in normal vision and at least 8 under protanopia and deuteranopia. A difference is the OKLab distance times 100, and both are simulated with the Machado 2009 matrices at full severity, applied to linear RGB. A change to a series colour measures every pair again.
- Inside a chart a legend says what each colour means, so the five roles apply to the interface around a chart and not inside it.
- The run page's trace draws a model call in `forge`, a tool run in `series-3` (#629F9A, a series colour only, with no role), a subagent in `fg` and a cache miss in `held`, and every row names its kind in words.

## Contrast

Text keeps a WCAG 2 contrast of at least 4.5:1 against its surface, and graphics at least 3:1. `runtime/packages/frontend/test/next-palette.test.ts` reads the stylesheet and measures every text colour and graphic colour on each of the five surfaces: `bg`, `surface`, `raised`, `problem-soft` and `held-soft`. A new colour token fails that test until it says there whether the colour is measured, is a surface or is a divider.

`line` and `line-strong` only separate and underline. Nothing is read from them alone, so they are not held to a ratio and are never used for text or for a graphic that carries meaning.
