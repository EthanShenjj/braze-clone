import { agentTeamIds, consoleAgentTypes } from "@/lib/agent-console-model";
import {dashboardAccess} from "@/lib/workspace-feature-auth";
import { webhookPermissionError, webhookSurfaceView, webhookAccess } from "@/lib/webhook-access";
import {authorizeWebhookConfig} from "@/lib/webhook-route-access";
import { isCanvasGraph } from "@/lib/canvas-model";
import { validateInAppSnapshot } from "@/lib/in-app-runtime";
import { createResource, deleteResource, getResource, listResources, updateResource, managedWebhookCredentialMetadata } from "@/lib/braze-store";

export const runtime = "nodejs";
// Merge history is written only by actual preview and merge operations.
const mergeHistoryType='audience-merge-history';
const canvasActionTypes=new Set(["shared-message-previews","message-report-definitions","message-report-snapshots",'canvas','canvas-test-runs','canvas-evaluations','canvas-runtime-subscriptions','canvas-runtime-state','canvas-delivery-jobs','canvas-connector-jobs','canvas-context','canvas-versions','canvas-message-timing','canvas-send-time','canvas-sms-deliveries']);
const actionOnly = new Set(["agent-versions","recommendations", "ai-decisioning", "canvas-send-time", "canvas-context", "workspace-quiet-hours", "canvas-versions", "approval-requests", "user-events", "exports-log", "ingestion-runs", "transformation-runs", "agent-runs", "landing-page-submissions", "integration-api-keys", "promotion-code-allocations", "feature-assignments", "campaign-jobs", "sdk-messages", "message-assets", "message-links", "nps-token", "nps-responses", "survey-responses", "banner-dismissals", "webhook-retries", "webhook-hosts", "campaign-audience-calculations", "subscription-group-statistics", "subscription-group-metadata"]);

const managedWorkspaceResources = new Set(["approval-workflow", "canvas-templates", "content-blocks", ...consoleAgentTypes,"report-builder"]);
function managedAccess(request: Request, type: string, workspaceId: string, write: boolean) {
  if (!managedWorkspaceResources.has(type)) return null;
  const access = dashboardAccess(request, workspaceId);
  if (type === "report-builder") return access.limited?Response.json({error:"Use Message reports for team sources."},{status:403}):access.deny(write?"reports.edit":"reports.read");
  if (type === "approval-workflow" && write && access.limited)
    return Response.json({error: "Workspace-wide access is required to manage approval settings."}, {status: 403});
  return access.deny(write ? "messaging.manage" : "messaging.view");
}

function credentialDenied(){return Response.json({error:"Manage App Group permission is required."},{status:403});}
function credentialWriteIssue(data:Record<string,unknown>|undefined,previous?:Record<string,unknown>){
  if(!previous&&typeof data?.allowedHost!=="string"||previous?.allowedHost&& !data?.allowedHost)
    return Response.json({error:"Enter an exact destination hostname."},{status:400});
  if (data?.scheme === "Headers") {
    if (!Array.isArray(data.headerReferences) || data.headerReferences.some(item => typeof item?.credentialEnv !== "string" ||
        !/^BRAZE_WEBHOOK_SECRET_[A-Z0-9_]+$/.test(item.credentialEnv)))
      return Response.json({error:"Use BRAZE_WEBHOOK_SECRET_ environment variable references."},{status:400});
    return;
  }
  if(data?.credentialEnv!==previous?.credentialEnv&&!(typeof data?.credentialEnv==="string"&&/^BRAZE_WEBHOOK_SECRET_[A-Z0-9_]+$/.test(data.credentialEnv)))
    return Response.json({error:"Use a BRAZE_WEBHOOK_SECRET_ environment variable reference."},{status:400});
}

