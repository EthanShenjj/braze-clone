import {predictiveAction,predictiveResponse,predictiveBody} from '@/lib/predictive-service';
export const runtime='nodejs';
export function POST(request:Request,context:{params:Promise<{id:string}>}){return predictiveResponse(async()=>predictiveAction((await context.params).id,await predictiveBody(request),undefined,'churn'));}
