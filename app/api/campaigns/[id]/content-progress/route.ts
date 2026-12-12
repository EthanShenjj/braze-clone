import {campaignContentProgress} from '@/lib/braze-store';
import {dashboardAccess} from '@/lib/workspace-feature-auth';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 const query=new URL(request.url).searchParams,workspace=query.get('workspaceId')??'local';
 const access=dashboardAccess(request,workspace);
 if(!access.has('messaging.send')&&!access.has('messaging.view'))return access.deny('messaging.view')!;
 const result=campaignContentProgress(id,workspace,query.get('run')??undefined);
 if(!result&&!query.has('run'))return Response.json({waiting:0,reconciliation:0,aborted:0,reasons:[]},{headers:{'Cache-Control':'no-store'}});
 return result?Response.json(result,{headers:{'Cache-Control':'no-store'}}):Response.json({error:'Run not found.'},{status:404});
}
