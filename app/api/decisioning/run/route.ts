import {mlBody,mlResponse,mlWorkspace} from '@/lib/ml-common';
import {processDecisioningWork} from '@/lib/decisioning-service';
export const runtime='nodejs';
export function POST(request:Request){return mlResponse(async()=>{
 const input=await mlBody(request);return processDecisioningWork({workspaceId:mlWorkspace(input.workspaceId),limit:input.limit===undefined?20:Number(input.limit),agentId:typeof input.agentId==='string'?input.agentId:undefined});
});}
