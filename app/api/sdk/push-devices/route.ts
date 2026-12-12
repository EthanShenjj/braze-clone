import { getUser, predictiveDatabase, workspaceTransaction } from "@/lib/braze-store";
import { authorizeSdk } from "@/lib/integration-auth";
import { assertDeviceProof, field, NativeMessagingError } from "@/lib/native-messaging/core";
import { nativeRouteError, requestObject } from "@/lib/native-messaging/routes";
import { installationId, updatePushDevice } from "@/lib/native-push";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const input = await requestObject(request);
    const userId = field(input.external_id, "external user ID"), installation = installationId(input.installationId);
    if (!request.headers.has("x-sdk-signature")) throw new NativeMessagingError("SDK user authentication is required.", 401);
    let app;
    try { app = authorizeSdk(request, userId); }
    catch { throw new NativeMessagingError("A valid app and SDK user signature are required.", 401); }
    const workspaceId = String(app.data.workspaceId ?? "local"), scope = { workspaceId, appId: app.id, userId };
    assertDeviceProof(request, scope, installation);
    return Response.json(workspaceTransaction(() => {
      const user = getUser(userId);
      if (!user || String(user.attributes.workspaceId ?? user.attributes.workspace_id ?? "local") !== workspaceId) {
        throw new NativeMessagingError("Choose a user from this app's workspace.", 403);
      }
      return updatePushDevice(predictiveDatabase(), scope, app.data, input);
    }));
  } catch (error) { return nativeRouteError(error); }
}
