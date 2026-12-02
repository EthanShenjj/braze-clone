import test from 'node:test';
import assert from 'node:assert/strict';
import {pageFromPath,routeForPage} from '../lib/navigation.ts';
import {audienceWorkspaceId} from '../lib/audience-navigation.ts';
import {audienceRuleDefinition} from '../lib/audience-rule-schema.ts';
import {campaignAudienceFieldKind} from '../lib/campaign-audience-model.ts';

test('predictive list, creation and detail routes restore without replacing item recommendation routes',()=>{
 for(const path of ['/analytics/predictive-events','/analytics/predictive-events/new','/analytics/predictive-events/pred_example','/engagement/predictions/predictions/workspace-2'])assert.equal(pageFromPath(path),'predictive-events');
 assert.equal(routeForPage('predictive-events'),'/analytics/predictive-events');
 assert.equal(pageFromPath('/engagement/predictions/res_recommendation/workspace-2'),'catalogs');
 assert.equal(audienceWorkspaceId('/engagement/predictions/predictions/workspace-2',new URLSearchParams()),'workspace-2');
 assert.equal(audienceWorkspaceId('/engagement/predictions/predictions/workspace-2',new URLSearchParams('workspace=explicit')),'explicit');
});
test('predictive filters retain numerical score and categorical likelihood semantics',()=>{
 assert.equal(audienceRuleDefinition('event_likelihood_score').kind,'number');
 assert.equal(campaignAudienceFieldKind('event_likelihood_score'),'number');
 assert.ok(audienceRuleDefinition('event_likelihood_score').operators.some(o=>o.id==='between'));
 assert.deepEqual(audienceRuleDefinition('event_likelihood_category').options.map(o=>o.id),['low','medium','high']);
 assert.ok(audienceRuleDefinition('event_likelihood_category').operators.some(o=>o.id==='not_exists'));
});
