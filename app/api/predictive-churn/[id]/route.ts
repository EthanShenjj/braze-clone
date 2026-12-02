import {getPredictiveEvent,updatePredictiveEvent,predictiveResponse,predictiveBody} from '@/lib/predictive-service';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export function GET(request:Request,context:Context){return predictiveResponse(async()=>{const p=new URL(request.url).searchParams;return getPredictiveEvent((await context.params).id,p.get('workspaceId')??'local',p.get('minScore')??0,p.get('maxScore')??100,p.get('maxExclusive')==='true','churn');});}
export function PATCH(request:Request,context:Context){return predictiveResponse(async()=>updatePredictiveEvent((await context.params).id,await predictiveBody(request),'churn'));}
