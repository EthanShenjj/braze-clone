import { predictiveDatabase } from "@/lib/braze-store";
import { nativeRouteError, requestObject, workspaceFromRequest } from "@/lib/native-messaging/routes";
import { sendLiveActivity } from "@/lib/native-push";
import { authorizeWorkspaceFeature } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const workspaceId = workspaceFromRequest(request);
    authorizeWorkspaceFeature(request, workspaceId, "messaging.send");
    const input = await requestObject(request);
    return Response.json(await sendLiveActivity(predictiveDatabase(), workspaceId, input), { status: 202 });
  } catch (error) { return nativeRouteError(error); }
}
