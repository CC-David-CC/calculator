import { create, all, createDotPow } from 'mathjs';
import { validateValue, MAX_MATRIX_DIMENSION, MAX_MATRIX_RANK } from './model.mjs';
import { FUNCTION_NAMES, CONSTANT_NAMES, isParameterName } from './symbols.mjs';
import { findZero, definiteIntegral } from './interval.mjs';

// One evaluator serves calculations, curves, tables and point analysis.
// Runtime objects stay in this worker; the app persists only typed value JSON.
const math = create(all, { number: 'number', matrix: 'Matrix', precision: 64 });
let degrees = false;
const MAX_CELLS = 10000;
const functions = new Set(FUNCTION_NAMES);
const operators = new Set([
  'add','subtract','multiply','divide','dotMultiply','dotDivide','pow','dotPow',
  'unaryMinus','unaryPlus','mod','factorial','to','equal','unequal','smaller',
  'smallerEq','larger','largerEq','and','or','not','transpose','ctranspose'
]);
const constants = new Set(CONSTANT_NAMES);
const original = Object.fromEntries([...new Set([...functions, ...operators])]
  .filter(name => typeof math[name] === 'function').map(name => [name, math[name]]));

function finiteValue(value, depth = 0) {
  if (depth > 18) throw Error('This value is nested too deeply.');
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error('The expression has an undefined or infinite value.');
  } else if (typeof value === 'boolean') {
    return value;
  } else if (math.isComplex(value)) {
    if (!Number.isFinite(value.re) || !Number.isFinite(value.im)) throw Error('The complex result is not finite.');
  } else if (math.isBigNumber(value)) {
    if (!value.isFinite() || Math.abs(value.e || 0) > 1000) throw Error('The number exceeds this calculator’s range.');
  } else if (math.isFraction(value)) {
    if (String(value.n).length > 128 || String(value.d).length > 128) throw Error('The fraction is too large.');
  } else if (math.isUnit(value)) {
    if (value.value !== null) finiteValue(value.value, depth + 1);
  } else if (math.isMatrix(value)) {
    if (value.size().length > MAX_MATRIX_RANK || value.size().some(n=>n>MAX_MATRIX_DIMENSION) || value.size().reduce((a,b) => a*b, 1) > MAX_CELLS) throw Error('Use matrices with at most 100 rows and 100 columns.');
    finiteValue(value.toArray(), depth + 1);
  } else if (Array.isArray(value)) {
    if (value.length > MAX_MATRIX_DIMENSION || value.some(child=>Array.isArray(child)&&child.some(Array.isArray))) throw Error('Use arrays with at most 100 rows and 100 columns.');
    for (const child of value) finiteValue(child, depth + 1);
  } else {
    throw Error('Enter an expression that produces a number, unit, or matrix.');
  }
  return value;
}

