import { applyProfileRows, getUser, listResources, registerSdkPushTestDevice, trackProfileEvent, userFeatureFlags, workspaceTransaction,sdkCampaignMessages,sdkWorkspaceBanners,sdkMessageReceipt,submitSdkSurvey } from "@/lib/braze-store";
import { authorizeSdk } from "@/lib/integration-auth";
import { evaluateFlag, objectValue } from "@/lib/workspace-modules";
export const runtime = "nodejs";
export function GET(request: Request) {
  try {
    const userId = new URL(request.url).searchParams.get("userId") ?? ""; const app = authorizeSdk(request, userId); const user = getUser(userId); if (!user) return Response.json({ error: "User not found." }, { status: 404 });
    const messages=sdkCampaignMessages(user.id);
    return Response.json({ feature_flags: userFeatureFlags(user.id),...messages,banners:[...messages.banners,...sdkWorkspaceBanners(user)], geofences: app.data.geofences ? listResources("locations").filter(r => r.status === "Active") : [] });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unauthorized." }, { status: 401 }); }
}
export async function POST(request: Request) {
  try {
    const input = await request.json(); const id = String(input.external_id ?? ""); if (!id) throw new Error("external_id is required."); const app = authorizeSdk(request, id);
    if (input.message_id && input.survey_choice_ids !== undefined) return Response.json(submitSdkSurvey(id, String(input.message_id), input.survey_choice_ids));
    if(input.message_id&&input.receipt)return Response.json(sdkMessageReceipt(id,String(input.message_id),String(input.receipt)));
    const result = workspaceTransaction(() => {
      const profile = applyProfileRows([{ ...objectValue(input.attributes), external_id: id }], String(app.data.workspaceId ?? "local"));
      if (input.push_device !== undefined) registerSdkPushTestDevice(app,id,objectValue(input.push_device));
      const properties = objectValue(input.properties);
      const version = input.app_version ?? input.appVersion ?? properties.app_version ?? properties.appVersion;
      const appVersion = typeof version === "string" && version.trim() ? { appVersion: version.trim() } : {};
      if (input.session === true) trackProfileEvent({ userId: id, name: "session_start", source: "session", createdAt: input.time, properties: { appId: app.id, ...appVersion } });
      if (input.event) trackProfileEvent({ userId: id, name: String(input.event), source: input.source ?? "custom", createdAt: input.time, properties: { ...properties, ...appVersion, appId: app.id } });
      return profile;
    });
    return Response.json({ message: "success", ...result });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Invalid SDK request." }, { status: 400 }); }
}
