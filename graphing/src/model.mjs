import { isParameterName } from './symbols.mjs';

export const COLORS = Object.freeze([
  '#127563', '#b3562e', '#385bc0', '#84449b',
  '#8b6b13', '#ab4673', '#297593', '#68783e',
]);

export const DEFAULT_VIEW = Object.freeze({ xMin: -10, xMax: 10, yMin: -6, yMax: 6 });

const FORMAT = 'webos-graphing-calculator';
const MAX_EXPRESSION = 1024;
const MAX_DISPLAY = 8192;
// Matrix cell limits and serialized container overhead are different budgets.
const MAX_VALUE_NODES = 12_000;
const MAX_MATRIX_CELLS = 10_000;
export const MAX_MATRIX_DIMENSION = 100;
export const MAX_MATRIX_RANK = 2;
const MAX_SESSION_VALUE_NODES = 120_000;
const MAX_VALUE_DEPTH = 16;
let graphSequence = 0;

function fail(field, message) {
  throw new Error(`Invalid calculator session: ${field} ${message}.`);
}

function plain(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(field, 'must be a plain object');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) fail(field, 'must be a plain object');
  return value;
}

function own(object, key, field) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail(field, 'is missing or is not a data field');
  return descriptor.value;
}

function string(value, field, max, min = 0) {
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    fail(field, `must be text with ${min} to ${max} characters`);
  }
  return value;
}

function number(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(field, 'must be a finite number');
  return Object.is(value, -0) ? 0 : value;
}

function boolean(value, field) {
  if (typeof value !== 'boolean') fail(field, 'must be true or false');
  return value;
}

function choice(value, choices, field) {
  if (!choices.includes(value)) fail(field, 'has an unsupported value');
  return value;
}

function array(value, field, max) {
  if (!Array.isArray(value) || value.length > max) fail(field, `must be an array with at most ${max} entries`);
  return value;
}

function visit(budget, depth, field) {
  if (depth > MAX_VALUE_DEPTH) fail(field, 'is nested too deeply');
  if (++budget.nodes > MAX_VALUE_NODES) fail(field, 'contains too many values');
}

function valueNode(value, field, budget, depth) {
  visit(budget, depth, field);
  if (typeof value === 'number') return number(value, field);
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    array(value, field, MAX_MATRIX_DIMENSION);
    if (value.some(child => Array.isArray(child) && child.some(Array.isArray))) fail(field, 'supports at most two array dimensions');
    const result = [];
    for (let index = 0; index < value.length; index++) {
      result.push(valueNode(own(value, index, field), `${field}[${index}]`, budget, depth + 1));
    }
    return result;
  }
  plain(value, field);
  const type = own(value, 'mathjs', field + '.mathjs');
  if (type === 'Complex') {
    return {
      mathjs: 'Complex',
      re: number(own(value, 're', field + '.re'), field + '.re'),
      im: number(own(value, 'im', field + '.im'), field + '.im'),
    };
  }
  if (type === 'BigNumber') {
    const text = string(own(value, 'value', field + '.value'), field + '.value', 256, 1);
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
      fail(field + '.value', 'must contain a finite decimal number');
    }
    const exponent = /e([+-]?\d+)$/i.exec(text);
    if (exponent && Math.abs(Number(exponent[1])) > 1000) fail(field + '.value', 'has an exponent outside the supported range');
    return { mathjs: 'BigNumber', value: text };
  }
  if (type === 'Fraction') {
    const n = string(own(value, 'n', field + '.n'), field + '.n', 128, 1);
    const d = string(own(value, 'd', field + '.d'), field + '.d', 128, 1);
    if (!/^[+-]?\d+$/.test(n)) fail(field + '.n', 'must contain an integer');
    if (!/^\d+$/.test(d) || /^0+$/.test(d)) fail(field + '.d', 'must contain a positive integer');
    return { mathjs: 'Fraction', n, d };
  }
  if (type === 'Unit') {
    const amount = own(value, 'value', field + '.value');
    const unit = own(value, 'unit', field + '.unit');
    let magnitude = amount;
    if (amount !== null) {
      if (typeof amount !== 'number' && !['Complex','BigNumber','Fraction'].includes(amount?.mathjs)) {
        fail(field + '.value', 'must be a scalar magnitude');
      }
      magnitude = valueNode(amount, field + '.value', budget, depth + 1);
    }
    return {
      mathjs: 'Unit',
      value: magnitude,
      // mathjs represents a dimensionless Unit with a null unit name.
      unit: unit === null ? null : string(unit, field + '.unit', 128),
      fixPrefix: boolean(own(value, 'fixPrefix', field + '.fixPrefix'), field + '.fixPrefix'),
      skipSimp: boolean(own(value, 'skipSimp', field + '.skipSimp'), field + '.skipSimp'),
    };
  }
  if (type === 'DenseMatrix') {
    const rawSize = array(own(value, 'size', field + '.size'), field + '.size', MAX_MATRIX_RANK);
    if (rawSize.length === 0) fail(field + '.size', 'must have at least one dimension');
    let cells = 1;
    const size = [];
    for (let axis = 0; axis < rawSize.length; axis++) {
      const dimension = number(own(rawSize, axis, field + '.size'), field + '.size');
      if (!Number.isInteger(dimension) || dimension < 0 || dimension > MAX_MATRIX_DIMENSION) {
        fail(field + '.size', 'has an invalid dimension');
      }
      cells *= dimension;
      if (cells > MAX_MATRIX_CELLS) fail(field + '.size', 'contains too many matrix elements');
      size.push(dimension);
    }
    function matrixData(data, axis, nesting, label) {
      if (axis === size.length) {
        if (Array.isArray(data)) fail(label, 'does not match the declared matrix dimensions');
        return valueNode(data, label, budget, nesting);
      }
      visit(budget, nesting, label);
      array(data, label, MAX_VALUE_NODES);
      if (data.length !== size[axis]) fail(label, 'does not match the declared matrix dimensions');
      const result = [];
      for (let index = 0; index < data.length; index++) {
        result.push(matrixData(own(data, index, label), axis + 1, nesting + 1, `${label}[${index}]`));
      }
      return result;
    }
    return {
      mathjs: 'DenseMatrix',
      data: matrixData(own(value, 'data', field + '.data'), 0, depth + 1, field + '.data'),
      size,
    };
  }
  fail(field, 'has an unsupported saved value type');
}