const overrides = {};
for (const name of new Set([...functions, ...operators])) {
  if (original[name]) overrides[name] = (...args) => finiteValue(original[name](...args));
}
function scaleAngle(value,inverse) {
  if (math.isFraction(value)) value=Number(value);
  const factor=math.isBigNumber(value)
    ? inverse ? math.bignumber(180).div(original.acos(math.bignumber(-1))) : original.acos(math.bignumber(-1)).div(180)
    : inverse ? 180/Math.PI : Math.PI/180;
  return original.multiply(value,factor);
}
const asRadians = value => degrees && !math.isUnit(value) ? scaleAngle(value,false) : value;
const fromRadians = value => degrees ? scaleAngle(value,true) : value;
for (const name of ['sin','cos','sec','csc','cot']) {
  overrides[name] = value => finiteValue(original[name](asRadians(value)));
}
overrides.tan = value => {
  const angle = math.isUnit(value) ? value.toNumber('rad') :
    typeof value === 'number' ? value : math.isComplex(value) && value.im === 0 ? value.re : null;
  if (angle !== null) {
    const pole = degrees && !math.isUnit(value) ? Math.abs(angle % 180) === 90 : Number.isSafeInteger(angle / Math.PI - 0.5);
    if (pole) throw Error('Tangent is undefined at this angle.');
  }
  return finiteValue(original.tan(asRadians(value)));
};
for (const name of ['asin','acos','atan']) overrides[name] = value => finiteValue(fromRadians(original[name](value)));
overrides.atan2 = (y,x) => finiteValue(fromRadians(original.atan2(y,x)));
overrides.arg = value => finiteValue(fromRadians(original.arg(value)));
overrides.ln = value => finiteValue(original.log(value));
overrides.log = (value,base) => finiteValue(base === undefined ? original.log10(value) : original.log(value,base));
// The uploaded calculator defines binary % as remainder, including its sign.
overrides.mod = (a,b) => {
  if (typeof a !== 'number' || typeof b !== 'number') throw Error('Remainder uses real numbers.');
  return finiteValue(a % b);
};
for (const name of ['identity','zeros','ones']) {
  overrides[name] = (...args) => {
    const dimensions = args.length === 1 && (Array.isArray(args[0]) || math.isMatrix(args[0])) ?
      math.isMatrix(args[0]) ? args[0].toArray() : args[0] : args;
    if (!dimensions.length || dimensions.length > MAX_MATRIX_RANK || dimensions.some(n => !Number.isSafeInteger(n) || n < 1 || n > MAX_MATRIX_DIMENSION) ||
      dimensions.reduce((a,b) => a*b, 1) > MAX_CELLS) throw Error('Use dimensions from 1 to 100, with at most 10,000 entries.');
    return finiteValue(original[name](...args));
  };
}
overrides.diag = (value,...rest) => {
  const size = math.isMatrix(value) ? value.size() : Array.isArray(value) ? [value.length] : [];
  if (size.length === 1 && size[0] > 100) throw Error('Diagonal matrices are limited to 100 rows.');
  if (rest.some(n => typeof n !== 'number' || !Number.isInteger(n) || Math.abs(n) > 100)) throw Error('Use a diagonal offset between −100 and 100.');
  if (size.length===1 && size[0]+Math.abs(rest[0]||0)>100) throw Error('Diagonal matrices are limited to 100 rows.');
  return finiteValue(original.diag(value,...rest));
};
function scalarPower(a,b,operation) {
  const exponent=typeof b==='number'?b:math.isBigNumber(b)||math.isFraction(b)?Number(b):null;
  if(exponent!==null && (!Number.isFinite(exponent)||Math.abs(exponent)>1000000)) throw Error('The exponent is too large.');
  if(math.isFraction(a) && exponent!==null) {
    // Nonintegral powers generally leave the rational domain. Use floating
    // arithmetic deliberately, avoiding enormous exact BigInt intermediates.
    if(!Number.isInteger(exponent)) return finiteValue(operation(Number(a),exponent));
    const magnitude=Math.max(Math.abs(Number(a.n)),Number(a.d));
    if(magnitude>1 && Math.abs(exponent)*Math.log10(magnitude)+1>130) throw Error('The exact fraction power would be too large.');
    return finiteValue(operation(a,exponent));
  }
  if((math.isMatrix(a)||Array.isArray(a)) && exponent!==null && Math.abs(exponent)>1) {
    const rows=math.isMatrix(a)?a.toArray():a;
    const entries=rows.flat();
    const fractions=entries.filter(v=>math.isFraction(v));
    if(fractions.length) {
      // A shared rational denominator bounds matrix-power intermediates before
      // BigInt allocation. Distinct denominators each contribute only once.
      const denominators=new Set(fractions.map(v=>String(v.d)));
      const logDenominator=[...denominators].reduce((sum,d)=>sum+Math.log10(Number(d)),0);
      const rowValues=Array.isArray(rows[0])?rows:[rows];
      const norm=Math.max(...rowValues.map(row=>row.reduce((sum,v)=>sum+Math.abs(Number(v)),0)));
      if(Math.abs(exponent)*(Math.max(0,Math.log10(norm||1))+logDenominator)+1>130) throw Error('This exact matrix power would be too large. Use decimal entries.');
    }
  }
  return finiteValue(operation(a,b));
}
overrides.pow=(a,b)=>scalarPower(a,b,original.pow);
const checkedScalarPow=math.typed('checkedScalarPow',Object.fromEntries(
  Object.keys(original.pow.signatures).filter(signature=>!signature.includes('Matrix')&&!signature.includes('Array'))
    .map(signature=>[signature,(a,b)=>scalarPower(a,b,original.pow)])
));
const checkedDotPow=createDotPow({typed:math.typed,equalScalar:math.equalScalar,matrix:math.matrix,
  pow:checkedScalarPow,DenseMatrix:math.DenseMatrix,concat:math.concat,SparseMatrix:math.SparseMatrix});
overrides.dotPow=(a,b)=>{
  // Retain the library's broadcast algorithm while applying one power policy.
  finiteValue(a);finiteValue(b);
  return finiteValue(checkedDotPow(a,b));
};
for (const name of ['factorial','gamma','combinations','permutations']) {
  overrides[name] = (...args) => {
    if (args.some(v => Math.abs(Number(v)) > 5000)) throw Error('Use arguments with magnitude at most 5,000.');
    return finiteValue(original[name](...args));
  };
}
math.import(overrides, { override: true });

