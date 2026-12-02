import {checkDecisioning,decisioningAction,decisioningFeatures,decisioningFeedback,decisioningMembers,getDecisioningReport,previewDecisioning,promoteDecisioning} from '@/lib/decisioning-service';
import {MLRuntimeError,mlBody,mlResponse,mlWorkspace} from '@/lib/ml-common';
import {decisioningEmailPerformance,recordGoEmailReceipt} from '@/lib/decisioning-email-report';
export const runtime='nodejs';
type Context={params:Promise<{id:string;operation:string}>};
export function GET(request:Request,{params}:Context){return mlResponse(async()=>{
 const {id,operation}=await params,query=new URL(request.url).searchParams,ws=mlWorkspace(query.get('workspaceId'));
 if(operation==='report'||operation==='reports')return getDecisioningReport(id,ws);if(operation==='check')return checkDecisioning(id,ws);
 if(operation==='email-performance')return decisioningEmailPerformance(id,ws,{from:query.get('from'),to:query.get('to')});
 throw new MLRuntimeError('Unknown Decisioning operation.',404);
});}
export function POST(request:Request,{params}:Context){return mlResponse(async()=>{
 const {id,operation}=await params,input=await mlBody(request,operation==='features'?1_000_000:200_000);
 switch(operation){
  case 'actions':return decisioningAction(id,input);
  case 'promote':return promoteDecisioning(id,input);
  case 'check':return checkDecisioning(id,mlWorkspace(input.workspaceId));
  case 'preview':return previewDecisioning(id,input);
  case 'members':return decisioningMembers(id,input);
  case 'features':return decisioningFeatures(id,input);
  case 'feedback':return decisioningFeedback(id,input);
  case 'email-receipts':return recordGoEmailReceipt(id,mlWorkspace(input.workspaceId),request.headers.get('authorization'),input);
  default:throw new MLRuntimeError('Unknown Decisioning operation.',404);
 }
});}
