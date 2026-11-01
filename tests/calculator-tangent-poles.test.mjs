import assert from 'node:assert/strict';
import {calculate} from '../apps/system/calculator/math.mjs';
for(const x of ['90','-90','270','-270','450'])assert.throws(()=>calculate('tan('+x+')',{degrees:true}),/undefined/);
for(const x of ['pi/2','-pi/2','3*pi/2','-3*pi/2'])assert.throws(()=>calculate('tan('+x+')'),/undefined/);
for(const x of ['89.999999','90.000001','-89.999999'])assert.ok(Number.isFinite(calculate('tan('+x+')',{degrees:true})));
for(const x of ['pi/2-0.000001','pi/2+0.000001'])assert.ok(Number.isFinite(calculate('tan('+x+')')));
assert.ok(Math.abs(calculate('tan(45)',{degrees:true})-1)<1e-12);
console.log('PASS tangent poles and nearby finite angles');
