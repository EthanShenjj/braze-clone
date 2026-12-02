import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),runtime=['--conditions=react-server','--experimental-transform-types','--import','./scripts/register-runtime.mjs','./scripts/predictive-worker.mjs'];
test('worker CLI supports once/at and reports a live heartbeat, then a stopped process',async()=>{
 const folder=mkdtempSync(path.join(tmpdir(),'predictive-cli-')),env={...process.env,BRAZE_DATABASE_PATH:path.join(folder,'test.sqlite'),PREDICTIVE_WORKER_HEALTH_FILE:path.join(folder,'health.json')};
 const once=spawnSync(process.execPath,[...runtime,'--once','--at','2026-12-01T00:00:00Z'],{cwd:root,env,encoding:'utf8',timeout:120000});assert.equal(once.status,0,once.stderr);assert.equal(JSON.parse(once.stdout.trim()).at,'2026-12-01T00:00:00.000Z');assert.equal(JSON.parse(readFileSync(env.PREDICTIVE_WORKER_HEALTH_FILE)).status,'stopped');
 const child=spawn(process.execPath,[...runtime,'--interval-ms','1000'],{cwd:root,env,stdio:['ignore','pipe','pipe']});let errors='';child.stderr.on('data',data=>errors+=data);
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Worker did not start: '+errors)),30000);child.stdout.once('data',()=>{clearTimeout(timer);resolve();});child.once('error',reject);});const check=spawnSync(process.execPath,[...runtime,'--health-check'],{cwd:root,env,encoding:'utf8',timeout:10000});assert.equal(check.status,0,check.stderr+' HEALTH '+readFileSync(env.PREDICTIVE_WORKER_HEALTH_FILE));}finally{child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));}
 const stopped=spawnSync(process.execPath,[...runtime,'--health-check'],{cwd:root,env,encoding:'utf8',timeout:10000});assert.equal(stopped.status,1);
 const invalid=spawnSync(process.execPath,[...runtime,'--at','2026-12-01T00:00:00Z'],{cwd:root,env,encoding:'utf8',timeout:10000});assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/requires --once/);
});
