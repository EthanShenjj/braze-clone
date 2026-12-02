import {goCreativeIssues,resolveGoActions,type GoCreative} from './decisioning-creatives.ts';

export type DecisioningTier='go'|'pro';
export type DecisioningAction={
 id:string;name:string;channel:'email'|'sms'|'push'|'iam'|'none';subject:string;body:string;
 ctaText:string;ctaUrl:string;imageUrl:string;sendHour:number;frequencyDays:number;subscriptionGroupId:string;
 offerId:string;itemId:string;cost:number;activeFrom:string;activeUntil:string;
 eligibility?:{featureKey:string;operator:'gte'|'lte'|'eq';value:number};
 creativeKey?:string;
 destination?:{kind:'campaign'|'canvas';id:string};
};
export type DecisioningFeature={key:string;source:'attribute'|'prediction'|'batch'|'warehouse';path:string;predictionId:string;defaultValue:number};
export type DecisioningConfig={
 tier:DecisioningTier;mode:'real'|'demo';segmentId:string;randomPercent:number;repeatDays:number;
 schedule:{frequencyDays:number;days:number[];hours:number[];timeZone:string;quietStart:string;quietEnd:string};
 objective:{type:'click'|'conversion'|'numeric'|'revenue';eventName:string;property:string;currency:string;horizonDays:number};
 actions:DecisioningAction[];features:DecisioningFeature[];dailyBudget:number|null;goCreatives?:GoCreative[];
};
export function defaultDecisioningAction():DecisioningAction{
 return {id:crypto.randomUUID(),name:'New creative',channel:'email',subject:'',body:'',ctaText:'',ctaUrl:'',imageUrl:'',sendHour:10,frequencyDays:1,subscriptionGroupId:'',offerId:'',itemId:'',cost:0,activeFrom:'',activeUntil:''};
}
export function defaultDecisioningConfig(tier:DecisioningTier='go'):DecisioningConfig{
 return {tier,mode:'real',segmentId:'',randomPercent:20,repeatDays:7,schedule:{frequencyDays:1,days:[0,1,2,3,4,5,6],hours:[10],timeZone:'UTC',quietStart:'21:00',quietEnd:'08:00'},objective:{type:tier==='go'?'click':'conversion',eventName:'',property:'',currency:'USD',horizonDays:tier==='go'?1:7},features:[],actions:[defaultDecisioningAction()],dailyBudget:null};
}
const number=(v:unknown,min:number,max:number)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const integer=(v:unknown,min:number,max:number)=>number(v,min,max)&&Number.isInteger(v);
const string=(v:unknown,max:number)=>typeof v==='string'&&v.length<=max;
const id=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,150}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
const ints=(v:unknown,max:number)=>Array.isArray(v)&&v.length<=max+1&&new Set(v).size===v.length&&v.every(x=>integer(x,0,max));
export function configIssues(c:DecisioningConfig,complete:boolean):string[]{
 if(!c||!['go','pro'].includes(c.tier)||!['real','demo'].includes(c.mode)||!c.schedule||!c.objective||!Array.isArray(c.features)||!Array.isArray(c.actions))return ['Provide a complete configuration object.'];
 const issues:string[]=[],s=c.schedule,o=c.objective,go=c.tier==='go';
 if(!string(c.segmentId,150)||complete&&c.mode==='real'&&!c.segmentId)issues.push('Choose an audience Segment.');
 if(!integer(c.randomPercent,5,95))issues.push('The Random group must be 5–95%.');
 if(!integer(c.repeatDays,0,365)||!integer(s.frequencyDays,1,365))issues.push('Choose a valid delivery frequency and repeat delay.');
 if(!ints(s.days,6)||!ints(s.hours,23)||complete&&(!s.days.length||!s.hours.length))issues.push('Choose allowed local days and hours.');
 try{if(!string(s.timeZone,100)||!s.timeZone)throw Error();new Intl.DateTimeFormat('en',{timeZone:s.timeZone});}catch{issues.push('Choose a valid IANA time zone.');}
 if(![s.quietStart,s.quietEnd].every(v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v)))issues.push('Quiet hours must be in HH:mm format.');
 if(!integer(o.horizonDays,1,60)||!['click','conversion','numeric','revenue'].includes(o.type)||go&&(o.type!=='click'||o.horizonDays!==1))issues.push('Go uses genuine clicks within 24 hours. Pro outcome windows span 1–60 days.');
 if(![o.eventName,o.property,o.currency].every(v=>string(v,160))||complete&&o.type!=='click'&&!o.eventName.trim()||complete&&['numeric','revenue'].includes(o.type)&&!o.property.trim()||o.type==='revenue'&&!/^[A-Z]{3}$/.test(o.currency))issues.push('Configure the outcome event, numeric property and currency.');
 if(c.dailyBudget!==null&&(!number(c.dailyBudget,0,1e12)||go))issues.push('Daily budgets require Pro and a nonnegative amount.');
 if(c.features.length>32||go&&c.features.length)issues.push('Pro supports up to 32 custom features.');
 if(c.features.some(f=>!f||!string(f.key,100)||!string(f.path,200)||!string(f.predictionId,150)||!['attribute','prediction','batch','warehouse'].includes(f.source)||!number(f.defaultValue,-1e12,1e12)||complete&&(!id(f.key)||f.source==='prediction'&&!f.predictionId||['attribute','warehouse'].includes(f.source)&&!f.path.trim()))||complete&&new Set(c.features.map(f=>f?.key)).size!==c.features.length)issues.push('Provide unique feature keys and valid source mappings.');
 const creativeIssues=goCreativeIssues(c,complete);
 issues.push(...creativeIssues);
 if(c.actions.length>256||complete&&!c.actions.length&&!c.goCreatives?.length)issues.push('Provide 1–256 authored actions.');
 const actions=go&&c.goCreatives?.length?(creativeIssues.length||!complete?[]:resolveGoActions(c)):c.actions;
 const seen=new Set<string>();
 for(const a of actions){
  if(!a||!id(a.id)||seen.has(a.id)){issues.push('Each action needs a unique ID.');break;}seen.add(a.id);
  if(![a.name,a.subject,a.ctaUrl,a.imageUrl,a.ctaText,a.offerId,a.itemId,a.subscriptionGroupId].every(v=>string(v,2048))||!string(a.body,50000)||!['email','push','iam','sms','none'].includes(a.channel)||!number(a.cost,0,1e12)||!integer(a.sendHour,0,23)||!integer(a.frequencyDays,1,365)){issues.push('Provide valid action fields, channel, hour, frequency and cost.');break;}
  if(a.destination!==undefined&&(go||a.channel==='none'||!a.destination||!['campaign','canvas'].includes(a.destination.kind)||!id(a.destination.id))){issues.push('Choose a supported API-triggered destination for a Pro message action.');break;}
  if(a.eligibility&&(go||!['gte','lte','eq'].includes(a.eligibility.operator)||!number(a.eligibility.value,-1e12,1e12)||!c.features.some(f=>f?.key===a.eligibility?.featureKey))){issues.push('Action eligibility requires a mapped Pro feature, operator and numeric threshold.');break;}
  if(go&&(a.channel!=='email'||a.cost||a.offerId||a.itemId||a.activeFrom||a.activeUntil||a.frequencyDays!==1||a.subscriptionGroupId)){issues.push('Go uses authored Email actions and shared frequency.');break;}
  if(![a.activeFrom,a.activeUntil].every(v=>string(v,48)&&(!v||Number.isFinite(Date.parse(v))))||a.activeFrom&&a.activeUntil&&Date.parse(a.activeFrom)>=Date.parse(a.activeUntil)){issues.push('Choose a valid action availability window.');break;}
  if([a.ctaUrl,a.imageUrl].some(url=>url&&!/^https:\/\//i.test(url)&&!url.startsWith('/api/message-assets/'))){issues.push('Creative destinations and images require HTTPS.');break;}
  const scheduled=a.channel==='none'||Array.isArray(s.hours)&&s.hours.includes(a.sendHour);
  const hasContent=a.channel==='none'||a.destination||a.body.trim()&&(a.channel!=='email'||a.subject.trim())&&(a.channel!=='sms'||a.subscriptionGroupId);
  if(complete&&(!a.name.trim()||!scheduled||!hasContent)){issues.push('Provide authored content, a valid delivery hour and the required channel settings.');break;}
 }
 return issues;
}
