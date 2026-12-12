export type OptimizerAssignment={
 channel?:string;id:string;userId:string;runId:string;version:string;enteredAt:string;selections:Record<string,string>;
};
export type OptimizerFact={
 user_id:string;runId:string;channel:string;event_type:string;created_at:string;data:Record<string,unknown>;
};

export type OptimizerObservation=OptimizerAssignment&{
 readEnabled?:boolean;sentAt:string|null; exposures:number;opens:number;clicks:number;reads:number;
};

function isUnsubscribeClick(data:OptimizerFact['data']){
 return data.unsubscribe===true||data.isUnsubscribe===true||
  /unsubscribe|list-unsubscribe/i.test(String(data.alias??data.linkAlias??data.linkType??''))||
  /\/email\/subscription\/|\/unsubscribe(?:[/?#]|$)/i.test(String(data.url??data.linkUrl??''));
}

export function optimizerObservations(assignments:OptimizerAssignment[],facts:OptimizerFact[],asOf:string):OptimizerObservation[]{
 const byUser=new Map<string,OptimizerAssignment[]>(),events=new Map<string,OptimizerFact[]>();
 for(const item of assignments){
  const rows=byUser.get(item.userId)??[];
  rows.push(item);
  byUser.set(item.userId,rows);
 }
 for(const fact of facts){
  const provider=Date.parse(String(fact.data.providerTimestamp??''));
  const eventAt=Number.isFinite(provider)?new Date(provider).toISOString():fact.created_at;
  if(Date.parse(eventAt)>Date.parse(asOf)||['test','seed','simulated','filtered','bot'].some(key=>fact.data[key]===true))continue;
  const rows=events.get(fact.user_id)??[];
  rows.push({...fact,created_at:eventAt});
  events.set(fact.user_id,rows);
 }
 const sentKinds=new Set(['accepted','delivered','sent','impression','impressed']);
 const identities=(fact:OptimizerFact)=>{
  const delivery=(fact.data.delivery??{}) as Record<string,unknown>;
  return [fact.data.runtimeDispatchId,fact.data.frequencyDispatchId,fact.data.dispatchId,
   fact.data.providerId,delivery.providerId].filter((value):value is string=>typeof value==='string'&&Boolean(value));
 };
 const result:OptimizerObservation[]=[];
 for(const [userId,items] of byUser){
  const ordered=items.slice().sort((a,b)=>a.enteredAt.localeCompare(b.enteredAt)||a.id.localeCompare(b.id));
  const userFacts=(events.get(userId)??[]).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
  const dispatchRuns=new Map<string,Set<string>>();
  for(const fact of userFacts){
   if(!fact.runId||!sentKinds.has(fact.event_type))continue;
   for(const identity of identities(fact)){
    const runs=dispatchRuns.get(identity)??new Set<string>();
    runs.add(fact.runId);
    dispatchRuns.set(identity,runs);
   }
  }
  for(const item of ordered){
   if(item.enteredAt>asOf)continue;

   const scoped=userFacts.filter(fact=>{
    if(fact.created_at<item.enteredAt)return false;
    if(fact.runId)return fact.runId===item.runId;
    const linked=new Set(identities(fact).flatMap(identity=>[...dispatchRuns.get(identity)??[]]));
    if(linked.size)return linked.size===1&&linked.has(item.runId);
    return false;
   });
   const sent=scoped.find(fact=>sentKinds.has(fact.event_type));
   const deadline=sent?Date.parse(sent.created_at)+7*86400000:0;
   const engaged=(types:string[],eligible:(fact:OptimizerFact)=>boolean=()=>true)=>{
    return Number(Boolean(sent&&scoped.some(fact=>fact.created_at>=sent.created_at&&Date.parse(fact.created_at)<=deadline&&
     types.includes(fact.event_type)&&eligible(fact))));
   };
   const channel=String(item.channel||sent?.data.messageType||sent?.channel||'email').toLowerCase();
   const flag=scoped.find(f=>typeof f.data.readReceiptsEnabled==='boolean')?.data.readReceiptsEnabled;
   result.push({...item,channel,readEnabled:typeof flag==='boolean'?flag:undefined,sentAt:sent?.created_at??null,exposures:Number(Boolean(sent)),
    opens:['email','push'].includes(channel)?engaged(['opened','open']):0,
    clicks:channel==='push'?0:engaged(['clicked','click'],fact=>!isUnsubscribeClick(fact.data)),
    reads:channel==='rcs'?engaged(['read']):0});
  }
 }
 return result;
}

type MetricTotals={readEligible?:number;readUnknown?:number;verifiedReads?:number;sends:number;opens:number;clicks:number;reads:number};
const totals=():MetricTotals=>({sends:0,opens:0,clicks:0,reads:0});
function add(metrics:MetricTotals,item:OptimizerObservation){
 metrics.sends+=item.exposures;
 metrics.opens+=item.opens;
 metrics.clicks+=item.clicks;
 metrics.reads+=item.reads;
 if(item.channel==='rcs'){
  metrics.readEligible=(metrics.readEligible??0)+Number(item.readEnabled===true)*item.exposures;
  metrics.readUnknown=(metrics.readUnknown??0)+Number(item.readEnabled===undefined)*item.exposures;
  metrics.verifiedReads=(metrics.verifiedReads??0)+(item.readEnabled?item.reads:0);
 }
}
function withRates<T extends MetricTotals>(row:T){
 return {...row,openRate:row.sends?row.opens/row.sends:null,clickRate:row.sends?row.clicks/row.sends:null,readRate:row.readEligible&&!row.readUnknown?(row.verifiedReads??0)/row.readEligible:null};
}

export function aggregateOptimizerAnalytics(observations:OptimizerObservation[],from?:string,to?:string,version?:string){
 const combinations=new Map<string,MetricTotals&{key:string;version:string;selections:Record<string,string>}>();
 const components=new Map<string,MetricTotals&{version:string;componentId:string;variantId:string}>();
 const days=new Map<string,Map<string,number>>(),total=totals();
 for(const item of observations){
  const day=item.sentAt?.slice(0,10);
  if(!day||from&&day<from||to&&day>to||version&&version!==item.version)continue;
  const key=JSON.stringify([item.version,Object.entries(item.selections).sort(([a],[b])=>a.localeCompare(b))]);
  const combination=combinations.get(key)??{...totals(),key,version:item.version,selections:item.selections};
  add(combination,item);
  combinations.set(key,combination);
  for(const [componentId,variantId] of Object.entries(item.selections)){
   const componentKey=JSON.stringify([item.version,componentId,variantId]);
   const component=components.get(componentKey)??{...totals(),version:item.version,componentId,variantId};
   add(component,item);
   components.set(componentKey,component);
  }
  const row=days.get(day)??new Map<string,number>();
  row.set(key,(row.get(key)??0)+item.exposures);
  days.set(day,row);
  add(total,item);
 }
 return {totals:withRates(total),
  combinations:[...combinations.values()].map(withRates).sort((a,b)=>b.sends-a.sends||a.key.localeCompare(b.key)),
  components:[...components.values()].map(withRates).sort((a,b)=>a.componentId.localeCompare(b.componentId)||b.sends-a.sends),
  allocation:[...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,counts])=>{
   const sends=[...counts.values()].reduce((sum,value)=>sum+value,0);
   return {date,sends,combinations:[...counts].map(([key,count])=>({key,count,share:count/sends}))};
  }),
 };
}
