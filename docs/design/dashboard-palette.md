# Dashboard palette

The dashboard uses Nord neutrals with the logo's forge orange as the only accent. Light or dark follows the operator's OS setting, and there is no manual toggle.

The values live in the `@theme` block of `runtime/packages/frontend/src/styles.css` and the rules live here. A palette change updates both.

## Tokens

Each token is a Tailwind colour that switches between its light and dark value by itself, through CSS `light-dark()`. Templates use the token (`bg-surface`, `text-muted`) and never a `dark:` variant. Tailwind's default palette is switched off, so these are the only colours a template can reach.

| Token | Light | Dark | Use |
|---|---|---|---|
| bg | #ECEFF4 | #2E3440 | Page background, hovered table rows, the inset body of a subagent |
| surface | #FFFFFF | #3B4252 | Header, cards, tables and transcript cards |
| raised | #F5F7FA | #434C5E | Table header band, running pill, tool argument and result blocks |
| line | #D8DEE9 | #4C566A | Borders and dividers. A subagent report's card border is `fg` at 35% instead |
| fg | #2E3440 | #ECEFF4 | Body text |
| muted | #4C566A | #AEB7C7 | Secondary text, pending costs, inactive nav, spend that merged nothing on the spend chart |
| accent | #F26B1D | #F26B1D | Decoration only: active nav underline, focus rings, the logo |
| accent-text | #AE4A0A | #F79A63 | Links |
| accent-soft | #FDE7DA | #4A3A35 | The `active` cohort pill background |
| success / success-soft | #3F6B2B / #E4EEDC | #A3BE8C / #3E4A42 | Success pill |
| error / error-soft | #A8404B / #F6E1E3 | #EE9CA3 / #4D3D46 | Error pill and badge, poll error callouts, the failed reason block on the run page, the border and label of a failed tool, error message or failed result |
| warning / warning-soft | #8A6512 / #F8EED6 | #EBCB8B / #4B4843 | Unconfirmed badge |
| series-1 | #3B6EA8 | #85CBEC | First provider. Spend chart: merged, and still open at half strength. Typical cost chart: every dot, median bar and middle half. Size charts: a pull request within the review budget |
| series-2 | #C76E52 | #D0815D | Second provider |
| series-3 | #1F9A86 | #629F9A | Third provider |
| series-4 | #914A76 | #B990D7 | Fourth provider |
| series-5 | #7F6102 | #FBDEAF | Fifth provider |
| series-6 | #244E25 | #A6C475 | Sixth provider |

## Usage rules

- Raw forge orange (`accent`) is only decoration: the active nav underline, focus rings and the logo. It is never used for text.
- Links use `accent-text`.
- Status colours stay separate from the accent. Success is green, error is red, and unconfirmed is a yellow badge. Pending is muted italic, running is a grey pill, and a queued ticket is a `muted` pill outlined in `line` on the surface.
- Every text colour passes WCAG AA (4.5:1) against the surface it sits on. The ratios below say which pairings that allows. In dark mode `muted` and `accent-text` fall below AA on `raised`, so `raised` only ever carries `fg` text, and hovered rows turn `bg` rather than `raised`.
- Every focusable element shows a 2px `accent` outline when focused from the keyboard.
- On the spend chart, colour says what came of the money, not which cohort spent it. Merged is `series-1`, still open is `series-1` at half strength, and nothing merged is `muted`. The chart carries a legend, and each column's hover text gives the amounts, so colour is never the only way to read it.
- On the typical cost chart, colour carries no meaning: every dot, median bar and middle-half shading is `series-1`, whatever the worker, repository, step, cohort or outcome. Where a step starts is a dotted `muted` line, and its label is `fg` text. Config changes that start no step are marked by small `fg` triangles on the axis, so shape, not colour, marks them. Changes on one day, or so close that their triangles would overlap, share one triangle, which sits on the day of the latest of them, links to its cohort and is never pushed sideways. A panel's heading says which worker and repository it is and whether it shows billed cost or list-price equivalent.
- In Provider share, series colours tell providers apart, assigned in order and reused after the sixth, and previous cohorts are drawn in `muted`. Each bar is followed by the providers' names and shares.
- On the Size tab, a shape carries the outcome, a filled circle for merged and a cross for closed unmerged, and a pull request over the review budget is drawn in `warning` with the budget line.
- On the Box tab, a meter's filled share is `series-1` on a `line` track, and the figures beside it say the same in words. Each reading's last hour is a `series-1` line, broken where samples are missing, with its range in words underneath. A disk reading is drawn in `warning` below 15% free and `error` below 10%, and says which in words. On the 24 hour charts, CPUs busy is a `series-1` line, memory stacks a `series-1` area for workloads under a `series-2` area for Nix builds with the whole box as an `fg` line, the shared limit is a dashed `muted` line and the box's total a solid one. The memory chart carries a legend. Under the charts, each workload bar takes its outcome's pill tone, with a solid `success` border for done, a heavier `error` border for failed and a dashed `fg` border for running, named in a legend. On 7 d and 30 d, the workloads running are a `series-1` area instead.
- Series colours are graphics only, never text.
- Fonts are the native stacks: system UI for text and UI monospace for code.

