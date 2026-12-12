import {audienceUser,audienceUserDetail,checkUserSegment,updateAudienceUser} from '@/lib/audience-users-store';
import {profileMessageHistory,getResource} from '@/lib/braze-store';
import {historyFilterKey,profileHistoryFilters} from '@/lib/audience-users-model';
import {AudienceManagementError} from '@/lib/audience-management-store';
import {dashboardAccess} from '@/lib/workspace-feature-auth';
export const runtime='nodejs';
function failure(error:unknown){return Response.json({error:error instanceof Error?error.message:'Unable to load profile.'},{status:error instanceof AudienceManagementError?error.status:400});}
const json=(data:unknown)=>Response.json(data,{headers:{'Cache-Control':'no-store'}});
type Access=ReturnType<typeof dashboardAccess>;
function detail(profile:ReturnType<typeof audienceUserDetail>,access:Access){
 if(access.has('data.pii')&&access.has('data.custom_pii'))return profile;
 return {...profile,user:{...profile.user,email:access.has('data.pii')?profile.user.email:'',firstName:access.has('data.pii')?profile.user.firstName:'',attributes:{}},
  messages:[],aliases:[],devices:[],customEvents:[],commerce:{...profile.commerce,cart:[],purchases:[]}};
}
function history(id:string,workspace:string,p:URLSearchParams,access:Access){
 audienceUser(id,workspace);
 const selected=p.getAll('filter'),all=profileHistoryFilters.flatMap(group=>group.events.map(event=>group.channel+':'+event));
 const page=Math.max(0,Math.floor(Number(p.get('page'))||0)),sort=p.get('sort')??'created_at';
 const factor=p.get('ascending')==='true'?1:-1;
 const visible=new Map<string,boolean>();
 const messages=profileMessageHistory(id,workspace).flatMap(row=>{
  const key=historyFilterKey(row.channel,row.event_type);
  if(!all.includes(key)||selected.length&&!selected.includes(key))return [];
  if(!visible.has(row.campaign_id)){
   const resource=getResource(row.campaign_id);
   const teams=resource?.data.teamIds;
   visible.set(row.campaign_id,access.visible(Array.isArray(teams)?teams.map(String):resource?.data.teamId?[String(resource.data.teamId)]:[]));
  }
  if(!visible.get(row.campaign_id))return [];
  const raw=JSON.parse(row.data_json);
  const data=access.has('data.pii')&&access.has('data.custom_pii')?raw:{optimizer:raw.optimizer,originalIdentity:raw.originalIdentity};
  if(data.optimizer)data.optimizer.canReport=access.has('reports.read');
  return [{id:row.id,channel:row.channel,event_type:row.event_type,created_at:row.created_at,campaign_id:row.campaign_id,campaign_name:row.campaign_name,data}];
 });
 if(['created_at','message','destination','channel','event_type','campaign_name'].includes(sort)){
  const field=(row:typeof messages[number])=>sort==='message'?row.data.message??row.data.subject:sort==='destination'?row.data.destination??row.data.email??row.data.phone:row[sort as keyof typeof row];
  messages.sort((a,b)=>factor*String(field(a)??'').localeCompare(String(field(b)??'')));
 }
 return json({messages:messages.slice(page*100,page*100+100),count:messages.length});
}
export async function GET(request:Request,context:{params:Promise<{id:string}>}){
 try{
  const {id}=await context.params,p=new URL(request.url).searchParams,workspace=p.get('workspaceId')??p.get('workspace')??'local';
  const access=dashboardAccess(request,workspace),denied=access.deny('data.read');
  if(denied)return denied;
  if(p.has('history'))return history(id,workspace,p,access);
  if(p.has('segmentId'))return json(checkUserSegment(id,p.get('segmentId')!,workspace));
  // Legacy API clients also inspect simulated preparations. The dashboard
  // requests history separately, and restricted profiles never get this payload.
  const diagnostic=!p.has('deferHistory')&&!access.limited&&access.has('data.pii')&&access.has('data.custom_pii');
  return json(detail(audienceUserDetail(id,workspace,diagnostic?'diagnostic':false),access));
 }catch(error){return failure(error);}
}
export async function PATCH(request:Request,context:{params:Promise<{id:string}>}){
 try{
  const {id}=await context.params,input=await request.json(),params=new URL(request.url).searchParams,queryScope=params.get('workspaceId')??params.get('workspace');
  if(queryScope&&input.workspaceId!==undefined&&queryScope!==String(input.workspaceId))throw new AudienceManagementError('Profile workspace does not match this request.');
  const workspace=queryScope??String(input.workspaceId??'local'),access=dashboardAccess(request,workspace);
  const denied=access.deny('data.write')??access.deny('data.read');
  return denied??json(detail(updateAudienceUser(id,input,workspace),access));
 }catch(error){return failure(error);}
}
