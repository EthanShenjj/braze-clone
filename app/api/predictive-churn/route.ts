import {listPredictiveEvents,createPredictiveEvent,predictiveResponse,predictiveBody} from '@/lib/predictive-service';
export const runtime='nodejs';
export function GET(request:Request){return predictiveResponse(()=>listPredictiveEvents(new URL(request.url).searchParams.get('workspaceId')??'local','churn'));}
export function POST(request:Request){return predictiveResponse(async()=>createPredictiveEvent(await predictiveBody(request),'churn'));}
