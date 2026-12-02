import test from 'node:test';
import {readFileSync} from "node:fs";

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';

const root=path.resolve(import.meta.dirname,'..');
const available=spawnSync('docker',['compose','version'],{encoding:'utf8',timeout:10000}).status===0;

test('Compose validates and mounts one persistent SQLite volume into web and independent background workers',{skip:available?false:'Docker Compose CLI is not installed.'},()=>{
  const result=spawnSync('docker',['compose','-f',path.join(root,'compose.yaml'),'config','--format','json'],{cwd:root,encoding:'utf8',timeout:10000,env:{...process.env,BRAZE_HTTP_PORT:'3100',BRAZE_ENV_FILE:path.join(root,'.env.self-hosted-missing-test')}});
  assert.equal(result.status,0,result.stderr);
  const config=JSON.parse(result.stdout),{web,worker}=config.services;
  assert.equal(web.volumes[0].type,'volume');
  assert.equal(web.volumes[0].source,worker.volumes[0].source);
  assert.equal(web.volumes[0].target,'/app/data');
  assert.equal(worker.volumes[0].target,'/app/data');
  assert.equal(web.environment.BRAZE_DATABASE_PATH,'/app/data/braze.sqlite');
  assert.equal(worker.environment.BRAZE_DATABASE_PATH,web.environment.BRAZE_DATABASE_PATH);
  assert.equal(web.environment.CANVAS_WORKER_HEALTH_FILE,worker.environment.CANVAS_WORKER_HEALTH_FILE);
  assert.equal(worker.init,true);
  assert.equal(worker.stop_grace_period,'2m0s');
  assert.equal(web.depends_on.worker.condition,'service_healthy');
  for (const [name,script,healthVariable] of [['ml-worker','ml-worker','ML_WORKER_HEALTH_FILE'],['decisioning-worker','decisioning-worker','DECISIONING_WORKER_HEALTH_FILE']]) {
    const service=config.services[name];
    assert.equal(service.volumes[0].source,web.volumes[0].source);
    assert.equal(service.volumes[0].target,'/app/data');
    assert.equal(service.environment.BRAZE_DATABASE_PATH,web.environment.BRAZE_DATABASE_PATH);
    assert.equal(service.environment[healthVariable],web.environment[healthVariable]);
    assert.equal(web.depends_on[name].condition,'service_healthy');
    assert.ok(service.command.includes('./scripts/'+script+'.mjs'));
  }
  assert.equal(config.services['ml-worker'].build.target,'ml-runtime');
  assert.notEqual(config.services['ml-worker'].image,web.image,'distinct build targets must not overwrite the same image tag');
  assert.equal(web.build.target,'runtime');
});

test('self-hosted manual uses current Compose worker names and checks all three workers',()=>{
 const manual=readFileSync(path.join(root,'docs/deployment/self-hosted-sqlite.md'),'utf8');
 assert.doesNotMatch(manual,/docker compose (?:exec|logs)[^\n]*\bpredictive-worker\b|all three services/);
 for(const [service,script] of [['worker','canvas-worker'],['ml-worker','ml-worker'],['decisioning-worker','decisioning-worker']]){
  assert.match(manual,new RegExp(`docker compose exec ${service} node scripts/${script}\\.mjs --health-check`));
 }
});
