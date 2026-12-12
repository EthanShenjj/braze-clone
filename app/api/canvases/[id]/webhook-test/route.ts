import {webhookPermissionError} from "@/lib/webhook-access";
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { testCanvasWebhookStep } from "@/lib/braze-store";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const raw = await request.text();
    if (raw.length > 262144) return Response.json({ error: "The test configuration is too large." }, { status: 413 });
    const input = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Choose a Webhook test configuration.");
    const { id } = await params;
    const denied=webhookPermissionError(request,String(input.workspaceId??""),"canvas",input.variant,"test")??
      authorizeWebhookConfig(request,String(input.workspaceId??""),"canvas",input.variant);
    if(denied)return denied;
    return Response.json(await testCanvasWebhookStep(id,input), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error && error.status === 404 ? 404 : 400;
    return Response.json({ error: error instanceof Error ? error.message : "Unable to test the Webhook." }, { status });
  }
}