/** Only validated, bounded mathjs value descriptions may reach its JSON reviver. */
export function validateValue(value) {
  return valueNode(value, 'value', { nodes: 0 }, 0);
}

function validateViewport(raw) {
  const viewport = plain(raw, 'viewport');
  const result = {};
  for (const key of ['xMin', 'xMax', 'yMin', 'yMax']) {
    result[key] = number(own(viewport, key, 'viewport.' + key), 'viewport.' + key);
    if (Math.abs(result[key]) > 1e12) fail('viewport.' + key, 'must be within ±1e12');
  }
  for (const [low, high] of [['xMin', 'xMax'], ['yMin', 'yMax']]) {
    const span = result[high] - result[low];
    if (span < 1e-10 || span > 2e12) fail('viewport', 'must have axis spans between 1e-10 and 2e12');
  }
  return result;
}

function validateGraph(raw, index) {
  const field = `graphs[${index}]`;
  const graph = plain(raw, field);
  const id = string(own(graph, 'id', field + '.id'), field + '.id', 80, 1);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) fail(field + '.id', 'contains unsupported characters');
  const kind = choice(own(graph, 'kind', field + '.kind'), ['cartesian', 'parametric', 'polar'], field + '.kind');
  const color = string(own(graph, 'color', field + '.color'), field + '.color', 7, 7);
  if (!/^#[0-9a-f]{6}$/i.test(color)) fail(field + '.color', 'must be a six-digit hex color');
  const rawDomain = array(own(graph, 'domain', field + '.domain'), field + '.domain', 2);
  if (rawDomain.length !== 2) fail(field + '.domain', 'must contain a minimum and maximum');
  const domain = [0, 1].map((position) => number(own(rawDomain, position, field + '.domain'), field + '.domain'));
  if (domain.some((bound) => Math.abs(bound) > 1e12) || domain[0] >= domain[1]) {
    fail(field + '.domain', 'must have increasing bounds within ±1e12');
  }
  return {
    id,
    kind,
    expression: string(own(graph, 'expression', field + '.expression'), field + '.expression', MAX_EXPRESSION),
    expressionY: string(own(graph, 'expressionY', field + '.expressionY'), field + '.expressionY', MAX_EXPRESSION),
    color,
    enabled: boolean(own(graph, 'enabled', field + '.enabled'), field + '.enabled'),
    domain,
  };
}

function validateParameter(raw, index) {
  const field = `parameters[${index}]`;
  const parameter = plain(raw, field);
  const name = string(own(parameter, 'name', field + '.name'), field + '.name', 16, 1);
  if (!isParameterName(name)) fail(field + '.name', 'is not an available parameter name');
  const result = { name };
  for (const key of ['value', 'min', 'max', 'step']) {
    result[key] = number(own(parameter, key, field + '.' + key), field + '.' + key);
  }
  if (result.min >= result.max || !Number.isFinite(result.max - result.min)) fail(field, 'must have finite, increasing slider bounds');
  if (result.step <= 0) fail(field + '.step', 'must be positive');
  return result;
}

