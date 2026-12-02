import {getDecisioningDetail,saveDecisioningDraft} from '@/lib/decisioning-service';
import {mlBody,mlResponse,mlWorkspace} from '@/lib/ml-common';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export function GET(request:Request,{params}:Context){return mlResponse(async()=>getDecisioningDetail((await params).id,mlWorkspace(new URL(request.url).searchParams.get('workspaceId'))));}
export function PATCH(request:Request,{params}:Context){return mlResponse(async()=>saveDecisioningDraft((await params).id,await mlBody(request)));}