## Contrast ratios

WCAG 2 contrast ratios of each text colour against the surfaces in the palette. A pairing below 4.5:1 is not used for text.

| Text | On | Light | Dark |
|---|---|---|---|
| fg | bg | 10.84 | 10.84 |
| fg | surface | 12.49 | 8.73 |
| fg | raised | 11.64 | 7.49 |
| muted | bg | 6.40 | 6.18 |
| muted | surface | 7.38 | 4.98 |
| muted | raised | 6.87 | 4.27, not used |
| accent-text | bg | 4.82 | 5.80 |
| accent-text | surface | 5.55 | 4.68 |
| accent-text | raised | 5.17 | 4.01, not used |
| success | success-soft | 5.24 | 4.55 |
| error | error-soft | 4.80 | 4.79 |
| error | surface | 6.00 | 4.75 |
| error | bg | 5.21 | 5.90 |
| warning | warning-soft | 4.60 | 5.83 |

Each series colour at full strength measures at least 3:1 against `surface`, the card it is drawn on, which is what WCAG asks of graphics.

| Colour on `surface` | Light | Dark |
|---|---|---|
| series-1 | 5.27 | 5.63 |
| series-2 | 3.63 | 3.34 |
| series-3 | 3.49 | 3.33 |
| series-4 | 6.10 | 3.85 |
| series-5 | 5.81 | 7.75 |
| series-6 | 9.58 | 5.16 |

`accent` is never text. As decoration it measures 2.64 (light) and 4.10 (dark) against `bg`, and 3.05 (light) and 3.30 (dark) against `surface`.

## Series differences

Any two providers can sit side by side, so every pair of series colours has to be told apart, not only neighbours. A difference is the OKLab distance times 100. Protanopia and deuteranopia are simulated with the Machado 2009 matrices at full severity, applied to linear RGB. Every pair differs by at least 15 in normal vision and at least 8 under each simulation, in both modes. A change to a series colour measures all fifteen pairs again.

| Series | Light normal | Light protan | Light deutan | Dark normal | Dark protan | Dark deutan |
|---|---|---|---|---|---|---|
| 1 and 2 | 24.0 | 15.9 | 22.6 | 23.3 | 23.6 | 19.0 |
| 1 and 3 | 15.6 | 15.0 | 14.1 | 15.8 | 16.1 | 15.3 |
| 1 and 4 | 15.6 | 9.3 | 8.7 | 15.6 | 13.9 | 8.9 |
| 1 and 5 | 21.0 | 20.5 | 21.0 | 18.2 | 13.6 | 18.2 |
| 1 and 6 | 21.4 | 21.6 | 20.3 | 15.6 | 15.9 | 15.5 |
| 2 and 3 | 21.4 | 8.6 | 9.2 | 16.7 | 8.5 | 10.4 |
| 2 and 4 | 16.2 | 15.4 | 16.7 | 16.6 | 17.5 | 16.6 |
| 2 and 5 | 15.6 | 9.9 | 12.8 | 24.4 | 26.5 | 23.1 |
| 2 and 6 | 29.9 | 18.2 | 26.2 | 17.5 | 15.9 | 9.6 |
| 3 and 4 | 24.0 | 19.3 | 10.4 | 16.3 | 9.4 | 8.5 |
| 3 and 5 | 18.5 | 18.5 | 14.7 | 27.6 | 22.5 | 27.5 |
| 3 and 6 | 24.3 | 25.8 | 23.7 | 15.6 | 14.5 | 16.1 |
| 4 and 5 | 16.8 | 15.1 | 12.6 | 25.5 | 25.2 | 25.5 |
| 4 and 6 | 22.9 | 12.8 | 14.5 | 22.8 | 20.9 | 17.9 |
| 5 and 6 | 15.6 | 10.2 | 14.6 | 15.6 | 11.3 | 13.6 |

## Spend chart differences

The three fills of the spend chart, measured the same way as the series pairs, with half strength being an opaque even mix of `series-1` and `surface` so gridlines do not show through it. They are not series colours, so the minimums above do not apply to them. Merged and nothing merged are the closest pair in dark mode, and still open measures below 3:1 against `surface` (2.08 light, 2.60 dark), which is why the legend and hover text are required.

| Fills | Light normal | Light protan | Light deutan | Dark normal | Dark protan | Dark deutan |
|---|---|---|---|---|---|---|
| merged and still open | 24.5 | 23.3 | 25.2 | 20.7 | 21.6 | 20.4 |
| merged and nothing merged | 10.7 | 11.3 | 10.1 | 7.1 | 6.2 | 5.1 |
| still open and nothing merged | 31.7 | 32.2 | 31.5 | 17.9 | 16.3 | 18.0 |
