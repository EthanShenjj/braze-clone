import { createResource, messageApprovalContext, updateResource, workspaceTransaction } from "@/lib/braze-store";
import { approvalStatus, messageApprovalSections, type ApprovalEntity, type SectionDecisions } from "@/lib/message-approval-sections";
import { dashboardAccess } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";
const headers = {"Cache-Control": "no-store"};
const issue = (error: string, status: number) => Response.json({error}, {status, headers});

function scope(request: Request, entity: string, id: string, workspaceId: string) {
  if ((entity !== "canvas" && entity !== "campaign") || !id || !workspaceId) return issue("Choose a message in this workspace.", 400);
  const context = messageApprovalContext(entity, id);
  if (!context || context.workspaceId !== workspaceId) return issue("Message not found.", 404);
  const access = dashboardAccess(request, workspaceId);
  if (!access.visible(context.teamIds)) return issue("Message not found.", 404);
  const denied = access.deny("messaging.view");
  return denied ?? {context, access, entity: entity as ApprovalEntity, id};
}

function summary(context: NonNullable<ReturnType<typeof messageApprovalContext>>, canApprove: boolean) {
  return { required: context.required, canApprove, fingerprint: context.fingerprint,
    revision: context.current?.updatedAt ?? null, sections: context.current?.data.sections ?? {} };
}

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const target = scope(request, params.get("entity") ?? "", params.get("id") ?? "", params.get("workspaceId") ?? "");
  if (target instanceof Response) return target;
  return Response.json(summary(target.context, target.access.has("messaging.approve")), {headers});
}

export async function POST(request: Request) {
  const input = await request.json().catch(() => null);
  if (!input || !["Approved", "Rejected"].includes(input.status) || typeof input.comment !== "string" ||
    input.comment.length > 2000 || input.status === "Rejected" && !input.comment.trim()) return issue("Provide a valid decision and a reason for rejection.", 400);
  return workspaceTransaction(() => {
    const target = scope(request, input.entity, input.id, input.workspaceId);
    if (target instanceof Response) return target;
    const {context, entity, access} = target;
    const denied = access.deny("messaging.approve");
    if (denied) return denied;
    if (!context.required) return issue("Section approvals are disabled.", 409);
    if (!(messageApprovalSections[entity] as readonly string[]).includes(input.section)) return issue("Choose an approval section.", 400);
    if (context.fingerprint !== input.fingerprint || (context.current?.updatedAt ?? null) !== input.revision)
      return issue("The draft or approval changed. Refresh and review the current version.", 409);
    const sections: SectionDecisions = {
      ...(context.current?.data.sections as SectionDecisions | undefined),
      [input.section]: {status: input.status, comment: input.comment.trim(), reviewedAt: new Date().toISOString(), reviewedBy: access.reviewer},
    };
    const status = approvalStatus(entity, sections);
    const data = {entity, entityId: target.id, workspaceId: context.workspaceId, fingerprint: context.fingerprint, sections,
      requestedAt: context.current?.data.requestedAt ?? new Date().toISOString(), reviewedAt: new Date().toISOString()};
    const current = context.current ? updateResource(context.current.id, {status, data}, context.current.updatedAt) :
      createResource({type: "approval-requests", name: context.name, status, data});
    return Response.json(summary({...context, current}, true), {headers});
  });
}
