import { listCampaigns, listResources } from "@/lib/braze-store";
import { canvasMessageConfigs } from "@/lib/canvas-message-channels";
import type { CanvasNode } from "@/lib/canvas-model";
import { dashboardAccess } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";
const templateTypes = ["email-templates", "canvas-templates", "webhook-templates", "banner-templates", "in-app-message-templates", "content-blocks"];
const refs = (value: unknown): Set<string> => {
  const result = new Set<string>();
  function visit(node: unknown) {
    if (typeof node === "string") {
      for (const match of node.matchAll(/\{%-?\s*renderblock\s+['"]([^'"]+)['"]\s*-?%\}|\bcontent_blocks\.\$\{([^}]+)\}/g)) result.add(match[1] ?? match[2]);
    } else if (node && typeof node === "object") Object.values(node).forEach(visit);
  }
  visit(value);
  return result;
};

export function GET(request: Request) {
  const params = new URL(request.url).searchParams, workspaceId = params.get("workspaceId") ?? "local";
  const access = dashboardAccess(request, workspaceId);
  const denied = access.deny("messaging.view");
  if (denied) return denied;
  const scope = (data: Record<string, unknown>) => String(data.workspaceId ?? "local") === workspaceId &&
    access.visible(Array.isArray(data.teamIds) ? data.teamIds.map(String) : []);
  const query = "?" + new URLSearchParams({workspace: workspaceId});
  const records = (type: string) => listResources(type).filter(row => scope(row.data) && row.status !== "Archived");
  const blocks = records("content-blocks");
  const sources = [
    ...listCampaigns({workspaceId, status: "All", limit: 1000}).data.filter(row => scope({...row.config,workspaceId}) && row.status !== "Archived")
      .map(row => ({id: row.id, name: row.name, kind: "Campaign", href: "/engagement/campaigns/" + row.id + query, refs: refs([row.body, row.subject, row.config])})),
    ...records("canvas").flatMap(row => (Array.isArray(row.data.nodes) ? row.data.nodes as CanvasNode[] : [])
      .filter(node => node.kind === "message" || node.kind === "optimizer")
      .map(node => ({id: row.id + ":" + node.id, name: row.name + " · " + node.label, kind: "Canvas step", href: "/engagement/canvas/" + row.id + query + "&step=build", refs: refs(canvasMessageConfigs(node.config))}))),
    ...templateTypes.flatMap(type => records(type).map(row => ({id: row.id, name: row.name, kind: type === "content-blocks" ? "Content block" : "Template",
      href: "/" + type + query, refs: refs(type === "content-blocks" ? row.data.content : row.data)}))),
  ];
  const id = params.get("id");
  const headers = {"Cache-Control": "no-store"};
  if (id) {
    const block = blocks.find(row => row.id === id);
    if (!block) return Response.json({error: "Content block not found."}, {status: 404, headers});
    return Response.json({data: sources.filter(source => source.id !== id && source.refs.has(block.name)).map(({refs: _refs, ...source}) => source)}, {headers});
  }
  return Response.json({counts: Object.fromEntries(blocks.map(block => [block.id, sources.filter(source => source.id !== block.id && source.refs.has(block.name)).length]))}, {headers});
}
