import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {mlBody,mlWorkspace,mlRevision,mlAtomic,mlResponse,setMLHeartbeat,mlWorkerStatus} from '../lib/ml-common.ts';

test('ML requests reject oversized, malformed and non-object bodies with actionable statuses',async()=>{
 const request=body=>new Request('http://localhost/api/ml',{method:'POST',body});
 assert.deepEqual(await mlBody(request('{"workspaceId":"a"}')),{workspaceId:'a'});
 for(const body of ['null','[]','{invalid'])assert.equal((await mlResponse(()=>mlBody(request(body)))).status,400);
 assert.equal((await mlResponse(()=>mlBody(request(JSON.stringify({text:'x'.repeat(100)})),32))).status,413);
 assert.throws(()=>mlWorkspace(''),/workspace/i);assert.throws(()=>mlWorkspace('a'.repeat(151)),/workspace/i);
 assert.equal(mlWorkspace('one'),'one');assert.equal(mlRevision('2026-12-01T00:00:00.000Z','2026-12-01T00:00:00.000Z'),'2026-12-01T00:00:00.001Z');
});
test('ML nested transactions roll back failed artifacts without discarding an outer write',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE artifacts(id TEXT PRIMARY KEY)');
 mlAtomic(db,()=>{db.prepare('INSERT INTO artifacts VALUES(?)').run('outer');assert.throws(()=>mlAtomic(db,()=>{db.prepare('INSERT INTO artifacts VALUES(?)').run('inner');throw new Error('write interrupted');}),/interrupted/);});
 assert.deepEqual(db.prepare('SELECT id FROM artifacts').all().map(row=>row.id),['outer']);
});
test('ML runtime readiness distinguishes actual running, stopped and stale workers',()=>{
 const db=new DatabaseSync(':memory:'),at='2026-12-01T00:00:00.000Z';
 assert.equal(mlWorkerStatus(db,'ml',at).active,false);
 setMLHeartbeat(db,{workerId:'ml-test',kind:'ml',status:'running',at,details:{lightgbm:true,torch:true}});
 assert.equal(mlWorkerStatus(db,'ml',at).active,true);
 assert.equal(mlWorkerStatus(db,'ml','2026-12-01T00:01:01.000Z').active,false);
 setMLHeartbeat(db,{workerId:'ml-test',kind:'ml',status:'stopped',at});assert.equal(mlWorkerStatus(db,'ml',at).active,false);
});

test('runtime GET health can read a read-only SQLite connection without taking a writer lock',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'ml-readonly-')),'health.sqlite'),writer=new DatabaseSync(file);
 setMLHeartbeat(writer,{workerId:'w',kind:'ml',status:'running'});writer.close();
 const reader=new DatabaseSync(file,{readOnly:true});assert.equal(mlWorkerStatus(reader,'ml').active,true);reader.close();
});
