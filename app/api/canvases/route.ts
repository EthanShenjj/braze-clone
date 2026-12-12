import {dashboardAccess} from '@/lib/workspace-feature-auth';
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { createCanvas, getResource, listCanvases } from "@/lib/braze-store";
import { initialCanvasGraph, isCanvasGraph } from "@/lib/canvas-model";

import { normalizeCanvasWizard } from "@/lib/canvas-wizard-model";

export const runtime = "nodejs";

export async function GET(request:Request) {
  const guard=dashboardAccess(request,new URL(request.url).searchParams.get('workspaceId')||'local').deny('messaging.view');if(guard)return guard;
  return Response.json({ data: listCanvases(new URL(request.url).searchParams.get("workspaceId")||"local") });
}

export async function POST(request: Request) {
  const input = await request.json().catch(() => null);
  if (!input || typeof input.name !== "string" || input.workspaceId !== undefined && typeof input.workspaceId !== "string" || input.description !== undefined && typeof input.description !== "string" || input.tags !== undefined && (!Array.isArray(input.tags) || input.tags.some((tag: unknown) => typeof tag !== "string"))) return Response.json({ error: "Invalid Canvas details." }, { status: 400 });
  if (input.template !== undefined && !["welcome", "abandoned", "payment"].includes(input.template)) return Response.json({ error: "Unknown Canvas template." }, { status: 400 });
  const graph = input.template ? structuredClone(initialCanvasGraph) : { nodes: [structuredClone(initialCanvasGraph.nodes[0])], edges: [] as [string, string][] };
  if (input.template === "payment") { graph.nodes[1].label = "Wait until reminder"; graph.nodes[2].label = "Payment reminder email"; graph.nodes[2].config = { channel: "email", subject: "Your payment is coming up", message: "Your payment is coming up soon. Please review your account." }; }
  if (input.template === "abandoned") { graph.nodes[1].label = "Wait 2 hours"; graph.nodes[1].config = { durationHours: 2 }; graph.nodes[2].label = "Abandoned intent email"; graph.nodes[2].config = { channel: "email", subject: "Pick up where you left off", message: "Your items are waiting. Continue where you left off." }; }
  if (input.template === "welcome") { graph.nodes[2].label = "Welcome email"; graph.nodes[2].config = { channel: "email", subject: "Welcome", message: "Welcome! We are glad you are here." }; }
  const guard=dashboardAccess(request,input.workspaceId??'local').deny('messaging.manage');if(guard)return guard;
  if (input.templateId !== undefined) {
    const workspaceId = input.workspaceId ?? "local";
    const template = typeof input.templateId === "string" ? getResource(input.templateId) : null;
    if (template?.type !== "canvas-templates" || template.status === "Archived" || String(template.data.workspaceId ?? "local") !== workspaceId)
      return Response.json({error: "Template not found in this workspace."}, {status: 404});
    if (!isCanvasGraph(template.data.graph)) return Response.json({error: "The template graph is invalid."}, {status: 422});
    const denied = authorizeWebhookConfig(request, workspaceId, "canvas", template.data.graph);
    if (denied) return denied;
    try {
      return Response.json(createCanvas({
        name: input.name, description: input.description ?? template.description, workspaceId, graph: template.data.graph,
        wizard: normalizeCanvasWizard(template.data.wizard), tags: input.tags ?? (Array.isArray(template.data.tags) ? template.data.tags : []),
      }), {status: 201});
    } catch (cause) {
      return Response.json({error: cause instanceof Error ? cause.message : "Could not apply the template."}, {status: 422});
    }
  }
  const denied=authorizeWebhookConfig(request,input.workspaceId??"local","canvas",graph);
  if(denied)return denied;
  try { return Response.json(createCanvas({ name: input.name, description: input.description, tags: input.tags, workspaceId:input.workspaceId, graph }), { status: 201 }); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Canvas creation failed." }, { status: 400 }); }
}
