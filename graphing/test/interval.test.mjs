import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeInterval } from '../src/math-engine.mjs';

const curve = (expression, id = 'f') => ({ id, kind: 'cartesian', expression });
const analyze = (operation, expression, from, to, options = {}) => analyzeInterval({
  operation, graph: curve(expression), from, to, angleUnit: 'rad', parameters: [], ans: 0, ...options,
});
const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);

test('one bracketed zero, an exact endpoint, and a sign change on a small-amplitude curve', () => {
  const result = analyze('zero', 'x^2-2', '0', '2');
  near(result.x, Math.SQRT2, 3e-15);
  near(result.residual, 0, 1e-15);
  assert.equal(analyze('zero', 'x*x', '0', '3').x, 0);
  near(analyze('zero', '1e-90*(x^2-2)', '2', '0').x, Math.SQRT2, 3e-15);
});

test('a pole, finite jumps and a non-bracketing interval cannot manufacture a solution', () => {
  for (const expression of ['1/(x-0.12345)', 'sign(x-0.12345)+0.1', 'x<0.12345 ? -1e-40 : 1e-30']) {
    assert.throws(() => analyze('zero', expression, '-1', '1'), /zero could not|finite real/);
  }
  assert.throws(() => analyze('zero', 'x^2+1', '-1', '1'), /opposite signs/);
});

test('intersections use the height of the first curve and accept parameters in bounds', () => {
  const result = analyze('intersection', 'x^2', 'a/2', 'a+1', {
    other: curve('2*x', 'g'), parameters: [{ name: 'a', value: 3 }],
  });
  near(result.x, 2, 1e-14);
  near(result.y, 4, 1e-13);
  near(result.residual, 0, 1e-13);
  assert.throws(() => analyze('intersection', 'x', '0', '1', { other: curve('x') }), /different/);
});

test('oriented integrals accept formula bounds, typed Ans, angle modes and zero width', () => {
  near(analyze('integral', 'sin(x)', '0', 'pi').value, 2, 1e-12);
  near(analyze('integral', 'sin(x)', '0', '180', { angleUnit: 'deg' }).value, 360 / Math.PI, 1e-10);
  near(analyze('integral', 'x^2', 'Ans*2', '0', { ans: { mathjs: 'Fraction', n: '1', d: '1', s: 1 } }).value, -8 / 3, 1e-12);
  assert.deepEqual(analyze('integral', '1+x', '3', '3'), { value: 0, error: 0 });
});

test('quadrature resolves an off-grid cusp and an oscillation; tiny values retain their scale', () => {
  const a = 0.12345;
  near(analyze('integral', 'abs(x-0.12345)', '-1', '1').value, 1 + a*a, 1e-9);
  near(analyze('integral', 'sin(32*pi*x)^2', '0', '1').value, 0.5, 1e-10);
  near(analyze('integral', '1e-80 * x^2', '0', '1').value, 1e-80 / 3, 1e-93);
});

test('domain failures, improper endpoints, nonreal bounds and unresolved integrals are reported', () => {
  for (const expression of ['1/x', 'sqrt(x)', '1/(x-1)']) {
    assert.throws(() => analyze('integral', expression, '-1', '1'), /finite real/);
  }
  assert.throws(() => analyze('integral', '1/(x-0.12345)', '-1', '1'), /converge|finite real/);
  assert.throws(() => analyze('integral', 'x', 'i', '3'), /bounds/);
  assert.throws(() => analyze('integral', 'x', 'b=4', '3'), /Assign/);
  assert.throws(() => analyze('integral', 'x', '0', '1', { graph: { kind: 'polar', expression: '1' } }), /Cartesian/);
});

test('underflow and an interval with no representable interior are reported explicitly', () => {
  assert.throws(() => analyze('integral', '1', '0', '5e-324'), /too narrow/);
  assert.throws(() => analyze('integral', 'x', '0', '1e-300'), /too small/);
});
