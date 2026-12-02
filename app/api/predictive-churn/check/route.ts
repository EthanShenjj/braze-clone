import {checkPredictiveData,predictiveResponse,predictiveBody} from '@/lib/predictive-service';
import type {PredictiveMode} from '@/lib/predictive-model';
export const runtime='nodejs';
export function POST(request:Request){return predictiveResponse(async()=>{const input=await predictiveBody(request);return checkPredictiveData({workspaceId:String(input.workspaceId??'local'),definition:input.definition,mode:input.mode as PredictiveMode|undefined},undefined,'churn');});}
