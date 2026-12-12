import { getResource } from "@/lib/braze-store";
import { previewShareCsp } from "@/lib/preview-share";

export const runtime = "nodejs";

export async function GET(request: Request, {params}:{params:Promise<{id:string}>}) {
  const row=getResource((await params).id);
  const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow"};
  if (row?.type!=="shared-message-previews" || typeof row.data.expiresAt!=="number" || Number(row.data.expiresAt)<=Date.now() ||
      typeof row.data.token!=="string" || row.data.token!==new URL(request.url).searchParams.get("token"))
    return new Response("This preview is unavailable or has expired.",{status:404,headers});
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shared message preview</title><style>body{font:16px/1.55 system-ui,sans-serif;margin:0;padding:32px;color:#241b32;background:#f7f5fa}main{box-sizing:border-box;max-width:760px;margin:0 auto;padding:24px;background:white;border-radius:16px;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre{white-space:pre-wrap}section+section{border-top:1px solid #ded8e5;margin-top:20px;padding-top:20px}</style><main>${row.data.html}</main></html>`,
    {headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":previewShareCsp}});
}
