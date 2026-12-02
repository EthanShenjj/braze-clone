import {spawn} from 'node:child_process';
import path from 'node:path';
import {PredictiveError} from './predictive-model';
export type LightGBMTraining={trainX:number[][];trainY:number[];validX:number[][];validY:number[];featureNames:string[]};
export type LightGBMResult={engine:string;version:string;modelText:string;validationPredictions:number[];importance:number[];parameters:Record<string,unknown>};
// Python is provided by the host or an activated virtual environment. Keep its
// location in runtime configuration so Next never bundles the environment.
export function predictivePython(){return process.env.PREDICTIVE_PYTHON??'python3';}
export async function lightGBMProtocol(payload:unknown,interpreter?:string):Promise<Record<string,unknown>>{
 const encoded=JSON.stringify(payload);if(Buffer.byteLength(encoded)>32*1024*1024)throw new PredictiveError('The training matrix exceeds the 32 MiB engine limit.');
 return new Promise((resolve,reject)=>{
  const child=spawn(/*turbopackIgnore: true*/ interpreter??predictivePython(),[path.join(process.cwd(),'scripts/predictive-lightgbm.py')],{stdio:['pipe','pipe','pipe'],env:{...process.env,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',MKL_NUM_THREADS:'1'}});
  let out='',err='',done=false;const finish=(error?:Error,result?:Record<string,unknown>)=>{if(done)return;done=true;clearTimeout(timer);if(error)reject(error);else resolve(result!);};
  const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new PredictiveError('LightGBM exceeded its 120 second limit. Reduce the dataset or inspect the worker.',503));},120000);
  child.stdout.on('data',chunk=>{out+=chunk;if(Buffer.byteLength(out)>16*1024*1024){child.kill('SIGKILL');finish(new PredictiveError('LightGBM output exceeded its memory limit.',503));}});
  child.stderr.on('data',chunk=>{err=(err+chunk).slice(-4000);});
  child.on('error',error=>{finish(new PredictiveError(`Cannot start Python LightGBM (${error.message}). Install requirements-predictive.txt and configure PREDICTIVE_PYTHON.`,503));});
  child.stdin.on('error',()=>{});
  child.on('close',code=>{if(code!==0){let message=err;try{message=JSON.parse(err.trim()).error;}catch{}finish(new PredictiveError(`LightGBM failed: ${message||`process exit ${code}`}`,503));return;}
   try{finish(undefined,JSON.parse(out));}catch{finish(new PredictiveError('LightGBM returned invalid JSON.',503));}
  });child.stdin.end(encoded);
 });
}
export async function trainLightGBM(input:LightGBMTraining):Promise<LightGBMResult>{return await lightGBMProtocol({action:'train',...input}) as unknown as LightGBMResult;}
export async function predictLightGBM(modelText:string,x:number[][]):Promise<number[]>{if(!x.length)return[];const result=await lightGBMProtocol({action:'predict',modelText,x});return result.predictions as number[];}
