#!/usr/bin/env node
import {runServiceWorker} from './ml-worker-runtime.mjs';
await runServiceWorker('ml',async()=>{
 const [predictions,recommendations,decisioning]=await Promise.all([import('../lib/predictive-service.ts'),import('../lib/recommendation-service.ts'),import('../lib/decisioning-service.ts')]);
 return [{name:'predictions',run:predictions.processPredictiveWork},{name:'recommendations',run:recommendations.processRecommendationWork},{name:'decisioningLearning',run:decisioning.processDecisioningLearning}];
});
