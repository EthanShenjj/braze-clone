import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {getResource,getCampaign} from '@/lib/braze-store';
import { workspaceAction, workspaceSnapshot } from "@/lib/workspace-service";
export const runtime = "nodejs";
export async function GET(request: Request, context: RouteContext<"/api/workspace/[module]">) {
  try {
    const {module}=await context.params,p=new URL(request.url).searchParams,workspace=p.get('workspaceId')??p.get('workspace')??'local';
    const access=dashboardAccess(request,workspace);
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
