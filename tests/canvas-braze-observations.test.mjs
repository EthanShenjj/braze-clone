import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

test('All 64 documented Braze observations match, including the 22 original controls',()=>{
 const base=new URL('../docs/audits/canvas-runtime-2026-12-12/',import.meta.url);
 const before=JSON.parse(readFileSync(new URL('observations.json',base),'utf8'));
 const run=spawnSync(process.execPath,[
  '--conditions=react-server','--experimental-transform-types','--import','./scripts/register-runtime.mjs',
  fileURLToPath(new URL('probe.mjs',base)),
 ],{encoding:'utf8',cwd:fileURLToPath(new URL('../',import.meta.url))});
 assert.equal(run.status,0,run.stderr);
 const after=JSON.parse(run.stdout);
 assert.equal(after.total,64);
 assert.deepEqual(after.observations.map(row=>[row.id,row.expected]),before.observations.map(row=>[row.id,row.expected]));
 assert.deepEqual(after.observations.filter(row=>!row.matches),[]);
});
