import styles from './style.css';
import { createState, validateSession, COLORS, DEFAULT_VIEW, makeGraph } from './model.mjs';
import { createKernel } from './kernel-client.mjs';
import { createPlot } from './plot.mjs';
import { createFiles, readSessionFile } from './files.mjs';
import { isParameterName } from './symbols.mjs';

const copy = value => JSON.parse(JSON.stringify(value));
const numberText = value => Number.isFinite(value) ? String(Number(value.toPrecision(9))) : '—';
const encoder = new TextEncoder();
const MAX_SESSION_BYTES = 256 * 1024;
const iconPaths = {
  calculator: 'M5 3h14v18H5z M8 7h8 M8 11h1 M12 11h1 M16 11h.1 M8 15h1 M12 15h1 M16 15h.1 M8 18h1 M12 18h1 M16 18h.1',
  graph: 'M4 3v17h17 M6 15c3-12 5 9 8-3s4-5 6-6',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  reset: 'M4 10a8 8 0 1 1 1 8 M4 4v6h6',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  sparkle: 'M12 3l2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3z',
  trash: 'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  close: 'M6 6l12 12 M18 6L6 18',
  stop: 'M6 6h12v12H6z',
  sliders: 'M4 7h16 M4 17h16 M8 4v6 M16 14v6',
};

