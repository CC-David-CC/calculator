# Calculator phone qualification

Launch **System Tools → Calculator**. The WebOS viewer bundles `graphing/src/index.mjs` with the pinned math and plotting libraries and links the separate `engine-worker.mjs` bundle beside it. This check used Calculator `e5db161` in viewer `149d4467877c`.

Calculator has eight everyday workflows. Evaluate scientific expressions, plot and edit curves, trace a point, inspect tables or analyze a curve, save and reopen a session in My files, export a graph, exchange portable session files, and review calculation history. The phone passed calculation, plot, trace, My files, PNG export and session download. Desktop also imported a session and restored history.

1. On the Galaxy S10+ in Chrome `158.0.8127.92` at 411 CSS pixels, select DEG, enter `sin(30)+sqrt(81)` and submit. The result is `9.5`.
2. Under Examples, choose Move a parabola. Trace at `x = 2`. The curve evaluates to `2` with slope `4`.
3. In the Calculator Files menu, type a bare name and save. The path ends in `.calc.json`. Sign in from a fresh browser context and open the file through My files. The calculation and editable graph reopen.
4. Download a session copy and export the graph. Inspect the JSON for the result and curve, and confirm the image is a PNG.

![The parabola and its trace on the Galaxy S10+](s10-calculator-graph.png)

Chromium replayed the file cycle at 820 and 1300 CSS pixels. Desktop imported the downloaded JSON, restored its history, and confirmed an invalid session left the current result intact. The two Calculator unit suites passed. Table and analysis tooling, phone import and the app's separate light palette remain under review.
