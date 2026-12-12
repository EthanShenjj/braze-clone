import { predictiveDatabase, workspaceTransaction } from "@/lib/braze-store";
import { nativeRouteError, requestBytes, workspaceFromRequest } from "@/lib/native-messaging/routes";
import { receiveResendWebhook } from "@/lib/transactional-email";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const workspaceId = workspaceFromRequest(request), body = await requestBytes(request);
    return Response.json(workspaceTransaction(() => receiveResendWebhook(predictiveDatabase(), workspaceId, request.headers, body)));
  } catch (error) { return nativeRouteError(error); }
}
