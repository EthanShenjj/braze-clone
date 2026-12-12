import {findAudienceUsers} from '@/lib/audience-users-store';
import {dashboardAccess} from '@/lib/workspace-feature-auth';
export const runtime='nodejs';
export function GET(request:Request){
 const params=new URL(request.url).searchParams,scope=params.get('workspaceId')??params.get('workspace')??'local';
 const access=dashboardAccess(request,scope),denied=access.deny('data.read');
 if(denied)return denied;
 const users=findAudienceUsers(params.get('q')??params.get('query')??'',scope);
 return Response.json({...users,data:users.data.map(user=>({...user,email:access.has('data.pii')?user.email:'',
  firstName:access.has('data.pii')?user.firstName:'',attributes:access.has('data.pii')&&access.has('data.custom_pii')?user.attributes:{}}))},{headers:{'Cache-Control':'no-store'}});
}
