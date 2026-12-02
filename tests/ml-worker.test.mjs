import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {mlWorkerStatus} from "../lib/ml-common.ts";

import {tmpdir} from 'node:os';
import {parseWorkerOptions,runMLPass,workerHealthIsLive,workerHealthIsReady} from '../scripts/ml-worker-runtime.mjs';
test('one failed model domain never starves other domains; passes remain serial and bounded',async()=>{
 const calls=[],handlers=[{name:'predictions',run:async options=>{calls.push(['prediction',options.limit]);throw new Error('Bad artifact');}},{name:'recommendations',run:async()=>{calls.push(['recommendations']);return{processed:1};}},{name:'learning',run:async()=>{calls.push(['learning']);return{processed:0};}}];
 const result=await runMLPass(handlers,{limit:1,workerId:'worker'});
 assert.deepEqual(calls,[['prediction',1],['recommendations'],['learning']]);assert.equal(result.predictions.error,'Bad artifact');assert.equal(result.recommendations.processed,1);
});
test('worker rejects invalid operational clocks, batch limits and unknown arguments',()=>{
 assert.throws(()=>parseWorkerOptions(['--at','2026-01-01T00:00:00Z'],'ml'),/once/);
 assert.throws(()=>parseWorkerOptions(['--once','--limit','0'],'ml'),/limit/);
 assert.throws(()=>parseWorkerOptions(['--skip-guards'],'ml'),/Unknown/);
 const value=parseWorkerOptions(['--once','--at','2026-01-01T00:00:00Z','--workspace-id','test'],'ml');assert.equal(value.workspaceId,'test');
});
test('worker liveness requires a live process and recent clock, while readiness requires a healthy pass',()=>{
 const path=join(mkdtempSync(join(tmpdir(),'ml-health-')),'health.json'),now=Date.now();
 const write=patch=>writeFileSync(path,JSON.stringify({pid:process.pid,status:'idle',heartbeatAt:new Date(now).toISOString(),error:null,...patch}));
 write({});assert.equal(workerHealthIsLive(path,now),true);
 write({status:'stopped'});assert.equal(workerHealthIsLive(path,now),false);
 write({heartbeatAt:new Date(now-61000).toISOString()});assert.equal(workerHealthIsLive(path,now),false);
 write({error:'Failed'});assert.equal(workerHealthIsLive(path,now),true);assert.equal(workerHealthIsReady(path,now),false);
 write({});assert.equal(workerHealthIsReady(path,now),true);
});

test('one-shot health defaults stay distinct from daemon paths including environment overrides',()=>{
 for(const [name,key] of [['ml','ML_WORKER_HEALTH_FILE'],['decisioning','DECISIONING_WORKER_HEALTH_FILE']]){
  const saved=process.env[key];
  try{
   delete process.env[key];
   const daemon=parseWorkerOptions([],name).healthFile;
   assert.notEqual(parseWorkerOptions(['--once'],name).healthFile,daemon);
   process.env[key]='/tmp/daemon-health.json';
   assert.notEqual(parseWorkerOptions(['--once'],name).healthFile,process.env[key]);
   assert.equal(parseWorkerOptions(['--once','--health-file','/tmp/manual-health.json'],name).healthFile,'/tmp/manual-health.json');
  }finally{if(saved===undefined)delete process.env[key];else process.env[key]=saved;}
 }
});

test('actual worker keeps startup unready and publishes a generic degraded status after pass errors',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'ml-startup-'));
 const file=join(dir,'daemon.json'),dbFile=join(dir,'test.sqlite');
 const child=spawn(process.execPath,[
  '--conditions=react-server','--experimental-transform-types','--import','./scripts/register-runtime.mjs',
  '--input-type=module','--eval',`
   import {runServiceWorker} from './scripts/ml-worker-runtime.mjs';
   await runServiceWorker('ml',async()=>{
    console.log('initializing');
    await new Promise(resolve=>process.stdin.once('data',resolve));
    return [{name:'recommendations',run:()=>{throw new Error('foreign-workspace private artifact');}}];
   },['--interval-ms','60000']);
  `
 ],{env:{...process.env,BRAZE_DATABASE_PATH:dbFile,ML_WORKER_HEALTH_FILE:file},stdio:['pipe','pipe','pipe']});
 const exited=once(child,'exit');
 let output='';
 child.stdout.on('data',chunk=>output+=chunk);
 async function waitFor(check){
  const until=Date.now()+10000;
  while(!check()){
   assert.ok(Date.now()<until&&child.exitCode===null,'Worker failed to reach expected state: '+output);
   await new Promise(resolve=>setTimeout(resolve,25));
  }
 }
 const read=()=>JSON.parse(readFileSync(file,'utf8'));
 const check=flag=>spawnSync(process.execPath,['scripts/ml-worker.mjs',flag],{env:{...process.env,ML_WORKER_HEALTH_FILE:file}}).status;
 try{
  await waitFor(()=>output.includes('initializing'));
  assert.equal(read().status,'starting');
  assert.equal(check('--health-check'),1);
  assert.equal(check('--liveness-check'),0);
  child.stdin.write('ready');
  await waitFor(()=>read().status==='degraded');
  assert.equal(check('--health-check'),1);
  assert.equal(check('--liveness-check'),0);
  assert.match(output,/foreign-workspace private artifact/);
  assert.doesNotMatch(JSON.stringify(read()),/foreign-workspace|private artifact/);
  const db=new DatabaseSync(dbFile,{readOnly:true});
  try{
   assert.equal(mlWorkerStatus(db,'ml').active,false);
   assert.equal(mlWorkerStatus(db,'ml').live,true);
   assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM ml_heartbeats').all()),/foreign-workspace|private artifact/);
  }finally{db.close();}
 }finally{child.stdin.end('finish');child.kill('SIGTERM');await exited;}
});
