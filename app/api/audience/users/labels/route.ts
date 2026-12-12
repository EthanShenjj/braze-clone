import { changeWorkspaceUserLabels } from "@/lib/braze-store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const input=await request.json();
    if(typeof input?.workspaceId!=="string"||!input.workspaceId.trim())throw new Error("Choose a workspace.");
    return Response.json(changeWorkspaceUserLabels(input.workspaceId,input.ids,input.labels,input.mode));
  }catch(error){return Response.json({error:error instanceof Error?error.message:"Unable to update user labels."},{status:400});}
}
