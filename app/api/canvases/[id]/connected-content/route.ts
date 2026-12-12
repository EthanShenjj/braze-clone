import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {getResource,canvasConnectedContentDiagnostics} from '@/lib/braze-store';

export const runtime='nodejs';

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 const query=new URL(request.url).searchParams,workspaceId=query.get('workspaceId');
 if(!workspaceId)return Response.json({error:'Provide a workspace.'},{status:400});
 const access=dashboardAccess(request,workspaceId);
 const denied=access.deny('reports.read');
 if(denied)return denied;
 const meta=getResource(id)?.data,teams=meta?.teamIds;
 if(!access.visible(Array.isArray(teams)?teams.map(String):meta?.teamId?[String(meta.teamId)]:[]))return Response.json({error:'Canvas unavailable.'},{status:403});
 const rows=canvasConnectedContentDiagnostics(id,workspaceId,query.get('nodeId')??undefined);
 return rows?Response.json({rows},{headers:{'Cache-Control':'no-store'}}):Response.json({error:'Canvas not found.'},{status:404});
}
