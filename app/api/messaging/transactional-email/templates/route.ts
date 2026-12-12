import { predictiveDatabase } from "@/lib/braze-store";
import { nativeRouteError, requestObject, workspaceFromRequest } from "@/lib/native-messaging/routes";
import { listTransactionalTemplates, saveTransactionalTemplate } from "@/lib/transactional-email";
import { authorizeWorkspaceFeature } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export function GET(request: Request) {
  try {
    const workspaceId = workspaceFromRequest(request);
    authorizeWorkspaceFeature(request, workspaceId, "messaging.manage");
    return Response.json({ data: listTransactionalTemplates(predictiveDatabase(), workspaceId) });
  } catch (error) { return nativeRouteError(error); }
}
export async function PUT(request: Request) {
  try {
    const workspaceId = workspaceFromRequest(request);
    authorizeWorkspaceFeature(request, workspaceId, "messaging.manage");
    return Response.json(saveTransactionalTemplate(predictiveDatabase(), workspaceId, await requestObject(request)));
  } catch (error) { return nativeRouteError(error); }
}
