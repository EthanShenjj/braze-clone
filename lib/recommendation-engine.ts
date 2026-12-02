import {runMLPython,MLRuntimeError} from './ml-common';
import {calendarMonths,day,type RecommendationConfig,type RecommendationEvent} from './recommendation-model';

type Data={users:string[];items:string[];events:RecommendationEvent[];priorToWindow?:Record<string,string[]>;excluded?:Record<string,string[]>};
type Artifact=Record<string,unknown>;
export type RankSet={audience:'popular'|'global'|'user';userId:string;items:string[]};
export type EngineResult={artifact:Artifact;metrics:Record<string,unknown>;ranks:RankSet[]};
const script='scripts/recommendation-engine.py';
let cached:Promise<{available:boolean;engine?:string;error?:string}>|undefined,checked=0;
export function recommendationEngineHealth(){
  if(!cached||Date.now()-checked>60000){checked=Date.now();cached=runMLPython<{available:boolean;engine:string}>(script,{action:'health'},{timeoutMs:20000}).catch(e=>({available:false,error:String(e.message)}));}
  return cached;
}
function rankCounts(counts:Map<string,number>){return [...counts].sort(([a,x],[b,y])=>y-x||a.localeCompare(b)).map(([id])=>id);}
export async function computeRecommendation(config:RecommendationConfig,data:Data,at:string,existing?:Artifact):Promise<EngineResult>{
  if(!data.items.length||!data.events.length)throw new MLRuntimeError('No eligible recorded interactions match this catalog and property.');
  const counts=new Map<string,number>();
  const sixMonthsAgo=calendarMonths(at,-6);
  for(const event of data.events)if(event.at>=sixMonthsAgo)counts.set(event.itemId,(counts.get(event.itemId)??0)+1);
  const popular=rankCounts(counts),ranks:RankSet[]=[{audience:'popular',userId:'',items:popular}];
  const metrics:Record<string,unknown>={matchedInteractions:data.events.length,interactingUsers:new Set(data.events.map(e=>e.userId)).size,eligibleItems:data.items.length};
  let artifact:Artifact=existing??{engine:config.recommendationType};
  if(config.recommendationType==='trending'){
    const recent=new Map<string,number>(),prior=new Map<string,number>(),cutoff=Date.parse(at);
    for(const event of data.events){
      const age=cutoff-Date.parse(event.at);if(age>70*day)continue;
      const bucket=age<=14*day?recent:prior;bucket.set(event.itemId,(bucket.get(event.itemId)??0)+1);
    }
    const scores=new Map([...recent].filter(([,n])=>n>=5).map(([id,n])=>[id,(n/14+1)/((prior.get(id)??0)/56+1)*Math.log1p(n)]));
    ranks.push({audience:'global',userId:'',items:rankCounts(scores)});metrics.trendingItems=scores.size;
  }else if(config.recommendationType==='most_recent'){
    const byUser=new Map<string,Map<string,number>>();
    for(const e of data.events){const m=byUser.get(e.userId)??new Map<string,number>();m.set(e.itemId,Math.max(m.get(e.itemId)??0,Date.parse(e.at)));byUser.set(e.userId,m);}
    for(const [userId,items] of byUser)ranks.push({audience:'user',userId,items:rankCounts(items)});
  }else if(config.recommendationType==='personalized'){
    const result=await runMLPython<{artifact?:Artifact;metrics?:Record<string,unknown>;ranks:Record<string,string[]>}>(script,existing?{action:'score',artifact:existing,items:data.items,users:data.users,excluded:data.excluded}:{action:'train',...data,excludePrior:config.excludePriorInteractions});
    if(result.artifact)artifact=result.artifact;Object.assign(metrics,result.metrics);
    for(const [userId,items] of Object.entries(result.ranks))ranks.push({audience:'user',userId,items});
  }
  return{artifact,metrics,ranks};
}
