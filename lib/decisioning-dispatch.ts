import 'server-only';
import {createHash} from 'node:crypto';
import {decisioningCanvasChannels,decisioningCanvasRun,decisioningChannelEligible,getCampaign,getCanvas,getResource,getUser,listCampaigns,listCanvases,upsertCampaign,launchCampaign,predictiveDatabase,triggerDecisioningCanvas,type CampaignRecord} from './braze-store';
import {resolveEligibleCatalogItem} from './catalog-eligibility';
import {defaultGlobal,defaultPage} from './in-app-model';
import {isRealPredictiveRecord} from './predictive-data';
import {escapeHtml} from './email-editor-model';

import {inQuietHours} from './campaign-scheduling';
import type {DecisioningAction} from './decisioning-model';

export type DecisionMessageAction={id:string;name:string;channel:string;subject?:string;body?:string;ctaText?:string;ctaUrl?:string;imageUrl?:string;subscriptionGroupId?:string;offerId?:string;itemId?:string;destination?:DecisioningAction['destination']};
export type DecisionDispatchInput={workspaceId:string;agentId:string;decisionId:string;dispatchId:string;userId:string;action:DecisionMessageAction;expectedCampaignId?:string;at?:string};
export type DecisionDispatchResult={status:string;accepted:boolean;providerId?:string;messageEventId?:string;reason?:string;canvasRunId?:string};
export function decisioningCampaignId(agentId:string,action:DecisionMessageAction){
 if(action.destination)return action.destination.id;
 return 'cmp_ai_'+createHash('sha256').update(JSON.stringify([agentId,action])).digest('hex').slice(0,24);
}
const channels=['email','sms','push','iam'] as const;
type DecisionChannel=(typeof channels)[number];
function supportedChannel(channel:string):channel is DecisionChannel{
 return channels.some(value=>value===channel);
}
function isBindableCampaign(campaign:CampaignRecord,workspaceId:string){
 return String(campaign.config.workspaceId??'local')===workspaceId&&campaign.status==='Active'&&campaign.schedule==='API-triggered'&&supportedChannel(campaign.channel)&&!campaign.config.decisioning;
}
export function resolveDecisioningDestination(workspaceId:string,action:DecisionMessageAction){
 const reference=action.destination;
 if(!reference||!supportedChannel(action.channel))return null;
 if(reference.kind==='campaign'){
  const campaign=getCampaign(reference.id);
  if(campaign&&isBindableCampaign(campaign,workspaceId)&&campaign.channel===action.channel)return {kind:'campaign' as const,campaign};
 }
 if(reference.kind==='canvas'){
  const canvas=getCanvas(reference.id);
  if(canvas?.workspaceId===workspaceId&&canvas.status==='Active'&&canvas.wizard.entry.type==='api'){
   const groups=decisioningCanvasChannels(canvas.id,workspaceId).filter(node=>node.channel===action.channel).map(node=>node.subscriptionGroupId);
   if(groups.length)return {kind:'canvas' as const,canvas,groups:[...new Set(groups)]};
  }
 }
 return null;
}
export function decisioningDestinations(workspaceId:string){
 const campaigns=listCampaigns({status:'Active',limit:1000,workspaceId}).data.filter(campaign=>isBindableCampaign(campaign,workspaceId)).map(({id,name,channel})=>({id,name,channel}));
 const canvases=listCanvases(workspaceId).filter(canvas=>canvas.status==='Active'&&canvas.wizard.entry.type==='api').map(canvas=>({id:canvas.id,name:canvas.name,channels:[...new Set(decisioningCanvasChannels(canvas.id,workspaceId).map(node=>node.channel).filter(supportedChannel))]})).filter(canvas=>canvas.channels.length>0);
 return {campaigns,canvases};
}
export function decisioningActionChannelEligible(workspaceId:string,userId:string,action:DecisionMessageAction){
 if(!supportedChannel(action.channel))return false;
 const channel=action.channel;
 if(!action.destination)return decisioningChannelEligible(workspaceId,userId,channel,action.subscriptionGroupId);
 const target=resolveDecisioningDestination(workspaceId,action);
 if(!target)return false;
 if(target.kind==='campaign')return decisioningChannelEligible(workspaceId,userId,channel,String(target.campaign.config.subscriptionGroupId??''),{campaign:target.campaign});
 return target.groups.some(group=>decisioningChannelEligible(workspaceId,userId,channel,group,{tags:target.canvas.tags}));
}
function boundDecisionClaimed(input:DecisionDispatchInput,ownerId:string){
 const row=predictiveDatabase().prepare(`SELECT d.action_json FROM decisioning_decisions d
  JOIN decisioning_versions v ON v.id=d.version_id AND v.workspace_id=d.workspace_id AND v.agent_id=d.agent_id
  JOIN resources a ON a.id=d.agent_id AND a.status='Active' AND json_extract(a.data_json,'$.versionId')=d.version_id
  WHERE d.id=? AND d.workspace_id=? AND d.agent_id=? AND d.user_id=? AND d.dispatch_id=? AND d.expected_campaign_id=? AND d.state='sending' AND d.lease_until>?
  AND json_extract(v.config_json,'$.tier')='pro' AND json_extract(v.config_json,'$.mode')='real'`)
  .get(input.decisionId,input.workspaceId,input.agentId,input.userId,input.dispatchId,ownerId,new Date().toISOString());
 return Boolean(row&&row.action_json===JSON.stringify(input.action));
}
function fact(input:DecisionDispatchInput):DecisionDispatchResult|null{
 const row=predictiveDatabase().prepare(`SELECT id,event_type,data_json FROM message_events WHERE campaign_id=? AND user_id=? AND channel=? AND json_extract(data_json,'$.workspaceId')=? AND json_extract(data_json,'$.runtimeDispatchId')=? AND json_extract(data_json,'$.decisioning.agentId')=? AND json_extract(data_json,'$.decisioning.decisionId')=? AND COALESCE(json_extract(data_json,'$.external'),0)<>1 ORDER BY CASE WHEN event_type IN ('accepted','delivered') THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 1`).get(decisioningCampaignId(input.agentId,input.action),input.userId,input.action.channel,input.workspaceId,input.dispatchId,input.agentId,input.decisionId) as {id:string;event_type:string;data_json:string}|undefined;
 if(!row)return null;
 const data=JSON.parse(row.data_json) as {delivery?:{providerId?:string;reason?:string};error?:string;canvasRunId?:string};
 const run=input.action.destination?.kind==='canvas'?decisioningCanvasRun(input.dispatchId,input.workspaceId,input.agentId,input.decisionId,input.action.destination.id,input.userId):undefined;
 if(input.action.destination?.kind==='canvas'&&(!run||data.canvasRunId!==run.id))return null;
 return{status:row.event_type==='queued'&&run?'available':row.event_type,accepted:['accepted','delivered'].includes(row.event_type),messageEventId:row.id,providerId:data.delivery?.providerId,reason:data.error??data.delivery?.reason,...(run?{canvasRunId:run.id}:{})};
}
/** Adapter to the existing executor. Preparation and SDK availability are explicit non-exposures. */
export async function dispatchDecision(input:DecisionDispatchInput):Promise<DecisionDispatchResult>{
 const reject=(reason:string,status='rejected'):DecisionDispatchResult=>({status,accepted:false,reason});
 if(!input.dispatchId||input.dispatchId.length>200||/[^\x21-\x7e]/.test(input.dispatchId))return reject('Provide a valid dispatch ID.');
 if(input.at&&(!Number.isFinite(Date.parse(input.at))||Math.abs(Date.now()-Date.parse(input.at))>60_000))return reject('Dispatch clock differs from the current server clock.','deferred');
 const agent=getResource(input.agentId),user=getUser(input.userId);
 if(!agent||agent.type!=='ai-decisioning'||String(agent.data.workspaceId??'local')!==input.workspaceId||!user||String(user.attributes.workspaceId??user.attributes.workspace_id??'local')!==input.workspaceId)return reject('Agent and user must belong to this workspace.');
 if(agent.status!=='Active')return reject('The agent is not active.');
 const config=agent.data.config as {mode?:string;tier?:string}|undefined;
 if(config?.mode==='demo'||!isRealPredictiveRecord(user.attributes))return reject('Demo users and agents cannot use the live executor.');
 const campaignId=decisioningCampaignId(input.agentId,input.action);
 if(input.expectedCampaignId!==undefined&&input.expectedCampaignId!==campaignId)return reject('Decision owner does not match its published creative campaign.');
 const prior=fact(input);if(prior)return prior;
 const action=input.action;if(action.channel==='none')return reject('The selected action is no send.','no_send');
 if(!['email','sms','push','iam'].includes(action.channel))return reject('Unsupported decisioning channel.');
 for(const url of [action.ctaUrl,action.imageUrl])if(url&&!/^https:\/\//i.test(url)&&!url.startsWith('/api/message-assets/'))return reject('Use HTTPS for creative destinations and images.');
 const existing=getCampaign(campaignId);if(existing?.status==='Archived')return reject('The authored creative campaign was archived.');
 const itemReference=action.itemId??'';
 const itemId=itemReference?resolveEligibleCatalogItem(predictiveDatabase(),input.workspaceId,itemReference):'';
 if(itemId===null)return reject('Catalog item unavailable.','skipped');
 const metadata={agentId:input.agentId,decisionId:input.decisionId,dispatchId:input.dispatchId,offerId:action.offerId??'',itemId:itemReference,offer_id:action.offerId??'',item_id:itemId};
 const triggerProperties={offer_id:metadata.offer_id,item_id:itemId,item_reference:itemReference,decision_id:input.decisionId,dispatch_id:input.dispatchId};
 if(action.destination){
  if(config?.tier!=='pro'||!boundDecisionClaimed(input,campaignId))return reject('An active Pro decision is required to trigger a bound destination.');
  const target=resolveDecisioningDestination(input.workspaceId,action);
  if(!target)return reject('Choose an active API-triggered destination for this channel in this workspace.');
  if(!decisioningActionChannelEligible(input.workspaceId,input.userId,action))return reject('The current user is not eligible for this channel.','suppressed');
  if(target.kind==='canvas'){
   try{
    const run=triggerDecisioningCanvas(campaignId,{workspaceId:input.workspaceId,agentId:input.agentId,decisionId:input.decisionId,dispatchId:input.dispatchId,userId:input.userId,channel:action.channel,metadata},triggerProperties);
    return fact(input)??{status:!run.entered?'suppressed':run.completed>=run.entered?'skipped':'available',accepted:false,canvasRunId:run.id,
     reason:!run.entered?'The user did not match the Canvas entry rules.':run.completed>=run.entered?'The Canvas completed without a qualifying message.':'Waiting for Canvas delivery.'};
   }catch(error){return reject(error instanceof Error?error.message:'Canvas entry failed.','failed');}
  }
  const saved=target.campaign;
  const delivery=(saved.config.delivery??{}) as Record<string,unknown>;
  const zone=String(user.attributes.time_zone??user.attributes.timezone??delivery.timezone??'UTC');
  if(inQuietHours(new Date(),delivery,['Company time','User local time'].includes(zone)?'UTC':zone))return reject('The Campaign is within quiet hours.','deferred');
  try{
   await launchCampaign(saved.id,saved.id,{...saved,status:'Draft',config:{...saved.config,decisioning:metadata,runtimeDispatchId:input.dispatchId,triggerProperties,delivery:{...delivery,quietHours:false}}},input.userId,input.dispatchId);
   return fact(input)??reject('The user did not match the Campaign audience.','suppressed');
  }catch(error){return reject(error instanceof Error?error.message:'Message dispatch failed.','failed');}
 }
 const baseConfig:Record<string,unknown>={workspaceId:input.workspaceId,controlGroup:0,frequencyCapping:true,subscribeEligibility:'subscribed',runtimeDispatchId:input.dispatchId,decisioning:metadata,triggerProperties,delivery:{timing:'now',frequencyCapping:true},subscriptionGroupId:action.subscriptionGroupId||undefined};
 let body=action.body??'';
 if(action.channel==='email'){
  const fallback=`${action.imageUrl?`<img src="${escapeHtml(action.imageUrl)}" alt=""/>`:''}${action.ctaUrl?`<a data-link-alias="decisioning_cta" href="${escapeHtml(action.ctaUrl)}">${escapeHtml(action.ctaText||'Learn more')}</a>`:''}`;
  if(fallback)body=/<\/body\s*>/i.test(body)?body.replace(/<\/body\s*>/i,close=>fallback+close):body+fallback;
 }
 if(action.channel==='sms')body+=action.ctaUrl?`\n${action.ctaText??''} ${action.ctaUrl}`:'';
 if(action.channel==='iam')baseConfig.iamVariants=[{id:'decisioning_creative',name:action.name,accessibilityLanguage:'en',global:{...defaultGlobal},pages:[{...defaultPage(),title:action.subject??'',body:action.body??'',imageUrl:action.imageUrl??'',buttons:action.ctaUrl?[{id:'cta',text:action.ctaText||'Learn more',behavior:'web_url',href:action.ctaUrl,style:'primary'}]:[]}],keyValuePairs:[]}];
 if(action.channel==='sms')baseConfig.channelValues={messageType:'SMS',appendStop:true,linkShortening:true};
 if(action.channel==='push')baseConfig.channelValues={platforms:['iOS','Android'],destination:action.ctaUrl??''};
 try{
  const authored=existing??upsertCampaign({id:campaignId,name:`${agent.name} · ${action.name}`,channel:action.channel as CampaignRecord['channel'],status:'Draft',schedule:'One time',subject:action.subject??'',body,config:baseConfig});
  const message:CampaignRecord={...authored,status:'Draft',subject:action.subject??'',body,config:{...authored.config,...baseConfig}};
  await launchCampaign(campaignId,undefined,message,input.userId,input.dispatchId);
  return fact(input)??reject('The current user is not eligible for this channel.');
 }catch(error){return reject(error instanceof Error?error.message:'Message dispatch failed.','failed');}
}
