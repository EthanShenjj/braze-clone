import { predictiveDatabase, workspaceTransaction } from "@/lib/braze-store";
import { nativeRouteError, requestBytes, writeNativeMessageFact } from "@/lib/native-messaging/routes";
import { receiveMetaWebhook, verifyMetaChallenge } from "@/lib/native-whatsapp";

export const runtime = "nodejs";

export function GET(request: Request) {
  try { return new Response(verifyMetaChallenge(new URL(request.url))); }
  catch (error) { return nativeRouteError(error); }
}

export async function POST(request: Request) {
  try {
    const raw = await requestBytes(request);
    return Response.json(workspaceTransaction(() => receiveMetaWebhook(predictiveDatabase(), request.headers.get("x-hub-signature-256") ?? "", raw, writeNativeMessageFact)));
  } catch (error) { return nativeRouteError(error); }
}
