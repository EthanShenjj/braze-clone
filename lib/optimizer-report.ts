import {aggregateOptimizerAnalytics,type OptimizerObservation} from './canvas-optimizer-analytics';
import {localReportDate} from './engagement-report-model';

export type Source={canvasId:string;nodeId:string;canvasName:string;label:string;channel:string};
export type ReportQuery={steps:string[];channel?:string;from?:string;to?:string;lastFrom?:string;lastTo?:string;version?:string;zone:string;group:'components'|'combinations'};
export const sourceKey=(s:Source)=>JSON.stringify([s.canvasId,s.nodeId]);

export function validateReport(q:ReportQuery){
 if(!q||!Array.isArray(q.steps)||!q.steps.length||q.steps.length>100||new Set(q.steps).size!==q.steps.length||
  !['components','combinations'].includes(q.group)||typeof q.zone!=='string'||!q.zone)throw Error('Choose up to 100 distinct steps and a time zone.');
 localReportDate(0,q.zone);
 for(const d of [q.from,q.to,q.lastFrom,q.lastTo]){
  if(d&&(!/^\d{4}-\d\d-\d\d$/.test(d)||new Date(d).toISOString().slice(0,10)!==d))throw Error('Invalid report date.');
 }
 if(q.from&&q.to&&q.from>q.to||q.lastFrom&&q.lastTo&&q.lastFrom>q.lastTo)throw Error('Invalid date range.');
}

export function optimizerReport(sources:Source[],sets:OptimizerObservation[][],q:ReportQuery){
 validateReport(q);
 const totals=new Map<string,OptimizerObservation[]>(),versions=new Set<string>();
 const rows=sources.flatMap((s,index)=>{
  const days=new Map<string,OptimizerObservation[]>();
  let last='';
  for(const item of sets[index]){
   if(!item.sentAt)continue;
   const date=localReportDate(Date.parse(item.sentAt),q.zone);
   if(date>last)last=date;
   versions.add(item.version);
   if(q.from&&date<q.from||q.to&&date>q.to||q.version&&q.version!==item.version)continue;
   const channel=item.channel||s.channel;
   if(q.channel&&q.channel!==channel)continue;
   const key=JSON.stringify([date,channel]);
   if(!days.has(key))days.set(key,[]);
   days.get(key)!.push(item);
  }
  if(q.lastFrom&&last<q.lastFrom||q.lastTo&&last>q.lastTo)return [];
  return [...days].flatMap(([key,items])=>{
   const [date,channel]=JSON.parse(key) as [string,string];
   if(!totals.has(channel))totals.set(channel,[]);
   for(const item of items)totals.get(channel)!.push(item);
   const result=aggregateOptimizerAnalytics(items);
   return [...result[q.group]].map(row=>({
    date,canvas:s.canvasName,canvasId:s.canvasId,step:s.label,nodeId:s.nodeId,channel,version:row.version,
    component:'componentId' in row?row.componentId:'',variant:'variantId' in row?row.variantId:JSON.stringify(row.selections),
    ...metricColumns(channel,row)
   }));
  });
 }).sort((a,b)=>b.date.localeCompare(a.date)||a.canvasId.localeCompare(b.canvasId)||a.nodeId.localeCompare(b.nodeId)||a.version.localeCompare(b.version)||a.variant.localeCompare(b.variant));
 const summary=[...totals].map(([channel,items])=>({channel,...metricColumns(channel,aggregateOptimizerAnalytics(items).totals)}));
 return {rows,summary,versions:[...versions],count:rows.length};
}
function metricColumns(channel:string,row:ReturnType<typeof aggregateOptimizerAnalytics>['totals']){
 const opens=['email','push'].includes(channel),clicks=channel!=='push',reads=channel==='rcs';
 return {sends:row.sends,opens:opens?row.opens:null,openRate:opens?row.openRate:null,
  clicks:clicks?row.clicks:null,clickRate:clicks?row.clickRate:null,
  reads:reads?row.reads:null,readEligible:row.readEligible??null,readUnknown:row.readUnknown??null,readRate:reads?row.readRate:null};
}
export function reportCsv(rows:ReturnType<typeof optimizerReport>['rows']){
 const columns=['date','canvas','canvasId','step','nodeId','channel','version','component','variant','sends','opens','openRate','clicks','clickRate','reads','readEligible','readUnknown','readRate'] as const;
 const escape=(value:unknown)=>'"'+String(value??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"';
 return [columns.join(','),...rows.map(row=>columns.map(column=>escape(row[column])).join(','))].join('\r\n');
}
