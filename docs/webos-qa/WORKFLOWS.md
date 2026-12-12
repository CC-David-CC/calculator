# Calculator on WebOS

Launch Calculator and type an expression, or use the keypad. In DEG mode, `sin(30)+sqrt(81)` gives 9.5. After an incomplete expression, the result field clears and explains the error. Enter `Ans+1` to use the last successful value. Open Examples, choose Move a parabola, and trace at x = 2 to get a value of 2 and a slope of 4.

Use Files to choose a folder and save. A bare filename gets the `.calc.json` extension. Open that file from My files to return to the editable graph, parameters and calculation history. Download a copy for portable sessions. Export PNG for a picture.

## Signed-in command

Use the Calculator window from `codiDesktopCommands.list()`. Call `codiDesktopCommands.execute({windowId,command:'calculate',args:{expression:'sin(30)+sqrt(81)',unit:'degrees'}})`. The unit is optional and accepts `degrees` or `radians`. A nonempty expression of at most 1024 characters is required. The same calculation updates the display, Ans and history and returns `expression`, `unit`, `result` and `ansUsed`. Extra arguments, unsupported units, calculation errors and closed windows reject the request. Saving and replacing files require the visible controls.

## Local Chromium 141 checks on 2026-12-12

The guest and signed workflows ran on Intel UHD 620 at 390 and 1366 CSS pixels and SwiftShader at 390, 820 and 1366. Narrow layouts used touch emulation. Software rendering worked for calculation, plotting and export. Automated first answers took under five seconds.

* Typed or tapped the first calculation, recovered with Ans, traced a parabola, exported a PNG and downloaded a session. An invalid import retained the previous result. Reimporting the valid file restored the calculation.
* Compared UI and command results, rejected malformed requests, canceled the folder picker and replacement, then confirmed the saved session from Files in a fresh browser context.
* After a redraw interrupted a drag in software, delayed redraws until the gesture finished. Ten rapid zoom and pan cycles passed per renderer on desktop.

Run `node --test tests/*.test.mjs graphing/test/*.test.mjs` and follow the graphing build instructions before running `graphing/test/browser_smoke.py`. Physical touch and other browsers still need testing on this revision. See [the previous device review](PHONE.md).
