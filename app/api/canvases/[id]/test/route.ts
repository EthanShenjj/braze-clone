import {dashboardAccess} from "@/lib/workspace-feature-auth";
import {canvasPaths} from "@/lib/canvas-step-model";
import type {CanvasGraph} from "@/lib/canvas-model";
import {fetchCanvasConnectedContent} from '@/lib/canvas-connected-content';
import {webhookPermissionError,webhookSurfaceView} from "@/lib/webhook-access";
import {canvasMessageChoices} from "@/lib/canvas-message-channels";
import {createResource,getResource,getCanvasWorkspace,getUser,listResources,previewCanvasConditionsOnProfile,searchCanvasTestUsers,sendCanvasTestMessages,canvasWorkspaceQuietHours,canvasTestMessageEligibility} from '@/lib/braze-store';
import {canvasPreviewMessages,runPreview,type CanvasPreviewEvent,type CanvasPreviewAgentTest,type CanvasPreviewResult} from '@/lib/canvas-preview';
import {campaignVariants} from '@/lib/campaign-shared';
import {executeCanvasConnector} from '@/lib/canvas-connectors';
import {canvasOptimizerPreviewDraft} from '@/lib/canvas-optimizer-preview-model';
import {evaluateFlag} from '@/lib/workspace-modules';
import {randomUUID} from 'node:crypto';

