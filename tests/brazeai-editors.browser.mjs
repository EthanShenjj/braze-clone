// Run against a disposable local Next.js server with PLAYWRIGHT_MODULE pointing
// to playwright or playwright-core. CHROME_CDP can select an isolated Chrome.
import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultDecisioningConfig} from '../lib/decisioning-model.ts';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const browser=process.env.CHROME_CDP?await chromium.connectOverCDP(process.env.CHROME_CDP):await chromium.launch();
const base=process.env.BRAZE_TEST_ORIGIN??'http://127.0.0.1:3248';
const ws='editor-regressions';
const agentUrl=`${base}/decisioning_studio/agents/${ws}/agent-a?locale=en`;
const recUrl=id=>`${base}/content/item-recommendations/${id}?workspace=${ws}&locale=en`;

async function browserPage(t){
 const context=await browser.newContext();
 t.after(()=>context.close());
 const page=await context.newPage();
 page.setDefaultTimeout(12000);
 return page;
}
function reply(route,data,status=200){return route.fulfill({status,json:data});}
async function agentPage(t,status='Active'){
 const page=await browserPage(t);
 let row={id:'agent-a',name:'Original draft',description:'Original description',status,versionId:'v1',updatedAt:'2026-12-01T10:00:00.001Z',data:{config:defaultDecisioningConfig()}};
 const calls=[];
 let reads=0;
 await page.route('**/api/decisioning**',async route=>{
  const {pathname}=new URL(route.request().url());
  if(route.request().method()==='GET'){
   if(pathname.endsWith('/agent-a')){reads++;return reply(route,row);}
   return reply(route,{agents:[row],segments:[],subscriptionGroups:[],runtime:{available:true}});
  }
  const input=route.request().postDataJSON();calls.push({pathname,input});
  if(pathname.endsWith('/run'))return reply(route,{processed:1,planned:0,results:[{id:'d1',state:'no_send'}]});
  if(pathname.endsWith('/preview'))return input.userId==='known'?reply(route,{cohort:'Random',candidates:[{actionName:'Known candidate',probability:1}]}):reply(route,{error:'User missing'},404);
  if(input.expectedUpdatedAt!==row.updatedAt)return reply(route,{error:'The agent changed. Refresh before saving or running this action.'},409);
  row={...row,status:input.action==='pause'?'Paused':row.status,updatedAt:'2026-12-01T10:00:03.000Z'};
  return reply(route,row);
 });
 await page.goto(agentUrl);
 await page.getByRole('heading',{name:'Original draft',exact:true}).waitFor();
 return {page,calls,getReads:()=>reads,change:updates=>{row={...row,...updates};}};
}
test('run dispatch pass targets the open agent and reports its outcome',async t=>{
 const {page,calls}=await agentPage(t);
 await page.getByRole('button',{name:'Run dispatch pass'}).click();
 assert.deepEqual(calls.find(call=>call.pathname.endsWith('/run'))?.input,{workspaceId:ws,agentId:'agent-a',limit:1});
 await page.getByText(/no.send/i).last().waitFor();
});
test('paused agents cannot start a dispatch pass',async t=>{
 const {page}=await agentPage(t,'Paused');
 assert.equal(await page.getByRole('button',{name:'Run dispatch pass'}).isDisabled(),true);
});
test('polling cannot let a lifecycle action advance a stale form revision',async t=>{
 const {page,calls,change,getReads}=await agentPage(t);
 const name=page.getByLabel('Name',{exact:true});
 await name.fill('Unsaved local edit');
 const reads=getReads();
 change({name:'Concurrent edit',updatedAt:'2026-12-01T10:00:02.000Z'});
 await page.getByRole('heading',{name:'Concurrent edit',exact:true}).waitFor();
 assert.ok(getReads()>reads);
 assert.equal(await name.inputValue(),'Unsaved local edit');
 await page.getByRole('button',{name:'Pause',exact:true}).click();
 assert.equal(calls.find(call=>call.pathname.endsWith('/actions'))?.input.expectedUpdatedAt,'2026-12-01T10:00:00.001Z');
 await page.getByRole('button',{name:'Reload saved configuration'}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('input')].some(input=>input.value==='Concurrent edit'));
});
test('decision preview is cleared on a different user and remains cleared on failure',async t=>{
 const {page}=await agentPage(t);
 const user=page.getByLabel('Workspace user ID');
 await user.fill('known');
 const explain=page.getByRole('button',{name:'Explain candidates'});
 await explain.click();
 await page.getByText('Known candidate').waitFor();
 await user.fill('missing');
 assert.equal(await page.getByText('Known candidate').count(),0);
 await explain.click();
 await page.getByRole('alert').getByText('User missing').waitFor();
 assert.equal(await page.getByText('Known candidate').count(),0);
});

