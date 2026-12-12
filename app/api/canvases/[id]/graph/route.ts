import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { getCanvasWorkspace, getResource, getCanvas, saveCanvasGraph } from "@/lib/braze-store";
import { isCanvasGraph } from "@/lib/canvas-model";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, context: Context) {
  const { id } = await context.params;
  const input = await request.json().catch(() => null);
  const workspaceId=new URL(request.url).searchParams.get('workspaceId')??input?.workspaceId??'local',canvas=getCanvas(id);
  if(!canvas||canvas.workspaceId!==workspaceId||input?.workspaceId!==undefined&&input.workspaceId!==workspaceId)return Response.json({error:'Canvas not found.'},{status:404});
  if (!isCanvasGraph(input?.graph)) return Response.json({ error: "Invalid Canvas graph." }, { status: 400 });
  const access=dashboardAccess(request,workspaceId),guard=access.deny('messaging.manage');if(guard)return guard;
  const teams=getResource(id)?.data.teamIds;
  if(!access.visible(Array.isArray(teams)?teams:[]))return Response.json({error:'Canvas not found.'},{status:404});
  const denied=authorizeWebhookConfig(request,workspaceId,"canvas",input.graph,getCanvasWorkspace(id).graph);
  if(denied)return denied;
  try { return Response.json(saveCanvasGraph(input.graph, input.updatedAt, id)); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Canvas save failed." }, { status: 409 }); }
}
