// Rendering only: the calculator engine supplies every plotted value.
let libraryPromise;
function loadPlotly() {
  libraryPromise ??= import('plotly.js-basic-dist-min').then(module => module.default ?? module);
  return libraryPromise;
}

const DEFAULT_VIEWPORT = Object.freeze({ xMin: -10, xMax: 10, yMin: -6, yMax: 6 });

function validViewport(value) {
  return value && ['xMin', 'xMax', 'yMin', 'yMax'].every(key => Number.isFinite(value[key]) && Math.abs(value[key]) <= 1e12)
    && value.xMax - value.xMin >= 1e-10 && value.yMax - value.yMin >= 1e-10
    && Number.isFinite(value.xMax - value.xMin) && Number.isFinite(value.yMax - value.yMin);
}

function sameViewport(left, right) {
  return ['xMin', 'xMax', 'yMin', 'yMax'].every(key =>
    Math.abs(left[key] - right[key]) <= 1e-12 * Math.max(1, Math.abs(left[key]), Math.abs(right[key])));
}

export function createPlot(container, { onRange, onTrace, onError } = {}) {
  if (!container || container.nodeType !== 1) throw new TypeError('A plot container is required.');

  const document = container.ownerDocument;
  const window = document.defaultView;
  let curves = [];
  let viewport = { ...DEFAULT_VIEWPORT };
  let viewRevision = 0;
  let plotly;
  let initialized = false;
  let started = false;
  let disposed = false;
  let purged = false;
  let scheduled = false;
  let frame = 0;
  let requestedVersion = 0;
  let drawnVersion = 0;
  let serial = Promise.resolve();
  let waiters = [];
  let resolveReady;
  let rejectReady;
  let readySettled = false;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // Consumers may use ready, but a failed first render must not produce an
  // unhandled rejection when the host only uses the onError callback.
  ready.catch(() => {});

  container.style.width = '100%';
  container.style.height = '100%';
  container.style.minWidth = '0';
  container.style.minHeight = '0';
  container.setAttribute('aria-label', 'Interactive function graph. Drag to pan and scroll to zoom.');

  function report(error) {
    if (disposed) return;
    try { onError?.(error instanceof Error ? error : new Error(String(error))); } catch { /* Host owns its callback. */ }
  }

  function settleReady(value, error) {
    if (readySettled) return;
    readySettled = true;
    if (error) rejectReady(error);
    else resolveReady(value);
  }

  function size() {
    if (!container.isConnected) return null;
    const bounds = container.getBoundingClientRect();
    const width = Math.floor(bounds.width);
    const height = Math.floor(bounds.height);
    return width > 1 && height > 1 ? { width, height } : null;
  }

  function settleDraws(version, value) {
    const remaining = [];
    for (const waiter of waiters) {
      if (waiter.version <= version) waiter.resolve(value);
      else remaining.push(waiter);
    }
    waiters = remaining;
  }

  function enqueue(operation) {
    const result = serial.then(operation);
    serial = result.catch(() => {});
    return result;
  }

  function traceData(list) {
    return list.map(curve => ({
      type: 'scatter',
      mode: 'lines',
      uid: String(curve.id),
      name: String(curve.name ?? ''),
      meta: { curveId: curve.id },
      x: curve.x,
      y: curve.y,
      connectgaps: false,
      line: { color: curve.color ?? '#3169db', width: 2.5, simplify: false },
      hovertemplate: 'x = %{x:.8g}<br>y = %{y:.8g}<extra>%{fullData.name}</extra>',
    }));
  }

  function layout(bounds, current) {
    const axis = {
      showgrid: true,
      gridcolor: '#e2eae5',
      gridwidth: 1,
      zeroline: true,
      zerolinecolor: '#83998d',
      zerolinewidth: 1.2,
      showline: false,
      tickfont: { size: 11, color: '#65748a' },
      ticks: '',
      fixedrange: false,
      autorange: false,
      automargin: true,
    };
    return {
      width: bounds.width,
      height: bounds.height,
      autosize: false,
      margin: { l: 46, r: 20, t: 20, b: 38, pad: 3 },
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: '#fff',
      font: { family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', color: '#394860', size: 12 },
      showlegend: true,
      legend: {
        orientation: 'h', x: 0, y: 1.02, xanchor: 'left', yanchor: 'bottom',
        itemclick: false, itemdoubleclick: false, font: { size: 11, color: '#38584c' },
      },
      dragmode: 'pan',
      hovermode: 'closest',
      hoverdistance: 22,
      hoverlabel: { bgcolor: '#fff', bordercolor: '#dce3ec', font: { color: '#394860', size: 12 } },
      xaxis: { ...axis, title: { text: 'x', font: { size: 12 }, standoff: 4 }, range: [current.xMin, current.xMax] },
      yaxis: { ...axis, title: { text: 'y', font: { size: 12 }, standoff: 4 }, range: [current.yMin, current.yMax] },
      // Data updates preserve gestures; an explicit changed viewport resets them.
      uirevision: `calculator-graph-${viewRevision}`,
    };
  }

  function changedRange(update) {
    if (disposed || !update) return;
    const changed = Object.keys(update).some(key => /^([xy]axis)\.(range|autorange)/.test(key));
    if (!changed) return;
    const next = { ...viewport };
    for (const [axis, minKey, maxKey] of [['xaxis', 'xMin', 'xMax'], ['yaxis', 'yMin', 'yMax']]) {
      const range = update[`${axis}.range`];
      if (Array.isArray(range)) [next[minKey], next[maxKey]] = range;
      if (Number.isFinite(update[`${axis}.range[0]`])) next[minKey] = update[`${axis}.range[0]`];
      if (Number.isFinite(update[`${axis}.range[1]`])) next[maxKey] = update[`${axis}.range[1]`];
      if (update[`${axis}.autorange`] && Array.isArray(container.layout?.[axis]?.range)) {
        [next[minKey], next[maxKey]] = container.layout[axis].range;
      }
    }
    if (!validViewport(next)) { viewRevision++; requestDraw(); return; }
    if (sameViewport(next, viewport)) return;
    viewport = next;
    try { onRange?.({ ...next }); } catch (error) { report(error); }
  }

  function clicked(event) {
    if (disposed) return;
    const point = event?.points?.[0];
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    try {
      onTrace?.({ id: point.data?.meta?.curveId, name: point.data?.name ?? '', x: point.x, y: point.y });
    } catch (error) { report(error); }
  }

  // A sample or resize can finish between pointerdown and mouseup. Plotly.react
  // replaces the drag surface and discards the gesture. Coalesce draws until
  // Plotly has applied the user's range at the end of the gesture.
  const pointers = new Set();
  let releaseFrame = 0;
  function holdDraw(event) {
    if (initialized) pointers.add(event.pointerId);
  }
  function releaseDraw(event) {
    if (event.type === 'blur') pointers.clear();
    else if (!pointers.delete(event.pointerId)) return;
    if (pointers.size || releaseFrame || disposed) return;
    releaseFrame = window.requestAnimationFrame(() => {
      releaseFrame = 0;
      scheduleDraw();
    });
  }
  container.addEventListener('pointerdown', holdDraw, true);
  for (const event of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(event, releaseDraw, event !== 'blur');
  }

  function scheduleDraw() {
    if (disposed || pointers.size || releaseFrame || scheduled || requestedVersion <= drawnVersion || !size()) return;
    scheduled = true;
    enqueue(async () => {
      let version = requestedVersion;
      try {
        if (disposed) return;
        plotly ??= await loadPlotly();
        if (disposed || pointers.size || releaseFrame) return;
        const bounds = size();
        if (!bounds) return;
        // Pick the newest request after library loading; previous requests are
        // coalesced rather than rendering stale slider positions one by one.
        version = requestedVersion;
        const nextData = traceData(curves);
        const nextLayout = layout(bounds, viewport);
        const config = { scrollZoom: true, displayModeBar: false, displaylogo: false, responsive: false, doubleClick: 'reset' };
        started = true;
        if (initialized) await plotly.react(container, nextData, nextLayout, config);
        else {
          await plotly.newPlot(container, nextData, nextLayout, config);
          if (!disposed) {
            initialized = true;
            container.on('plotly_relayout', changedRange);
            container.on('plotly_click', clicked);
          }
        }
        drawnVersion = version;
        settleDraws(version, !disposed);
        if (!disposed) settleReady(container);
      } catch (error) {
        drawnVersion = version;
        settleDraws(version, false);
        settleReady(null, error);
        report(error);
      } finally {
        scheduled = false;
        if (!disposed && requestedVersion > drawnVersion) scheduleDraw();
      }
    });
  }

  function requestDraw() {
    if (disposed) return Promise.resolve(false);
    const version = ++requestedVersion;
    const result = new Promise(resolve => waiters.push({ version, resolve }));
    scheduleDraw();
    return result;
  }

  function resize() {
    if (disposed || frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      if (disposed) return;
      // Resize is a render request because the host can resize independently of
      // the browser window. Its viewport and sampled curve data stay unchanged.
      requestDraw();
    });
  }

  const resizeObserver = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
  resizeObserver?.observe(container);
  window.addEventListener('resize', resize);
  const attachmentObserver = !container.isConnected && window.MutationObserver
    ? new window.MutationObserver(() => {
      if (!container.isConnected || disposed) return;
      attachmentObserver.disconnect();
      scheduleDraw();
    }) : null;
  attachmentObserver?.observe(document.documentElement, { childList: true, subtree: true });

  function setViewport(next) {
    if (!validViewport(next)) throw new RangeError('Graph bounds must be finite, with minimums below maximums.');
    if (!sameViewport(next, viewport)) viewRevision++;
    viewport = { xMin: next.xMin, xMax: next.xMax, yMin: next.yMin, yMax: next.yMax };
    return requestDraw();
  }

  function render(nextCurves, nextViewport = viewport) {
    if (!Array.isArray(nextCurves)) throw new TypeError('Graph curves must be an array.');
    if (!validViewport(nextViewport)) throw new RangeError('Graph bounds must be finite, with minimums below maximums.');
    curves = nextCurves.map(curve => ({ ...curve, x: Array.from(curve.x), y: Array.from(curve.y) }));
    return setViewport(nextViewport);
  }

  async function exportPNG() {
    if (disposed) throw new Error('This graph is closed.');
    if (!size()) throw new Error('Show the graph before exporting it.');
    if (!await requestDraw()) throw new Error('The graph is not available for export.');
    return enqueue(async () => {
      if (disposed || !initialized) throw new Error('This graph is closed.');
      const bounds = size();
      if (!bounds) throw new Error('Show the graph before exporting it.');
      return plotly.toImage(container, { format: 'png', width: 1600, height: Math.max(500, Math.round(1600 * bounds.height / bounds.width)) });
    });
  }

  function zoom(factor) {
    if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('Zoom factor must be positive.');
    const xCenter = (viewport.xMin + viewport.xMax) / 2;
    const yCenter = (viewport.yMin + viewport.yMax) / 2;
    const xRadius = (viewport.xMax - viewport.xMin) * factor / 2;
    const yRadius = (viewport.yMax - viewport.yMin) * factor / 2;
    return setViewport({ xMin: xCenter - xRadius, xMax: xCenter + xRadius, yMin: yCenter - yRadius, yMax: yCenter + yRadius });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    curves = [];
    if (frame) window.cancelAnimationFrame(frame);
    if (releaseFrame) window.cancelAnimationFrame(releaseFrame);
    pointers.clear();
    container.removeEventListener('pointerdown', holdDraw, true);
    for (const event of ['pointerup', 'pointercancel', 'blur']) {
      window.removeEventListener(event, releaseDraw, event !== 'blur');
    }
    resizeObserver?.disconnect();
    attachmentObserver?.disconnect();
    window.removeEventListener('resize', resize);
    container.removeListener?.('plotly_relayout', changedRange);
    container.removeListener?.('plotly_click', clicked);
    settleDraws(Infinity, false);
    settleReady(null);
    // A pending newPlot/react/toImage may still be using the graph. Purge once
    // after it finishes, including when disposal happened during first loading.
    serial.then(() => {
      if (started && plotly && !purged) {
        purged = true;
        plotly.purge(container);
      }
    }).catch(() => {});
  }

  return { render, setViewport, resize, exportPNG, dispose, ready, zoom, reset: next => setViewport(next ?? DEFAULT_VIEWPORT) };
}
