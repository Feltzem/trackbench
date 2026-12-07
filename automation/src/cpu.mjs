import { fork } from 'node:child_process';
import { JobError } from './files.mjs';

const active=new Set();
export const activeComputeWorkers=()=>active.size;
export async function runCpu(operation,payload,signal,{onStart}={}){
  if(signal?.aborted)throw new JobError('CANCELLED','Job cancelled');
  const worker=fork(new URL('./compute-worker.mjs',import.meta.url),[],{stdio:['ignore','ignore','pipe','ipc'],serialization:'advanced',execArgv:['--max-old-space-size=768']});
  active.add(worker);
  let stderr='',outOfMemory=false;
  worker.stderr.on('data',data=>{const text=data.toString();outOfMemory||=/heap out of memory/i.test(text);stderr=(stderr+text).slice(-4096);});
  const closed=new Promise(resolve=>worker.once('close',resolve));
  let cancel;
  try {
    return await new Promise((resolve,reject)=>{
      cancel=()=>reject(new JobError('CANCELLED','Job cancelled during '+operation));
      signal?.addEventListener('abort',cancel,{once:true});
      if(signal?.aborted){cancel();return;}
      worker.on('message',message=>{
        if(message.ready){worker.send({operation,payload},e=>{if(e)reject(new JobError('COMPUTE_FAILED',e.message));});return;}
        if(message.started){try {onStart?.();}catch(e){reject(e);}return;}
        if(message.ok)resolve(message.result);else reject(new JobError(message.error.code,message.error.message));
      });
      worker.once('error',e=>reject(new JobError('COMPUTE_FAILED',e.message)));
      worker.once('close',code=>reject(new JobError(outOfMemory?'MEMORY_LIMIT':'COMPUTE_FAILED',`Compute process exited before returning a result (code ${code}): ${stderr}`)));
    });
  } finally {
    signal?.removeEventListener('abort',cancel);
    if(worker.exitCode===null&&worker.signalCode===null)worker.kill();
    await closed;active.delete(worker);
  }
}