/** Validate and clone every recognized field; unknown fields are discarded. */
export function validateSession(parsed) {
  const session = plain(parsed, 'session');
  if (own(session, 'format', 'format') !== FORMAT || own(session, 'version', 'version') !== 1) {
    fail('format', 'is not a supported calculator session version');
  }
  const precision = number(own(session, 'precision', 'precision'), 'precision');
  if (!Number.isInteger(precision) || precision < 6 || precision > 16) fail('precision', 'must be an integer from 6 to 16');
  const budget = { nodes: 0 };
  function savedValue(raw, field) {
    const local = { nodes: 0 };
    const clean = valueNode(raw, field, local, 0);
    budget.nodes += local.nodes;
    if (budget.nodes > MAX_SESSION_VALUE_NODES) fail(field, 'contains too many values across the session');
    return clean;
  }
  const ans = savedValue(own(session, 'ans', 'ans'), 'ans');
  const rawParameters = array(own(session, 'parameters', 'parameters'), 'parameters', 12);
  const parameters = [];
  const names = new Set();
  for (let index = 0; index < rawParameters.length; index++) {
    const parameter = validateParameter(own(rawParameters, index, 'parameters'), index);
    if (names.has(parameter.name)) fail('parameters', 'contains a repeated name');
    names.add(parameter.name);
    parameters.push(parameter);
  }
  const rawGraphs = array(own(session, 'graphs', 'graphs'), 'graphs', 8);
  const graphs = [];
  const identifiers = new Set();
  for (let index = 0; index < rawGraphs.length; index++) {
    const graph = validateGraph(own(rawGraphs, index, 'graphs'), index);
    if (identifiers.has(graph.id)) fail('graphs', 'contains a repeated identifier');
    identifiers.add(graph.id);
    graphs.push(graph);
  }
  const rawHistory = array(own(session, 'history', 'history'), 'history', 50);
  const history = [];
  for (let index = 0; index < rawHistory.length; index++) {
    const field = `history[${index}]`;
    const record = plain(own(rawHistory, index, 'history'), field);
    history.push({
      expression: string(own(record, 'expression', field + '.expression'), field + '.expression', MAX_EXPRESSION),
      display: string(own(record, 'display', field + '.display'), field + '.display', MAX_DISPLAY),
      type: string(own(record, 'type', field + '.type'), field + '.type', 64, 1),
      angleUnit: choice(own(record, 'angleUnit', field + '.angleUnit'), ['rad', 'deg'], field + '.angleUnit'),
      ansUsed: savedValue(own(record, 'ansUsed', field + '.ansUsed'), field + '.ansUsed'),
    });
  }
  return {
    format: FORMAT,
    version: 1,
    expression: string(own(session, 'expression', 'expression'), 'expression', MAX_EXPRESSION),
    angleUnit: choice(own(session, 'angleUnit', 'angleUnit'), ['rad', 'deg'], 'angleUnit'),
    notation: choice(own(session, 'notation', 'notation'), ['auto', 'engineering', 'scientific'], 'notation'),
    precision,
    ans,
    parameters,
    graphs,
    viewport: validateViewport(own(session, 'viewport', 'viewport')),
    history,
    lastResult: string(own(session, 'lastResult', 'lastResult'), 'lastResult', MAX_DISPLAY),
  };
}

export function makeGraph(index, kind = 'cartesian') {
  choice(kind, ['cartesian', 'parametric', 'polar'], 'graph kind');
  const order = Number.isInteger(index) && index >= 0 ? index : 0;
  const id = globalThis.crypto?.randomUUID?.()
    ?? `graph-${Date.now().toString(36)}-${(++graphSequence).toString(36)}`;
  return {
    id,
    kind,
    expression: kind === 'parametric' ? 'cos(t)'
      : kind === 'polar' ? '2*cos(3*t)'
        : order === 0 ? 'a*sin(x)' : order === 1 ? '0.1*x^2 - 1' : '',
    expressionY: kind === 'parametric' ? 'sin(t)' : '',
    color: COLORS[order % COLORS.length],
    enabled: true,
    domain: [0, 2 * Math.PI],
  };
}

function initialState() {
  return {
    format: FORMAT,
    version: 1,
    expression: '',
    angleUnit: 'rad',
    notation: 'auto',
    precision: 14,
    ans: 0,
    parameters: [{ name: 'a', value: 1, min: -5, max: 5, step: 0.1 }],
    graphs: [makeGraph(0), makeGraph(1)],
    viewport: { ...DEFAULT_VIEW },
    history: [],
    lastResult: '0',
  };
}

/** Recover window state without keeping aliases into a previous mount. */
export function createState(windowState = {}) {
  const get = (key) => {
    if (!windowState || typeof windowState !== 'object') return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(windowState, key);
    return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
  };
  const previous = get('graphingCalculator');
  if (previous !== undefined) {
    try { return validateSession(previous); } catch { /* Recover from older or invalid window state. */ }
  }
  const state = initialState();
  const expression = get('expression');
  const answer = get('answer');
  const result = get('result');
  if (typeof expression === 'string' && expression.length <= MAX_EXPRESSION) state.expression = expression;
  if (get('degrees') === true) state.angleUnit = 'deg';
  if (typeof answer === 'number' && Number.isFinite(answer)) state.ans = Object.is(answer, -0) ? 0 : answer;
  if (typeof result === 'string' && result.length <= MAX_DISPLAY) state.lastResult = result;
  else if (state.ans !== 0) state.lastResult = String(state.ans);
  return state;
}