export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
const message=(error:unknown)=>error instanceof Error?error.message:'Canvas test failed.';
function scopedCanvas(id:string,workspaceId:string){const workspace=getCanvasWorkspace(id);return workspace.canvas&&(workspace.canvas.workspaceId??'local')===workspaceId&&workspace.graph?workspace:null;}
function scopedAgent(agentId:unknown,workspaceId:string){const agent=typeof agentId==='string'?getResource(agentId):null;return agent&&agent.type==='canvas-step-agents'&&agent.status!=='Archived'&&String(agent.data.workspaceId??'local')===workspaceId?agent:null;}
function internalGroups(workspaceId: string) {
 return listResources("internal-groups").filter(row => row.status === "Active" &&
   String(row.data.workspaceId ?? "local") === workspaceId);
}
function resolveRecipients(workspaceId: string, ids: unknown, groupIds: unknown) {
 if (!Array.isArray(ids) || !Array.isArray(groupIds) || ids.length > 20 || groupIds.length > 20 ||
     [...ids, ...groupIds].some(id => typeof id !== "string" || id.length > 254)) throw Error("Choose workspace testers or test groups.");
 const groups = internalGroups(workspaceId);
 const members = new Set<string>(ids);
 for (const id of groupIds) {
   const group = groups.find(row => row.id === id);
   if (!group) throw Error("Choose a test group from this workspace.");
   const raw = group.data.userIds ?? group.data.recipients ?? group.data.emails ?? "";
   (Array.isArray(raw) ? raw.map(String) : String(raw).split(/[\n,;]/)).map(value => value.trim()).filter(Boolean).forEach(value => members.add(value));
 }
 if (!members.size || members.size > 20) throw Error("Choose up to 20 workspace test recipients.");
 const users = Array.from(members, member => {
   const id = getUser(member)?.id ?? searchCanvasTestUsers(workspaceId, member).find(row => row.email.toLowerCase() === member.toLowerCase())?.id;
   const user = id ? getUser(id) : null;
   if (!user || String(user.attributes.workspaceId ?? user.attributes.workspace_id ?? "local") !== workspaceId)
     throw Error("Each test recipient must have a user profile in this workspace.");
   return user;
 });
 return [...new Map(users.map(user => [user.id,user])).values()];
}
function standaloneGraph(graph: CanvasGraph, selected?: string[]): CanvasGraph {
 const entry = graph.nodes.find(node => node.kind === "entry");
 if (!entry) throw Error("Add an entry step before testing.");
 const messages = graph.nodes.filter(node => ["message", "optimizer"].includes(node.kind) && (!selected || selected.includes(node.id)));
 if (!messages.length) throw Error("Select at least one message step.");
 const nodes = [{...entry, config: {}}, ...messages];
 return {nodes, edges: nodes.slice(1).map((node,index) => [nodes[index].id,node.id])};
}
export async function GET(request:Request,context:Context){
 const {id}=await context.params,params=new URL(request.url).searchParams,workspaceId=params.get('workspaceId');
 if(!workspaceId)return Response.json({error:'Provide a workspaceId.'},{status:400});
 if(!scopedCanvas(id,workspaceId))return Response.json({error:'Canvas not found.'},{status:404});
 const access = dashboardAccess(request,workspaceId);
 const denied = access.deny("messaging.view");
 if (denied) return denied;
 const users=searchCanvasTestUsers(workspaceId,params.get('q')??'');
 const runs=listResources('canvas-test-runs').filter(row=>row.data.canvasId===id&&row.data.workspaceId===workspaceId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,10);
 return Response.json({users,groups:internalGroups(workspaceId).map(row=>({id:row.id,name:row.name})),runs:webhookSurfaceView(request,workspaceId,"canvas",runs)},{headers:{"Cache-Control":"no-store"}});
}
export async function POST(request:Request,context:Context){
 const {id}=await context.params,input=await request.json().catch(()=>null);
 if(!input||typeof input.workspaceId!=='string'||!input.workspaceId||typeof input.userId!=='string'||!input.userId||input.at!==undefined&&(typeof input.at!=='string'||!Number.isFinite(Date.parse(input.at)))||input.sendMessages!==undefined&&typeof input.sendMessages!=='boolean')return Response.json({error:'Provide a workspace, test user and valid preview time.'},{status:400});
 const workspace=scopedCanvas(id,input.workspaceId),user=getUser(input.userId);
 if(!workspace||!user||String(user.attributes.workspaceId??user.attributes.workspace_id??'local')!==input.workspaceId)return Response.json({error:'Canvas or test user not found in this workspace.'},{status:404});
 const access = dashboardAccess(request,input.workspaceId);
 const denied = access.deny(input.sendMessages ? "messaging.send" : "messaging.view");
 if (denied) return denied;
 if (input.mode !== undefined && !["path", "all"].includes(input.mode))
  return Response.json({error:"Choose an available test mode."},{status:400});
 if (input.mode === "all" && input.sendMessages !== true)
  return Response.json({error:"Confirm that you want to send test messages."},{status:400});
 if (input.canvasVariantId !== undefined && !workspace.graph!.variants?.some(row => row.id === input.canvasVariantId))
  return Response.json({error:"Choose a Canvas variant."},{status:400});
 if (input.experimentPaths !== undefined && (!input.experimentPaths || typeof input.experimentPaths !== "object" || Array.isArray(input.experimentPaths) ||
     Object.entries(input.experimentPaths).some(([id, pathId]) => !workspace.graph!.nodes.some(node => node.id === id &&
       node.kind === "experiment_paths" && canvasPaths(node).some(path => path.id === pathId && path.id !== "delay_group")))))
  return Response.json({error:"Choose a valid experiment path."},{status:400});
 if (input.stepIds !== undefined && (!Array.isArray(input.stepIds) || input.stepIds.some((id: unknown) =>
   !workspace.graph!.nodes.some(node => node.id === id && ["message","optimizer"].includes(node.kind)))))
  return Response.json({error:"Choose steps from this Canvas."},{status:400});
 if(input.messageVariants!==undefined&&(!input.messageVariants||typeof input.messageVariants!=='object'||Array.isArray(input.messageVariants)||Object.entries(input.messageVariants).some(([nodeId,variantId])=>{return typeof variantId!=='string'||!workspace.graph!.nodes.filter(node=>['message','optimizer'].includes(node.kind)).flatMap(canvasMessageChoices).some(({key,config})=>key===nodeId&&campaignVariants({channel:config.channel,body:config.message,subject:config.subject,config}).some(variant=>variant.id===variantId));})))return Response.json({error:'Choose available message variants from this Canvas.'},{status:400});
 const agents=input.agentTests===undefined?{}:input.agentTests;
 if(!agents||typeof agents!=='object'||Array.isArray(agents)||JSON.stringify(agents).length>131072||Object.entries(agents).some(([nodeId,value])=>{const choice=value as Record<string,unknown>;return !workspace.graph!.nodes.some(node=>node.id===nodeId&&node.kind==='agent')||!choice||typeof choice!=='object'||Array.isArray(choice)||typeof choice.execute!=='boolean'||choice.context!==undefined&&(typeof choice.context!=='string'||choice.context.length>8000);} ))return Response.json({error:'Choose whether to run each available Agent and provide valid test context or fallback output.'},{status:400});
 const agentTests=structuredClone(agents) as Record<string,CanvasPreviewAgentTest>;
 for(const [nodeId,choice] of Object.entries(agentTests)){
  const node=workspace.graph!.nodes.find(node=>node.id===nodeId)!,agent=scopedAgent(node.config?.agentId,input.workspaceId);
  if(choice.execute&&!agent)return Response.json({error:'Agent not found in this workspace.'},{status:404});
  if(!choice.execute&&!Object.hasOwn(choice,'fallbackValue')&&agent&&agent.data.fallbackOutput!=null)choice.fallbackValue=structuredClone(agent.data.fallbackOutput);
 }
 const optimizerSelections=input.optimizerSelections??{};
 if(!optimizerSelections||typeof optimizerSelections!=='object'||Array.isArray(optimizerSelections)||JSON.stringify(optimizerSelections).length>65536)return Response.json({error:'Choose authored optimizer component variants.'},{status:400});
 try{for(const [nodeId,selections] of Object.entries(optimizerSelections)){const node=workspace.graph!.nodes.find(node=>node.id===nodeId&&node.kind==='optimizer');if(!node)throw Error('Choose optimizer components from this Canvas.');canvasOptimizerPreviewDraft(node,selections as Record<string,string>);}}catch(error){return Response.json({error:message(error)},{status:400});}
 const events=input.eventInputs??[],kinds=['custom','session','app_upgrade','purchase','message','conversion','landing_page','attribute','subscription','subscription_group','email_added','inbound','location','geofence','exception','back_in_stock','price_drop'];
 if(!Array.isArray(events)||events.length>200||events.some(event=>!event||typeof event!=='object'||Array.isArray(event)||!kinds.includes(event.kind)||typeof event.at!=='string'||!Number.isFinite(Date.parse(event.at))||event.workspaceId!==undefined&&event.workspaceId!==input.workspaceId||event.userId!==undefined&&event.userId!==user.id||event.properties!==undefined&&(!event.properties||typeof event.properties!=='object'||Array.isArray(event.properties))))return Response.json({error:'Provide up to 200 valid events for this test user and workspace.'},{status:400});
 try{
  const bulk = input.recipientIds !== undefined || input.testGroupIds !== undefined;
  const testUsers = bulk && input.sendMessages ? resolveRecipients(input.workspaceId,input.recipientIds??[],input.testGroupIds??[]) : null;
  const revision = workspace.updatedAt;
  let retry: Set<string> | undefined;
  let savedPreview: CanvasPreviewResult | undefined;
  if (input.retryRunId !== undefined) {
    const previous = input.sendMessages && typeof input.retryRunId === "string" ? getResource(input.retryRunId) : null;
    const data = previous?.data;
    if (!data || previous?.type !== "canvas-test-runs" || data.workspaceId !== input.workspaceId || data.canvasId !== id ||
        data.userId !== user.id || data.revision !== revision || !testUsers || !Array.isArray(data.deliveries) ||
        JSON.stringify(data.recipientIds) !== JSON.stringify(testUsers.map(user => user.id)) || data.override !== (input.override === true))
      return Response.json({error:"The test configuration changed. Start a new test."},{status:409});
    retry = new Set(data.deliveries.filter(row => row.status === "failed" && typeof row.targetKey === "string").map(row => row.targetKey));
    if (!retry.size) return Response.json({error:"There are no failed deliveries to retry."},{status:409});
    savedPreview = data.preview as CanvasPreviewResult;
  }
  if (input.sendMessages) {
    const denied = webhookPermissionError(request,input.workspaceId,"canvas",workspace.graph,"test");
    if (denied) return denied;
  }
  const wizard=structuredClone(workspace.canvas!.wizard);
  if(wizard.send.quietEnabled&&wizard.send.quietMode==='workspace'){const quiet=canvasWorkspaceQuietHours(input.workspaceId);wizard.send.quietStart=quiet.start;wizard.send.quietEnd=quiet.end;}
  for(const field of ['entryProperties','context','connectedContent'] as const){
   const value=input[field];
   if(value!==undefined&&(!value||typeof value!=='object'||Array.isArray(value)||new TextEncoder().encode(JSON.stringify(value)).length>51200))
    return Response.json({error:`Provide a JSON object within 50 KB for ${field}.`},{status:400});
  }
  const responses={...(input.connectedContent??{})};
  if(input.connectedContentUrl!==undefined){
   if(typeof input.connectedContentUrl!=='string'||input.connectedContentUrl.length>2048)
    return Response.json({error:'Provide one Connected Content URL to fetch.'},{status:400});
   const denied=webhookPermissionError(request,input.workspaceId,"canvas",workspace.graph,"test");
   if(denied)return denied;
   const content=await fetchCanvasConnectedContent({url:input.connectedContentUrl,retry:false});
   if(content.status!=='Completed')return Response.json({error:'The Connected Content test request did not return a usable response.'},{status:422});
   responses[input.connectedContentUrl]=content.value;
  }
  const variables={canvas_entry_properties:input.entryProperties??{},__connectedContent:responses,canvas:{name:workspace.canvas!.name,api_id:id},content_blocks:Object.fromEntries(listResources('content-blocks').filter(block=>block.status!=='Archived'&&String(block.data.workspaceId??'local')===input.workspaceId).map(block=>[block.name,String(block.data.content??'')]))};
  const preview=savedPreview ?? await runPreview({canvasId:id,workspaceId:input.workspaceId,graph:input.mode==="all"?standaloneGraph(workspace.graph!,input.stepIds):workspace.graph!,wizard,user,at:input.at,
    standalone:input.mode==="all",canvasVariantId:input.mode==="all"?undefined:input.canvasVariantId,experimentPaths:input.experimentPaths,messageVariants:input.messageVariants,optimizerSelections:input.optimizerSelections,agentTests,variables,initialContext:input.context,eventInputs:events.map((event,index)=>({...event,id:event.id??`preview-event-${index+1}`,workspaceId:input.workspaceId,userId:user.id})) as CanvasPreviewEvent[],audienceMatches:(config,profile,context)=>previewCanvasConditionsOnProfile(id,user.id,config,profile,context),messageEligibility:(node,profile,at)=>canvasTestMessageEligibility(id,user.id,node,profile,at),services:{
   executeAgent:async request=>{
    const agent=scopedAgent(request.node.config?.agentId,input.workspaceId);if(!agent)throw Error('Agent not found in this workspace.');
    const instructions=[request.node.config?.instructions,request.testContext?`Test context: ${request.testContext}`:''].filter(value=>typeof value==='string'&&value).join('\n\n');
    return executeCanvasConnector({kind:'agent',jobId:`canvas_test_agent_${randomUUID()}`,workspaceId:input.workspaceId,canvasId:id,nodeId:request.node.id,userId:user.id,config:{...request.node.config,agentInstructions:String(agent.data.instructions??''),instructions},profile:request.profile,context:request.context,test:true});
   },
   previewFeatureFlag:(node,profile)=>{const flag=getResource(String(node.config?.featureFlagId??''));if(!flag||flag.type!=='feature-flags'||flag.status==='Archived'||String(flag.data.workspaceId??'local')!==input.workspaceId)throw Error('Feature Flag not found in this workspace.');return{featureFlagId:flag.id,...evaluateFlag(flag.data,{id:user.id,country:String(profile.country??''),lifecycle:String(profile.lifecycle??''),attributes:profile})};},
  }});
   const safePreview=webhookSurfaceView(request,input.workspaceId,"canvas",preview);
  const recipients:Record<string,string>={};
  if(input.sendMessages===true){
   const denied=webhookPermissionError(request,input.workspaceId,"canvas",workspace.graph,"test");if(denied)return denied;
   if(preview.status==='blocked'&&input.mode!=='all')return Response.json({error:'Resolve blocked preview steps before sending test messages.',preview:safePreview},{status:409});
   if(input.recipients!==undefined&&(!input.recipients||typeof input.recipients!=='object'||Array.isArray(input.recipients)))return Response.json({error:'Provide an explicit recipient for each message channel.',preview:safePreview},{status:400});
   if(!testUsers)for(const message of preview.steps.filter(step=>step.status==='passed').flatMap(step=>canvasPreviewMessages(step).filter(message=>message.eligibility?.eligible??step.eligibility.eligible))){
    const channel=message.channel;
    if(channel==='webhook')continue;
    const value=input.recipients?.[channel];
    if(typeof value!=='string'||!value.trim()||value.length>1000||/[\r\n]/.test(value))return Response.json({error:`Provide an explicit ${channel} test recipient.`,preview:safePreview},{status:400});
    recipients[channel]=value.trim();
   }
  }
  let deliveries:Awaited<ReturnType<typeof sendCanvasTestMessages>>=[],deliveryError='';
  if(input.sendMessages===true)try{deliveries=await sendCanvasTestMessages(id,preview,recipients,testUsers?{users:testUsers,override:input.override===true,retry}:undefined);}catch(error){deliveryError=message(error);}
  const record=createResource({type:'canvas-test-runs',name:`${workspace.canvas!.name} test`,status:deliveryError?'Error':preview.status==='blocked'?'Blocked':input.sendMessages===true?'Test requested':'Previewed',data:{workspaceId:input.workspaceId,canvasId:id,userId:user.id,createdAt:new Date().toISOString(),preview,revision,recipientIds:testUsers?.map(user=>user.id),override:input.override===true,sendRequested:input.sendMessages===true,deliveries,...(deliveryError?{deliveryError}:{})}});
  return Response.json({runId:record.id,preview:safePreview,deliveries,...(deliveryError?{error:deliveryError}:{})},{status:deliveryError?502:200});
 }catch(error){return Response.json({error:message(error)},{status:400});}
}