export function mount(host = {}, workerURL) {
  const w = host.w ??= {};
  let state = createState(w);
  w.graphingCalculator = state;
  const getOwner = host.storage?.workspaceOwner ?? host.storage?.signedInSubject;
  const owner = getOwner?.();
  if (getOwner) w.ownerSub = owner;
  const controller = new AbortController();
  const signal = controller.signal;
  let graphListeners = new AbortController();
  let parameterListeners = new AbortController();
  let historyListeners = new AbortController();
  const cleanups = [];
  const objectURLs = new Set();
  const timers = new Set();
  const activeJobs = new Set();
  let disposed = false;
  let revision = 0;
  let graphRevision = 0;
  let calculating = false;
  let calculationId = 0;
  let sampleId = 0;
  let tableId = 0;
  let traceId = 0;
  let analysisId = 0;
  let graphTimer;
  let calculationCurrent = false;
  let sideTab = 'calculate';
  let inspectorTab = 'table';
  let selectedTrace = '';
  const graphViews = new Map();
  const kernel = createKernel(workerURL);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'gc-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', iconPaths[name] ?? iconPaths.graph);
    svg.append(path);
    return svg;
  }

  function listen(node, type, handler, options = {}) {
    node.addEventListener(type, handler, { signal, ...options });
  }

  function alive() {
    return !disposed && !host.signal?.aborted
      && (!getOwner || owner === getOwner());
  }

  function isCancelled(error) {
    return error?.name === 'AbortError' || /cancelled|canceled|superseded|closed|^Calculation stopped\.$/i.test(error?.message ?? '');
  }

  function attempt(action) {
    try {
      Promise.resolve(action()).catch(error => {
        if (alive() && !isCancelled(error)) report(error.message, 'error');
      });
    } catch (error) { if (alive()) report(error.message, 'error'); }
  }

  function button(text, className, action, iconName, eventSignal = signal) {
    const node = el('button', className ?? 'gc-button');
    node.type = 'button';
    if (iconName) node.append(icon(iconName));
    if (text) node.append(el('span', '', text));
    if (action) listen(node, 'click', () => attempt(action), { signal: eventSignal });
    return node;
  }

  function iconButton(label, iconName, action, extra = '', eventSignal = signal) {
    const node = button('', `gc-icon-button ${extra}`, action, iconName, eventSignal);
    node.title = label;
    node.setAttribute('aria-label', label);
    return node;
  }

  function input(label, value = '', className = 'gc-input', type = 'text') {
    const node = el('input', className);
    node.type = type;
    node.value = String(value);
    node.setAttribute('aria-label', label);
    if (type === 'text') {
      node.spellcheck = false;
      node.autocomplete = 'off';
      node.autocapitalize = 'off';
    }
    return node;
  }

  function select(label, entries, value) {
    const node = el('select', 'gc-select');
    node.setAttribute('aria-label', label);
    for (const [key, name] of entries) {
      const option = el('option', '', name);
      option.value = String(key);
      node.append(option);
    }
    node.value = String(value);
    return node;
  }

  function labelled(text, control, className = 'gc-field') {
    const label = el('label', className);
    label.append(el('span', 'gc-field-label', text), control);
    return label;
  }

  const body = el('section', 'window-content gc-app');
  body.setAttribute('aria-label', 'Scientific and graphing calculator');
  const style = el('style');
  style.textContent = styles;
  body.append(style);

  const header = el('header', 'gc-header');
  const brand = el('div', 'gc-brand');
  const brandMark = el('div', 'gc-brand-mark');
  brandMark.append(icon('calculator'));
  const brandText = el('div');
  brandText.append(el('h1', 'gc-title', 'Calculator'), el('p', 'gc-subtitle', 'Scientific + graphing'));
  brand.append(brandMark, brandText);
  const headerActions = el('div', 'gc-header-actions');
  const angleSwitch = el('div', 'gc-angle-switch');
  angleSwitch.setAttribute('role', 'group');
  angleSwitch.setAttribute('aria-label', 'Angle unit');
  const radiansButton = button('RAD', '', () => changeAngle('rad'));
  const degreesButton = button('DEG', '', () => changeAngle('deg'));
  radiansButton.title = 'Radians';
  degreesButton.title = 'Degrees';
  angleSwitch.append(radiansButton, degreesButton);

  function menu(label, name) {
    const details = el('details', 'gc-menu');
    const summary = el('summary', 'gc-button gc-menu-trigger');
    summary.setAttribute('aria-label', label);
    summary.append(icon(name), el('span', '', label));
    const panel = el('div', 'gc-menu-panel');
    details.append(summary, panel);
    return { details, panel };
  }

  const examplesMenu = menu('Examples', 'sparkle');
  const filesMenu = menu('Files', 'file');
  headerActions.append(angleSwitch, examplesMenu.details, filesMenu.details);
  header.append(brand, headerActions);

  const workspace = el('div', 'gc-workspace');
  const sidebar = el('aside', 'gc-sidebar');
  const sideTabs = el('div', 'gc-side-tabs');
  sideTabs.setAttribute('role', 'tablist');
  sideTabs.setAttribute('aria-label', 'Calculator tools');
  const calculateTab = button('Calculate', 'gc-side-tab', () => showSide('calculate'), 'calculator');
  const graphsTab = button('Graphs', 'gc-side-tab', () => showSide('graphs'), 'graph');
  calculateTab.setAttribute('role', 'tab');
  graphsTab.setAttribute('role', 'tab');
  sideTabs.append(calculateTab, graphsTab);

  const calcPanel = el('div', 'gc-calc-panel');
  const calcForm = el('form', 'gc-calc-form');
  const expressionInput = input('Calculation expression', state.expression, 'gc-expression');
  expressionInput.placeholder = '2(3 + 4) or x^2 - 4';
  expressionInput.maxLength = 1024;
  expressionInput.setAttribute('enterkeyhint', 'go');
  const expressionLabel = labelled('Expression', expressionInput, 'gc-expression-field');
  const resultBox = el('div', 'gc-result-box');
  const resultHeading = el('div', 'gc-result-heading');
  const resultBadge = el('span', 'gc-result-kind', '');
  resultHeading.append(el('span', '', 'RESULT'), resultBadge);
  const resultOutput = el('output', 'gc-result', state.lastResult || '0');
  resultOutput.setAttribute('aria-live', 'polite');
  const resultStatus = el('p', 'gc-result-status', state.expression ? 'Saved display. Calculate to update.' : '');
  resultBox.append(resultHeading, resultOutput, resultStatus);
  const calcActions = el('div', 'gc-calc-actions');
  const runButton = button('Calculate', 'gc-button gc-primary', null, 'arrow');
  runButton.type = 'submit';
  const plotButton = button('Plot', 'gc-button', plotExpression, 'graph');
  plotButton.title = 'Plot this expression as a Cartesian curve';
  plotButton.disabled = !state.expression.trim();
  const stopButton = iconButton('Stop calculation', 'stop', stop);
  stopButton.disabled = true;
  calcActions.append(runButton, plotButton, stopButton);
  const numberOptions = el('div', 'gc-number-options');
  const notationSelect = select('Result notation', [['auto', 'Auto'], ['scientific', 'Scientific'], ['engineering', 'Engineering']], state.notation);
  const precisionSelect = select('Displayed significant digits', Array.from({ length: 11 }, (_, index) => [index + 6, `${index + 6} digits`]), state.precision);
  numberOptions.append(notationSelect, precisionSelect);
  calcForm.append(expressionLabel, resultBox, calcActions, numberOptions);
  const keypad = el('div', 'gc-keypad');
  keypad.setAttribute('aria-label', 'Scientific keypad');
  const keyRows = [
    [['sin', 'sin('], ['cos', 'cos('], ['tan', 'tan('], ['(', '('], [')', ')']],
    [['sin⁻¹', 'asin('], ['cos⁻¹', 'acos('], ['tan⁻¹', 'atan('], ['√', 'sqrt('], ['xʸ', '^']],
    [['ln', 'ln('], ['log', 'log('], ['|x|', 'abs('], ['π', 'pi'], ['e', 'e']],
    [['7', '7'], ['8', '8'], ['9', '9'], ['÷', '/'], ['⌫', 'backspace']],
    [['4', '4'], ['5', '5'], ['6', '6'], ['×', '*'], ['AC', 'clear']],
    [['1', '1'], ['2', '2'], ['3', '3'], ['−', '-'], ['Ans', 'Ans']],
    [['0', '0'], ['.', '.'], ['EE', 'e'], ['+', '+'], ['=', 'run']],
  ];
  for (const row of keyRows) for (const [label, value] of row) {
    const numeric = /^\d$/.test(label) || label === '.';
    const key = button(label, `gc-key${numeric ? ' gc-key-number' : ''}${value === 'run' ? ' gc-key-equals' : ''}`, () => {
      if (value === 'run') return calculate();
      if (value === 'clear') {
        expressionInput.value = '';
        state.expression = '';
        state.lastResult = '0';
        resultOutput.textContent = '0';
        resultBadge.textContent = '';
        markExpressionChanged();
      } else if (value === 'backspace') {
        const start = expressionInput.selectionStart ?? expressionInput.value.length;
        const end = expressionInput.selectionEnd ?? start;
        expressionInput.setRangeText('', start === end ? Math.max(0, start - 1) : start, end, 'end');
        markExpressionChanged();
      } else insert(value);
    });
    if (value === 'backspace') key.setAttribute('aria-label', 'Backspace');
    if (value === 'clear') key.setAttribute('aria-label', 'Clear expression');
    if (value === 'e' && label === 'EE') key.setAttribute('aria-label', 'Scientific notation exponent');
    if (value === 'sqrt(') key.setAttribute('aria-label', 'Square root');
    listen(key, 'pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button === 0) {
        event.preventDefault();
        expressionInput.focus({ preventScroll: true });
      }
    });
    keypad.append(key);
  }
  const extraKeys = el('div', 'gc-extra-keys');
  for (const [label, value] of [['x', 'x'], ['x²', '^2'], ['n!', '!'], ['mod', '%'], ['i', 'i'], ['[ ]', '[]'], [',', ',']]) {
    const key = button(label, 'gc-mini-key', () => insert(value));
    listen(key, 'pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button === 0) { event.preventDefault(); expressionInput.focus({ preventScroll: true }); }
    });
    extraKeys.append(key);
  }
  const tips = el('details', 'gc-help');
  tips.append(el('summary', '', 'Scientific functions and examples'));
  const tipsList = el('div', 'gc-help-content');
  for (const [name, expression] of [
    ['Complex', 'sqrt(-1)'], ['Units', '12 cm to inch'], ['Statistics', 'mean([2, 4, 6])'],
    ['Matrices', 'det([1, 2; 3, 4])'], ['Parameters', 'a = 2'],
  ]) tipsList.append(button(`${name}: ${expression}`, 'gc-help-example', () => useExpression(expression)));
  tipsList.append(el('p', '', 'log uses base 10. ln is the natural log. Use % between numbers for a signed remainder.'));
  tips.append(tipsList);
  calcPanel.append(calcForm, keypad, extraKeys, tips);

  const graphsPanel = el('div', 'gc-graphs-panel');
  const graphList = el('div', 'gc-graph-list');
  const addGraphRow = el('div', 'gc-add-graph');
  const graphKind = select('New curve type', [['cartesian', 'y = f(x)'], ['parametric', 'Parametric'], ['polar', 'Polar']], 'cartesian');
  const addGraphButton = button('Add curve', 'gc-button gc-soft', addGraph, 'plus');
  addGraphRow.append(graphKind, addGraphButton);
  const parameterSection = el('section', 'gc-parameters');
  const parameterHeading = el('div', 'gc-section-heading');
  const addParameterButton = iconButton('Add parameter', 'plus', addParameter);
  parameterHeading.append(el('h2', '', 'Parameters'), addParameterButton);
  const parameterList = el('div', 'gc-parameter-list');
  parameterSection.append(parameterHeading, el('p', 'gc-section-note', 'Use a name in a curve, then move its slider.'), parameterList);
  graphsPanel.append(graphList, addGraphRow, parameterSection);
  sidebar.append(sideTabs, calcPanel, graphsPanel);

  const main = el('main', 'gc-main');
  const graphPanel = el('section', 'gc-graph-panel');
  const graphToolbar = el('div', 'gc-graph-toolbar');
  const graphTitle = el('div', 'gc-graph-title');
  const graphCount = el('span', 'gc-curve-count');
  graphTitle.append(el('h2', '', 'Graph'), graphCount);
  const plotActions = el('div', 'gc-plot-actions');
  const windowMenu = el('details', 'gc-window-menu');
  const windowSummary = el('summary', 'gc-icon-button');
  windowSummary.setAttribute('aria-label', 'Graph bounds');
  windowSummary.title = 'Graph bounds';
  windowSummary.append(icon('sliders'));
  const boundsPanel = el('form', 'gc-bounds-panel');
  const boundsInputs = {};
  for (const [key, label] of [['xMin', 'x min'], ['xMax', 'x max'], ['yMin', 'y min'], ['yMax', 'y max']]) {
    const control = input(label, state.viewport[key], 'gc-input', 'number');
    control.step = 'any';
    boundsInputs[key] = control;
    boundsPanel.append(labelled(label, control));
  }
  const applyBounds = button('Apply bounds', 'gc-button gc-primary');
  applyBounds.type = 'submit';
  boundsPanel.append(applyBounds);
  windowMenu.append(windowSummary, boundsPanel);
  plotActions.append(
    iconButton('Zoom in', 'plus', () => zoom(0.75)),
    iconButton('Zoom out', 'minus', () => zoom(1 / 0.75)),
    iconButton('Reset graph view', 'reset', () => updateViewport({ ...DEFAULT_VIEW })),
    windowMenu,
    iconButton('Download graph as PNG', 'download', exportGraph),
  );
  graphToolbar.append(graphTitle, plotActions);
  const plotWrap = el('div', 'gc-plot-wrap');
  const plotElement = el('div', 'gc-plot');
  const plotLoading = el('div', 'gc-plot-loading', 'Preparing your graph…');
  plotWrap.append(plotElement, plotLoading);
  const graphFoot = el('div', 'gc-graph-foot');
  const graphStatus = el('span', 'gc-graph-status', '');
  graphFoot.append(graphStatus, el('span', 'gc-gesture-hint', 'Drag to pan · scroll to zoom'));
  graphPanel.append(graphToolbar, plotWrap, graphFoot);

  const inspector = el('section', 'gc-inspector');
  const inspectorHeading = el('div', 'gc-inspector-heading');
  const inspectorTabs = el('div', 'gc-inspector-tabs');
  inspectorTabs.setAttribute('role', 'tablist');
  inspectorTabs.setAttribute('aria-label', 'Graph and calculation details');
  const inspectorButtons = new Map();
  for (const name of ['table', 'trace', 'analyze', 'history']) {
    const tab = button(name[0].toUpperCase() + name.slice(1), 'gc-inspector-tab', () => showInspector(name));
    tab.setAttribute('role', 'tab');
    inspectorButtons.set(name, tab);
    inspectorTabs.append(tab);
  }
  inspectorHeading.append(inspectorTabs);
  const tablePanel = el('div', 'gc-table-panel');
  const tableControls = el('div', 'gc-table-controls');
  const startInput = input('Table starting x', -2, 'gc-small-input', 'number');
  const stepInput = input('Table x increment', 1, 'gc-small-input', 'number');
  startInput.step = 'any';
  stepInput.step = 'any';
  const countSelect = select('Table row count', [[5, '5 rows'], [9, '9 rows'], [15, '15 rows'], [21, '21 rows']], 9);
  tableControls.append(labelled('Start', startInput, 'gc-inline-field'), labelled('Step', stepInput, 'gc-inline-field'), countSelect);
  const tableContent = el('div', 'gc-table-scroll');
  tablePanel.append(tableControls, tableContent);
  const historyPanel = el('div', 'gc-history-panel');
  const historyTop = el('div', 'gc-history-top');
  const historyCount = el('span', 'gc-section-note');
  historyTop.append(historyCount, button('Clear history', 'gc-text-button', () => {
    state.history = [];
    authored({ graphs: false });
    renderHistory();
    report('History cleared.');
  }));
  const historyList = el('div', 'gc-history-list');
  historyPanel.append(historyTop, historyList);
  const tracePanel = el('div', 'gc-trace-panel');
  const traceControls = el('form', 'gc-trace-controls');
  const traceSelect = select('Curve to trace', [], '');
  const traceInput = input('Trace x coordinate', 0, 'gc-small-input', 'number');
  traceInput.step = 'any';
  const traceButton = button('Evaluate', 'gc-button gc-soft');
  traceButton.type = 'submit';
  traceControls.append(traceSelect, labelled('x', traceInput, 'gc-inline-field'), traceButton);
  const traceValues = el('div', 'gc-trace-values');
  const traceY = el('strong', '', '—');
  const traceSlope = el('strong', '', '—');
  const traceYCell = el('div');
  const traceSlopeCell = el('div');
  traceYCell.append(el('span', '', 'f(x)'), traceY);
  traceSlopeCell.append(el('span', '', 'Slope ≈'), traceSlope);
  traceValues.append(traceYCell, traceSlopeCell);
  const traceNote = el('p', 'gc-section-note', 'Click a curve, or enter x to evaluate its value and slope.');
  tracePanel.append(traceControls, traceValues, traceNote);
  const analysisPanel = el('div', 'gc-analysis-panel');
  const analysisForm = el('form', 'gc-analysis-form');
  const analysisMode = select('Analysis operation', [['zero', 'Find zero'], ['intersection', 'Intersect curves'], ['integral', 'Definite integral']], 'zero');
  const analysisCurve = select('Analysis curve', [], '');
  const analysisOther = select('Second curve', [], '');
  const otherField = labelled('Second curve', analysisOther);
  const fromInput = input('Interval start', '0', 'gc-input');
  const toInput = input('Interval end', '3', 'gc-input');
  fromInput.maxLength = toInput.maxLength = 1024;
  const analyzeButton = button('Evaluate', 'gc-button gc-primary');
  analyzeButton.type = 'submit';
  analysisForm.append(labelled('Operation', analysisMode), labelled('Curve', analysisCurve), otherField,
    labelled('From', fromInput), labelled('To', toInput), analyzeButton);
  const analysisOutput = el('output', 'gc-analysis-output');
  analysisOutput.setAttribute('aria-live', 'polite');
  const analysisHint = el('p', 'gc-section-note');
  analysisPanel.append(analysisForm, analysisOutput, analysisHint);
  inspector.append(inspectorHeading, tablePanel, historyPanel, tracePanel, analysisPanel);
  main.append(graphPanel, inspector);
  workspace.append(sidebar, main);
  const statusBar = el('footer', 'gc-status-bar');
  const statusDot = el('span', 'gc-status-dot');
  const statusText = el('span', 'gc-status-text', 'Ready');
  statusText.setAttribute('role', 'status');
  const angleStatus = el('span', 'gc-status-angle');
  statusBar.append(statusDot, statusText, angleStatus);
  body.append(header, workspace, statusBar);

  function report(message, kind = 'info') {
    if (!alive()) return;
    statusText.textContent = String(message ?? '');
    statusBar.dataset.kind = kind;
  }

  function authored({ graphs = true } = {}) {
    revision++;
    w.graphingCalculator = state;
    if (graphs) {
      graphRevision++;
      clearAnalysis();
      clearTrace();
      syncAnalysisChoices();
      scheduleSample();
    }
  }

  function markExpressionChanged() {
    state.expression = expressionInput.value;
    plotButton.disabled = !state.expression.trim();
    calculationCurrent = false;
    if (resultBox.classList.contains('gc-result-error')) resultBadge.textContent = '';
    resultBox.classList.remove('gc-result-error');
    resultStatus.textContent = !state.expression ? 'Enter an expression.'
      : resultOutput.textContent === '—' ? 'Calculate to update.' : 'Previous display. Calculate to update.';
    authored({ graphs: false });
  }

  function parametersChanged() {
    calculationCurrent = false;
    resultStatus.textContent = 'Parameters changed. Calculate to update.';
    authored();
  }

  function insert(text) {
    const start = expressionInput.selectionStart ?? expressionInput.value.length;
    const end = expressionInput.selectionEnd ?? start;
    if (continuesAnswer(text)) text = 'Ans' + text;
    if (expressionInput.value.length - (end - start) + text.length > expressionInput.maxLength) {
      report('This expression is too long.', 'error');
      return;
    }
    expressionInput.setRangeText(text, start, end, 'end');
    if (text === '[]') expressionInput.setSelectionRange(start + 1, start + 1);
    markExpressionChanged();
  }

  function continuesAnswer(text) {
    return calculationCurrent && expressionInput.selectionStart === 0
      && expressionInput.selectionEnd === expressionInput.value.length
      && ['+', '-', '−', '*', '×', '/', '÷', '^', '^2', '!', '%'].includes(text);
  }

  function plotExpression() {
    const expression = state.expression.trim().replace(/^y\s*=(?!=)\s*/i, '').trim();
    if (!expression) return report('Enter a function of x to plot.', 'warning');
    if (/^[a-z]\w*\s*=(?!=)/i.test(expression)) return report('Calculate the assignment, then plot a function that uses the parameter.', 'warning');
    let graph = state.graphs.find(item => item.kind === 'cartesian' && item.expression.trim() === expression);
    if (!graph) {
      graph = state.graphs.find(item => item.kind === 'cartesian' && !item.expression.trim());
      if (!graph) {
        if (state.graphs.length >= 8) return report('Remove a curve to add another one.', 'warning');
        graph = makeGraph(state.graphs.length);
        state.graphs.push(graph);
      }
      graph.expression = expression;
    }
    displayCurve(graph);
  }

  function displayCurve(graph, focus = true) {
    graph.enabled = true;
    selectedTrace = graph.id;
    authored();
    renderGraphRows();
    analysisCurve.value = graph.id;
    syncAnalysisChoices();
    showSide('graphs');
    if (focus) graphViews.get(graph.id)?.expression.focus({ preventScroll: true });
    if (body.clientWidth <= 660) {
      workspace.scrollTop += graphPanel.getBoundingClientRect().top - workspace.getBoundingClientRect().top;
    }
    report('Plotting y = ' + graph.expression);
  }

  function useExpression(expression, run = false) {
    expressionInput.value = expression;
    markExpressionChanged();
    showSide('calculate');
    examplesMenu.details.open = false;
    if (run) return calculate();
  }

  function updateAngleButtons() {
    for (const [unit, control] of [['rad', radiansButton], ['deg', degreesButton]]) {
      const active = state.angleUnit === unit;
      control.classList.toggle('is-active', active);
      control.setAttribute('aria-pressed', String(active));
    }
    angleStatus.textContent = state.angleUnit === 'deg' ? 'DEGREES' : 'RADIANS';
  }

  function changeAngle(unit) {
    if (unit === state.angleUnit) return;
    const factor = unit === 'deg' ? 180 / Math.PI : Math.PI / 180;
    for (const graph of state.graphs) if (graph.kind === 'polar') graph.domain = graph.domain.map(value => value * factor);
    state.angleUnit = unit;
    calculationCurrent = false;
    resultStatus.textContent = 'Angle unit changed. Calculate to update.';
    updateAngleButtons();
    renderGraphRows();
    authored();
    report(unit === 'deg' ? 'Angles use degrees.' : 'Angles use radians.');
  }

  function payload() {
    return { angleUnit: state.angleUnit, ans: copy(state.ans), parameters: copy(state.parameters) };
  }

  function setCalculating(value) {
    calculating = value;
    runButton.disabled = value;
    stopButton.disabled = activeJobs.size === 0;
    runButton.querySelector('span').textContent = value ? 'Calculating…' : 'Calculate';
    resultBox.classList.toggle('is-calculating', value);
  }

  async function request(method, data, options) {
    const job = Symbol(method);
    activeJobs.add(job);
    stopButton.disabled = false;
    try { return await kernel.request(method, data, options); }
    finally {
      activeJobs.delete(job);
      if (alive()) stopButton.disabled = activeJobs.size === 0;
    }
  }

  function storeAssignment(assignment) {
    if (!assignment) return;
    const parameters = copy(state.parameters);
    const parameter = parameters.find(item => item.name === assignment.name);
    if (parameter) {
      parameter.value = assignment.value;
      parameter.min = Math.min(parameter.min, assignment.value);
      parameter.max = Math.max(parameter.max, assignment.value);
      if (!Number.isFinite(parameter.max - parameter.min)) {
        parameter.min = Math.min(0, assignment.value);
        parameter.max = Math.max(0, assignment.value);
      }
    } else {
      if (parameters.length >= 12) throw new Error('Remove a parameter before defining another one.');
      parameters.push({ name: assignment.name, value: assignment.value, min: Math.min(-5, assignment.value), max: Math.max(5, assignment.value), step: 0.1 });
    }
    state.parameters = validateSession({ ...state, parameters }).parameters;
    renderParameters();
  }

  async function calculate() {
    if (!alive()) throw new DOMException('Calculator closed.', 'AbortError');
    if (!state.expression.trim()) { report('Enter an expression first.'); return null; }
    const id = ++calculationId;
    const before = revision;
    const expression = state.expression;
    const unit = state.angleUnit;
    const ansUsed = copy(state.ans);
    setCalculating(true);
    resultBox.classList.remove('gc-result-error');
    report('Calculating…');
    try {
      const result = await request('evaluate', { expression, ...payload(), notation: state.notation, precision: state.precision }, { key: 'calculate', timeout: 5000 });
      if (!alive() || id !== calculationId) return null;
      if (before !== revision) { report('The calculator changed. Calculate again to update.'); return null; }
      storeAssignment(result.assignment);
      const history = [{ expression, display: result.display, type: result.type, angleUnit: unit, ansUsed }, ...state.history].slice(0, 50);
      const intendedHistoryLength = history.length;
      let sessionTooLarge = false;
      // Typed Ans values can be much larger than scalar history entries. Keep
      // the session inside the shared value budget without corrupting new data.
      while (true) {
        let clean;
        try { clean = validateSession({ ...state, ans: result.value, lastResult: result.display, history }); }
        catch (error) { if (!history.length) throw error; history.pop(); continue; }
        if (encoder.encode(JSON.stringify(clean, null, 2) + '\n').byteLength <= MAX_SESSION_BYTES) break;
        if (history.length) history.pop();
        else { sessionTooLarge = true; break; }
      }
      state.ans = result.value;
      state.lastResult = result.display;
      state.history = history;
      resultOutput.textContent = result.display;
      resultBadge.textContent = result.type;
      resultStatus.textContent = result.assignment ? `${result.assignment.name} is now available in your curves.` : 'Result for the current expression.';
      calculationCurrent = true;
      expressionInput.setSelectionRange(0, expressionInput.value.length);
      authored();
      renderHistory();
      report(sessionTooLarge ? 'Calculated. This answer is too large for a session file.'
        : result.assignment ? `Updated ${result.assignment.name}.`
          : history.length < intendedHistoryLength ? 'Calculated. Large history entries were trimmed.' : 'Calculated.', sessionTooLarge ? 'warning' : 'success');
      return { expression, unit: unit === 'deg' ? 'degrees' : 'radians', result: copy(result.value), ansUsed };
    } catch (error) {
      if (alive() && id === calculationId && before === revision && !isCancelled(error)) {
        // Keep Ans for the next calculation, but never present it as this result.
        resultOutput.textContent = '—';
        resultBadge.textContent = 'No result';
        resultBox.classList.add('gc-result-error');
        resultStatus.textContent = error.message;
        calculationCurrent = false;
        report(error.message, 'error');
      }
      throw error;
    } finally {
      if (alive() && id === calculationId) setCalculating(false);
    }
  }

  function stop() {
    clearTimeout(graphTimer);
    calculationId++;
    sampleId++;
    tableId++;
    traceId++;
    clearAnalysis();
    activeJobs.clear();
    kernel.cancel();
    setCalculating(false);
    plotLoading.hidden = true;
    graphStatus.textContent = 'Stopped · edit a curve to update';
    report('Calculation stopped.');
  }

  function showSide(name) {
    sideTab = name;
    calcPanel.hidden = name !== 'calculate';
    graphsPanel.hidden = name !== 'graphs';
    for (const [tab, node] of [['calculate', calculateTab], ['graphs', graphsTab]]) {
      node.classList.toggle('is-active', tab === name);
      node.setAttribute('aria-selected', String(tab === name));
      node.tabIndex = tab === name ? 0 : -1;
    }
  }

  function showInspector(name) {
    inspectorTab = name;
    tablePanel.hidden = name !== 'table';
    historyPanel.hidden = name !== 'history';
    tracePanel.hidden = name !== 'trace';
    analysisPanel.hidden = name !== 'analyze';
    for (const [key, control] of inspectorButtons) {
      control.classList.toggle('is-active', key === name);
      control.setAttribute('aria-selected', String(key === name));
      control.tabIndex = key === name ? 0 : -1;
    }
    if (name === 'table') refreshTable();
    if (name === 'trace') refreshTraceChoices();
    if (name === 'analyze') syncAnalysisChoices();
  }

  function keyboardTabs(list, entries, activate) {
    listen(list, 'keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const index = entries.findIndex(([, control]) => control === document.activeElement);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + entries.length) % entries.length;
      activate(entries[next][0]);
      entries[next][1].focus();
    });
  }

  function renderGraphRows() {
    graphListeners.abort();
    graphListeners = new AbortController();
    const rowSignal = graphListeners.signal;
    const on = (node, type, handler) => listen(node, type, handler, { signal: rowSignal });
    graphViews.clear();
    graphList.replaceChildren();
    state.graphs.forEach((graph, index) => {
      const card = el('div', 'gc-graph-card');
      card.style.setProperty('--curve-color', graph.color);
      const top = el('div', 'gc-graph-card-top');
      const toggle = input(`Show curve ${index + 1}`, '', 'gc-curve-toggle', 'checkbox');
      toggle.checked = graph.enabled;
      const kind = select(`Curve ${index + 1} type`, [['cartesian', 'y = f(x)'], ['parametric', 'Parametric'], ['polar', 'Polar']], graph.kind);
      const remove = iconButton(`Remove curve ${index + 1}`, 'trash', () => {
        state.graphs = state.graphs.filter(item => item.id !== graph.id);
        authored();
        renderGraphRows();
      }, '', rowSignal);
      const color = input(`Curve ${index + 1} color`, graph.color, 'gc-color', 'color');
      color.title = 'Curve color';
      on(color, 'input', () => {
        graph.color = color.value;
        card.style.setProperty('--curve-color', graph.color);
        authored();
      });
      top.append(toggle, kind, color, remove);
      const prefix = graph.kind === 'cartesian' ? 'y =' : graph.kind === 'polar' ? 'r(t) =' : 'x(t) =';
      const expression = input(`Curve ${index + 1} expression`, graph.expression, 'gc-curve-expression');
      expression.maxLength = 1024;
      expression.placeholder = graph.kind === 'cartesian' ? 'sin(x)' : 'cos(t)';
      const expressionRow = el('label', 'gc-curve-expression-row');
      expressionRow.append(el('span', 'gc-curve-prefix', prefix), expression);
      const error = el('p', 'gc-graph-error');
      card.append(top, expressionRow);
      graphViews.set(graph.id, { error, expression });
      on(toggle, 'change', () => { graph.enabled = toggle.checked; card.classList.toggle('is-disabled', !graph.enabled); authored(); });
      card.classList.toggle('is-disabled', !graph.enabled);
      on(expression, 'input', () => { graph.expression = expression.value; error.textContent = ''; authored(); });
      on(expression, 'keydown', event => { if (event.key === 'Enter') { event.preventDefault(); scheduleSample(0); } });
      on(kind, 'change', () => {
        graph.kind = kind.value;
        if (graph.kind === 'parametric' && !graph.expressionY) graph.expressionY = 'sin(t)';
        if (graph.kind === 'polar') graph.domain = [0, state.angleUnit === 'deg' ? 360 : 2 * Math.PI];
        authored();
        renderGraphRows();
      });
      if (graph.kind === 'parametric') {
        const yInput = input(`Curve ${index + 1} y expression`, graph.expressionY, 'gc-curve-expression');
        yInput.maxLength = 1024;
        const yRow = el('label', 'gc-curve-expression-row');
        yRow.append(el('span', 'gc-curve-prefix', 'y(t) ='), yInput);
        card.append(yRow);
        on(yInput, 'input', () => { graph.expressionY = yInput.value; error.textContent = ''; authored(); });
      }
      if (graph.kind !== 'cartesian') {
        const domain = el('div', 'gc-domain');
        const from = input(`Curve ${index + 1} parameter minimum`, graph.domain[0], 'gc-small-input', 'number');
        const to = input(`Curve ${index + 1} parameter maximum`, graph.domain[1], 'gc-small-input', 'number');
        from.step = 'any';
        to.step = 'any';
        domain.append(el('span', '', graph.kind === 'polar' ? `t (${state.angleUnit})` : 't'), from, el('span', '', 'to'), to);
        const changed = () => {
          const minimum = Number(from.value), maximum = Number(to.value);
          if (!from.value || !to.value || !Number.isFinite(minimum) || !Number.isFinite(maximum) || Math.abs(minimum) > 1e12 || Math.abs(maximum) > 1e12 || minimum >= maximum) {
            error.textContent = 'Use a finite, increasing parameter range.';
            return;
          }
          graph.domain = [minimum, maximum];
          error.textContent = '';
          authored();
        };
        on(from, 'change', changed);
        on(to, 'change', changed);
        card.append(domain);
      }
      card.append(error);
      graphList.append(card);
    });
    if (!state.graphs.length) graphList.append(el('p', 'gc-empty', 'Add your first curve to explore a function.'));
    addGraphButton.disabled = state.graphs.length >= 8;
    refreshTraceChoices();
    updateCurveCount();
  }

  function addGraph() {
    if (state.graphs.length >= 8) return;
    const graph = makeGraph(state.graphs.length, graphKind.value);
    if (graph.kind === 'polar' && state.angleUnit === 'deg') graph.domain = [0, 360];
    state.graphs.push(graph);
    authored();
    renderGraphRows();
    graphViews.get(graph.id)?.expression.focus();
  }

  function updateCurveCount() {
    const count = state.graphs.filter(graph => graph.enabled && graph.expression.trim()).length;
    graphCount.textContent = `${count} ${count === 1 ? 'curve' : 'curves'}`;
    graphsTab.querySelector('span').textContent = `Graphs${state.graphs.length ? ` · ${state.graphs.length}` : ''}`;
  }

  function renderParameters() {
    parameterListeners.abort();
    parameterListeners = new AbortController();
    const rowSignal = parameterListeners.signal;
    const on = (node, type, handler) => listen(node, type, handler, { signal: rowSignal });
    parameterList.replaceChildren();
    for (const parameter of state.parameters) {
      const row = el('div', 'gc-parameter');
      const heading = el('div', 'gc-parameter-heading');
      const nameInput = input('Parameter name', parameter.name, 'gc-parameter-name');
      nameInput.maxLength = 16;
      const valueInput = input(`Value of ${parameter.name}`, parameter.value, 'gc-small-input', 'number');
      valueInput.step = 'any';
      const remove = iconButton(`Remove parameter ${parameter.name}`, 'close', () => {
        state.parameters = state.parameters.filter(item => item !== parameter);
        parametersChanged();
        renderParameters();
      }, '', rowSignal);
      heading.append(nameInput, el('span', 'gc-parameter-equals', '='), valueInput, remove);
      const slider = input(`Slider for ${parameter.name}`, parameter.value, 'gc-slider', 'range');
      slider.min = parameter.min;
      slider.max = parameter.max;
      slider.step = parameter.step;
      slider.value = parameter.value;
      const limits = el('details', 'gc-parameter-limits');
      limits.append(el('summary', '', `${numberText(parameter.min)} … ${numberText(parameter.max)} · step ${numberText(parameter.step)}`));
      const limitFields = el('div', 'gc-parameter-limit-fields');
      const min = input('Parameter minimum', parameter.min, 'gc-small-input', 'number');
      const max = input('Parameter maximum', parameter.max, 'gc-small-input', 'number');
      const step = input('Parameter step', parameter.step, 'gc-small-input', 'number');
      for (const field of [min, max, step]) field.step = 'any';
      limitFields.append(labelled('Min', min), labelled('Max', max), labelled('Step', step));
      limits.append(limitFields);
      on(slider, 'input', () => {
        parameter.value = Number(slider.value);
        valueInput.value = numberText(parameter.value);
        parametersChanged();
      });
      on(valueInput, 'change', () => {
        const value = Number(valueInput.value);
        if (!valueInput.value || !Number.isFinite(value)) { valueInput.value = parameter.value; report('Use a finite parameter value.', 'error'); return; }
        const next = { ...parameter, value, min: Math.min(parameter.min,value), max: Math.max(parameter.max,value) };
        if(!Number.isFinite(next.max-next.min)) {
          next.min=Math.min(0,value);next.max=Math.max(0,value);
        }
        try { validateSession({...state,parameters:state.parameters.map(item=>item===parameter?next:item)}); }
        catch(error) {valueInput.value=parameter.value;report(error.message,'error');return;}
        Object.assign(parameter,next);
        parametersChanged();
        renderParameters();
      });
      on(nameInput, 'change', () => {
        const name = nameInput.value.trim();
        try {
          if (!isParameterName(name)) throw new Error('Use an available name, such as a, b, c or amplitude.');
          validateSession({ ...state, parameters: state.parameters.map(item => item === parameter ? { ...item, name } : item) });
          parameter.name = name;
          parametersChanged();
          renderParameters();
        } catch (error) { nameInput.value = parameter.name; report(error.message, 'error'); }
      });
      const changeLimits = () => {
        const minimum = Number(min.value), maximum = Number(max.value), increment = Number(step.value);
        if (![minimum, maximum, increment].every(Number.isFinite) || !Number.isFinite(maximum - minimum) || minimum >= maximum || increment <= 0 || !min.value || !max.value || !step.value) {
          report('Use increasing parameter bounds and a positive step.', 'error');
          return;
        }
        parameter.min = minimum;
        parameter.max = maximum;
        parameter.step = increment;
        parameter.value = Math.min(maximum, Math.max(minimum, parameter.value));
        slider.min = minimum;
        slider.max = maximum;
        slider.step = increment;
        slider.value = parameter.value;
        valueInput.value = parameter.value;
        limits.querySelector('summary').textContent = `${numberText(minimum)} … ${numberText(maximum)} · step ${numberText(increment)}`;
        parametersChanged();
      };
      for (const field of [min, max, step]) on(field, 'change', changeLimits);
      row.append(heading, slider, limits);
      parameterList.append(row);
    }
    if (!state.parameters.length) parameterList.append(el('p', 'gc-empty gc-empty-small', 'Add a slider, or calculate a = 2.'));
    addParameterButton.disabled = state.parameters.length >= 12;
  }

  function addParameter() {
    if (state.parameters.length >= 12) return;
    const used = new Set(state.parameters.map(parameter => parameter.name));
    const name = ['a', 'b', 'c', 'd', 'k', 'm', 'n', 'p', 'q', 'r', 's', 'u'].find(candidate => !used.has(candidate));
    if (!name) return;
    state.parameters.push({ name, value: 1, min: -5, max: 5, step: 0.1 });
    parametersChanged();
    renderParameters();
  }

  function scheduleSample(delay = 140) {
    clearTimeout(graphTimer);
    if (!alive()) return;
    graphTimer = setTimeout(refreshGraph, delay);
  }

  async function refreshGraph() {
    if (!alive()) return;
    const id = ++sampleId;
    const before = graphRevision;
    graphStatus.textContent = 'Updating…';
    updateCurveCount();
    try {
      const result = await request('sample', { graphs: copy(state.graphs), viewport: { ...state.viewport }, ...payload(), width: Math.max(300, plotElement.clientWidth) }, { key: 'sample', timeout: 7000 });
      if (!alive() || id !== sampleId || before !== graphRevision) return;
      for (const view of graphViews.values()) view.error.textContent = '';
      for (const issue of result.issues ?? []) {
        const view = graphViews.get(issue.id);
        if (view) view.error.textContent = issue.message;
      }
      if (!await plot.render(result.curves, state.viewport)) return;
      if (!alive() || id !== sampleId || before !== graphRevision) return;
      plotLoading.hidden = true;
      const issues = result.issues?.length ?? 0;
      graphStatus.textContent = issues ? `${issues} ${issues === 1 ? 'curve needs' : 'curves need'} attention` : result.curves.length ? 'Click a curve to trace it' : 'Add a curve in Graphs';
      if (inspectorTab === 'table') refreshTable();
      refreshTraceChoices();
      if (inspectorTab === 'trace') refreshTrace();
      return true;
    } catch (error) {
      if (alive() && id === sampleId && before === graphRevision && !isCancelled(error)) {
        plotLoading.hidden = true;
        graphStatus.textContent = error.message;
      }
    }
  }

  function updateBoundsInputs() {
    for (const [key, field] of Object.entries(boundsInputs)) if (document.activeElement !== field) field.value = numberText(state.viewport[key]);
  }

  function updateViewport(next, fromPlot = false) {
    validateSession({ ...state, viewport: next });
    state.viewport = { xMin: next.xMin, xMax: next.xMax, yMin: next.yMin, yMax: next.yMax };
    authored();
    updateBoundsInputs();
    if (!fromPlot) plot.setViewport(state.viewport);
  }

  function zoom(factor) {
    const view = state.viewport;
    const cx = (view.xMin + view.xMax) / 2, cy = (view.yMin + view.yMax) / 2;
    const rx = (view.xMax - view.xMin) * factor / 2, ry = (view.yMax - view.yMin) * factor / 2;
    updateViewport({ xMin: cx - rx, xMax: cx + rx, yMin: cy - ry, yMax: cy + ry });
  }

  async function refreshTable() {
    if (!alive() || inspectorTab !== 'table') return;
    const id = ++tableId;
    const before = graphRevision;
    const start = startInput.valueAsNumber, step = stepInput.valueAsNumber;
    if (!Number.isFinite(start) || !Number.isFinite(step) || step === 0) {
      tableContent.replaceChildren(el('p', 'gc-empty gc-empty-small', 'Use a finite start and a nonzero step.'));
      return;
    }
    try {
      const result = await request('table', { graphs: copy(state.graphs), ...payload(), start, step, count: Number(countSelect.value) }, { key: 'table', timeout: 5000 });
      if (!alive() || id !== tableId || before !== graphRevision || inspectorTab !== 'table') return;
      tableContent.replaceChildren();
      if (!result.columns.length) { tableContent.append(el('p', 'gc-empty gc-empty-small', 'Add a Cartesian curve to see its values.')); return; }
      const table = el('table', 'gc-value-table');
      const head = el('thead');
      const headerRow = el('tr');
      headerRow.append(el('th', '', 'x'));
      for (const column of result.columns) {
        const heading = el('th', '', column.name);
        heading.style.color = column.color;
        heading.title = column.error || column.name;
        headerRow.append(heading);
      }
      head.append(headerRow);
      const content = el('tbody');
      for (const row of result.rows) {
        const line = el('tr');
        line.append(el('th', '', numberText(row.x)));
        for (const value of row.values) line.append(el('td', '', numberText(value)));
        content.append(line);
      }
      table.append(head, content);
      tableContent.append(table);
    } catch (error) {
      if (alive() && id === tableId && before === graphRevision && !isCancelled(error)) tableContent.replaceChildren(el('p', 'gc-empty gc-empty-small', error.message));
    }
  }

  function renderHistory() {
    historyListeners.abort();
    historyListeners = new AbortController();
    historyCount.textContent = `${state.history.length} saved ${state.history.length === 1 ? 'calculation' : 'calculations'} in this session`;
    historyList.replaceChildren();
    if (!state.history.length) { historyList.append(el('p', 'gc-empty', 'Your calculations will appear here.')); return; }
    for (const entry of state.history) {
      const item = el('div', 'gc-history-entry');
      const content = el('div', 'gc-history-content');
      content.append(el('div', 'gc-history-expression', entry.expression), el('div', 'gc-history-result', '= ' + entry.display));
      const recall = button('Use', 'gc-text-button', () => {
        if (state.angleUnit !== entry.angleUnit) changeAngle(entry.angleUnit);
        state.ans = copy(entry.ansUsed);
        authored();
        state.lastResult = entry.display;
        resultOutput.textContent = entry.display;
        resultBadge.textContent = entry.type;
        useExpression(entry.expression);
        resultStatus.textContent = 'Recalled expression and its Ans value. Calculate to update.';
        report('Recalled calculation.');
      }, null, historyListeners.signal);
      recall.setAttribute('aria-label', 'Recall ' + entry.expression);
      item.append(content, recall);
      historyList.append(item);
    }
  }

  function cartesianCurves() {
    return state.graphs.filter(graph => graph.enabled && graph.kind === 'cartesian' && graph.expression.trim());
  }

  function fillCurveChoices(control, graphs, selected = control.value) {
    control.replaceChildren();
    graphs.forEach((graph, index) => {
      const option = el('option', '', graph.expression || `Curve ${index + 1}`);
      option.value = graph.id;
      control.append(option);
    });
    if (graphs.some(graph => graph.id === selected)) control.value = selected;
    control.disabled = !graphs.length;
  }

  function syncAnalysisChoices() {
    const graphs = cartesianCurves();
    fillCurveChoices(analysisCurve, graphs);
    fillCurveChoices(analysisOther, graphs.filter(graph => graph.id !== analysisCurve.value));
    const compare = analysisMode.value === 'intersection';
    otherField.hidden = !compare;
    analyzeButton.disabled = !graphs.length || (compare && graphs.length < 2);
    if (analysisOutput.textContent) return;
    analysisHint.textContent = !graphs.length ? 'Enable a Cartesian curve in Graphs.'
      : compare && graphs.length < 2 ? 'Enable two Cartesian curves in Graphs.'
      : compare ? 'Bracket one crossing. The curves must switch order between the bounds.'
      : analysisMode.value === 'zero' ? 'Bracket one zero. The curve must cross the axis or meet it at an endpoint.'
      : 'Signed integral over a finite interval. Bounds accept expressions such as pi/2.';
  }

  function clearAnalysis() {
    analysisId++;
    analysisOutput.textContent = '';
    analysisHint.textContent = '';
    delete analysisOutput.dataset.kind;
  }

  async function runAnalysis() {
    if (!alive() || analyzeButton.disabled) return;
    const id = ++analysisId;
    const graphs = cartesianCurves();
    const operation = analysisMode.value;
    analysisHint.textContent = '';
    analysisOutput.textContent = 'Evaluating…';
    delete analysisOutput.dataset.kind;
    try {
      const data = {
        ...payload(), operation, graph: graphs.find(g => g.id === analysisCurve.value),
        other: operation === 'intersection' ? graphs.find(g => g.id === analysisOther.value) : undefined,
        from: fromInput.value, to: toInput.value,
      };
      const result = await request('interval', data, { key: 'interval', timeout: 7000 });
      if (!alive() || id !== analysisId) return;
      if (operation === 'integral') {
        analysisOutput.textContent = `∫ f(x) dx ≈ ${numberText(result.value)}`;
        analysisHint.textContent = `Estimated numerical error ${numberText(result.error)}`;
      } else {
        analysisOutput.textContent = operation === 'zero' ? `x ≈ ${numberText(result.x)}`
          : `(x, y) ≈ (${numberText(result.x)}, ${numberText(result.y)})`;
        analysisHint.textContent = `${operation === 'zero' ? '|f(x)|' : '|f(x) − g(x)|'} = ${numberText(result.residual)} at the computed x.`;
      }
    } catch (error) {
      if (!alive() || id !== analysisId || isCancelled(error)) return;
      analysisOutput.dataset.kind = 'error';
      analysisOutput.textContent = error.message;
    }
  }

  function refreshTraceChoices() {
    const graphs = cartesianCurves();
    fillCurveChoices(traceSelect, graphs, selectedTrace || traceSelect.value);
    selectedTrace = traceSelect.value;
    traceButton.disabled = !graphs.length;
    traceInput.disabled = !graphs.length;
  }

  function clearTrace() {
    traceId++;
    traceY.textContent = traceSlope.textContent = '—';
    traceNote.textContent = 'Click a curve, or enter x to evaluate its value and slope.';
  }

  async function refreshTrace() {
    const graph = state.graphs.find(item => item.id === traceSelect.value && item.kind === 'cartesian');
    const x = Number(traceInput.value);
    if (!graph || !traceInput.value || !Number.isFinite(x)) { traceNote.textContent = 'Choose a Cartesian curve and a finite x value.'; return; }
    const id = ++traceId;
    const before = graphRevision;
    selectedTrace = graph.id;
    traceNote.textContent = 'Evaluating…';
    try {
      const result = await request('slope', { graph: copy(graph), ...payload(), x }, { key: 'slope', timeout: 5000 });
      if (!alive() || id !== traceId || before !== graphRevision) return;
      traceY.textContent = numberText(result.y);
      traceSlope.textContent = numberText(result.slope);
      traceNote.textContent = `At x = ${numberText(x)}. Slope is a numerical approximation.`;
    } catch (error) {
      if (alive() && id === traceId && before === graphRevision && !isCancelled(error)) {
        traceY.textContent = '—';
        traceSlope.textContent = '—';
        traceNote.textContent = error.message;
      }
    }
  }

  const plot = createPlot(plotElement, {
    onRange: viewport => { if (alive()) updateViewport(viewport, true); },
    onTrace: point => {
      if (!alive()) return;
      showInspector('trace');
      const graph = state.graphs.find(item => item.id === point.id);
      if (graph?.kind === 'cartesian') {
        selectedTrace = graph.id;
        traceSelect.value = graph.id;
        traceInput.value = numberText(point.x);
        refreshTrace();
      } else {
        traceY.textContent = numberText(point.y);
        traceSlope.textContent = '—';
        traceNote.textContent = `Sampled point on ${point.name}: (${numberText(point.x)}, ${numberText(point.y)}).`;
      }
    },
    onError: error => { if (alive()) { plotLoading.hidden = true; graphStatus.textContent = error.message; } },
  });

  function downloadURL(url, filename) {
    const link = el('a');
    link.href = url;
    link.download = filename;
    body.append(link);
    link.click();
    link.remove();
  }

  function downloadSession() {
    const text = JSON.stringify(validateSession(copy(state)), null, 2) + '\n';
    if (encoder.encode(text).byteLength > MAX_SESSION_BYTES) throw new Error('This answer is too large for a session file. Calculate a smaller result before saving.');
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    objectURLs.add(url);
    let filename = filePath.value.split('/').pop() || 'Calculator.calc.json';
    if (!/\.json$/i.test(filename)) filename += '.calc.json';
    downloadURL(url, filename);
    const timer = setTimeout(() => { URL.revokeObjectURL(url); objectURLs.delete(url); timers.delete(timer); }, 1000);
    timers.add(timer);
    report('Session download started.', 'success');
  }

  async function exportGraph() {
    report('Preparing graph image…');
    const before = graphRevision;
    clearTimeout(graphTimer);
    if (!await refreshGraph()) {
      if (alive()) report(before === graphRevision ? graphStatus.textContent : 'The graph changed during export. Try again.', 'warning');
      return;
    }
    const image = await plot.exportPNG();
    if (!alive()) return;
    if (before !== graphRevision) return report('The graph changed during export. Try again.', 'warning');
    downloadURL(image, 'Calculator-graph.png');
    report('Graph image download started.', 'success');
  }

  function applySession(session, { source, legacy } = {}) {
    stop();
    if (legacy) {
      if (state.angleUnit !== session.unit) changeAngle(session.unit);
      state.expression = session.expression;
      state.ans = session.ansUsed;
      state.lastResult = String(session.recordedResult);
    } else state = validateSession(session);
    w.graphingCalculator = state;
    revision++;
    graphRevision++;
    expressionInput.value = state.expression;
    plotButton.disabled = !state.expression.trim();
    notationSelect.value = state.notation;
    precisionSelect.value = String(state.precision);
    resultOutput.textContent = state.lastResult || '0';
    resultBadge.textContent = '';
    calculationCurrent = false;
    resultBox.classList.remove('gc-result-error');
    resultStatus.textContent = 'Recorded display. Calculate to update.';
    if (source) filePath.value = source.replace(/\.txt$/i, '.calc.json');
    updateAngleButtons();
    clearTrace();
    syncAnalysisChoices();
    renderGraphRows();
    renderParameters();
    renderHistory();
    updateBoundsInputs();
    plot.setViewport(state.viewport);
    scheduleSample(0);
  }

  const files = createFiles({
    host,
    element: body,
    isCurrent: alive,
    getRevision: () => revision,
    snapshot: () => validateSession(copy(state)),
    validate: validateSession,
    apply: applySession,
    report,
  });
  const filePath = input('Calculator session file path', w.launchContext?.path ?? '/Calculator.calc.json', 'gc-input');
  filesMenu.panel.append(el('h2', 'gc-menu-title', files.available ? 'My files' : 'Session files'));
  filesMenu.panel.append(el('p', 'gc-menu-note', files.available
    ? 'Save expressions, graphs, sliders and history in My files. A name without an extension gets .calc.json.'
    : 'Download a session to keep your work, then import it to continue.'));
  filesMenu.panel.append(labelled(files.available ? 'File path' : 'Download filename', filePath));
  const fileActions = el('div', 'gc-file-actions');
  if (files.available) {
    const open = button('Open session', 'gc-button gc-soft', () => files.open());
    const folder = button('Choose folder', 'gc-button', async () => {
      const before = filePath.value;
      const next = await files.chooseFolder(before);
      if (!alive() || !next) return;
      if (filePath.value !== before) { report('The file path changed. Choose the folder again.'); return; }
      filePath.value = next;
    });
    const save = button('Save session', 'gc-button gc-primary', async () => {
      const before = filePath.value;
      const saved = await files.save(before);
      if (saved && alive() && filePath.value === before) filePath.value = saved.path;
    });
    fileActions.append(open, folder, save);
    for (const control of [open, folder, save]) files.bind(control);
  }
  const importInput = input('Import calculator session', '', 'gc-hidden-file', 'file');
  importInput.accept = '.json,.txt,application/json,text/plain';
  let importRevision = 0;
  const importButton = button('Import session', 'gc-button', () => { importRevision = revision; importInput.value = ''; importInput.click(); });
  const downloadButton = button(files.available ? 'Download a copy' : 'Download session', 'gc-button gc-soft', downloadSession, 'download');
  fileActions.append(importButton, downloadButton);
  filesMenu.panel.append(fileActions, importInput);
  listen(importInput, 'change', () => attempt(async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    if (file.size > 256 * 1024) throw new Error('This calculator session is too large (maximum 256 KiB).');
    const text = await file.text();
    if (!alive()) return;
    if (revision !== importRevision) throw new Error('The calculator changed while importing. Choose the file again.');
    const loaded = readSessionFile(text, validateSession);
    applySession(loaded.session, { source: '/' + file.name, legacy: loaded.legacy });
    report(loaded.legacy ? 'Imported a recorded calculation. Calculate to update it.' : 'Imported calculator session.', 'success');
    filesMenu.details.open = false;
  }));

  function loadExample(name) {
    const examples = {
      waves: {
        graphs: [{ kind: 'cartesian', expression: 'a * sin(x)' }, { kind: 'cartesian', expression: 'cos(x)' }],
        parameters: [{ name: 'a', value: 1, min: -3, max: 3, step: 0.1 }],
        viewport: { xMin: -10, xMax: 10, yMin: -3.5, yMax: 3.5 },
      },
      parabola: {
        graphs: [{ kind: 'cartesian', expression: 'a*x^2 + b*x + c' }],
        parameters: [{ name: 'a', value: 1, min: -3, max: 3, step: 0.1 }, { name: 'b', value: 0, min: -5, max: 5, step: 0.1 }, { name: 'c', value: -2, min: -5, max: 5, step: 0.1 }],
        viewport: { xMin: -6, xMax: 6, yMin: -4, yMax: 8 },
      },
      parametric: {
        graphs: [{ kind: 'parametric', expression: '3*cos(3*t)', expressionY: '2*sin(2*t)', domain: [0, 2 * Math.PI] }],
        parameters: [], viewport: { xMin: -5, xMax: 5, yMin: -3.5, yMax: 3.5 },
      },
      polar: {
        graphs: [{ kind: 'polar', expression: '3*cos(3*t)', domain: [0, 2 * Math.PI] }],
        parameters: [], viewport: { xMin: -5, xMax: 5, yMin: -3.5, yMax: 3.5 },
      },
    };
    const example = examples[name];
    state.angleUnit = 'rad';
    state.graphs = example.graphs.map((graph, index) => ({ ...makeGraph(index, graph.kind), ...graph, color: COLORS[index % COLORS.length] }));
    state.parameters = copy(example.parameters);
    state.viewport = { ...example.viewport };
    calculationCurrent = false;
    resultStatus.textContent = 'Graph example loaded. Calculate to update this display.';
    authored();
    updateAngleButtons();
    renderGraphRows();
    renderParameters();
    updateBoundsInputs();
    showSide('graphs');
    plot.setViewport(state.viewport);
    examplesMenu.details.open = false;
    report('Example loaded. Edit an expression or move a slider.');
  }

  examplesMenu.panel.append(el('h2', 'gc-menu-title', 'Explore a graph'));
  for (const [key, title, subtitle] of [
    ['waves', 'Waves', 'Sine, cosine and an amplitude slider'],
    ['parabola', 'Move a parabola', 'Explore a, b and c'],
    ['parametric', 'Parametric curves', 'A Lissajous figure'],
    ['polar', 'Polar rose', 'A function of angle'],
  ]) {
    const item = button('', 'gc-example-button', () => loadExample(key));
    const content = el('span');
    content.append(el('strong', '', title), el('small', '', subtitle));
    item.append(icon('graph'), content);
    examplesMenu.panel.append(item);
  }
  examplesMenu.panel.append(el('h2', 'gc-menu-title gc-menu-subheading', 'Try a calculation'));
  for (const expression of ['sqrt(-1)', '12 cm to inch', 'mean([2, 4, 6])', 'det([1, 2; 3, 4])']) {
    examplesMenu.panel.append(button(expression, 'gc-example-expression', () => useExpression(expression, true)));
  }

  listen(expressionInput, 'input', markExpressionChanged);
  listen(expressionInput, 'beforeinput', event => {
    if (event.cancelable && event.inputType === 'insertText' && continuesAnswer(event.data)) {
      event.preventDefault();
      insert(event.data);
    }
  });
  listen(calcForm, 'submit', event => { event.preventDefault(); attempt(calculate); });
  listen(notationSelect, 'change', () => { state.notation = notationSelect.value; authored({ graphs: false }); calculationCurrent = false; resultStatus.textContent = 'Display format changed. Calculate to update.'; });
  listen(precisionSelect, 'change', () => { state.precision = Number(precisionSelect.value); authored({ graphs: false }); calculationCurrent = false; resultStatus.textContent = 'Precision changed. Calculate to update.'; });
  listen(boundsPanel, 'submit', event => {
    event.preventDefault();
    attempt(() => {
      const values = Object.fromEntries(Object.entries(boundsInputs).map(([key, field]) => [key, field.value === '' ? NaN : Number(field.value)]));
      updateViewport(values);
      windowMenu.open = false;
    });
  });
  for (const node of [startInput, stepInput]) listen(node, 'input', refreshTable);
  listen(countSelect, 'change', refreshTable);
  listen(analysisForm, 'submit', event => { event.preventDefault(); attempt(runAnalysis); });
  for (const field of [analysisMode, analysisCurve, analysisOther]) listen(field, 'change', () => {
    clearAnalysis();
    syncAnalysisChoices();
  });
  for (const field of [fromInput, toInput]) listen(field, 'input', () => {
    clearAnalysis();
    syncAnalysisChoices();
  });
  listen(traceControls, 'submit', event => { event.preventDefault(); refreshTrace(); });
  listen(traceInput, 'input', clearTrace);
  listen(traceSelect, 'change', () => { selectedTrace = traceSelect.value; refreshTrace(); });
  listen(body, 'keydown', event => {
    if (event.key === 'Escape') {
      examplesMenu.details.open = false;
      filesMenu.details.open = false;
      windowMenu.open = false;
      if (activeJobs.size) { event.preventDefault(); stop(); }
    }
  });
  listen(examplesMenu.details, 'toggle', () => { if (examplesMenu.details.open) filesMenu.details.open = false; });
  listen(filesMenu.details, 'toggle', () => { if (filesMenu.details.open) examplesMenu.details.open = false; });
  keyboardTabs(sideTabs, [['calculate', calculateTab], ['graphs', graphsTab]], showSide);
  keyboardTabs(inspectorTabs, [...inspectorButtons], showInspector);

  if (host.commands?.register) {
    const unregister = host.commands.register({
      id: 'calculate',
      description: 'Calculate an expression in this calculator window.',
      parameters: { type: 'object', required: ['expression'], properties: { expression: { type: 'string', maxLength: 1024 }, unit: { enum: ['radians', 'degrees'] } } },
    }, async args => {
      if (!args || typeof args !== 'object' || Array.isArray(args) || typeof args.expression !== 'string' || !args.expression.trim() || args.expression.length > 1024
        || Object.keys(args).some(key => key !== 'expression' && key !== 'unit') || (args.unit !== undefined && !['radians', 'degrees'].includes(args.unit))) {
        throw new Error('Provide an expression and an optional radians or degrees unit.');
      }
      if (!alive()) throw new DOMException('Calculator closed.', 'AbortError');
      if (args.unit !== undefined) changeAngle(args.unit === 'degrees' ? 'deg' : 'rad');
      useExpression(args.expression);
      const result = await calculate();
      if (!result) throw new Error('The calculator changed before this calculation completed.');
      return result;
    });
    const unregisterPlot = host.commands.register({
      id: 'plot',
      description: 'Plot y = f(x) in Calculator, preserving existing curves. Requires confirmation.',
      parameters: { type: 'object', required: ['expression'], additionalProperties: false,
        properties: { expression: { type: 'string', maxLength: 1024 } } },
    }, async args => {
      if (!args || typeof args.expression !== 'string' || args.expression.length > 1024 ||
          Object.keys(args).some(key => key !== 'expression')) throw Error('Provide one expression.');
      const expression = args.expression.trim().replace(/^y\s*=(?!=)\s*/i, '').trim();
      if (!expression || /^[a-z]\w*\s*=(?!=)/i.test(expression)) throw Error('Provide a function of x.');
      if (!alive() || !plotElement.clientWidth) throw Error('Show Calculator before plotting.');
      const existing = state.graphs.find(g => g.enabled && g.kind === 'cartesian' && g.expression.trim() === expression);
      if (!existing && state.graphs.length >= 8) throw Error('No space for a new curve.');
      const graph = existing ?? { ...makeGraph(state.graphs.length), expression };
      const before = revision;
      const { curves } = await request('sample', { graphs: [copy(graph)], viewport: { ...state.viewport },
        ...payload(), width: Math.max(300, plotElement.clientWidth) }, { key: 'plot-command', timeout: 7000 });
      if (!alive() || before !== revision || !plotElement.clientWidth) throw Error('Calculator changed.');
      const { yMin, yMax } = state.viewport;
      if (!curves[0]?.y.some(y => Number.isFinite(y) && y >= yMin && y <= yMax)) {
        throw Error('No visible curve in the current viewport.');
      }
      // Never replace a draft, an existing series or the calculation input.
      if (!existing) state.graphs.push(graph);
      displayCurve(graph, false);
      clearTimeout(graphTimer);
      if (!await refreshGraph() || !plotElement.clientWidth ||
          !plotElement.data?.some(trace => trace.uid === graph.id && trace.visible !== 'legendonly')) {
        throw Error('Could not verify the plotted curve.');
      }
      report('Plotted y = ' + expression);
      return { status: 'plotted', expression };
    });
    let registered = true;
    const unregisterOnce = () => { if (registered) { registered = false; unregister(); unregisterPlot(); } };
    cleanups.push(unregisterOnce);
    host.onDispose?.(unregisterOnce);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(graphTimer);
    for (const timer of timers) clearTimeout(timer);
    for (const url of objectURLs) URL.revokeObjectURL(url);
    objectURLs.clear();
    controller.abort();
    graphListeners.abort();
    parameterListeners.abort();
    historyListeners.abort();
    kernel.dispose();
    files.dispose();
    plot.dispose();
    for (const cleanup of cleanups) cleanup();
  }

  if (host.signal) {
    if (host.signal.aborted) dispose();
    else host.signal.addEventListener('abort', dispose, { once: true, signal });
  }
  host.onDispose?.(dispose);
  if (disposed) return { element: body, dispose };
  updateAngleButtons();
  renderGraphRows();
  renderParameters();
  renderHistory();
  syncAnalysisChoices();
  showSide(sideTab);
  showInspector(inspectorTab);
  plot.setViewport(state.viewport);
  scheduleSample(0);
  // Desktop attaches the returned element synchronously before this selection opens.
  const ready = w.launchContext
    ? Promise.resolve().then(() => files.open(w.launchContext))
    : Promise.resolve();
  function focus() {
    if (alive() && body.isConnected && !w.launchContext && sideTab === 'calculate') {
      expressionInput.focus({ preventScroll: true });
    }
  }
  return { element: body, ready, focus, dispose };
}
