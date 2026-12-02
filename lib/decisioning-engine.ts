import {createHash} from 'node:crypto';
export type Arm={n:number;inverse:number[][];b:number[]};
export type Cohort='AI'|'Random';
export const DAY=86_400_000;
export function newArm(size:number):Arm{
 if(!Number.isInteger(size)||size<1||size>64)throw Error('Invalid LinUCB dimension.');
 return {n:0,inverse:Array.from({length:size},(_,i)=>Array.from({length:size},(_,j)=>Number(i===j))),b:Array(size).fill(0)};
}
export function readArm(json:string,size:number):Arm{
 const a=JSON.parse(json) as Arm;
 if(!a||!Number.isSafeInteger(a.n)||a.n<0||!Array.isArray(a.b)||a.b.length!==size||!a.b.every(Number.isFinite)||!Array.isArray(a.inverse)||a.inverse.length!==size||!a.inverse.every(r=>Array.isArray(r)&&r.length===size&&r.every(Number.isFinite)))throw Error('Invalid persisted LinUCB model.');
 // A covariance inverse must be symmetric positive definite. Reject corrupt snapshots.
 const lower=Array.from({length:size},()=>Array<number>(size).fill(0));
 for(let i=0;i<size;i++)for(let j=0;j<=i;j++){
  if(Math.abs(a.inverse[i][j]-a.inverse[j][i])>1e-8)throw Error('Invalid asymmetric LinUCB matrix.');
  let sum=a.inverse[i][j];for(let k=0;k<j;k++)sum-=lower[i][k]*lower[j][k];
  if(i===j&&!(sum>0))throw Error('Invalid LinUCB covariance.');
  lower[i][j]=i===j?Math.sqrt(sum):sum/lower[j][j];
 }
 return a;
}
const dot=(x:number[],y:number[])=>x.reduce((sum,v,i)=>sum+v*y[i],0);
const product=(arm:Arm,x:number[])=>arm.inverse.map(row=>dot(row,x));
export function scoreArm(arm:Arm,x:number[]){
 const z=product(arm,x);return dot(z,arm.b)+.5*Math.sqrt(Math.max(0,dot(x,z)));
}
export function updateArm(arm:Arm,x:number[],reward:number):Arm{
 if(!Number.isFinite(reward)||x.length!==arm.b.length||!x.every(Number.isFinite))throw Error('Invalid LinUCB observation.');
 const z=product(arm,x),denominator=1+dot(x,z);
 return {n:arm.n+1,b:arm.b.map((v,i)=>v+reward*x[i]),inverse:arm.inverse.map((row,i)=>row.map((v,j)=>v-z[i]*z[j]/denominator))};
}
export function probabilities(scores:number[],cohort:Cohort):number[]{
 if(!scores.length)return [];if(!scores.every(Number.isFinite))throw Error('Invalid candidate scores.');
 const max=Math.max(...scores),ties=scores.filter(x=>x===max).length,count=scores.length;
 if(cohort==='Random'||ties===count)return scores.map(()=>1/count);
 return scores.map(x=>.1/count+(x===max?.9/ties:0));
}
export function bucket(parts:unknown[]){return createHash('sha256').update(JSON.stringify(parts)).digest().readUIntBE(0,6)/2**48;}
export function cohortFor(epoch:string,userId:string,randomPercent:number):Cohort{return bucket(['cohort',epoch,userId])<randomPercent/100?'Random':'AI';}
export function choose(weights:number[],seed:number){let sum=0;for(let i=0;i<weights.length;i++){sum+=weights[i];if(seed<sum)return i;}return weights.length-1;}
const clockFormats=new Map<string,Intl.DateTimeFormat>();
export function localClock(at:string,timeZone:string){
 let format=clockFormats.get(timeZone);
 if(!format){format=new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});if(clockFormats.size>=512)clockFormats.clear();clockFormats.set(timeZone,format);}
 const parts=format.formatToParts(new Date(at));
 const p=Object.fromEntries(parts.map(row=>[row.type,row.value])),day=p.year+'-'+p.month+'-'+p.day;
 return {day,weekday:new Date(day+'T12:00:00Z').getUTCDay(),hour:Number(p.hour),minute:p.hour+':'+p.minute};
}
export function quiet(minute:string,start:string,end:string){return start===end?false:start<end?minute>=start&&minute<end:minute>=start||minute<end;}
