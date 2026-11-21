// These routines consume the same real-valued function as the graph and trace.
// A function must throw when a sample falls outside its real, finite domain.
export function findZero(valueAt, start, end) {
  let lo = Math.min(start, end);
  let hi = Math.max(start, end);
  let left = valueAt(lo);
  let right = valueAt(hi);
  if (left === 0) return lo;
  if (right === 0) return hi;
  if (Math.sign(left) === Math.sign(right)) {
    throw Error('Use an interval with opposite signs at its ends, or place an end on the zero.');
  }

  // Stop at adjacent floating-point coordinates. This also works near zero,
  // where a fixed absolute tolerance can swallow a whole bracket.
  while (true) {
    const mid = lo + (hi - lo) / 2;
    if (mid === lo || mid === hi) break;
    const middle = valueAt(mid);
    if (middle === 0) return mid;
    if (Math.sign(middle) === Math.sign(left)) {
      lo = mid;
      left = middle;
    } else {
      hi = mid;
      right = middle;
    }
  }

  // At a regular crossing, the change across one last-place step is small
  // compared with nearby changes on either side. A pole or jump can keep
  // opposite signs while failing this test. Stay inside the user's interval.
  const radius = (hi - lo) * 128;
  const outerLeft = valueAt(Math.max(Math.min(start, end), lo - radius));
  const outerRight = valueAt(Math.min(Math.max(start, end), hi + radius));
  const scale = Math.max(Math.abs(left), Math.abs(right), Math.abs(outerLeft), Math.abs(outerRight));
  const across = Math.abs(left / scale - right / scale);
  const nearby = Math.max(Math.abs(left / scale - outerLeft / scale), Math.abs(right / scale - outerRight / scale));
  if (nearby < 4 * across) {
    throw Error('A sign change was found, but a zero could not be resolved. Check for a jump or a pole.');
  }
  return Math.abs(left) <= Math.abs(right) ? lo : hi;
}

// Positive abscissae and weights for the symmetric 15-point Kronrod rule
// and its embedded 7-point Gauss rule. The last entry is the midpoint.
const kronrod = [
  [0.9914553711208126, 0.02293532201052922, 0],
  [0.9491079123427585, 0.06309209262997855, 0.1294849661688697],
  [0.8648644233597691, 0.1047900103222502, 0],
  [0.7415311855993945, 0.1406532597155259, 0.2797053914892767],
  [0.5860872354676911, 0.1690047266392679, 0],
  [0.4058451513773972, 0.1903505780647854, 0.3818300505051189],
  [0.2077849550078985, 0.2044329400752989, 0],
  [0, 0.2094821410847278, 0.4179591836734694],
];

function quadrature(valueAt, a, b) {
  const half = (b - a) / 2;
  const mid = a + half;
  if (mid === a || mid === b) throw Error('This interval is too narrow to resolve at these coordinates.');
  let fine = 0, coarse = 0, mass = 0;
  let maxSample = 0;
  for (const [node, weight, gauss] of kronrod) {
    const offset = half * node;
    const left = valueAt(mid - offset);
    maxSample = Math.max(maxSample, Math.abs(left));
    fine += (half * weight) * left;
    coarse += (half * gauss) * left;
    mass += (half * weight) * Math.abs(left);
    if (node !== 0) {
      const right = valueAt(mid + offset);
      maxSample = Math.max(maxSample, Math.abs(right));
      fine += (half * weight) * right;
      coarse += (half * gauss) * right;
      mass += (half * weight) * Math.abs(right);
    }
  }
  const error = Math.max(Math.abs(fine - coarse), 32 * Number.EPSILON * mass);
  if (![fine, mass, error].every(Number.isFinite)) throw Error('The integral exceeds the numerical range.');
  if (mass === 0 && maxSample > 0) throw Error('The integral is too small to resolve in floating point.');
  return { a, b, value: fine, mass, error };
}

export function definiteIntegral(valueAt, start, end) {
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  valueAt(a);
  if (a === b) return { value: 0, error: 0 };
  const panels = [];
  for (let i = 0; i < 4; i++) {
    const left = i === 0 ? a : panels[i - 1].b;
    const right = i === 3 ? b : a + (b - a) * ((i + 1) / 4);
    valueAt(right);
    panels.push(quadrature(valueAt, left, right));
  }
  while (true) {
    let worst = 0, value = 0, mass = 0, error = 0;
    for (let i = 0; i < panels.length; i++) {
      const current = panels[i];
      value += current.value;
      mass += current.mass;
      error += current.error;
      if (current.error > panels[worst].error) worst = i;
    }
    if (![value, mass, error].every(Number.isFinite)) throw Error('The integral exceeds the numerical range.');
    if (error <= mass * 1e-10) return { value: start <= end ? value : -value, error };
    const piece = panels[worst];
    const mid = piece.a + (piece.b - piece.a) / 2;
    if (panels.length >= 256 || mid === piece.a || mid === piece.b) {
      throw Error('The integral did not converge. Check the domain or shorten the interval.');
    }
    panels[worst] = quadrature(valueAt, piece.a, mid);
    panels.push(quadrature(valueAt, mid, piece.b));
  }
}
