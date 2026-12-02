import {runPredictiveEvents,predictiveResponse,predictiveBody} from '@/lib/predictive-service';
export const runtime='nodejs';
export function POST(request:Request){return predictiveResponse(async()=>runPredictiveEvents(await predictiveBody(request),'churn'));}
