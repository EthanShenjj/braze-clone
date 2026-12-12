import test from 'node:test';
import assert from 'node:assert/strict';
import {aggregateOptimizerAnalytics,optimizerObservations} from '../lib/canvas-optimizer-analytics.ts';

test('Optimizer reports unique actual sends, qualifying engagement and historical publication cohorts',()=>{
 const assignments=[
  {id:'a-1',userId:'user',runId:'run-1',version:'old',enteredAt:'2026-12-01T01:00:00Z',selections:{title:'original'}},
  {id:'a-2',userId:'user',runId:'run-2',version:'new',enteredAt:'2026-12-03T01:00:00Z',selections:{title:'updated'}},
 ];
 const fact=(runId,event_type,created_at,data={})=>({runId,user_id:'user',event_type,created_at,data,channel:'email'});
 const facts=[
  fact('run-1','accepted','2026-12-01T02:00:00Z'),fact('run-1','delivered','2026-12-01T03:00:00Z'),
  fact('run-1','clicked','2026-12-01T05:00:00Z',{alias:'unsubscribe'}),
  fact('run-1','opened','2026-12-01T05:00:00Z'),fact('run-1','opened','2026-12-01T06:00:00Z'),
  fact('run-1','clicked','2026-12-09T06:00:00Z'),
  fact('run-2','delivered','2026-12-03T02:00:00Z'),fact('run-2','clicked','2026-12-04T04:00:00Z'),
 ];
 const observations=optimizerObservations(assignments,facts,'2026-12-12T00:00:00Z');
 const all=aggregateOptimizerAnalytics(observations);
 assert.deepEqual(all.totals,{sends:2,opens:1,clicks:1,reads:0,openRate:.5,clickRate:.5,readRate:null});
 assert.equal(all.combinations.length,2);
 assert.equal(all.allocation.every(row=>row.combinations[0].share===1),true);
 assert.equal(aggregateOptimizerAnalytics(observations,'2026-12-03','2026-12-03','new').totals.clicks,1);
 assert.equal(aggregateOptimizerAnalytics(observations,undefined,undefined,'old').totals.clicks,0);
});
