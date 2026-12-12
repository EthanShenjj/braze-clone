import { predictiveDatabase, workspaceTransaction } from "@/lib/braze-store";
import { field } from "@/lib/native-messaging/core";
import { nativeRouteError, requestObject, workspaceFromRequest } from "@/lib/native-messaging/routes";
import { queueTransactionalEmail, transactionalEmailStatus } from "@/lib/transactional-email";
import { authorizeWorkspaceFeature } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export function GET(request: Request) {
  try {
    const workspaceId = workspaceFromRequest(request);
    authorizeWorkspaceFeature(request, workspaceId, "messaging.send");
    const id = field(new URL(request.url).searchParams.get("id"), "message ID");
    return Response.json(transactionalEmailStatus(predictiveDatabase(), workspaceId, id));
  } catch (error) { return nativeRouteError(error); }
}

export async function POST(request: Request) {
  try {
    const workspaceId = workspaceFromRequest(request);
    authorizeWorkspaceFeature(request, workspaceId, "messaging.send");
    const input = await requestObject(request), key = request.headers.get("idempotency-key") ?? "";
    const result = workspaceTransaction(() => queueTransactionalEmail(predictiveDatabase(), workspaceId, key, input));
    return Response.json(result, { status: result.duplicate ? 200 : 202 });
  } catch (error) { return nativeRouteError(error); }
}
