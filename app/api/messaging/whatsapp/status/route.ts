import { predictiveDatabase } from "@/lib/braze-store";
import { field } from "@/lib/native-messaging/core";
import { nativeRouteError, workspaceFromRequest } from "@/lib/native-messaging/routes";
import { nativeWhatsAppStatus } from "@/lib/native-whatsapp";
import { authorizeWorkspaceFeature } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

export function GET(request: Request) {
  try {
    const workspaceId = workspaceFromRequest(request);
    authorizeWorkspaceFeature(request, workspaceId, "messaging.send");
    const id = field(new URL(request.url).searchParams.get("providerId"), "Meta message ID");
    return Response.json(nativeWhatsAppStatus(predictiveDatabase(), workspaceId, id));
  } catch (error) { return nativeRouteError(error); }
}
