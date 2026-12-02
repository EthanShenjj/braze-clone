import test from 'node:test';
import assert from 'node:assert/strict';
import {renderBrazeLiquid,recommendationLiquidObject} from '../lib/email-liquid.ts';
import {resolveLiquidPreview} from '../lib/email-editor-model.ts';
import {smsPersonalizationSnippet} from '../lib/sms-composer-model.ts';
const source='{% assign items = {{product_recommendation.${Top Picks}}} %}{% for item in items %}{{item.name}}:{{item.price}};{% endfor %}';
test('official recommendation object and nested assignment resolve on demand in SMS and email',()=>{
 let calls=0;const resolve=name=>{calls++;assert.equal(name,'Top Picks');return[{id:'p',name:'Book',price:9}];};
 assert.equal(renderBrazeLiquid(source,{}, {product_recommendation:recommendationLiquidObject(resolve)}),'Book:9;');
 assert.equal(resolveLiquidPreview(source,{user_id:'u'},'en',{resolveRecommendation:resolve},true),'Book:9;');
 assert.equal(calls,2);
});
test('only an evaluated recommendation is resolved, and a referenced failure aborts strict rendering',()=>{
 const resolve=()=>{throw new Error('Model training failed');};
 const variables={product_recommendation:recommendationLiquidObject(resolve)};
 assert.equal(renderBrazeLiquid('Plain message',{},variables),'Plain message');
 assert.equal(renderBrazeLiquid('{% if false %}{{product_recommendation.${Broken}}}{% endif %}Safe',{},variables),'Safe');
 assert.throws(()=>renderBrazeLiquid(source,{},variables),/training failed/);
 assert.throws(()=>resolveLiquidPreview(source,{user_id:'u'},'en',{resolveRecommendation:resolve},true),/training failed/);
});
test('composer uses official product recommendation rather than a Catalog Selection alias',()=>{
 assert.match(smsPersonalizationSnippet('Item Recommendation','Top Picks'),/product_recommendation/);
});
test('published recommendation variables render consistently in Push and IAM payloads',async()=>{
 const {compilePush}=await import('../lib/channel-message-model.ts');
 const {prepareInAppPreview}=await import('../lib/in-app-runtime.ts');
 const {defaultGlobal,defaultPage}=await import('../lib/in-app-model.ts');
 const variables={product_recommendation:recommendationLiquidObject(()=>[{id:'book',name:'Book',price:9}])};
 assert.equal(compilePush({channel:'push',subject:'Discover',body:source,config:{}},{},variables).platforms[0].body,'Book:9;');
 const variant={id:'v',name:'Reco',accessibilityLanguage:'en',global:{...defaultGlobal},pages:[{...defaultPage(),body:source}],keyValuePairs:[]};
 assert.equal(prepareInAppPreview(variant,{},variables).pages[0].body,'Book:9;');
});
