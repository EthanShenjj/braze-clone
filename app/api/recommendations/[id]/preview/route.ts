import {mlBody,mlResponse} from '@/lib/ml-common';
import {previewRecommendation} from '@/lib/recommendation-service';
export const runtime='nodejs';
export function POST(request:Request,context:{params:Promise<{id:string}>}){
  return mlResponse(async()=>previewRecommendation((await context.params).id,await mlBody(request)));
}