export function validParameterName(name) {
  return isParameterName(name);
}

function normalize(expression) {
  if (typeof expression !== 'string' || expression.length > 1024) throw Error('Use an expression of at most 1,024 characters.');
  if (!expression.trim()) throw Error('Enter an expression.');
  return expression.replaceAll('×','*').replaceAll('÷','/').replaceAll('−','-')
    .replaceAll('π','pi').replaceAll('τ','tau').replaceAll('√','sqrt').replace(/\bAns\b/g,'ans');
}

function parametersScope(parameters = [], ans = 0) {
  if (!Array.isArray(parameters) || parameters.length > 12) throw Error('Use at most 12 parameters.');
  const scope = new Map([['ans', decodeValue(ans)]]);
  for (const p of parameters) {
    if (!p || !validParameterName(p.name) || typeof p.value !== 'number' || !Number.isFinite(p.value)) throw Error('Parameters need a valid name and a finite real value.');
    scope.set(p.name,p.value);
  }
  return scope;
}

function parse(expression, scope, { assignment = false, graph = false } = {}) {
  let text = normalize(expression);
  if (graph) text = text.replace(/^\s*(?:y|r)\s*=\s*/i,'');
  let node = math.parse(text);
  if (node.type === 'AssignmentNode') {
    if (!assignment || node.index || node.object?.type !== 'SymbolNode' || !validParameterName(node.object.name)) {
      throw Error('Assign a real parameter with a name such as a = 2.');
    }
  }
  let count = 0;
  function visit(n,depth,parent) {
    if (++count > 256 || depth > 32) throw Error('This expression is too complex.');
    if (n.type === 'ConstantNode') {
      if (typeof n.value === 'string') {
        if (n.value.length > 128 || !parent?.isFunctionNode || !['bignumber','unit','complex','fraction'].includes(parent.fn?.name)) throw Error('Text is only supported in numeric and unit constructors.');
        if (/[eE][+-]?\d{5}/.test(n.value)) throw Error('The number is too large.');
      } else if (typeof n.value === 'number' && !Number.isFinite(n.value)) throw Error('Use finite numbers.');
    } else if (n.type === 'SymbolNode') {
      if (parent?.isFunctionNode && parent.fn === n) {
        if (!functions.has(n.name)) throw Error('Unsupported function: ' + n.name + '.');
      } else if (parent === node && node.type === 'AssignmentNode' && node.object === n) {
        // A checked, top-level scalar assignment.
      } else if (!scope.has(n.name) && !constants.has(n.name) &&
        !(graph && ['x','t'].includes(n.name)) && !math.Unit.isValuelessUnit(n.name)) {
        throw Error('Unknown name: ' + n.name + '. Add it as a parameter first.');
      }
    } else if (n.type === 'OperatorNode') {
      if (!operators.has(n.fn)) throw Error('This operator is not supported.');
    } else if (n.type === 'FunctionNode') {
      if (n.fn?.type !== 'SymbolNode' || !functions.has(n.fn.name)) throw Error('Use a listed mathematical function.');
    } else if (n.type === 'AssignmentNode') {
      if (n !== node) throw Error('Use one parameter assignment at a time.');
    } else if (!['ParenthesisNode','ArrayNode','ConditionalNode','RelationalNode'].includes(n.type)) {
      throw Error('Use arithmetic, functions, or a matrix such as [1,2;3,4].');
    }
    n.forEach(child => visit(child,depth+1,n));
  }
  visit(node,0,null);
  return node;
}

export function encodeValue(value) {
  finiteValue(value);
  return validateValue(JSON.parse(JSON.stringify(value,(_key,item)=>{
    if(typeof item==='number'&&!Number.isFinite(item)) throw Error('This result overflows its displayed unit or numeric representation.');
    return item;
  })));
}

export function decodeValue(value) {
  const clean = validateValue(value);
  return finiteValue(JSON.parse(JSON.stringify(clean), math.reviver));
}

function display(value, options = {}) {
  const formatted=math.format(value, {
    precision: Number.isInteger(options.precision) ? Math.min(16,Math.max(6,options.precision)) : 14,
    notation: options.notation==='scientific'?'exponential':options.notation==='engineering'?'engineering':'auto',
    lowerExp: -6, upperExp: 12
  });
  return formatted.length>8192?formatted.slice(0,8191)+'…':formatted;
}

