import 'server-only';
import {createHash} from 'node:crypto';
import {getCampaign,getResource,getUser,upsertCampaign,launchCampaign,predictiveDatabase,type CampaignRecord} from './braze-store';
import {resolveEligibleCatalogItem} from './catalog-eligibility';
import {defaultGlobal,defaultPage} from './in-app-model';
import {isRealPredictiveRecord} from './predictive-data';
import {escapeHtml} from './email-editor-model';

export type DecisionMessageAction={id:string;name:string;channel:string;subject?:string;body?:string;ctaText?:string;ctaUrl?:string;imageUrl?:string;subscriptionGroupId?:string;offerId?:string;itemId?:string};
export type DecisionDispatchInput={workspaceId:string;agentId:string;decisionId:string;dispatchId:string;userId:string;action:DecisionMessageAction;expectedCampaignId?:string;at?:string};
export type DecisionDispatchResult={status:string;accepted:boolean;providerId?:string;messageEventId?:string;reason?:string};
export function decisioningCampaignId(agentId:string,action:DecisionMessageAction){
 return 'cmp_ai_'+createHash('sha256').update(JSON.stringify([agentId,action])).digest('hex').slice(0,24);
}
function fact(input:DecisionDispatchInput):DecisionDispatchResult|null{
 const row=predictiveDatabase().prepare(`SELECT id,event_type,data_json FROM message_events WHERE campaign_id=? AND user_id=? AND json_extract(data_json,'$.workspaceId')=? AND json_extract(data_json,'$.runtimeDispatchId')=? AND json_extract(data_json,'$.decisioning.agentId')=? AND json_extract(data_json,'$.decisioning.decisionId')=? ORDER BY CASE WHEN event_type IN ('accepted','delivered') THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 1`).get(decisioningCampaignId(input.agentId,input.action),input.userId,input.workspaceId,input.dispatchId,input.agentId,input.decisionId) as {id:string;event_type:string;data_json:string}|undefined;
 if(!row)return null;const data=JSON.parse(row.data_json) as {delivery?:{providerId?:string;reason?:string};error?:string};
 return{status:row.event_type,accepted:['accepted','delivered'].includes(row.event_type),messageEventId:row.id,providerId:data.delivery?.providerId,reason:data.error??data.delivery?.reason};
}
/** Adapter to the existing executor. Preparation and SDK availability are explicit non-exposures. */
export async function dispatchDecision(input:DecisionDispatchInput):Promise<DecisionDispatchResult>{
 const reject=(reason:string,status='rejected'):DecisionDispatchResult=>({status,accepted:false,reason});
 if(!input.dispatchId||input.dispatchId.length>200||/[^\x21-\x7e]/.test(input.dispatchId))return reject('Provide a valid dispatch ID.');
 if(input.at&&(!Number.isFinite(Date.parse(input.at))||Math.abs(Date.now()-Date.parse(input.at))>60_000))return reject('Dispatch clock differs from the current server clock.','deferred');
 const agent=getResource(input.agentId),user=getUser(input.userId);
 if(!agent||agent.type!=='ai-decisioning'||String(agent.data.workspaceId??'local')!==input.workspaceId||!user||String(user.attributes.workspaceId??user.attributes.workspace_id??'local')!==input.workspaceId)return reject('Agent and user must belong to this workspace.');
 if(agent.status!=='Active')return reject('The agent is not active.');
 const config=agent.data.config as {mode?:string}|undefined;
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
 const baseConfig:Record<string,unknown>={workspaceId:input.workspaceId,controlGroup:0,frequencyCapping:true,subscribeEligibility:'subscribed',runtimeDispatchId:input.dispatchId,decisioning:metadata,triggerProperties:{offer_id:metadata.offer_id,item_id:itemId,item_reference:itemReference},delivery:{timing:'now',frequencyCapping:true},subscriptionGroupId:action.subscriptionGroupId||undefined};
 let body=action.body??'';
 if(action.channel==='email')body+=`${action.imageUrl?`<img src="${escapeHtml(action.imageUrl)}" alt=""/>`:''}${action.ctaUrl?`<a data-link-alias="decisioning_cta" href="${escapeHtml(action.ctaUrl)}">${escapeHtml(action.ctaText||'Learn more')}</a>`:''}`;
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
