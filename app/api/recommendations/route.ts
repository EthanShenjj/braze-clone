import {mlBody,mlResponse} from '@/lib/ml-common';
import {createRecommendationDraft,listRecommendations} from '@/lib/recommendation-service';
export const runtime='nodejs';
export function GET(request:Request){
  return mlResponse(()=>listRecommendations(new URL(request.url).searchParams.get('workspaceId')??'local'));
}
export async function POST(request:Request){
  const response=await mlResponse(async()=>{
    const legacy=!request?.body||request.headers.get('content-length')==='0';
    const input=legacy?{workspaceId:'local'}:await mlBody(request);
    const draft=createRecommendationDraft(input);
    if(legacy){const {writeRecommendationCookie}=await import('@/lib/recommendation-cookie');await writeRecommendationCookie(draft);}
    return draft;
  });
  return response.ok?new Response(response.body,{status:201,headers:response.headers}):response;
}