export async function GET(request: Request, context: RouteContext<"/api/resources/[type]">) {
  const { type } = await context.params; const { searchParams } = new URL(request.url);
  if(["agent-versions","agent-runs"].includes(type))return Response.json({error:"Use Agent Console history."},{status:403});
  if(canvasActionTypes.has(type))return Response.json({error:'Use the dedicated scoped Canvas endpoint.'},{status:403});
  if (["message-assets","nps-token","message-links","sdk-messages","banner-dismissals","webhook-retries","webhook-hosts","campaign-jobs","campaign-audience-calculations"].includes(type))return Response.json({error:"Use the dedicated message endpoint."},{status:403});
  if (type === "integration-api-keys") return Response.json({ error: "Use /api/workspace/api-keys to view redacted key metadata." }, { status: 400 });
  const scope=searchParams.get("workspaceId")??searchParams.get("workspace")??(["recommendations","ai-decisioning"].includes(type)?"local":null);
  const workspaceId=scope??"local";
  const managedDenied=managedAccess(request,type,workspaceId,false);
  if(managedDenied)return managedDenied;
  const credentialRequest=type==="webhook-credentials";
  const access=webhookAccess(request,workspaceId);
  const surface=searchParams.get("surface");
  if(credentialRequest&&!(surface==="canvas"||surface==="campaign"||surface==="template"?access.select(surface):access.manage))
    return Response.json({error:"Webhook credential access is required."},{status:403,headers:{"Cache-Control":"no-store"}});
  const records=listResources(type,searchParams.get("q")??"").filter(row=>credentialRequest||["webhook-templates","canvas-templates","approval-workflow","content-blocks","report-builder"].includes(type)?String(row.data.workspaceId??"local")===workspaceId:scope===null||String(row.data.workspaceId??"local")===scope);
  if(consoleAgentTypes.includes(type)){
    const access=dashboardAccess(request,workspaceId);
    return Response.json({data:records.filter(row=>String(row.data.workspaceId??"local")===workspaceId&&access.visible(agentTeamIds(row.data)))},
      {headers:{"Cache-Control":"no-store"}});
  }
  const data=credentialRequest?records.map(record=>{
    const metadata=managedWebhookCredentialMetadata(record);
    if(surface===null)return metadata;
    return {id:metadata.id,name:metadata.name,status:metadata.status,data:{allowedHost:metadata.data.allowedHost,includeSubdomains:metadata.data.includeSubdomains}};
  }):type==="webhook-templates"?webhookSurfaceView(request,workspaceId,surface==="canvas"||surface==="campaign"?surface:"template",records,true):type==="canvas-templates"?webhookSurfaceView(request,workspaceId,"canvas",records):records;
  return Response.json({data},credentialRequest||type==="webhook-templates"?{headers:{"Cache-Control":"no-store"}}:undefined);
}

export async function POST(request: Request, context: RouteContext<"/api/resources/[type]">) {
  if(canvasActionTypes.has((await context.params).type))return Response.json({error:'Use the dedicated Canvas action endpoint.'},{status:400});
  if((await context.params).type===mergeHistoryType)return Response.json({error:'Use the dedicated duplicate profile endpoint.'},{status:400});
  if (actionOnly.has((await context.params).type)) return Response.json({ error: "Use the dedicated workspace action endpoint." }, { status: 400 });
  if ((await context.params).type === "global-control-group") return Response.json({ error: "Use /api/global-control-group." }, { status: 400 });
  const { type } = await context.params; if (type === "email-preferences") return Response.json({ error: "Use the versioned email-preferences endpoint to change workspace settings." }, { status: 400 }); const input = await request.json();
  if (!input.name) return Response.json({ error: "name is required" }, { status: 400 });
  const scope = new URL(request.url).searchParams.get("workspaceId");
  if (scope) input.data = { ...input.data, workspaceId: scope };
  const managedDenied=managedAccess(request,type,String(input.data?.workspaceId??"local"),true);
  if(managedDenied)return managedDenied;
  if(consoleAgentTypes.includes(type)&&!dashboardAccess(request,String(input.data?.workspaceId??"local")).visible(agentTeamIds(input.data??{})))
    return Response.json({error:"Choose a team assigned to this account."},{status:403});
  if (type === "canvas-templates" && !isCanvasGraph(input.data?.graph))
    return Response.json({error: "Template requires a valid Canvas graph."}, {status:400});
  if(type==="webhook-credentials"){
    if(!webhookAccess(request,String(input.data?.workspaceId??"local")).manage)return credentialDenied();
    const issue=credentialWriteIssue(input.data);if(issue)return issue;
    delete input.id;
  }
  if(type==="webhook-templates"||type==="canvas-templates"){
    const denied=authorizeWebhookConfig(request,String(input.data?.workspaceId??"local"),type==="canvas-templates"?"canvas":"template",type==="canvas-templates"?input.data?.graph:input.data);
    if(denied)return denied;
  }
  try { if (type === "in-app-message-templates" && input.data?.variant !== undefined) validateInAppSnapshot(input.data.variant); const record=createResource({ ...input, type });return Response.json(type==="webhook-credentials"?managedWebhookCredentialMetadata(record):record, { status: 201 }); } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to create resource" }, { status: error&&typeof error==="object"&&"status" in error&&error.status===403?403:400 }); }
}

