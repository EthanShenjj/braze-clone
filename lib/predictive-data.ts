import {createHash} from 'node:crypto';
import {DAY,PredictiveError,type ChurnDefinition,type PredictiveDefinition,type PredictiveAnalytics,type PredictiveValidation,emptyPredictiveAnalytics} from './predictive-model';
export type PredictiveUser={id:string;createdAt:string;attributes?:Record<string,unknown>};
export type PredictiveEvent={userId:string;workspaceId:string;name:string;at:string;amount:number;purchase?:boolean;message?:boolean;source?:ChurnDefinition['rules'][number]['eventType']};
export type FeatureRow={userId:string;x:number[];y:number;observedAt:string};
export const FEATURE_NAMES=['events_7d','events_30d','sessions_7d','sessions_30d','target_30d','purchases_30d','purchase_amount_30d','message_engagements_30d','days_since_event','days_since_target','active_days_30d','account_age_days'];
export function isRealPredictiveRecord(input:unknown):boolean{
 if(!input||typeof input!=='object')return true;
 for(const [key,value] of Object.entries(input)){
  if(['userAgent','user_agent','ua'].includes(key)&&typeof value==='string'&&/bot|spider|crawler|headless|prefetch/i.test(value))return false;
  if(['test','isTest','is_test','simulated','simulation','isBot','is_bot','bot','demo','synthetic','machineOpen','is_machine_open','machine','machine_open','filtered'].includes(key)&&(value===true||value===1||value==='true'||value==='1'))return false;
  if(value&&typeof value==='object'&&!isRealPredictiveRecord(value))return false;
 }return true;
}
export function targetEvent(event:PredictiveEvent,d:PredictiveDefinition){if(event.message)return false;if(d.eventType==='purchase')return event.purchase===true;return !event.purchase&&event.name===(d.eventType==='order'?'ecommerce.order_placed':d.eventName);}
export function churnEventSource(event:Pick<PredictiveEvent,'source'|'purchase'|'name'|'message'>){
 if(event.message)return null;
 if(event.purchase)return 'purchase';
 if(event.source)return event.source;
 if(['session_start','Start Session'].includes(event.name))return 'session';
 if(event.name==='ecommerce.order_placed')return 'order';
 if(['app_uninstalled','app_uninstall','uninstall','Uninstall'].includes(event.name))return 'uninstall';
 return 'custom';
}
function churnRuleEvent(event:PredictiveEvent,rule:ChurnDefinition['rules'][number]){
 return churnEventSource(event)===rule.eventType&&(rule.eventType!=='custom'||rule.eventName===event.name);
}
export function predictionOutcome(events:PredictiveEvent[],definition:PredictiveDefinition){
 const churn=definition.churn;
 if(!churn)return events.some(event=>targetEvent(event,definition));
 const matches=(rule:ChurnDefinition['rules'][number])=>events.some(event=>churnRuleEvent(event,rule))===(rule.action==='do');
 return churn.operator==='AND'?churn.rules.every(matches):churn.rules.some(matches);
}
// Saved snapshot and score cohorts stay fixed, including users with no future event.
export function outcomesForWindow(userIds:string[],events:PredictiveEvent[],definition:PredictiveDefinition,workspaceId:string,start:number,end:number){
 const byUser=new Map<string,PredictiveEvent[]>();
 for(const event of events){
  const time=Date.parse(event.at);
  if(event.workspaceId!==workspaceId||!(time>=start&&time<end))continue;
  const rows=byUser.get(event.userId)??[];rows.push(event);byUser.set(event.userId,rows);
 }
 return new Set(userIds.filter(id=>predictionOutcome(byUser.get(id)??[],definition)));
}
export function featureRows(users:PredictiveUser[],events:PredictiveEvent[],d:PredictiveDefinition,workspaceId:string,observedAt:string,featureNames=FEATURE_NAMES):FeatureRow[]{
 const at=Date.parse(observedAt),end=at+d.windowDays*DAY,byUser=new Map<string,PredictiveEvent[]>();
 for(const e of events){const time=Date.parse(e.at);if(e.workspaceId!==workspaceId||!Number.isFinite(time)||time>=end)continue;const list=byUser.get(e.userId)??[];list.push(e);byUser.set(e.userId,list);}
 const result:FeatureRow[]=[];
 const relevant=(event:PredictiveEvent)=>d.churn?d.churn.rules.some(rule=>churnRuleEvent(event,rule)):targetEvent(event,d);
 const isPurchase=(e:PredictiveEvent)=>{
  if(!d.churn)return !e.message&&(e.purchase||e.name==='ecommerce.order_placed');
  const source=churnEventSource(e);
  return source==='purchase'||source==='order';
 };
 const isSession=(e:PredictiveEvent)=>d.churn?churnEventSource(e)==='session':['session_start','Start Session'].includes(e.name);
 const sessions=(rows:PredictiveEvent[])=>rows.filter(isSession).length;
 for(const u of users){const born=Date.parse(u.createdAt);if(!Number.isFinite(born)||born>at)continue;
  const all=byUser.get(u.id)??[],before=all.filter(e=>Date.parse(e.at)<at);
  if(d.churn&&predictionOutcome(before.filter(e=>Date.parse(e.at)>=at-d.windowDays*DAY),d))continue;
  const recent=before.filter(e=>Date.parse(e.at)>=at-30*DAY),week=recent.filter(e=>Date.parse(e.at)>=at-7*DAY);
  const targets=recent.filter(relevant),purchases=recent.filter(isPurchase);
  const since=(rows:PredictiveEvent[])=>rows.length?Math.min(365,(at-rows.reduce((latest,e)=>Math.max(latest,Date.parse(e.at)),0))/DAY):365;
  const values:Record<string,number>={events_7d:week.length,events_30d:recent.length,sessions_7d:sessions(week),sessions_30d:sessions(recent),target_30d:targets.length,purchases_30d:purchases.length,purchase_amount_30d:purchases.reduce((sum,e)=>sum+(Number.isFinite(e.amount)?e.amount:0),0),message_engagements_30d:recent.filter(e=>e.message).length,days_since_event:since(before),days_since_target:since(before.filter(relevant)),active_days_30d:new Set(recent.map(e=>e.at.slice(0,10))).size,account_age_days:Math.min(3650,(at-born)/DAY)};
  result.push({userId:u.id,x:featureNames.map(name=>{if(!(name in values))throw new PredictiveError(`Unknown model feature ${name}.`);return values[name];}),y:predictionOutcome(all.filter(e=>Date.parse(e.at)>=at),d)?1:0,observedAt});
 }return result;
}
const stable=(id:string)=>createHash('sha256').update('predictive-2026:'+id).digest('hex');
export function userHoldout(rows:FeatureRow[],minimumTrain=2,minimumValid=2):{train:FeatureRow[];valid:FeatureRow[]}{
 const train:FeatureRow[]=[],valid:FeatureRow[]=[];
 for(const label of [0,1]){const group=rows.filter(r=>r.y===label).sort((a,b)=>stable(a.userId).localeCompare(stable(b.userId)));const cut=Math.min(group.length-minimumTrain,Math.max(minimumValid,Math.floor(group.length*.2)));if(group.length<minimumValid+minimumTrain)throw new PredictiveError(`Each class needs at least ${minimumTrain} training and ${minimumValid} validation users.`);valid.push(...group.slice(0,cut));train.push(...group.slice(cut));}
 return{train,valid};
}
export function validationMetrics(records:PredictiveValidation[]):Pick<PredictiveAnalytics,'quality'|'auc'>{
 const empty=emptyPredictiveAnalytics();const sorted=[...records].sort((a,b)=>b.score-a.score),positive=sorted.filter(r=>r.label===1).length,negative=sorted.length-positive;if(!positive||!negative)return{quality:empty.quality,auc:null};
 let seen=0,tp=0,area=0,concordant=0;
 for(let i=0;i<sorted.length;){let j=i;while(j<sorted.length&&sorted[j].score===sorted[i].score)j++;const group=sorted.slice(i,j),p=group.filter(r=>r.label===1).length,n=group.length-p;
  const oldGain=tp/positive;tp+=p;area+=(group.length/sorted.length)*(oldGain+tp/positive)/2;
  concordant+=p*(negative-(seen-(tp-p))-n)+p*n/2;seen+=group.length;i=j;
 }
 const ideal=1-positive/(2*sorted.length),value=100*Math.max(0,Math.min(1,(area-.5)/(ideal-.5)));
 return{quality:{...empty.quality,value,label:value<20?'Poor':value<40?'Fair':value<60?'Good':'Excellent'},auc:concordant/(positive*negative)};
}
export function analyticsFromPredictions(train:FeatureRow[],valid:FeatureRow[],predictions:number[],validationMode:'user_holdout'|'out_of_time',dataCutoff:string):PredictiveAnalytics{
 if(predictions.length!==valid.length)throw new PredictiveError('LightGBM validation output does not match the validation rows.');
 const validation=valid.map((r,i)=>({userId:r.userId,score:predictions[i]*100,label:r.y,observedAt:r.observedAt}));
 const correlations=FEATURE_NAMES.map((name,index)=>{const cohort=valid.map((r,i)=>({r,p:predictions[i]})).filter(({r})=>r.x[index]>0&&(!name.startsWith('days_since')||r.x[index]<30));const mean=predictions.reduce((a,b)=>a+b,0)/predictions.length;return{name,count:cohort.length,ratio:mean&&cohort.length?cohort.reduce((a,b)=>a+b.p,0)/cohort.length/mean:0};}).filter(r=>r.count>0&&Number.isFinite(r.ratio)).sort((a,b)=>b.ratio-a.ratio);
 return{...emptyPredictiveAnalytics(),...validationMetrics(validation),validation,validationMode,validationCount:valid.length,trainCount:train.length,positive:valid.filter(r=>r.y===1).length,negative:valid.filter(r=>r.y===0).length,dataCutoff,featureNames:FEATURE_NAMES,correlations};
}
export function demoPredictiveData(at:string,d:PredictiveDefinition):{users:PredictiveUser[];events:PredictiveEvent[]}{
 const now=Date.parse(at),users:PredictiveUser[]=[],events:PredictiveEvent[]=[];
 if(d.churn){
  const sources=Array.from(new Map(d.churn.rules.map(r=>[r.eventType+':'+(r.eventType==='custom'?r.eventName:''),r])).values());
  const names={session:'session_start',purchase:'purchase',order:'ecommerce.order_placed',uninstall:'app_uninstalled'};
  for(let i=0;i<400;i++){
   const userId=`demo_user_${String(i).padStart(4,'0')}`;
   users.push({id:userId,createdAt:new Date(now-365*DAY).toISOString()});
   // Sample actual timestamped histories for each actor. Activity changes across
   // successive observation windows, permitting churn and reactivation.
   for(let period=0;period<5;period++){
    const active=parseInt(stable(`${i}/${period}`).slice(0,8),16)%2===1;
    for(const [index,source] of sources.entries()){
     const observed=active===(source.action==='do');
     if(!observed)continue;
     const time=now-(period+.1+.7*(index+1)/(sources.length+1))*d.windowDays*DAY;
     events.push({userId,workspaceId:'__demo__',source:source.eventType,name:source.eventType==='custom'?source.eventName:names[source.eventType],at:new Date(time).toISOString(),amount:source.eventType==='purchase'?5+i%90:0,purchase:source.eventType==='purchase'});
    }
   }
  }
  return {users,events};
 }
 for(let i=0;i<400;i++){
  const id=`demo_user_${String(i).padStart(4,'0')}`;users.push({id,createdAt:new Date(now-180*DAY).toISOString()});
  for(let day=1;day<=120;day++){
   const frequency=i%10;
   if((day+i)%Math.max(1,10-frequency)===0)events.push({userId:id,workspaceId:'__demo__',name:'session_start',at:new Date(now-day*DAY-3600000).toISOString(),amount:0});
   // A deterministic, noisy relation to past activity; labels are real synthetic event records.
   if((day*17+i*31)%61<(frequency+1))events.push({userId:id,workspaceId:'__demo__',name:d.eventType==='custom'?d.eventName:d.eventType==='order'?'ecommerce.order_placed':'purchase',at:new Date(now-day*DAY+7200000).toISOString(),amount:10+i%90,purchase:d.eventType==='purchase'});
  }
 }
 return{users,events};
}
