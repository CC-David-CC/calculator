import test from 'node:test';
import assert from 'node:assert/strict';
import { COLORS, DEFAULT_VIEW, createState, makeGraph, validateSession, validateValue } from '../src/model.mjs';

test('initial state is a valid independent session with useful graphs', () => {
  const first = createState({});
  const second = createState({});
  assert.deepEqual(validateSession(first), first);
  assert.equal(first.graphs[0].expression, 'a*sin(x)');
  assert.equal(first.graphs[1].expression, '0.1*x^2 - 1');
  assert.notEqual(first.graphs[0].id, second.graphs[0].id);
  first.parameters[0].value = 4;
  first.viewport.xMin = -100;
  assert.equal(second.parameters[0].value, 1);
  assert.deepEqual(second.viewport, DEFAULT_VIEW);
  assert.equal(makeGraph(2).expression, '');
  assert.equal(makeGraph(2, 'parametric').expressionY, 'sin(t)');
  assert.equal(makeGraph(2, 'polar').expression, '2*cos(3*t)');
  assert.equal(makeGraph(8).color, COLORS[0]);
});

test('window restoration clones the session and migrates legacy scalar state', () => {
  const original = createState({});
  const restored = createState({ graphingCalculator: original });
  assert.deepEqual(restored, original);
  restored.graphs[0].domain[0] = -10;
  assert.equal(original.graphs[0].domain[0], 0);
  const migrated = createState({ expression: 'Ans * 3', degrees: true, answer: 2, result: '6' });
  assert.equal(migrated.expression, 'Ans * 3');
  assert.equal(migrated.angleUnit, 'deg');
  assert.equal(migrated.ans, 2);
  assert.equal(migrated.lastResult, '6');
  assert.doesNotThrow(() => createState({ graphingCalculator: { format: 'broken' }, answer: Infinity }));
});

test('validation discards unknown fields without reading accessors or preserving prototypes', () => {
  const session = createState({});
  session.extra = { dangerous: true };
  session.graphs[0].untrusted = 'ignored';
  Object.defineProperty(session, 'ignoredGetter', { enumerable: true, get() { throw new Error('must not run'); } });
  const result = validateSession(session);
  assert.equal(Object.hasOwn(result, 'extra'), false);
  assert.equal(Object.hasOwn(result, 'ignoredGetter'), false);
  assert.equal(Object.hasOwn(result.graphs[0], 'untrusted'), false);
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  const inherited = Object.create(session);
  assert.throws(() => validateSession(inherited), /plain object/);
  const missing = createState({});
  delete missing.viewport;
  assert.throws(() => validateSession(missing), /viewport is missing/);
  const getter = createState({});
  Object.defineProperty(getter, 'ans', { get() { throw new Error('must not run'); } });
  assert.throws(() => validateSession(getter), /ans is missing or is not a data field/);
});

test('saved values support bounded mathjs JSON representations', () => {
  const values = [
    0, true, [1, 2, false],
    { mathjs: 'Complex', re: 2, im: -3 },
    { mathjs: 'BigNumber', value: '-1.234e+999' },
    { mathjs: 'Fraction', n: '-2', d: '3' },
    { mathjs: 'Unit', value: 5, unit: 'cm', fixPrefix: false, skipSimp: true },
    { mathjs: 'Unit', value: 2, unit: null, fixPrefix: false, skipSimp: true },
    { mathjs: 'DenseMatrix', data: [[1, 2], [3, 4]], size: [2, 2] },
    { mathjs: 'DenseMatrix', data: [], size: [0] },
  ];
  for (const value of values) assert.deepEqual(validateValue(value), value);
  const matrix = { mathjs: 'DenseMatrix', data: [[1, 2]], size: [1, 2], datatype: 'number' };
  assert.equal(Object.hasOwn(validateValue(matrix), 'datatype'), false);
});

test('invalid typed values never reach the mathjs reviver', () => {
  for (const value of [
    NaN, Infinity, null, 'not a supported value', {},
    { mathjs: 'FunctionNode', fn: 'evaluate' },
    { mathjs: 'Complex', re: 1, im: Infinity },
    { mathjs: 'BigNumber', value: 'Infinity' },
    { mathjs: 'BigNumber', value: '1e1001' },
    { mathjs: 'Fraction', n: '2', d: '0' },
    { mathjs: 'Fraction', n: '2', d: '-3' },
    { mathjs: 'Unit', value: 5, unit: 'm', fixPrefix: 1, skipSimp: true },
    { mathjs: 'DenseMatrix', data: [[1, 2]], size: [2, 2] },
    { mathjs: 'DenseMatrix', data: [[1, 2]], size: [1] },
    { mathjs: 'DenseMatrix', data: [], size: [10001] },
    new Array(2),
  ]) assert.throws(() => validateValue(value), /Invalid calculator session/);
  let nested = 1;
  for (let index = 0; index < 18; index++) nested = [nested];
  assert.throws(() => validateValue(nested), /at most two array dimensions/);
  const cycle = [];
  cycle.push(cycle);
  assert.throws(() => validateValue(cycle), /at most two array dimensions/);
});

test('session bounds reject unsupported versions, duplicates, and extreme views', () => {
  const cases = [
    (state) => { state.version = 2; },
    (state) => { state.expression = '1'.repeat(1025); },
    (state) => { state.graphs = Array.from({ length: 9 }, (_, index) => makeGraph(index)); },
    (state) => { state.graphs[1].id = state.graphs[0].id; },
    (state) => { state.graphs[0].domain = [1, 1]; },
    (state) => { state.graphs[0].color = 'red'; },
    (state) => { state.parameters[0].name = 'constructor'; },
    (state) => { state.parameters[0].name = 'Ans'; },
    (state) => { state.parameters.push({ ...state.parameters[0] }); },
    (state) => { state.parameters[0].step = 0; },
    (state) => { state.viewport.xMin = -1e13; },
    (state) => { state.viewport.xMax = state.viewport.xMin; },
    (state) => { state.viewport.yMin = 0; state.viewport.yMax = 1e-12; },
    (state) => { state.precision = 17; },
  ];
  for (const change of cases) {
    const state = createState({});
    change(state);
    assert.throws(() => validateSession(state), /Invalid calculator session/);
  }
});

test('typed-value size bound applies to the entire saved session', () => {
  const state = createState({});
  const matrix={mathjs:'DenseMatrix',size:[100,100],data:Array.from({length:100},()=>Array(100).fill(1))};
  state.ans = matrix;
  state.history = Array.from({length:12},()=>({ expression: 'Ans', display: '[…]', type: 'DenseMatrix', angleUnit: 'rad', ansUsed: matrix }));
  assert.throws(() => validateSession(state), /too many values/);
});

test('parameter assignment may retain a value outside its previous slider bounds', () => {
  const state = createState({});
  state.parameters[0].value = 10;
  assert.equal(validateSession(state).parameters[0].value, 10);
});