export async function PATCH(request: Request, context: RouteContext<"/api/resources/[type]">) {
  if(canvasActionTypes.has((await context.params).type))return Response.json({error:'Canvas execution records cannot be edited.'},{status:400});
  if((await context.params).type===mergeHistoryType)return Response.json({error:'Merge history cannot be edited.'},{status:400});
  if (actionOnly.has((await context.params).type)) return Response.json({ error: "Use the dedicated workspace action endpoint." }, { status: 400 });
  const { type } = await context.params; if (type === "email-preferences") return Response.json({ error: "Use the versioned email-preferences endpoint to change workspace settings." }, { status: 400 }); const input = await request.json();
  if (!input.id) return Response.json({ error: "id is required" }, { status: 400 });
  const existing = getResource(String(input.id));
  const scope = new URL(request.url).searchParams.get("workspaceId");
  if (existing?.type !== type || scope && String(existing.data.workspaceId ?? "local") !== scope) return Response.json({ error: "Resource not found" }, { status: 404 });
  const workspaceId=String(existing.data.workspaceId??"local");
  const managedDenied=managedAccess(request,type,workspaceId,true);
  if(managedDenied)return managedDenied;
  if(consoleAgentTypes.includes(type)){
    const access=dashboardAccess(request,workspaceId);
    if(!access.visible(agentTeamIds(existing.data))||input.data&&!access.visible(agentTeamIds(input.data)))
      return Response.json({error:"Agent not found."},{status:404});
    if(input.expectedUpdatedAt!==existing.updatedAt)
      return Response.json({error:"This agent changed. Reload and try again."},{status:409});
  }
  if(managedWorkspaceResources.has(type)&&input.data?.workspaceId!==undefined&&input.data.workspaceId!==workspaceId)
    return Response.json({error:"The workspace cannot be changed."},{status:400});
  if(type==="canvas-templates"&&input.data?.graph!==undefined&&!isCanvasGraph(input.data.graph))
    return Response.json({error:"Invalid Canvas template graph."},{status:400});
  if(["webhook-credentials","webhook-templates","canvas-templates"].includes(type)){
    if(type==="webhook-credentials"&&!webhookAccess(request,workspaceId).manage)return credentialDenied();
    if(type==="webhook-templates"){const denied=authorizeWebhookConfig(request,workspaceId,"template",input.data,existing.data);if(denied)return denied;}
    if(type==="canvas-templates"){const denied=authorizeWebhookConfig(request,workspaceId,"canvas",input.data?.graph,existing.data.graph);if(denied)return denied;}
    if(input.data?.workspaceId!==undefined&&input.data.workspaceId!==workspaceId)return Response.json({error:"The workspace cannot be changed."},{status:400});
    if(input.data!==undefined){
      input.data={...existing.data,...input.data,workspaceId};
      if(type==="webhook-credentials"){const issue=credentialWriteIssue(input.data,existing.data);if(issue)return issue;}
    }
  }
  if (scope && input.data !== undefined) input.data = { ...input.data, workspaceId: scope };
  try {
    if (type === "in-app-message-templates" && input.data?.variant !== undefined) validateInAppSnapshot(input.data.variant);
    const updated = updateResource(String(input.id), { name: input.name, status: input.status, description: input.description, data: input.data }, input.expectedUpdatedAt === undefined ? undefined : String(input.expectedUpdatedAt));
    return Response.json(type==="webhook-credentials"&&updated?managedWebhookCredentialMetadata(updated):updated);
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to update resource" }, { status: error&&typeof error==="object"&&"status" in error&&error.status===403?403:409 }); }
}

export async function DELETE(request: Request, context: RouteContext<"/api/resources/[type]">) {
  if(canvasActionTypes.has((await context.params).type))return Response.json({error:'Canvas execution records cannot be deleted through resources.'},{status:400});
  if((await context.params).type===mergeHistoryType)return Response.json({error:'Merge history cannot be deleted.'},{status:400});
  if (actionOnly.has((await context.params).type)) return Response.json({ error: "Recorded workspace history cannot be deleted through resources." }, { status: 400 });
  const { type } = await context.params; if (type === "email-preferences") return Response.json({ error: "Workspace preferences cannot be deleted through resources." }, { status: 400 }); const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return Response.json({ error: "id is required" }, { status: 400 });
  const existing=getResource(id),workspaceId=String(existing?.data.workspaceId??"local");
  if(existing?.type!==type||searchParams.has("workspaceId")&&searchParams.get("workspaceId")!==workspaceId)return Response.json({error:"Resource not found"},{status:404});
  const managedDenied=managedAccess(request,type,workspaceId,true);
  if(managedDenied)return managedDenied;
  if(consoleAgentTypes.includes(type)&&!dashboardAccess(request,workspaceId).visible(agentTeamIds(existing.data)))return Response.json({error:"Agent not found."},{status:404});
  if(type==="webhook-credentials"&&!webhookAccess(request,workspaceId).manage)return credentialDenied();
  if(type==="webhook-templates"||type==="canvas-templates"){
    const denied=webhookPermissionError(request,workspaceId,type==="canvas-templates"?"canvas":"template",existing.data);if(denied)return denied;
  }
  try { return Response.json(deleteResource(id, searchParams.get("expectedUpdatedAt") ?? undefined)); } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to delete resource" }, { status: error&&typeof error==="object"&&"status" in error&&error.status===403?403:404 }); }
}
