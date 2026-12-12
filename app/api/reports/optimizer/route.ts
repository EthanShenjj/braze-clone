import {randomUUID} from 'node:crypto';
import {optimizerBatch,optimizerSources,predictiveDatabase} from '@/lib/braze-store';
import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {optimizerReport,reportCsv,sourceKey,validateReport,type ReportQuery} from '@/lib/optimizer-report';

export const runtime='nodejs';
type Saved={id:string;name:string;config:string;revision:number};
function accessFor(request:Request){
 const workspace=new URL(request.url).searchParams.get('workspaceId')??'';
 const access=dashboardAccess(request,workspace);
 if(!access.has('reports.read'))return;
 const db=predictiveDatabase();
 db.exec(`CREATE TABLE IF NOT EXISTS optimizer_reports(
  id TEXT PRIMARY KEY,workspace TEXT NOT NULL,name TEXT NOT NULL,config TEXT NOT NULL,revision INTEGER NOT NULL
 )`);
 const sources=optimizerSources(workspace).filter(s=>access.visible(s.teams)).map(s=>({
  canvasId:s.canvasId,canvasName:s.canvasName,nodeId:s.nodeId,label:s.label,channel:s.channel
 }));
 const lookup=new Map(sources.map(s=>[sourceKey(s),s]));
 const permitted=(q:ReportQuery)=>q.steps.length>0&&q.steps.every(key=>lookup.has(key))&&(!access.limited||!q.channel);
 const saved=(db.prepare('SELECT id,name,config,revision FROM optimizer_reports WHERE workspace=? ORDER BY name').all(workspace) as Saved[])
  .map(s=>({...s,config:JSON.parse(s.config) as ReportQuery})).filter(s=>permitted(s.config));
 return {db,workspace,access,sources,lookup,permitted,saved};
}
const denied=()=>Response.json({error:'Report unavailable.'},{status:403});
export function GET(request:Request){
 const ctx=accessFor(request);
 if(!ctx)return denied();
 const {sources,saved,access}=ctx;
 return Response.json({sources,saved,edit:access.has('reports.edit'),remove:access.has('reports.delete'),limited:access.limited,
  zone:process.env.BRAZE_COMPANY_TIMEZONE??'UTC'},{headers:{'Cache-Control':'no-store'}});
}
export async function POST(request:Request){
 const body=await request.json().catch(()=>null);
 const ctx=accessFor(request);
 if(!ctx||!body)return denied();
 const {db,workspace,access,saved,permitted,lookup}=ctx;
 const existing=saved.find(s=>s.id===body.id);
 if(body.id&&!existing)return denied();
 const action=body.action;
 if(action==='delete'){
  if(!existing||!access.has('reports.delete'))return denied();
  const deleted=db.prepare('DELETE FROM optimizer_reports WHERE workspace=? AND id=? AND revision=?').run(workspace,existing.id,body.revision??-1);
  return Response.json({deleted:!!deleted.changes},{status:deleted.changes?200:409});
 }
 try{
  const config:ReportQuery=action==='clone'?existing?.config:body.config??existing?.config;
  validateReport(config);
  if(!permitted(config))return denied();
  if(['save','clone'].includes(action)){
   if(!access.has('reports.edit')||action==='clone'&&!existing)return denied();
   const name=String(body.name??'').trim();
   if(!name||name.length>160)throw Error();
   const id=action==='save'&&existing?existing.id:randomUUID();
   if(existing&&action==='save'){
    const change=db.prepare('UPDATE optimizer_reports SET name=?,config=?,revision=revision+1 WHERE workspace=? AND id=? AND revision=?')
     .run(name,JSON.stringify(config),workspace,id,body.revision??-1);
    if(!change.changes)return Response.json({error:'Refresh the report before editing.'},{status:409});
   }else db.prepare('INSERT INTO optimizer_reports VALUES(?,?,?,?,1)').run(id,workspace,name,JSON.stringify(config));
   return Response.json({id});
  }
  if(!['preview','run','csv'].includes(action))return denied();
  const sources=config.steps.map(k=>lookup.get(k)!);
  const result=optimizerReport(sources,optimizerBatch(workspace,sources),config);
  if(action==='csv')return new Response(reportCsv(result.rows),{headers:{'Cache-Control':'no-store','Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="optimizer.csv"'}});
  const preview=action==='preview',offset=preview?0:Math.max(0,Math.floor(Number(body.page)||0))*100;
  return Response.json({...result,rows:result.rows.slice(offset,offset+(preview?50:100))},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'Check steps, dates and report settings.'},{status:400});}
}
