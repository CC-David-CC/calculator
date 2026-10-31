import assert from 'node:assert/strict';import {calculate as c} from '../apps/system/calculator/math.mjs';
assert.equal(c('(12 + 8) / 4'),5);assert.equal(c('2^3^2'),512);assert.equal(c('-2^2'),-4);assert.equal(c('2^-3'),.125);assert.equal(c('1e-3*2'),.002);assert.ok(Math.abs(c('sin(90)',{degrees:true})-1)<1e-12);assert.ok(Math.abs(c('cos(pi)')+1)<1e-12);assert.equal(c('sqrt(9)+log(100)+abs(-4)'),9);assert.equal(c('ans*2',{ans:7}),14);assert.equal(c('0.3%0.2'),0.3%0.2);
for(const input of ['', '1/0','sqrt(-1)','2(', 'sin 1','window.alert(1)','1+'.repeat(130)+'1', '2**3'])assert.throws(()=>c(input),undefined,input);
console.log('PASS scientific arithmetic, precedence, units, invalid expressions and limits');
