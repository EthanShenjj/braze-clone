import { getCampaign, getResource } from "./braze-store";
import { hasWebhookConfiguration, webhookAccess, webhookCredentialIds, webhookPermissionError } from "./webhook-access";

export function authorizeWebhookConfig(request:Request,workspaceId:string,surface:"canvas"|"campaign"|"template",value:unknown,previous?:unknown) {
  const linked = surface==="canvas" ? linkedWebhookCampaigns(value,workspaceId) : [];
  const denied=webhookPermissionError(request,workspaceId,surface,[value,previous,linked]);
  if(denied)return denied;
  const access=webhookAccess(request,workspaceId);
  if(access.configured && access.manage && !access.test(surface) && hasWebhookConfiguration([value,previous,linked]))
    return Response.json({error:"Editing this Webhook requires the matching message editing permission."},{status:403});
  for(const id of new Set(webhookCredentialIds([value,linked]))){
    const record=getResource(id);
    if(record?.type!=="webhook-credentials"||record.status!=="Active"||String(record.data.workspaceId??"local")!==workspaceId)
      return Response.json({error:"The selected Webhook credential is unavailable in this workspace."},{status:400});
  }
}

function linkedWebhookCampaigns(value:unknown,workspaceId:string) {
  if(!value||typeof value!=="object"||!("nodes" in value)||!Array.isArray(value.nodes))return [];
  return value.nodes.flatMap(node=>{
    const id=node?.config?.linkedCampaignId;
    if(typeof id!=="string")return [];
    const campaign=getCampaign(id);
    return campaign?.channel==="webhook"&&String(campaign.config.workspaceId??"local")===workspaceId?[campaign]:[];
  });
}
