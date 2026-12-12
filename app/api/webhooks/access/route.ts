import { isWebhookDashboardRequest, webhookAccess, webhookPrincipal, webhookSessionCookie } from "@/lib/webhook-access";

export const runtime = "nodejs";
const headers = { "Cache-Control":"no-store" };

export function GET(request:Request) {
  const workspaceId=new URL(request.url).searchParams.get("workspaceId")??"local";
  const {configured,signedIn,manage,permissions}=webhookAccess(request,workspaceId);
  return Response.json({configured,signedIn,manage,permissions},{headers});
}

function session(request:Request,token:string,maxAge:number) {
  return Response.json({signedIn:!!token},{headers:{...headers,
    "Set-Cookie":webhookSessionCookie+"="+token+"; Path=/; HttpOnly; SameSite=Strict; Max-Age="+maxAge+
      ((request.headers.get("origin")??request.url).startsWith("https:")?"; Secure":""),
  }});
}

export async function POST(request:Request) {
  if (!isWebhookDashboardRequest(request)) return Response.json({error:"Sign in from this dashboard."},{status:403,headers});
  const input=await request.json().catch(()=>null);
  if (typeof input?.token!=="string"||!webhookPrincipal(input.token)) return Response.json({error:"The access token is invalid."},{status:401,headers});
  return session(request,input.token,3600);
}

export function DELETE(request:Request) {
  if (!isWebhookDashboardRequest(request)) return Response.json({error:"Sign out from this dashboard."},{status:403,headers});
  return session(request,"",0);
}
