import {createDecisioningDraft,listDecisioning} from '@/lib/decisioning-service';
import {mlBody,mlResponse,mlWorkspace} from '@/lib/ml-common';
export const runtime='nodejs';
export function GET(request:Request){return mlResponse(()=>listDecisioning(mlWorkspace(new URL(request.url).searchParams.get('workspaceId'))));}
export function POST(request:Request){return mlResponse(async()=>createDecisioningDraft(await mlBody(request)));}
