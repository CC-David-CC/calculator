import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCalculation, sampleGraphs, valueTable, pointSlope, decodeValue, encodeValue } from '../src/math-engine.mjs';
import { createState } from '../src/model.mjs';

const evaluate=(expression,extra={})=>evaluateCalculation({expression,angleUnit:'rad',ans:0,parameters:[],...extra});
const close=(actual,expected,tolerance=1e-10)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} vs ${expected}`);
const graph=(expression,extra={})=>({id:'g',kind:'cartesian',expression,expressionY:'',enabled:true,color:'#5475d1',domain:[0,2*Math.PI],...extra});
const graphOptions=(expression,extra={})=>({...createState({}),graphs:[graph(expression)],parameters:[],...extra});

test('precedence, scientific notation, logs and signed remainder retain the uploaded calculator contract',()=>{
  assert.equal(evaluate('-2^2').value,-4);
  assert.equal(evaluate('2^3^2').value,512);
  close(evaluate('6.02e-3').value,0.00602);
  assert.equal(evaluate('log(1000)').value,3);
  close(evaluate('ln(e^2)').value,2);
  assert.equal(evaluate('-5 % 3').value,-2);
  assert.equal(evaluate('10%').value,0.1);
});
test('angle mode handles forward/inverse trig and explicit units once',()=>{
  close(evaluate('sin(30)',{angleUnit:'deg'}).value,0.5);
  close(evaluate('asin(0.5)',{angleUnit:'deg'}).value,30);
  close(evaluate('atan2(1,-1)',{angleUnit:'deg'}).value,135);
  close(evaluate('sin(90 deg)',{angleUnit:'deg'}).value,1);
  close(evaluate('sin(pi/2)').value,1);
  assert.throws(()=>evaluate('tan(90)',{angleUnit:'deg'}),/undefined/);
  assert.throws(()=>evaluate('tan(pi/2)'),/undefined/);
  assert.ok(Number.isFinite(evaluate('tan(89.999)',{angleUnit:'deg'}).value));
});
test('implicit multiplication, complex numbers, units, statistics and matrices use the actual mathjs engine',()=>{
  close(evaluate('2pi').value,2*Math.PI);
  const imaginary=evaluate('sqrt(-4)').value;
  assert.deepEqual(imaginary,{mathjs:'Complex',re:0,im:2});
  close(decodeValue(evaluate('12 cm to inch').value).toNumber('inch'),12/2.54);
  assert.equal(evaluate('mean([2,4,6])').value,4);
  assert.equal(evaluate('det([1,2;3,4])').value,-2);
  assert.deepEqual(decodeValue(evaluate('inv([1,0;0,2])').value).toArray(),[[1,0],[0,0.5]]);
});
test('typed Ans survives a file-style JSON round trip for every supported result family',()=>{
  for(const expression of ['sqrt(-4)','12 cm','[1,2;3,4]','fraction(1,3)','bignumber("0.1")','bignumber("2")*unit("cm")','(1+i)*unit("V")']){
    const result=evaluate(expression);
    const restored=decodeValue(JSON.parse(JSON.stringify(result.value)));
    assert.deepEqual(encodeValue(restored),result.value,expression);
    const next=evaluate('ans+ans',{ans:result.value});
    assert.ok(next.display.length>0);
  }
});
test('matrix cell bounds permit the declared maximum while rejecting larger allocations',()=>{
  const result=evaluate('identity(100)');
  assert.deepEqual(result.value.size,[100,100]);
  assert.throws(()=>evaluate('zeros(100,101)'),/100/);
});
test('a failed or prohibited expression cannot mutate an outside scope or hide invalid intermediates',()=>{
  for(const expression of ['1/(1/0)','0*(1/0)','exp(10000)','zeros(1e9)','identity(1e8)','import("x")','parse("1+1")','a.constructor','a[1]=2','f(x)=x+1','[1:1000000000]']){
    assert.throws(()=>evaluate(expression),undefined,expression);
  }
  assert.deepEqual(evaluate('a=3').assignment,{name:'a',value:3});
  assert.throws(()=>evaluate('sin=2'),/parameter/);
  assert.throws(()=>evaluate('a=sqrt(-1)'),/finite real/);
});
test('sampled graphs and table agree with an analytic polynomial and preserve requested viewport',()=>{
  const opts=graphOptions('x^2 - 1');
  const result=sampleGraphs(opts);
  assert.equal(result.issues.length,0);
  assert.equal(result.curves[0].x[0],-10);
  assert.equal(result.curves[0].x.at(-1),10);
  for(let i=0;i<result.curves[0].x.length;i++)if(result.curves[0].x[i]!==null)close(result.curves[0].y[i],result.curves[0].x[i]**2-1);
  assert.deepEqual(valueTable({...opts,start:-2,step:1,count:5}).rows.map(r=>r.values[0]),[3,0,-1,0,3]);
});
test('reciprocal pole is split rather than drawn across the vertical asymptote',()=>{
  const {curves}=sampleGraphs(graphOptions('1/(x-0.12345)'));
  assert.equal(curves.length,1);
  assert.ok(curves[0].x.includes(null));
  let previous=null;
  for(const x of curves[0].x){if(x===null){previous=null;continue;}if(previous!==null)assert.ok(!(previous<0.12345&&x>0.12345));previous=x;}
});
test('an incomplete curve leaves other table columns usable', () => {
  const opts = graphOptions('x', { graphs: [graph('x^2'), graph('x+', { id: 'draft' })] });
  const result = valueTable({ ...opts, start: 2, step: 1, count: 2 });
  assert.deepEqual(result.rows.map(row => row.values), [[4, null], [9, null]]);
  assert.ok(result.columns[1].error);
});
test('complex-valued regions are omitted from real graphs',()=>{
  const {curves}=sampleGraphs(graphOptions('sqrt(x)'));
  assert.ok(curves[0].x.filter(x=>x!==null).every(x=>x>=0));
});
test('parametric and polar curves compute points locally and respect degrees',()=>{
  const p=sampleGraphs(graphOptions('cos(t)',{graphs:[graph('cos(t)',{kind:'parametric',expressionY:'sin(t)'})]}));
  for(let i=0;i<p.curves[0].x.length;i++)if(p.curves[0].x[i]!==null)close(p.curves[0].x[i]**2+p.curves[0].y[i]**2,1);
  const polar=sampleGraphs(graphOptions('2',{angleUnit:'deg',graphs:[graph('2',{kind:'polar',domain:[0,360]})]}));
  close(polar.curves[0].x[0],2);close(polar.curves[0].y.at(-1),0);
});
test('point slopes follow the evaluator angle convention and identify a cusp',()=>{
  close(pointSlope({...graphOptions('x^3'),graph:graph('x^3'),x:2}).slope,12,1e-7);
  close(pointSlope({...graphOptions('sin(x)'),graph:graph('sin(x)'),angleUnit:'deg',x:0}).slope,Math.PI/180,1e-7);
  assert.equal(pointSlope({...graphOptions('abs(x)'),graph:graph('abs(x)'),x:0}).slope,null);
});
test('scientific notation maps to the library notation and typed angles stay consistent',()=>{
  assert.match(evaluate('1200',{notation:'scientific'}).display,/e\+3/);
  close(Number(decodeValue(evaluate('sin(bignumber(30))',{angleUnit:'deg'}).value)),0.5);
  close(evaluate('sin(fraction(30))',{angleUnit:'deg'}).value,0.5);
  close(Number(decodeValue(evaluate('asin(bignumber("0.5"))',{angleUnit:'deg'}).value)),30);
});
test('fraction powers and matrix ranks are bounded before oversized allocation',()=>{
  for(const expression of ['fraction(1)^fraction(2000000)','fraction(1).^2000000','fraction(2)^10000','[fraction(2),fraction(3)].^10000','ones(100,100,1,1)'])assert.throws(()=>evaluate(expression));
  assert.equal(evaluate('fraction(1,2)^3').display,'1/8');
  assert.deepEqual(evaluate('[2,3].^2').value.data,[4,9]);
});
test('unit serialization refuses overflow instead of turning it into a valueless unit',()=>{
  assert.throws(()=>evaluate('1e308 m to cm'),/overflow/);
});
test('straight steep lines render and slope estimates require convergence',()=>{
  const result=sampleGraphs(graphOptions('10000*x'));
  assert.equal(result.issues.length,0);
  assert.ok(result.curves[0].x.length<2000);
  const fast=pointSlope({...graphOptions('sin(1000000*x)'),graph:graph('sin(1000000*x)'),x:0});
  assert.ok(fast.slope===null||Math.abs(fast.slope/1e6-1)<1e-6);
  const distant=pointSlope({...graphOptions('sin(x)'),graph:graph('sin(x)'),x:1e9});
  assert.ok(distant.slope===null||Math.abs(distant.slope-Math.cos(1e9))<1e-6);
});
