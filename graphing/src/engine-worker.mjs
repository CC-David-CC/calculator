import { evaluateCalculation, sampleGraphs, valueTable, pointSlope, analyzeInterval } from './math-engine.mjs';

const methods = {evaluate:evaluateCalculation,sample:sampleGraphs,table:valueTable,slope:pointSlope,interval:analyzeInterval};
self.addEventListener('message', event => {
  const { id, method, payload } = event.data || {};
  if (!Number.isSafeInteger(id)) return;
  try {
    if (!Object.hasOwn(methods,method)) throw Error('Unknown calculator operation.');
    self.postMessage({id,result:methods[method](payload)});
  } catch(error) {
    self.postMessage({id,error:error instanceof Error?error.message:'The calculation could not be completed.'});
  }
});
