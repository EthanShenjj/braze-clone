import "server-only";
import { canvasMessageChoices, canvasRateChannel } from "./canvas-message-channels";
import type { CanvasNode } from "./canvas-model";
import { campaignVariants, multichannelDeliveryChannels, isMultichannelCampaign } from "./campaign-shared";
import { getResource, listResources, predictiveDatabase, workspaceSegmentReportMembers } from "./braze-store";
import { engagementRows, type EngagementEvent, type EngagementGroup, type engagementPeriod } from "./engagement-report-model";
import { ReportingError, engagementEvents } from "./reporting-store";
import { isProductionReportFact } from "./reporting-model";
import { automaticReportChannels, messageCanvasViews, messageReportSelection, reportChannelNames, type MessageCanvasView, type MessageReportSelection } from "./message-report-model";

export type ReportAccess = { limited?: boolean; visible: (teams: string[]) => boolean };
type Owner = { id: string; name: string; source: "campaign" | "canvas"; tags: string[]; channels: string[]; teams: string[]; lastSent: string | null };
type MessageOwner = Owner & { variants: Map<string,string>; steps: Map<string,string> };
const strings = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

function ownersWithGrouping(workspace: string, access: ReportAccess) {
  const rows = predictiveDatabase().prepare(`
    SELECT id, name, 'campaign' AS source, channel, config_json AS config FROM campaigns
      WHERE COALESCE(json_extract(config_json,'$.workspaceId'),'local')=?
    UNION ALL
    SELECT id, name, 'canvas', '', data_json FROM resources
      WHERE type='canvas' AND COALESCE(json_extract(data_json,'$.workspaceId'),'local')=?
    ORDER BY name,id
  `).all(workspace, workspace) as { id: string; name: string; source: Owner["source"]; channel: string; config: string }[];
  return rows.flatMap(({ id, name, source, channel, config }): MessageOwner[] => {
    const data = JSON.parse(config);
    const teams = strings(data.teamIds ?? (data.teamId ? [data.teamId] : []));
    if (!access.visible(teams)) return [];
    const nodes = Array.isArray(data.nodes) ? data.nodes as CanvasNode[] : [];
    const channels = source === "campaign"
      ? isMultichannelCampaign(channel) ? multichannelDeliveryChannels({channel,config:data}) : [channel]
      : nodes.filter(node => node.kind === "message" || node.kind === "optimizer").flatMap(node => canvasMessageChoices(node).map(choice => choice.config.channel));
    const variants = source === "campaign" ? campaignVariants({id,channel,config:data})
      : Array.isArray(data.variants) ? data.variants as {id:string;name:string}[] : [];
    return [{ id,name,source,tags:strings(data.tags),teams,lastSent:null,
      variants:new Map(variants.map(variant=>[variant.id,variant.name])),
      steps:new Map(nodes.map(node=>[node.id,node.label])),
      channels:[...new Set(channels.map(value=>value==="feature"?"feature":canvasRateChannel(value)).filter(value=>value!==undefined))] }];
  });
}

export function messageReportOwners(workspace: string, access: ReportAccess, includeLastSent = false) {
  const owners=ownersWithGrouping(workspace,access);
  const sent=includeLastSent?lastReportSends(workspace,owners.map(owner=>owner.id)):new Map<string,string>();
  return owners.map(({variants:_variants,steps:_steps,...owner})=>({...owner,lastSent:sent.get(owner.id)??null}));
}

function lastReportSends(workspace:string,ids:string[]) {
  if(!ids.length)return new Map<string,string>();
  const sent=new Map<string,string>();
  const rows=predictiveDatabase().prepare(`
    SELECT campaign_id AS id, created_at AS at, event_type AS type, data_json AS data FROM message_events
    WHERE campaign_id IN (SELECT value FROM json_each(?))
      AND coalesce(json_extract(data_json,'$.workspaceId'),?)=?
      AND event_type IN ('sent','accepted','delivered','impression','impressed')
    ORDER BY created_at DESC`).iterate(JSON.stringify(ids),workspace,workspace) as Iterable<{id:string;at:string;type:string;data:string}>;
  for(const row of rows){
    if(!sent.has(row.id)&&isProductionReportFact(row.type,JSON.parse(row.data)))sent.set(row.id,row.at);
    if(sent.size===ids.length)break;
  }
  return sent;
}