export function evaluateCalculation(options) {
  degrees = options.angleUnit === 'deg';
  const scope = parametersScope(options.parameters, options.ans);
  const node = parse(options.expression,scope,{assignment:true});
  const value = finiteValue(node.compile().evaluate(scope));
  let assignment = null;
  if (node.type === 'AssignmentNode') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('Parameters are finite real numbers. Use Ans for a complex, unit, or matrix result.');
    assignment = {name:node.object.name,value};
  }
  return { value:encodeValue(value), display:display(value,options), type:math.typeOf(value), assignment };
}

// Compatibility entry point for callers of the old real-number calculator.
export function calculate(expression,{degrees:degreeMode=false,ans=0}={}) {
  return decodeValue(evaluateCalculation({expression,angleUnit:degreeMode?'deg':'rad',ans}).value);
}

function realNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (math.isComplex(value)) return value.im === 0 && Number.isFinite(value.re) ? value.re : null;
  if (math.isBigNumber(value) || math.isFraction(value)) {
    const n = Number(value); return Number.isFinite(n) ? n : null;
  }
  return null;
}

function compileGraph(graph, options) {
  degrees = options.angleUnit === 'deg';
  const scope = parametersScope(options.parameters,options.ans);
  const first = parse(graph.expression,scope,{graph:true}).compile();
  const second = graph.kind === 'parametric' ? parse(graph.expressionY,scope,{graph:true}).compile() : null;
  let evaluations = 0;
  return argument => {
    if (++evaluations > 16000) throw Error('Sampling limit reached; zoom in or simplify this curve.');
    scope.set('x',argument); scope.set('t',argument);
    try {
      const a = realNumber(first.evaluate(scope));
      if (a === null) return null;
      if (graph.kind === 'parametric') {
        const b = realNumber(second.evaluate(scope));
        return b === null ? null : [a,b];
      }
      if (graph.kind === 'polar') {
        const theta = degrees ? argument * Math.PI / 180 : argument;
        return [a * Math.cos(theta),a * Math.sin(theta)];
      }
      return [argument,a];
    } catch (error) {
      if (/Sampling limit/.test(error.message)) throw error;
      return null;
    }
  };
}

function checkedViewport(viewport) {
  const {xMin,xMax,yMin,yMax} = viewport || {};
  if (![xMin,xMax,yMin,yMax].every(n=>typeof n === 'number' && Number.isFinite(n) && Math.abs(n)<=1e12) ||
    xMax-xMin<1e-10 || yMax-yMin<1e-10) throw Error('Use finite, increasing graph bounds.');
  return {xMin,xMax,yMin,yMax};
}

export function sampleGraphs(options) {
  const v = checkedViewport(options.viewport);
  const graphs = options.graphs;
  if (!Array.isArray(graphs) || graphs.length > 8) throw Error('Use at most eight graphs.');
  const curves = [], issues = [];
  for (const graph of graphs) {
    if (!graph.enabled || !graph.expression.trim()) continue;
    try {
      const fn = compileGraph(graph,options);
      const parametric = graph.kind === 'parametric' || graph.kind === 'polar';
      const [start,end] = parametric ? graph.domain : [v.xMin,v.xMax];
      if (![start,end].every(Number.isFinite) || !(end>start)) throw Error('Use an increasing parameter range.');
      const xs=[],ys=[];
      let sampledReal = false;
      const emit = point => {
        if (!point || !point.every(Number.isFinite)) {
          if (xs.length && xs[xs.length-1] !== null) {xs.push(null);ys.push(null);}
          return;
        }
        sampledReal = true;
        if (xs[xs.length-1]===point[0] && ys[ys.length-1]===point[1]) return;
        xs.push(point[0]);ys.push(point[1]);
      };
      const xSpan=v.xMax-v.xMin,ySpan=v.yMax-v.yMin;
      const distance=(a,b)=>Math.hypot((a[0]-b[0])/xSpan,(a[1]-b[1])/ySpan);
      function segment(a,pa,b,pb,depth) {
        const middle = a+(b-a)/2, pm=fn(middle);
        const valid = pa && pb && pm;
        const curvature = valid ? distance(pm,[(pa[0]+pb[0])/2,(pa[1]+pb[1])/2]) : Infinity;
        if ((!valid || curvature>0.0025) && depth<7 && (pa||pb||pm)) {
          segment(a,pa,middle,pm,depth+1);segment(middle,pm,b,pb,depth+1);return;
        }
        emit(pa);
        // Invalid and unresolved steep intervals become gaps, never connecting
        // two sampled branches through a detected pole. Sampling is approximate.
        if (!valid || curvature>0.03) emit(null);
        else emit(pm);
        emit(pb);
      }
      const count = Math.max(160,Math.min(640,Math.round((options.width||700)*0.65)));
      let a=start,pa=fn(a);
      for(let i=1;i<=count;i++) {
        const b=start+(end-start)*i/count,pb=fn(b);
        segment(a,pa,b,pb,0);a=b;pa=pb;
      }
      if (!sampledReal) issues.push({id:graph.id,message:'No finite real values in this range.'});
      const name=graph.kind==='polar'?'r(t) = '+graph.expression:graph.kind==='parametric'?`(${graph.expression}, ${graph.expressionY})`:'y = '+graph.expression;
      curves.push({id:graph.id,name,color:graph.color,x:xs,y:ys});
    } catch (error) {issues.push({id:graph.id,message:error.message});}
  }
  return {curves,issues};
}

