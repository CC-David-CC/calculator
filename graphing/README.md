# Calculator

Extract the ZIP and double-click **index.html**. The whole scientific and graphing calculator is inside that file, including the math worker and plot renderer. It works offline in a modern desktop browser. For WebOS, keep the extracted folder together and mount **app.mjs**.

## Try it

1. Enter `x^2 - 2` and press **Plot**. The curve appears alongside the existing curves, and the calculator selects it for analysis.
2. Open **Analyze**, choose **Find zero**, set **From** to `0` and **To** to `2`, and press **Evaluate**. The positive zero is approximately `1.41421356`.
3. Change the operation to **Definite integral** and the bounds to `0` and `3`. The signed integral of this curve is `3`.

To calculate a number, press **Enter** or **=**. After a successful calculation, typing a number starts a new entry. An operator continues from the typed value of `Ans`. Click into the old expression to edit it in place. **History → Use** recalls an expression, its angle mode and the `Ans` it used.

| Calculation | Result |
| --- | --- |
| `sin(30)` in DEG | `0.5` |
| `(2 + 3i)^2` | `-5 + 12i` |
| `12 cm to inch` | About `4.72440945 inch` |
| `fraction(1,3) + fraction(1,6)` | `1/2` |
| `bignumber("0.1") + bignumber("0.2")` | `0.3` |
| `mean([2,4,6,8])` | `5` |
| `det([1,2;3,4])` | `-2` |
| `lusolve([2,1;1,3], [5;6])` | Column vector containing `1.8` and `1.4` |
| `a = 2.5` | Defines a slider you can use in `a*sin(x)` |

`log(x)` uses base 10. `ln(x)` uses the natural log. Binary `%` is signed remainder, and postfix `25%` is `0.25`. Automatic, scientific and engineering displays are available. Fractions, complex numbers, matrices, units and decimal BigNumbers retain their types in `Ans` and in saved sessions.

## Graphs

**Graphs** holds up to eight Cartesian, parametric or polar curves. Edit an expression, choose its color, toggle its visibility or add a parameter slider. The angle setting applies to plain trigonometric arguments throughout the calculator. An explicit angle such as `30 deg` keeps its own unit. **Examples** includes waves, a quadratic, a Lissajous curve and a polar rose.

| Control | Use |
| --- | --- |
| **Table** | Compare Cartesian curves at the same x values. Set the starting value, increment and row count. |
| **Trace** | Enter x or click a curve. For Cartesian curves, read the function value and approximate local slope. |
| **Analyze → Find zero** | Find one crossing on a continuous Cartesian curve. Bracket a sign change or supply an exact zero at an endpoint. |
| **Analyze → Intersect curves** | Select two curves and bracket a change in their order. Read the coordinates and the residual difference. |
| **Analyze → Definite integral** | Estimate a finite signed integral. Reversing the bounds reverses the sign. Bounds accept expressions including `pi`, `Ans` and parameters. |
| **Graph toolbar** | Pan, zoom, reset, edit axis bounds or download the current graph as a PNG. |

All four views use the same Math.js evaluator. Graphs sample real values, and narrow features can fall between samples. The zero finder uses bisection and checks the final sign change for evidence of a jump or pole. It finds one crossing per bracket and can miss a tangency inside the interval. The integrator uses adaptive 7/15-point Gauss–Kronrod quadrature for proper finite integrals. Its displayed error is an estimate. If the samples expose undefined values or refinement fails to converge, the app reports that condition.

## Save and reopen

In the standalone app, **Files → Download session** writes a `.calc.json` file. **Files → Import session** restores expressions, typed answers, history, curves, slider settings and bounds. Save before closing the page to keep your work. Existing version 1 sessions and the original calculator's text notes can be opened.

In WebOS, **Files → Save session** and **Open session** use the signed-in account's file services. The host provides synchronization. Saving captures the document before writing, retains the version seen before overwrite confirmation and reports conflicts.

## WebOS entry point

Put the extracted folder at `apps/calculator/` in an assembly using the Calculator app ID. Use the desktop's normal registration for that ID. Each call mounts the same application in an independent window.

```js
import { mount } from './apps/calculator/app.mjs';

const app = mount(host);
container.append(app.element);
// When the window closes
app.dispose();
app.element.remove();
```

Mount returns synchronously. Give its container a width and height. Keep `index.mjs` and `engine-worker.mjs` beside `app.mjs` and serve them as JavaScript. The hosted worker loads from the app's own origin. The standalone HTML starts the same compiled worker from its embedded bytes.

The adapter recognizes the existing `w`, `signal`, `onDispose`, `commands.register`, `storage`, `ui.confirm` and `documentOperations` host services. The per-window `calculate` command accepts `{expression, unit?}` with units `radians` or `degrees`. The public `math.mjs` also retains the synchronous `calculate(expression, {degrees, ans})` API.

## Edit and verify

The editable modules and stylesheet are in `src/`. Node.js 20.19+ and npm can rebuild both entry points from the same source.

```sh
npm ci
npm test
npm run build
```

The optional browser regression script uses Python Playwright and Chromium. Install them in a development environment and run `python3 test/browser_smoke.py`. To select an existing Chromium executable, set `CALCULATOR_CHROMIUM`. The script opens an isolated copy of the standalone HTML with networking disabled. It also exercises the public WebOS entry point over loopback with two windows and an in-memory implementation of the host file interface.

The browser regression covers the graph, keypad, interval tools, slider, pan, zoom, PNG export, session round trip and a touch-emulated narrow window. Live WebOS account synchronization and physical touchscreen hardware require the actual host and device.

Math.js 15.2.0, Plotly.js basic 4.3.0 and their dependencies are bundled. The lockfile pins the build inputs. Attribution is included in `THIRD_PARTY_NOTICES.txt`, `licenses/` and the generated legal notices.

## WebOS compatibility

See [tests on Intel graphics and software rendering, session files and the calculate command](../docs/webos-qa/WORKFLOWS.md).