export function messageReportSegments(workspace:string,access:ReportAccess) {
  return listResources("segments").filter(row=>row.status!=="Archived"&&(row.data.workspaceId??"local")===workspace&&
    access.visible(strings(row.data.teamIds))).map(({id,name})=>({id,name}));
}

function automaticChannels(config: MessageReportSelection) {
  return new Set<string>(config.channels.length ? config.channels : config.channel==="all" ? automaticReportChannels : [config.channel]);
}

export function selectReportOwners(workspace: string, config: MessageReportSelection, access: ReportAccess, before: string) {
  const owners = ownersWithGrouping(workspace, access).filter(owner => config.source === "all" || config.source === owner.source);
  if (access.limited && config.dimension === "channel") throw new ReportingError("Channel rows require workspace-wide report access.",403);
  if (config.segmentIds?.length) {
    const visible=new Set(messageReportSegments(workspace,access).map(segment=>segment.id));
    if(config.segmentIds.some(id=>!visible.has(id)))throw new ReportingError("One or more segments are unavailable.",403);
  }
  if (config.mode === "manual") {
    const matched = owners.filter(owner => config.ownerIds.includes(owner.id));
    if (matched.length !== config.ownerIds.length) throw new ReportingError("One or more report sources are unavailable for this account.", 403);
    return matched;
  }
  if (access.limited) throw new ReportingError("Automatic selection requires workspace-wide reporting access.", 403);
  const eligibleChannels=automaticChannels(config);
  const start = config.sentWithin ? new Date(Date.parse(before) - config.sentWithin * 86400000).toISOString() : "";
  const sent = start ? new Set(engagementEvents(workspace, start, before, {source: config.source, ownerIds: []})
    .filter(event => ["sent", "accepted", "delivered", "impression", "impressed"].includes(event.event_type) && eligibleChannels.has(canvasRateChannel(event.channel)??event.channel))
    .map(event => event.campaign_id)) : null;
  return owners.filter(owner => (!config.tags.length || config.tags.some(tag => owner.tags.includes(tag))) &&
    owner.channels.some(channel=>eligibleChannels.has(channel)) && (!sent || sent.has(owner.id)));
}

type GroupLabel = { key: string; name: string; ownerId: string; source: string; channel: string };
type SegmentGroup = { id: string; name: string; members: Set<string> };
function groupMessage(event:EngagementEvent, owner:MessageOwner, channel:string, day:string,
  config:MessageReportSelection, segments:SegmentGroup[], metadata:Record<string,unknown>, variantId:string, view?:MessageCanvasView): EngagementGroup[] {
  const nodeId=String(metadata.nodeId??metadata.canvasNodeId??(metadata.attributes as Record<string,unknown>|undefined)?.canvasNodeId??"");
  const step=owner.steps.get(nodeId)??(nodeId||"Unknown step");
  const variant=owner.variants.get(variantId)??(variantId||"Unattributed variant");
  const name=owner.name;
  const own=(key:string, title:string, groupChannel=""):GroupLabel=>
    ({key:JSON.stringify([owner.id,key]),name:title,ownerId:owner.id,source:event.source,channel:groupChannel});
  const group=(key:string,title:string,groupChannel=""):GroupLabel=>({key,name:title,ownerId:"",source:"",channel:groupChannel});
  const matched=segments.filter(segment=>segment.members.has(event.user_id));
  let rows:GroupLabel[];
  if (view) {
    if(view==="canvas")rows=[own("",name)];
    else if(view==="variant")rows=[own(JSON.stringify(["variant",variantId]),[name,variant].join(" / "))];
    else if(view==="step")rows=[own(JSON.stringify(["step",nodeId]),[name,step].join(" / "))];
    else rows=[own(JSON.stringify(["message",nodeId,channel]),[name,step,reportChannelNames[channel]??channel].join(" / "),channel)];
  } else if(config.dimension==="channel")rows=[group(JSON.stringify(["channel",channel]),reportChannelNames[channel]??channel,channel)];
  else if(config.dimension==="tag")rows=(owner.tags.length?owner.tags:[""]).map(tag=>group(JSON.stringify(["tag",tag]),tag||"Untagged"));
  else if(config.dimension==="segment")rows=matched.map(segment=>group(JSON.stringify(["segment",segment.id]),segment.name));
  else if(config.dimension==="owner")rows=[own("",name)];
  else rows=[own(channel,name,channel)];

  const details = config.drilldown==="segment"&&!view?matched.map(segment=>({id:segment.id,name:segment.name}))
    : config.drilldown==="variant"&&!view?[{id:JSON.stringify([owner.id,variantId]),name:variant}]
    : config.drilldown==="channel"&&!view?[{id:channel,name:reportChannelNames[channel]??channel}]:[{id:"",name:""}];
  return rows.flatMap(row=>details.map(detail=>({ id:JSON.stringify([row.key,detail.id,day]), ownerId:row.ownerId,
    name:row.name, source:row.source, channel:row.channel, day, ...(detail.name?{detail:detail.name}:{}) })));
}

