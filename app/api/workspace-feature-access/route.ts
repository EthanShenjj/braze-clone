import { WorkspaceFeatureError, workspaceFeatureAccess, workspaceFeatureSession } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

function sessionResponse(request: Request, token?: string) {
  try {
    return Response.json({ signedIn: token !== undefined }, {
      headers: { ...headers, "Set-Cookie": workspaceFeatureSession(request, token) },
    });
  } catch (error) {
    return Response.json({ error: error instanceof WorkspaceFeatureError ? error.message : "Workspace sign-in failed." }, {
      status: error instanceof WorkspaceFeatureError ? error.status : 500, headers,
    });
  }
}

export function GET(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? "local";
  return Response.json(workspaceFeatureAccess(request, workspaceId), { headers });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (typeof body?.token !== "string") return Response.json({ error: "Provide an access token." }, { status: 400, headers });
  return sessionResponse(request, body.token);
}

export function DELETE(request: Request) {
  return sessionResponse(request);
}
