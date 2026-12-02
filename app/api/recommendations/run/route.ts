import {mlBody,mlResponse} from '@/lib/ml-common';
import {runRecommendationJobs} from '@/lib/recommendation-service';
export const runtime='nodejs';
export function POST(request:Request){return mlResponse(async()=>runRecommendationJobs(await mlBody(request)));}
