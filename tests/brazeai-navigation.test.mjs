import test from 'node:test';
import assert from 'node:assert/strict';
import {pageFromPath,routeForPage} from '../lib/navigation.ts';
import {audienceWorkspaceId} from '../lib/audience-navigation.ts';
import {audienceRuleDefinition} from '../lib/audience-rule-schema.ts';
import {campaignAudienceFieldKind} from '../lib/campaign-audience-model.ts';

test('suite routes restore the correct feature and preserve existing catalog/event URLs',()=>{
 for(const suffix of ['', '/new','/model-1'])assert.equal(pageFromPath('/analytics/predictive-churn'+suffix),'predictive-churn');
 for(const suffix of ['', '/new','/model-1'])assert.equal(pageFromPath('/content/item-recommendations'+suffix),'item-recommendations');
 for(const suffix of ['', '/new','/agent-1'])assert.equal(pageFromPath('/decisioning_studio/agents/workspace-a'+suffix),'ai-decisioning');
 assert.equal(pageFromPath('/analytics/predictive-events/model-1'),'predictive-events');
 assert.equal(pageFromPath('/engagement/predictions/model-1/local'),'catalogs');
 assert.equal(audienceWorkspaceId('/engagement/predictions/model-1/workspace-b',new URLSearchParams()),'workspace-b');
 assert.equal(routeForPage('predictive-churn'),'/analytics/predictive-churn');
 assert.equal(routeForPage('item-recommendations'),'/content/item-recommendations');
 assert.equal(audienceWorkspaceId('/decisioning_studio/agents/workspace-a/agent-1',new URLSearchParams()),'workspace-a');
 assert.equal(audienceWorkspaceId('/decisioning_studio/agents/workspace-a',new URLSearchParams('workspace=override')),'override');
});
test('Churn Risk Score exposes numeric range and missing-value operators',()=>{
 assert.equal(campaignAudienceFieldKind('churn_risk_score'),'number');
 const definition=audienceRuleDefinition('churn_risk_score');assert.equal(definition.kind,'number');
 assert.ok(definition.operators.some(o=>o.id==='between'));assert.ok(definition.operators.some(o=>o.id==='not_exists'));
});
