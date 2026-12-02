#!/usr/bin/env node
import {runServiceWorker} from './ml-worker-runtime.mjs';
await runServiceWorker('ml',async()=>{
 const [predictions,recommendations,decisioning,warehouse]=await Promise.all([import('../lib/predictive-service.ts'),import('../lib/recommendation-service.ts'),import('../lib/decisioning-service.ts'),import('../lib/decisioning-feature-sync.ts')]);
 return [{name:'predictions',run:predictions.processPredictiveWork},{name:'recommendations',run:recommendations.processRecommendationWork},{name:'decisioningLearning',run:decisioning.processDecisioningLearning},{name:'decisioningFeatureSync',run:warehouse.processDecisioningFeatureSync}];
});
