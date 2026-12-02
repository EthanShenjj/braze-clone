import type {AudienceGroup} from './campaign-shared';

export type PredictiveKind='event'|'churn';
export type ChurnDefinition={
 operator:'AND'|'OR';
 rules:{id:string;action:'do'|'do_not';eventType:'session'|'purchase'|'order'|'custom'|'uninstall';eventName:string}[];
};
export type PredictiveMode='full'|'preview'|'demo';
export type PredictiveStatus='Draft'|'Collecting'|'Training'|'Active'|'Failed'|'Archived';
export type PredictiveDefinition={eventType:'purchase'|'custom'|'order';eventName:string;windowDays:number;audience:AudienceGroup[];fullFilter:boolean;churn?:ChurnDefinition;schedule:{frequency:'daily'|'weekly'|'monthly';monthDay?:number;hour:number;minute:number;weekday:number;timeZone:string}};
export type PredictiveModel={id:string;kind:PredictiveKind;workspaceId:string;name:string;description:string;mode:PredictiveMode;status:PredictiveStatus;definition:PredictiveDefinition;definitionRevision:number;updatedAt:string;createdAt:string;lastTrainedAt:string|null;lastScoredAt:string|null;nextScoreAt:string|null;nextTrainAt:string|null;generationId:string|null;versionId:string|null;error:string|null;scoreCount:number;collectionDueAt:string|null};
export type PredictiveValidation={userId:string;score:number;label:number;observedAt:string};
export type PredictiveAnalytics={definition?:PredictiveDefinition;buckets:{min:number;max:number;count:number}[];categories:{low:number;medium:number;high:number};quality:{value:number|null;label:string;formula:string};auc:number|null;correlations:{name:string;count:number;ratio:number}[];validationMode:'user_holdout'|'out_of_time'|null;validation:PredictiveValidation[];validationCount:number;trainCount:number;positive:number;negative:number;dataCutoff:string|null;trainingInterval?:{observedAt:string;labelEnd:string};validationInterval?:{observedAt:string;labelEnd:string};featureNames:string[];engine?:string;parameters?:Record<string,unknown>;selected?:{count:number;percentage:number;validationCount:number;expectedTruePositive:number|null;expectedFalsePositive:number|null};backtest?:{generationId:string|null;versionId:string|null;scoredAt:string|null;windowEnd:string|null;mature:number;positive:number;pending:number;selection:{minScore:number;maxScore:number;maxExclusive:boolean;count:number;actualPositive:number|null;actualNegative:number|null;expectedPositive:number|null;expectedNegative:number|null;validationCount:number}};};
export class PredictiveError extends Error {status:number;constructor(message:string,status=400){super(message);this.name='PredictiveError';this.status=status;}}
export const PREDICTIVE_MIN_POSITIVE=3500;
export const PREDICTIVE_MAX_USERS=25000;
export const PREDICTIVE_MAX_EVENTS=500000;
export function defaultPredictiveDefinition():PredictiveDefinition{return{eventType:'purchase',eventName:'purchase',windowDays:7,audience:[],fullFilter:false,schedule:{frequency:'daily',hour:9,minute:0,weekday:1,timeZone:'UTC'}};}
export const CHURN_MIN_TRAIN_PER_CLASS=100;
export const CHURN_MIN_VALID_PER_CLASS=20;
export function defaultChurnDefinition():PredictiveDefinition{
 return {...defaultPredictiveDefinition(),churn:{operator:'AND',rules:[{id:'churn-session',action:'do_not',eventType:'session',eventName:'session_start'}]}};
}
function validateChurn(churn:ChurnDefinition):ChurnDefinition{
 if(!churn||!['AND','OR'].includes(churn.operator)||!Array.isArray(churn.rules)||!churn.rules.length||churn.rules.length>30)throw new PredictiveError('Choose 1–30 churn rules and an AND / OR operator.');
 const ids=new Set<string>();
 const rules=churn.rules.map(rule=>{
  if(!rule||typeof rule.id!=='string'||!rule.id.trim()||rule.id.length>150||ids.has(rule.id)||!['do','do_not'].includes(rule.action)||!['session','purchase','order','custom','uninstall'].includes(rule.eventType))throw new PredictiveError('Choose a valid churn rule, action and event source.');
  ids.add(rule.id);
  if(typeof rule.eventName!=='string'||rule.eventName.length>200||rule.eventType==='custom'&&!rule.eventName.trim())throw new PredictiveError('Choose a valid churn event name.');
  return {id:rule.id,action:rule.action,eventType:rule.eventType,eventName:rule.eventName.trim()};
 });
 return {operator:churn.operator,rules};
}
export function assertPredictionKind(definition:PredictiveDefinition,kind:PredictiveKind){
 if((definition.churn?'churn':'event')!==kind)throw new PredictiveError('The definition must match the prediction kind.');
}
export function validatePredictiveDefinition(value:unknown):PredictiveDefinition{
 if(!value||typeof value!=='object')throw new PredictiveError('Provide the prediction definition.');
 const d=value as PredictiveDefinition;
 if(!['purchase','custom','order'].includes(d.eventType))throw new PredictiveError('Choose a valid event source.');
 if(d.eventType==='custom'&&(typeof d.eventName!=='string'||!d.eventName.trim()||d.eventName.length>200))throw new PredictiveError('Choose an event name.');
 if(!Number.isInteger(d.windowDays)||d.windowDays<1||d.windowDays>60)throw new PredictiveError('Event window must be 1–60 whole days.');
 if(!Array.isArray(d.audience)||d.audience.length>20||d.audience.some(g=>!g||!['AND','OR'].includes(g.operator)||!Array.isArray(g.rules)||g.rules.length>30||g.rules.some(r=>!r||typeof r.field!=='string'||typeof r.value!=='string'||typeof r.operator!=='string')))throw new PredictiveError('Provide valid AND / OR audience groups.');
 if(typeof d.fullFilter!=='boolean')throw new PredictiveError('Full Filter mode must be a boolean.');
 const s=d.schedule;
 if(!s||!['daily','weekly','monthly'].includes(s.frequency)||!Number.isInteger(s.hour)||s.hour<0||s.hour>23||!Number.isInteger(s.minute)||s.minute<0||s.minute>59||!Number.isInteger(s.weekday)||s.weekday<0||s.weekday>6)throw new PredictiveError('Choose a valid schedule and time.');
 if(s.frequency==='monthly'&&(typeof s.monthDay!=='number'||!Number.isInteger(s.monthDay)||s.monthDay<1||s.monthDay>31))throw new PredictiveError('Choose a monthly day from 1 to 31.');
 try{if(typeof s.timeZone!=='string'||s.timeZone.length>100)throw 0;new Intl.DateTimeFormat('en',{timeZone:s.timeZone}).format();}catch{throw new PredictiveError('Choose a valid IANA time zone.');}
 return structuredClone({eventType:d.eventType,eventName:d.eventType==='purchase'?'purchase':d.eventType==='order'?'ecommerce.order_placed':d.eventName.trim(),windowDays:d.windowDays,audience:d.audience,fullFilter:d.fullFilter,schedule:{frequency:s.frequency,hour:s.hour,minute:s.minute,weekday:s.weekday,timeZone:s.timeZone,...(s.frequency==='monthly'?{monthDay:s.monthDay}:{})},...(d.churn!==undefined?{churn:validateChurn(d.churn)}:{})});
}
export function scoreCategory(score:number):'low'|'medium'|'high'{if(!Number.isFinite(score)||score<0||score>100)throw new PredictiveError('Score must be between 0 and 100.');return score<50?'low':score<75?'medium':'high';}
export const DAY=86400000;
export const iso=(v:string|number|Date)=>{const d=new Date(v);if(!Number.isFinite(d.getTime()))throw new PredictiveError('Provide a valid ISO date.');return d.toISOString();};
// Consider each local calendar day only once. Map the requested wall time through
// all nearby offsets, discarding missing times and consuming the earliest fold.
export function nextPredictiveScoreAt(schedule:PredictiveDefinition['schedule'],after:string):string{
 const base=Date.parse(after);
 if(!Number.isFinite(base))throw new PredictiveError('Invalid schedule reference date.');
 const fmt=new Intl.DateTimeFormat('en-US',{timeZone:schedule.timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
 function wallTime(instant:number){
  const parts=Object.fromEntries(fmt.formatToParts(instant).map(p=>[p.type,Number(p.value)]));
  return Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute);
 }
 const firstDay=Math.floor(wallTime(base)/DAY)*DAY;
 for(let offset=0;offset<=70;offset++){
  const day=new Date(firstDay+offset*DAY);
  if(schedule.frequency==='weekly'&&day.getUTCDay()!==schedule.weekday)continue;
  if(schedule.frequency==='monthly'){
   const lastDay=new Date(Date.UTC(day.getUTCFullYear(),day.getUTCMonth()+1,0)).getUTCDate();
   if(day.getUTCDate()!==Math.min(schedule.monthDay??1,lastDay))continue;
  }
  const wall=day.getTime()+(schedule.hour*60+schedule.minute)*60000;
  const candidates=[wall-DAY,wall,wall+DAY].map(probe=>wall-(wallTime(probe)-probe)).filter(t=>wallTime(t)===wall);
  const first=Math.min(...candidates);
  if(Number.isFinite(first)&&first>base)return new Date(first).toISOString();
 }
 throw new PredictiveError('Could not calculate the next scheduled time.');
}
export function emptyPredictiveAnalytics():PredictiveAnalytics{return{buckets:Array.from({length:20},(_,i)=>({min:i*5,max:(i+1)*5,count:0})),categories:{low:0,medium:0,high:0},quality:{value:null,label:'Not available',formula:'Local normalized area under cumulative gains: 100 × max(0, (AUC_gains − 0.5) / (AUC_ideal − 0.5)); tied scores share the mean gain.'},auc:null,correlations:[],validationMode:null,validation:[],validationCount:0,trainCount:0,positive:0,negative:0,dataCutoff:null,featureNames:[]};}
