#!/usr/bin/env node
import {runServiceWorker} from './ml-worker-runtime.mjs';
await runServiceWorker('decisioning',async()=>{
 const {processDecisioningWork}=await import('../lib/decisioning-service.ts');return[{name:'dispatch',run:processDecisioningWork}];
});
