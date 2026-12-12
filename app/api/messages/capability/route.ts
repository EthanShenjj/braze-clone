import { messageDeliveryCapability } from "@/lib/message-delivery";
export const runtime="nodejs";
export function GET(request: Request){
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "local";
  return Response.json({channels:["email","sms","line","whatsapp","push","iam","banner","content"].map(channel => messageDeliveryCapability(channel, workspaceId))});
}
