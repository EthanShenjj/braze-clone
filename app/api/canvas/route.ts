import {webhookPermissionError,webhookSurfaceView} from "@/lib/webhook-access";
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { getCanvasWorkspace, launchCanvasGraph, saveCanvasGraph } from "@/lib/braze-store";
import { isCanvasGraph } from "@/lib/canvas-model";

export const runtime = "nodejs";

export async function GET(request:Request) {
  return Response.json(webhookSurfaceView(request,"local","canvas",getCanvasWorkspace()),{headers:{"Cache-Control":"no-store"}});
}

export async function PUT(request: Request) {
  const input = await request.json().catch(() => null);
  if (!isCanvasGraph(input?.graph)) return Response.json({ error: "Invalid Canvas graph." }, { status: 400 });
  try {
    const denied=authorizeWebhookConfig(request,"local","canvas",input.graph,getCanvasWorkspace().graph);if(denied)return denied;
    return Response.json(saveCanvasGraph(input.graph, input.updatedAt));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Canvas save failed." }, { status: 409 });
  }
}

export async function POST(request:Request) {
  try {
    const denied=webhookPermissionError(request,"local","canvas",getCanvasWorkspace().graph);if(denied)return denied;
    return Response.json(launchCanvasGraph(), { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Canvas launch failed." }, { status: 422 });
  }
}
