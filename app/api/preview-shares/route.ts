import { randomUUID } from "node:crypto";
import { getCampaign, getResource, createResource, listResources } from "@/lib/braze-store";
import { compilePush } from "@/lib/channel-message-model";
import { workspaceContentBlockHtml } from "@/lib/email-liquid";
import { resolveLiquidPreview } from "@/lib/email-editor-model";
import { cleanPreviewMarkup, escapePreview, redactPreviewText, samplePreviewProfile } from "@/lib/preview-share";
import { dashboardAccess, workspaceOptimizationPaused } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";
const reply = (value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});

export async function POST(request: Request) {
  const input = await request.json().catch(()=>null);
  if (typeof input?.workspaceId !== "string" || typeof input.sourceId !== "string" ||
      !["campaign","canvas","content-block"].includes(input.source) || !["email","push","content-block"].includes(input.kind))
    return reply({error:"Choose a preview to share."},400);
  if (workspaceOptimizationPaused(input.workspaceId)) return reply({error:"Creating preview links is paused in this workspace."},503);
  const access = dashboardAccess(request,input.workspaceId);
  const denied = access.deny("messaging.manage");
  if (denied) return denied;
  const source = input.source === "campaign" ? getCampaign(input.sourceId) : getResource(input.sourceId);
  const data = source && ("config" in source ? source.config : source.data);
  if (!data || (data.workspaceId??"local")!==input.workspaceId ||
      !access.visible(Array.isArray(data.teamIds)?data.teamIds:[]))
    return reply({error:"Preview source not found."},404);
  if (input.source !== "campaign" && (source && "type" in source ? source.type : "") !==
      (input.source === "canvas" ? "canvas" : "content-blocks")) return reply({error:"Preview source not found."},404);
  if ((input.source === "content-block") !== (input.kind === "content-block"))
    return reply({error:"Choose a preview from this source."},400);
  const subject = typeof input.subject === "string" ? input.subject.slice(0,500) : "";
  const body = typeof input.body === "string" ? input.body : "";
  if (body.length > 500_000 || input.config && JSON.stringify(input.config).length > 500_000)
    return reply({error:"This preview exceeds the size limit."},413);
  const invalidTemplate = (value: string) => /{%[-\s]*(?:include|render|layout|liquid)\b/i.test(value);
  if ([subject, body, JSON.stringify(input.config??{})].some(invalidTemplate))
    return reply({error:"This preview contains an unsupported Liquid directive."},422);
  const contentBlocks = input.kind === "push" ? undefined : Object.fromEntries(listResources("content-blocks")
    .filter(row => (row.data.workspaceId??"local")===input.workspaceId && !["Draft","Archived"].includes(row.status) &&
      access.visible(Array.isArray(row.data.teamIds)?row.data.teamIds:[]) && typeof row.data.content==="string" &&
      !invalidTemplate(row.data.content))
    .map(row => [row.name,workspaceContentBlockHtml(String(row.data.content),row.data.width)]));
  const profile = {...samplePreviewProfile,language:typeof input.language === "string" ? input.language.slice(0,40) : "en"};
  const render = (value:string) => resolveLiquidPreview(value,profile,"en",{contentBlocks},true);
  let html: string;
  try {
    if (input.kind === "push") {
      const push = compilePush({channel:"push",subject,body,config:{channelValues:input.config?.channelValues??{}}},profile);
      html = push.platforms.slice(0,5).map((value: {platform:string;title:string;body:string})=>
        `<section><small>${escapePreview(String(value.platform))}</small><h2>${escapePreview(redactPreviewText(value.title))}</h2><p>${escapePreview(redactPreviewText(value.body))}</p></section>`).join("");
    } else {
      const content = input.plain === true ? `<pre>${escapePreview(render(body))}</pre>` : render(body);
      const clean = cleanPreviewMarkup(content,input.workspaceId);
      html = input.kind === "email" ? `<h1>${escapePreview(redactPreviewText(render(subject)))}</h1>${clean}` : clean;
    }
  } catch {
    return reply({error:"This preview could not be rendered with the sample profile."},422);
  }
  if (html.length > 2_000_000) return reply({error:"This preview exceeds the size limit."},413);
  const token = randomUUID();
  const expiresAt = Date.now()+7*86400000;
  const saved = createResource({type:"shared-message-previews",name:"Shared message preview",data:{
    workspaceId:input.workspaceId,kind:input.kind,issuer:access.identity,html,token,expiresAt,
  }});
  return reply({url:`/api/preview-shares/${saved.id}?token=${token}`,expiresAt},201);
}
