import {mlBody,mlResponse} from '@/lib/ml-common';
import {checkRecommendation} from '@/lib/recommendation-service';
export const runtime='nodejs';
export function POST(request:Request){return mlResponse(async()=>checkRecommendation(await mlBody(request)));}