export function valueTable(options) {
  const start=Number(options.start??-5),step=Number(options.step??1),count=Math.min(41,Math.max(1,Math.floor(options.count??11)));
  if (!Number.isFinite(start)||!Number.isFinite(step)||step===0||Math.abs(start)>1e12||Math.abs(step)>1e12) throw Error('Use a finite starting value and a nonzero step.');
  const columns=[],evaluators=[];
  for(const graph of options.graphs.filter(g=>g.enabled&&g.kind==='cartesian'&&g.expression.trim()).slice(0,8)) {
    const column = { id: graph.id, name: graph.expression, color: graph.color };
    let evaluate = null;
    try { evaluate = compileGraph(graph, options); }
    catch (error) { column.error = error.message; }
    columns.push(column);
    evaluators.push(evaluate);
  }
  const rows=Array.from({length:count},(_,i)=>{
    const x=start+step*i;
    return {x,values:evaluators.map(fn=>fn?.(x)?.[1]??null)};
  });
  return {columns,rows};
}

export function pointSlope(options) {
  if(options.graph.kind!=='cartesian') throw Error('Point analysis uses a y(x) graph.');
  const x=Number(options.x);
  if(!Number.isFinite(x)||Math.abs(x)>1e12) throw Error('Enter a finite x value.');
  const fn=compileGraph(options.graph,options),y=fn(x)?.[1]??null;
  if(y===null) throw Error('This graph has no finite real value at that point.');
  let h=Math.max(0.01,Math.abs(x)*Number.EPSILON*1024),previous=null,converged=0;
  for(let attempt=0;attempt<24;attempt++,h*=0.3) {
    const lo=x-h,hi=x+h;
    if(lo===x||hi===x) break;
    const left=fn(lo)?.[1],right=fn(hi)?.[1];
    if(left==null||right==null) {previous=null;converged=0;continue;}
    // Actual representable spacing matters at large coordinates.
    const slope=(right-left)/(hi-lo),before=(y-left)/(x-lo),after=(right-y)/(hi-x);
    const scale=Math.max(1,Math.abs(slope));
    const smooth=Math.abs(before-after)<=1e-3*scale;
    if(Number.isFinite(slope)&&previous!==null&&Math.abs(slope-previous)<=1e-7*scale&&smooth) {
      if(++converged>=2) return {y,slope};
    } else converged=0;
    previous=slope;
  }
  return {y,slope:null};
}

export function analyzeInterval(options) {
  degrees = options.angleUnit === 'deg';
  const scope = parametersScope(options.parameters, options.ans);
  function bound(expression) {
    const result = parse(String(expression ?? ''), scope).compile().evaluate(scope);
    const value = realNumber(result);
    if (value === null || Math.abs(value) > 1e12) throw Error('Use finite, real bounds within ±1e12.');
    return value;
  }
  function curve(graph) {
    if (graph?.kind !== 'cartesian') throw Error('Select a Cartesian curve.');
    const sample = compileGraph(graph, options);
    return x => {
      const value = sample(x)?.[1];
      if (!Number.isFinite(value)) throw Error('The curve has no finite real value at x = ' + x.toPrecision(10) + '.');
      return value;
    };
  }
  const from = bound(options.from);
  const to = bound(options.to);
  const first = curve(options.graph);
  switch (options.operation) {
    case 'integral':
      return definiteIntegral(first, from, to);
    case 'zero':
    case 'intersection': {
      if (options.operation === 'intersection' && options.graph.id === options.other?.id) {
        throw Error('Choose two different curves.');
      }
      const other = options.operation === 'intersection' ? curve(options.other) : null;
      const difference = x => {
        const value = first(x) - (other ? other(x) : 0);
        if (!Number.isFinite(value)) throw Error('The curve difference exceeds the numerical range.');
        return value;
      };
      const x = findZero(difference, from, to);
      return { x, y: first(x), residual: Math.abs(difference(x)) };
    }
    default: throw Error('Choose an interval operation.');
  }
}
