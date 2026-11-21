export const FUNCTION_NAMES = Object.freeze([
  'sin','cos','tan','asin','acos','atan','atan2','sinh','cosh','tanh',
  'asinh','acosh','atanh','sec','csc','cot','sqrt','cbrt','nthRoot','abs',
  'sign','exp','ln','log','log10','log2','pow','floor','ceil','round','fix',
  'min','max','sum','mean','median','std','variance','prod','hypot','gcd','lcm',
  'combinations','permutations','factorial','gamma','erf','re','im','conj','arg',
  'complex','fraction','bignumber','number','unit','det','inv','transpose','trace',
  'norm','dot','cross','lusolve','identity','zeros','ones','diag','mod'
]);
export const CONSTANT_NAMES = Object.freeze(['pi','e','tau','phi','i','true','false']);
const reserved = new Set([...FUNCTION_NAMES,...CONSTANT_NAMES,'x','y','t','Ans','ans','constructor','prototype','__proto__']);
export function isParameterName(name) {
  return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(name) && !reserved.has(name);
}