async function recommendationPage(t,id){
 const page=await browserPage(t),calls=[];
 const row={id:'reco-a',name:'Original recommendation',description:'',status:id==='new'?'Draft':'Active',updatedAt:'2026-12-01T10:00:00.001Z',data:{catalogId:'catalog-a',recommendationType:'most_popular',trackingType:'purchase_object',propertyName:'product_id',plan:'pro'}};
 let builds=0;
 await page.route('**/api/recommendations**',async route=>{
  const {pathname}=new URL(route.request().url()),method=route.request().method();
  if(method==='GET')return reply(route,pathname.endsWith('/reco-a')?row:{recommendations:[],catalogs:[{id:'catalog-a',name:'Demo catalog'}],events:[],runtime:{available:true},plan:'pro'});
  const input=route.request().postDataJSON();calls.push({pathname,method,input});
  if(pathname.endsWith('/actions'))return ++builds===1?reply(route,{error:'Insufficient history'},400):reply(route,row);
  if(pathname.endsWith('/preview'))return input.userId==='known'?reply(route,{items:[{id:'item-a',name:'Known rank'}]}):reply(route,{error:'User missing'},404);
  return reply(route,row);
 });
 await page.route('**/api/catalogs/catalog-a/selections?*',route=>reply(route,{data:[]}));
 await page.goto(recUrl(id));
 return {page,calls};
}
test('failed first build keeps its saved ID on retry',async t=>{
 const {page,calls}=await recommendationPage(t,'new');
 await page.getByRole('textbox',{name:/name/i}).first().fill('My recommendation');
 await page.getByRole('button',{name:'Continue'}).click();
 await page.getByRole('combobox').filter({has:page.getByRole('option',{name:'Demo catalog'})}).selectOption('catalog-a');
 await page.getByRole('button',{name:'Continue'}).click();
 const build=page.getByRole('button',{name:'Build Recommendation',exact:true});
 await build.click();
 await page.getByRole('alert').getByText('Insufficient history').waitFor();
 await build.click();
 await page.waitForFunction(()=>location.pathname.endsWith('/reco-a'));
 assert.deepEqual(calls.filter(call=>call.pathname==='/api/recommendations'&&call.method==='POST').length,1);
 assert.equal(calls.filter(call=>call.pathname.endsWith('/reco-a/actions')).length,2);
});
test('recommendation preview is cleared on a different user and remains cleared on failure',async t=>{
 const {page}=await recommendationPage(t,'reco-a');
 const user=page.getByLabel('User ID',{exact:true});
 await user.fill('known');
 const preview=page.getByRole('button',{name:'Generate Preview'});
 await preview.click();
 await page.getByText('Known rank',{exact:true}).waitFor();
 await user.fill('missing');
 assert.equal(await page.getByText('Known rank',{exact:true}).count(),0);
 await preview.click();
 await page.getByRole('alert').getByText('User missing').waitFor();
 assert.equal(await page.getByText('Known rank',{exact:true}).count(),0);
});
test.after(()=>browser.close());