function canvasVariantAssignments(events: EngagementEvent[], metadata: Map<string,Record<string,unknown>>) {
  const relevant=new Set(events.filter(event=>event.source==="Canvas")
    .map(event=>String(metadata.get(event.id)?.canvasRunId??"")).filter(Boolean));
  if(!relevant.size)return new Map<string,Map<string,string>>();
  const rows=predictiveDatabase().prepare(`SELECT id, traces_json FROM canvas_runs WHERE id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify([...relevant])) as {id:string;traces_json:string}[];
  return new Map(rows.map(row=>[row.id,new Map<string,string>((JSON.parse(row.traces_json) as {userId:string;variantId?:string}[])
    .filter(trace=>trace.variantId).map(trace=>[trace.userId,trace.variantId!]))]));
}

export function buildMessageReport(workspace: string, input: MessageReportSelection, period: ReturnType<typeof engagementPeriod>, access: ReportAccess, includeViews = false) {
  const config=messageReportSelection(input,[...input.channels,input.channel]);
  const owners=selectReportOwners(workspace,config,access,period.before);
  const byId=new Map(owners.map(owner=>[owner.id,owner]));
  const eligibleChannels=config.mode==="automatic"?automaticChannels(config):new Set(config.channels);
  const events=(owners.length?engagementEvents(workspace,period.startAt,period.before,
    {source:config.source,ownerIds:owners.map(owner=>owner.id)}):[]).filter(event=>!eligibleChannels.size||
      eligibleChannels.has(canvasRateChannel(event.channel)??event.channel));
  const metadata=new Map<string,Record<string,unknown>>(events.map(event=>[event.id,JSON.parse(event.data_json??"{}")]));
  const supportsViews=config.source==="canvas"&&["message","owner"].includes(config.dimension)&&["none","date"].includes(config.drilldown);
  const assignments=(config.drilldown==="variant"||includeViews&&supportsViews)?canvasVariantAssignments(events,metadata):undefined;
  const userIds=[...new Set(events.map(event=>event.user_id).filter(Boolean))];
  const segments=config.segmentIds.flatMap(id=>{
    const resource=getResource(id);
    return resource?[{id,name:resource.name,members:workspaceSegmentReportMembers(workspace,id,userIds)}]:[];
  });
  const build=(view?:MessageCanvasView)=>engagementRows(events,{...config,grouping:config.drilldown==="date"?"day":"message"},
    period.timeZone,(event,channel,day)=>{
      const owner=byId.get(event.campaign_id)!;
      const data=metadata.get(event.id)!;
      const attributes=data.attributes as Record<string,unknown>|undefined;
      const messageVariant=String(data.variantId??data.variationId??attributes?.variantId??"");
      const variant=owner.source==="campaign"?messageVariant:
        String(data.canvasVariantId??assignments?.get(String(data.canvasRunId??""))?.get(event.user_id)??
          (owner.variants.has(messageVariant)?messageVariant:""));
      return groupMessage(event,owner,channel,day,config,segments,data,variant,view);
    });
  const rows=build();
  const views=includeViews&&supportsViews
    ? Object.fromEntries(messageCanvasViews.map(view=>[view,build(view)])) as Record<MessageCanvasView,typeof rows> : undefined;
  return {owners:owners.map(({id,name,source})=>({id,name,source})),period,rows,metrics:config.metrics,...(views?{views}:{})};
}
