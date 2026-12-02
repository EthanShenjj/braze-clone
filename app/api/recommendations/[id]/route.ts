import {mlBody,mlResponse,MLRuntimeError} from '@/lib/ml-common';
import {createRecommendationDraft,getRecommendationDetail,updateRecommendationDraft} from '@/lib/recommendation-service';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export function GET(request:Request,context:Context){
  return mlResponse(async()=>getRecommendationDetail((await context.params).id,new URL(request.url).searchParams.get('workspaceId')??'local'));
}
export function PATCH(request:Request,context:Context){
  return mlResponse(async()=>{
    const input=await mlBody(request),{id}=await context.params;
    if(input.recoverDraft===true){
      const {readRecommendationCookie}=await import('@/lib/recommendation-cookie');
      const copy=await readRecommendationCookie(id);
      if(input.workspaceId!=='local'||!copy||copy.status!=='Draft'||(copy.data as Record<string,unknown>).workspaceId&&((copy.data as Record<string,unknown>).workspaceId!=='local'))throw new MLRuntimeError('Local draft recovery is unavailable.',404);
      return createRecommendationDraft({workspaceId:'local',name:copy.name,description:copy.description,data:copy.data},id);
    }
    return updateRecommendationDraft(id,input);
  });
}
