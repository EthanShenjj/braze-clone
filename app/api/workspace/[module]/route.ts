import { agentTeamIds, consoleAgentTypes } from "@/lib/agent-console-model";
import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {getResource,getCampaign} from '@/lib/braze-store';
import { workspaceAction, workspaceSnapshot } from "@/lib/workspace-service";
export const runtime = "nodejs";
export async function GET(request: Request, context: RouteContext<"/api/workspace/[module]">) {
  try {
    const {module}=await context.params,p=new URL(request.url).searchParams,workspace=p.get('workspaceId')??p.get('workspace')??'local';
    const access=dashboardAccess(request,workspace);
    if(module==='approvals'){
     const denied=access.deny('messaging.view');
     if(denied)return denied;
     const data=workspaceSnapshot(module,p) as {settings:unknown;requests:Array<{data:Record<string,unknown>}>;campaigns:Array<{id:string;config:Record<string,unknown>}>;canvases:Array<{id:string;teamIds?:string[]}>};
     const teams=(value:unknown)=>Array.isArray(value)?value.filter((id):id is string=>typeof id==='string'):[];
     const campaigns=data.campaigns.filter(row=>access.visible(teams(row.config.teamIds)));
     const canvases=data.canvases.filter(row=>access.visible(teams(row.teamIds)));
     const ids=new Set([...campaigns,...canvases].map(row=>row.id));
     return Response.json({...data,campaigns:campaigns.map(({id,...row})=>({id,name:"name" in row?row.name:id})),canvases:canvases.map(({id,...row})=>({id,name:"name" in row?row.name:id})),requests:data.requests.filter(row=>ids.has(String(row.data.entityId)))},{headers:{"Cache-Control":"no-store"}});
    }
    if(module==='events'){
     const denied=access.deny('reports.read')??access.deny('data.pii')??access.deny('data.custom_pii');
     if(denied)return denied;
     if(access.limited)return Response.json({error:'Workspace-wide report permission required.'},{status:403});
    }
    if(module==='exports'&&!access.has('data.export'))return access.deny('data.export')!;
    return Response.json(workspaceSnapshot(module,p));
  }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to load workspace." }, { status: 400 }); }
}
export async function POST(request: Request, context: RouteContext<"/api/workspace/[module]">) {
  try {
    const {module}=await context.params,input=await request.json();
    if(module==='agents'&&input.action==='run'){
     const agent=getResource(String(input.id??''));
     if(agent&&consoleAgentTypes.includes(agent.type)){
      const workspace=String(agent.data.workspaceId??'local');
      const access=dashboardAccess(request,workspace);
      const denied=access.deny('messaging.manage');
      if(denied)return denied;
      if(!access.visible(agentTeamIds(agent.data)))return Response.json({error:'Agent not found.'},{status:404});
      return Response.json({error:'Use the Agent Console test endpoint.'},{status:400});
     }
    }
    if(module==='approvals'){
     const entity=input.action==='request'?input:getResource(String(input.id))?.data;
     const id=String(entity?.entityId??'');
     const workspace=String((entity?.entity==='canvas'?getResource(id)?.data:getCampaign(id)?.config)?.workspaceId??'local');
     const denied=dashboardAccess(request,workspace).deny(input.action==='request'?'messaging.manage':'messaging.approve');
     if(denied)return denied;
    }
    if(module==='exports'){
     const access=dashboardAccess(request,String(input.workspaceId??'local'));
     const denied=access.deny('data.export')??access.deny('data.pii')??access.deny('data.custom_pii');
     if(denied)return denied;
    }
    return Response.json(await workspaceAction(module,input));
  }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to perform action." }, { status: 400 }); }
}
