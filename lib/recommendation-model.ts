import {MLRuntimeError} from './ml-common';

export const recommendationTypes = ['personalized','most_popular','most_recent','trending'] as const;
export type RecommendationType = typeof recommendationTypes[number];
export type RecommendationConfig = {
  workspaceId:string; catalogId:string; selectionName:string; recommendationType:RecommendationType|'';
  trackingType:'purchase_object'|'order_placed'|'custom_event'|'purchase_event'; propertyName:string;
  eventName:string; excludePriorInteractions:boolean; sampling:boolean; plan:'free'|'pro';
};
export type RecommendationEvent = {userId:string;itemId:string;at:string};
export type RecommendationModel = {
  id:string; type:'recommendations'; name:string; description:string; status:string; updatedAt:string;
  data:RecommendationConfig; versionId:string|null; generationId:string|null; revision:number;
  lastTrainedAt:string|null; lastRefreshedAt:string|null; nextTrainAt:string|null; nextRefreshAt:string|null; error:string|null;
};
export const day = 86_400_000;
export function calendarMonths(at:string,months:number){
  const date=new Date(at),dateOfMonth=date.getUTCDate();
  date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+months);
  const end=new Date(date);end.setUTCMonth(end.getUTCMonth()+1,0);
  date.setUTCDate(Math.min(dateOfMonth,end.getUTCDate()));return date.toISOString();
}
export function workspaceRecommendationPlan(workspaceId:string):'free'|'pro' {
  let overrides:Record<string,unknown>;
  try {
    overrides=JSON.parse(process.env.BRAZE_RECOMMENDATION_WORKSPACE_PLANS??'{}');
    if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))throw new Error();
  }catch{throw new MLRuntimeError('Configure BRAZE_RECOMMENDATION_WORKSPACE_PLANS as a JSON object.',503);}
  const plan=Object.hasOwn(overrides,workspaceId)?overrides[workspaceId]:process.env.BRAZE_RECOMMENDATION_PLAN??'pro';
  if(plan!=='free'&&plan!=='pro')throw new MLRuntimeError('Configure the workspace recommendation plan as free or pro.',503);
  return plan;
}
export function recommendationConfig(input:unknown,workspaceId:string):RecommendationConfig {
  if(input!==undefined&&(!input||typeof input!=='object'||Array.isArray(input)))throw new MLRuntimeError('Provide a recommendation configuration.');
  const value=(input??{}) as Record<string,unknown>;
  const type=value.recommendationType==='recently_viewed'?'most_recent':value.recommendationType??'';
  const tracking=value.trackingType??'purchase_object';
  if(type!==''&&!recommendationTypes.includes(type as RecommendationType))throw new MLRuntimeError('Choose a valid recommendation type.');
  if(!['purchase_object','order_placed','custom_event','purchase_event'].includes(String(tracking)))throw new MLRuntimeError('Choose a valid interaction source.');
  const string=(key:string,fallback='')=>{const v=value[key]??fallback;if(typeof v!=='string'||v.length>500)throw new MLRuntimeError('Invalid '+key+'.');return v.trim();};
  for(const key of ['excludePriorInteractions','sampling'])if(value[key]!==undefined&&typeof value[key]!=='boolean')throw new MLRuntimeError('Choose a boolean for '+key+'.');
  return{workspaceId,catalogId:string('catalogId'),selectionName:string('selectionName'),recommendationType:type as RecommendationConfig['recommendationType'],trackingType:tracking as RecommendationConfig['trackingType'],propertyName:string('propertyName',tracking==='order_placed'?'products[].product_id':'product_id'),eventName:string('eventName'),excludePriorInteractions:type==='personalized'&&value.excludePriorInteractions===true,sampling:value.sampling===true,plan:workspaceRecommendationPlan(workspaceId)};
}
export function validateBuild(config:RecommendationConfig){
  if(!config.recommendationType||!config.catalogId)throw new MLRuntimeError('Choose a recommendation type and catalog before building.');
  if(config.trackingType==='purchase_event')throw new MLRuntimeError('Confirm whether this legacy mapping denotes a purchase object, order or custom event.');
  if(config.trackingType==='custom_event'&&!config.eventName)throw new MLRuntimeError('Choose a custom event name.');
  if(!/^[\w-]+(?:\[\])?(?:\.[\w-]+(?:\[\])?)*$/.test(config.propertyName))throw new MLRuntimeError('Choose a valid item ID property path.');
}
export function nextDates(config:RecommendationConfig,at:string){
  return{nextTrainAt:config.plan==='free'?calendarMonths(at,1):new Date(Date.parse(at)+7*day).toISOString(),nextRefreshAt:['personalized','most_recent'].includes(config.recommendationType)?new Date(Date.parse(at)+(config.plan==='free'?7:1)*day).toISOString():null};
}
