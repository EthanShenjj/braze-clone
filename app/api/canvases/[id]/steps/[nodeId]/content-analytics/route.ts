import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {getResource,getCanvasOptimizerAnalytics} from '@/lib/braze-store';

export const runtime='nodejs';

function validDate(input:string|null){
 if(input===null)return true;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input))return false;
 const date=new Date(input+'T00:00:00.000Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===input;
}

export async function GET(request:Request,{params}:{params:Promise<{id:string;nodeId:string}>}){
 const {id,nodeId}=await params;
 const query=new URL(request.url).searchParams;
 const workspaceId=query.get('workspaceId'),from=query.get('from'),to=query.get('to'),version=query.get('version');
 if(!workspaceId||!validDate(from)||!validDate(to)||from&&to&&from>to)
  return Response.json({error:'Provide a workspace and a valid date range.'},{status:400});
 const access=dashboardAccess(request,workspaceId);
 const denied=access.deny('reports.read');
 if(denied)return denied;
 const meta=getResource(id)?.data,teams=meta?.teamIds;
 if(!access.visible(Array.isArray(teams)?teams.map(String):meta?.teamId?[String(meta.teamId)]:[]))return Response.json({error:'Canvas unavailable.'},{status:403});
 const result=getCanvasOptimizerAnalytics(id,nodeId,workspaceId,{from:from??undefined,to:to??undefined,version:version??undefined});
 return result?Response.json(result,{headers:{'Cache-Control':'no-store'}}):Response.json({error:'Content Optimizer step not found.'},{status:404});
}
