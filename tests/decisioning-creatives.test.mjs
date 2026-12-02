import assert from 'node:assert/strict';
import test from 'node:test';
import {defaultDecisioningConfig} from '../lib/decisioning-model.ts';
import {defaultGoCreative,goCreativeIssues,resolveGoActions} from '../lib/decisioning-creatives.ts';

test('Go combines independent subject, CTA and image selections across send hours with stable action identities',()=>{
 const config=defaultDecisioningConfig('go');
 config.schedule.hours=[9,15];
 const creative={...defaultGoCreative(),name:'Seasonal newsletter',subject:'Base subject',body:'<img src="{{ decisioning.image_url }}"><a href="{{ decisioning.cta_url }}">{{ decisioning.cta_text }}</a>',
  subjects:[{id:'first',value:'Plan your week'},{id:'second',value:'Your weekly picks'}],
  ctas:[{id:'early',text:'Shop <early>',url:'https://example.test/?campaign=a&source=b'},{id:'latest',text:'See the catalog',url:'https://example.test/catalog'}],
  images:[{id:'hero',value:'https://example.test/hero.jpg'},{id:'alt',value:'https://example.test/alt.jpg'}]};
 config.goCreatives=[creative];
 assert.deepEqual(goCreativeIssues(config,true),[]);
 const actions=resolveGoActions(config);
 assert.equal(actions.length,16);
 assert.equal(new Set(actions.map(action=>action.id)).size,16);
 const selected=actions.find(action=>action.subject==='Plan your week'&&action.sendHour===15&&action.body.includes('alt.jpg')&&action.body.includes('Shop &lt;early&gt;'));
 assert.ok(selected);
 assert.match(selected.body,/campaign=a&amp;source=b/);
 assert.match(selected.body,/data-link-alias="decisioning_cta"/);
 assert.equal(selected.ctaUrl,'');
 assert.equal(selected.imageUrl,'');
 const earlier=actions.find(action=>action.creativeKey===selected.creativeKey&&action.sendHour===9);
 assert.ok(earlier);
 assert.notEqual(earlier.id,selected.id);
 config.goCreatives=[{...creative,subjects:[...creative.subjects].reverse(),name:'New library label'}];
 assert.deepEqual(resolveGoActions(config).map(a=>a.id).sort(),actions.map(a=>a.id).sort());
});

test('Go retains legacy drafts and rejects expansions beyond the action limit',()=>{
 const config=defaultDecisioningConfig('go');
 assert.equal(resolveGoActions(config),config.actions);
 assert.deepEqual(goCreativeIssues(config,false),[]);
 const subjects=Array.from({length:32},(_,i)=>({id:`subject-${i}`,value:`Subject ${i}`}));
 config.goCreatives=[{...defaultGoCreative(),name:'Large creative',body:'<p>Email</p>',subjects}];
 config.schedule.hours=[8,9,10,11,12,13,14,15,16];
 assert.match(goCreativeIssues(config,true)[0],/256 combinations/);
 assert.deepEqual(resolveGoActions(config),[]);
 config.schedule.hours=[25];
 assert.match(goCreativeIssues(config,true)[0],/allowed send hours/);
 config.schedule.hours=[9];
 config.goCreatives[0].body='<img src="{{ decisioning.image_url }}">';
 assert.match(goCreativeIssues(config,true)[0],/image URL/);
});
