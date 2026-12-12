import { pushTestGatewayReceipt, pushTestGatewaySnapshot } from "@/lib/braze-store";

export const runtime = "nodejs";

export function GET(request: Request) {
  return Response.json(pushTestGatewaySnapshot(new URL(request.url).searchParams.get("workspaceId") ?? "local"),
    { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const { workspaceId, attemptId, eventId, type } = await request.json();
    if (![workspaceId,attemptId,eventId,type].every(value=>typeof value==="string"&&value.trim())) throw new Error("Choose a workspace, delivery and receipt.");
    return Response.json(pushTestGatewayReceipt(workspaceId,attemptId,eventId,type));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to record the receipt." }, { status: 400 });
  }
}
