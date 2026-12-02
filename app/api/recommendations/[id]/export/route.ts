import {mlResponse} from '@/lib/ml-common';
import {exportRecommendation} from '@/lib/recommendation-service';
export const runtime='nodejs';
export async function GET(request:Request,context:{params:Promise<{id:string}>}){
  try{
    const csv=exportRecommendation((await context.params).id,new URL(request.url).searchParams.get('workspaceId')??'local');
    return new Response(csv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="recommendation-rankings.csv"','Cache-Control':'no-store'}});
  }catch(error){return mlResponse(()=>{throw error;});}
}
