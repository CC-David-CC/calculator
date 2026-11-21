export function createKernel(workerURL) {
  let worker=null,disposed=false,sequence=0,active=null;
  const waiting=[];

  function reset(reason) {
    worker?.terminate();worker=null;
    if(active){clearTimeout(active.timer);active.reject(Error(reason));active=null;}
    for(const job of waiting.splice(0)) job.reject(Error(reason));
  }
  function ensureWorker() {
    if(worker) return;
    const instance=new Worker(workerURL ?? new URL('./engine-worker.mjs',import.meta.url),{name:'Calculator mathematics'});
    worker=instance;
    instance.addEventListener('message',event=>{
      if(disposed||!active||event.data?.id!==active.id) return;
      const job=active;active=null;clearTimeout(job.timer);
      if(event.data.error)job.reject(Error(event.data.error));else job.resolve(event.data.result);
      pump();
    });
    instance.addEventListener('error',event=>{
      event.preventDefault();if(worker===instance) reset('The math worker could not start. Check the app files and the browser’s worker permissions.');
    });
  }
  function pump() {
    if(disposed||active||!waiting.length)return;
    try {ensureWorker();} catch(error) {reset(error.message);return;}
    active=waiting.shift();
    active.timer=setTimeout(()=>reset('Calculation stopped because it exceeded the time limit. Try a smaller expression.'),active.timeout);
    worker.postMessage({id:active.id,method:active.method,payload:active.payload});
  }
  return {
    request(method,payload,{key=null,timeout=6000}={}) {
      if(disposed)return Promise.reject(Error('The calculator is closed.'));
      return new Promise((resolve,reject)=>{
        if(key) for(let i=waiting.length-1;i>=0;i--) if(waiting[i].key===key) {
          waiting.splice(i,1)[0].reject(Error('Superseded by a newer request.'));
        }
        if(waiting.length>=12){reject(Error('The calculator is busy. Try again shortly.'));return;}
        waiting.push({id:++sequence,method,payload:structuredClone(payload),key,timeout:Math.min(10000,Math.max(1000,timeout)),resolve,reject});
        pump();
      });
    },
    cancel(){reset('Calculation stopped.');},
    dispose(){if(disposed)return;disposed=true;reset('The calculator is closed.');}
  };
}
