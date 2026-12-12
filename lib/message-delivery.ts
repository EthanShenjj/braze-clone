import "server-only";
import {createHash} from 'node:crypto';
import { kakaoRecipient } from "./kakao-message-model.ts";
import type { MessageDraft } from "./campaign-shared";
import { pushTestGatewayEnabled } from "./push-test-gateway.ts";
import type { DispatchContext } from "./native-messaging/core.ts";
import { nativePushConfigured, sendNativePush } from "./native-push.ts";
import { nativeWhatsAppConfigured, sendNativeWhatsApp } from "./native-whatsapp.ts";
export type DeliveryResult={mode:"preview"|"provider"|"sdk"|"test_gateway";status:"prepared"|"accepted"|"delivered"|"available";delivered:boolean;providerId?:string;providerIds?:string[];reason?:string;test?:boolean};
const connectorConfigured = () => Boolean(process.env.MESSAGE_DELIVERY_ENDPOINT && process.env.MESSAGE_DELIVERY_API_KEY);

function lineAccessToken(campaign: MessageDraft) {
 const routes = process.env.LINE_CHANNEL_ACCESS_TOKENS;
 if (!routes) return process.env.LINE_CHANNEL_ACCESS_TOKEN;
 const group = String(campaign.config?.subscriptionGroupId ?? "");
 let tokens: unknown;
 try { tokens = JSON.parse(routes); } catch { throw new Error("Configure LINE access tokens as a JSON object keyed by subscription group."); }
 if (!tokens || typeof tokens !== "object" || Array.isArray(tokens)) throw new Error("Configure LINE access tokens by subscription group.");
 const token = Object.hasOwn(tokens, group) ? (tokens as Record<string, unknown>)[group] : undefined;
 return typeof token === "string" && token.trim() ? token : undefined;
}

export function messageDeliveryCapability(channel:string,workspaceId?:string){
 const enabled=process.env.MESSAGE_DELIVERY_ENABLED==="true";
 if(channel==="push"&&nativePushConfigured(workspaceId))return{channel,configured:true,enabled,provider:"APNs / FCM / Web Push"};
 if(channel==="push"&&pushTestGatewayEnabled())return{channel,configured:true,enabled:true,provider:"Local Push test gateway"};
 if(channel==="whatsapp"&&nativeWhatsAppConfigured(workspaceId))return{channel,configured:true,enabled,provider:"WhatsApp Cloud API"};
 const native=channel==="email"?Boolean(process.env.RESEND_API_KEY):channel==="sms"?Boolean(process.env.TWILIO_ACCOUNT_SID&&process.env.TWILIO_AUTH_TOKEN):channel==="line"?Boolean(process.env.LINE_CHANNEL_ACCESS_TOKENS||process.env.LINE_CHANNEL_ACCESS_TOKEN):false;
 const gateway=connectorConfigured() && (channel !== "kakao" ||
  (process.env.KAKAO_GATEWAY_WORKSPACES ?? "").split(",").some(value => value.trim() === (workspaceId ?? "local")));

 return{channel,configured:["iam","banner","content"].includes(channel)||native||gateway,enabled:process.env.MESSAGE_DELIVERY_ENABLED==="true",provider:native?channel==="email"?"Resend":channel==="sms"?"Twilio":"LINE":gateway?"Message delivery connector":["iam","banner","content"].includes(channel)?"SDK":"Unconfigured"};
}
const publicUrl=(url:string)=>url.startsWith("/")?`${process.env.BRAZE_PUBLIC_URL??(process.env.VERCEL_PROJECT_PRODUCTION_URL?`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`:"")}${url}`:url;
export async function dispatchPreparedMessage(campaign:MessageDraft,recipient:string,message:Record<string,unknown>,test=false,context?:DispatchContext):Promise<DeliveryResult>{
 if(["iam","banner","content"].includes(campaign.channel))return{mode:"sdk",status:"available",delivered:false,reason:"Available to an eligible SDK session. Delivery is confirmed by SDK receipts."};
 const capability=messageDeliveryCapability(campaign.channel,String(campaign.config?.workspaceId??"local"));
 if(capability.provider==="Local Push test gateway")return{mode:"test_gateway",status:"prepared",delivered:false,reason:"Use the workspace's registered test devices.",test:true};
 if(!capability.enabled||!capability.configured)return{mode:"preview",status:"prepared",delivered:false,reason:!capability.configured?`Connect a ${campaign.channel} delivery provider to send messages.`:"Live delivery is disabled for this workspace."};
 if(capability.provider==="APNs / FCM / Web Push"||capability.provider==="WhatsApp Cloud API"){
  if(!context)throw new Error("Select a workspace recipient for native delivery.");
  const result=capability.provider==="APNs / FCM / Web Push"
   ?await sendNativePush(campaign,message,context,test)
   :{providerId:await sendNativeWhatsApp(campaign,recipient,message,context,test)};
  return{mode:"provider",status:"accepted",delivered:false,...result};
 }
 let response:Response;
 if(campaign.channel==="kakao"&&!kakaoRecipient({phone:recipient}))throw new Error("Enter an E.164 KakaoTalk recipient phone number.");
 const dispatchId=campaign.channel==="kakao" && context
  ? createHash("sha256").update(JSON.stringify([campaign.config?.workspaceId??"local",context.dispatchId,context.userId,recipient,"kakao"])).digest("hex")
  : campaign.config?.runtimeDispatchId;
 if(dispatchId!==undefined&&(typeof dispatchId!=='string'||!dispatchId||dispatchId.length>200||/[^\x21-\x7e]/.test(dispatchId)))throw new Error('Provide a valid message dispatch ID.');
 const idempotencyHeaders:Record<string,string>=dispatchId?{'Idempotency-Key':dispatchId}:{};
 const needsEmailConnector = Boolean(message.ipPool || message.extras && typeof message.extras === "object" && Object.keys(message.extras).length);
 const lineToken = capability.provider==="LINE" ? lineAccessToken(campaign) : undefined;
 if (capability.provider==="LINE" && !lineToken && !connectorConfigured()) throw new Error("Configure a LINE sender for the selected subscription group.");
 if(capability.provider==="Resend" && !(needsEmailConnector && connectorConfigured())){
  if(message.ipPool)throw new Error("This email selects an IP pool. Select a delivery connector that supports IP-pool routing.");
  if(message.extras && typeof message.extras === "object" && Object.keys(message.extras).length)throw new Error("This email uses Extras. Select a delivery connector that supports email metadata.");
  if(message.attachmentResolutionRequired)throw new Error("This email includes an attachment whose size has not been verified. Upload the attachment before sending through this provider.");
  const fromName=String(message.fromName??"").replace(/[\r\n]/g,"").trim();
  const from=fromName?`${JSON.stringify(fromName)} <${String(message.from??"")}>`:message.from;
  const attachments=Array.isArray(message.attachments)?message.attachments as Array<{name:string;content?:string;url?:string}>:[];
  response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,"Content-Type":"application/json",...idempotencyHeaders},body:JSON.stringify({from,to:[recipient],subject:message.subject,html:message.html,text:message.text,...(message.replyTo?{reply_to:message.replyTo}:{}),...(message.bcc?{bcc:[message.bcc]}:{}),headers:message.headers,attachments:attachments.map(a=>({filename:a.name,...(a.content?{content:a.content}:{path:publicUrl(a.url??"")})}))}),signal:AbortSignal.timeout(20000)});
 }else if(capability.provider==="Twilio"){
  if(!/^\+\d{8,15}$/.test(recipient))throw new Error("Enter an E.164 recipient phone number.");
  const values=(campaign.config?.channelValues??{}) as Record<string,unknown>,body=new URLSearchParams({To:recipient});
  const service=String(values.messagingServiceSid??process.env.TWILIO_MESSAGING_SERVICE_SID??"");if(service)body.set("MessagingServiceSid",service);else if(message.from)body.set("From",String(message.from));else throw new Error("Select a sending number or messaging service.");
  if(message.type==="RCS"&&values.contentSid){body.set("ContentSid",String(values.contentSid));if(values.contentVariables)body.set("ContentVariables",String(values.contentVariables));}
  else{if(message.type==="RCS"&&(message.richCard as {title?:string})?.title)throw new Error("Rich RCS requires a Twilio Content SID or the message delivery connector.");if(message.message)body.set("Body",String(message.message));if(message.mediaUrl)body.set("MediaUrl",publicUrl(String(message.mediaUrl)));}
  const sid=process.env.TWILIO_ACCOUNT_SID!;response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,{method:"POST",headers:{Authorization:`Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}`,"Content-Type":"application/x-www-form-urlencoded"},body,signal:AbortSignal.timeout(20000)});
 }else if(lineToken){
  if(!/^U[a-f0-9]{32}$/i.test(recipient))throw new Error("Choose a user with a native_line_id for this Official Account.");
  const absolute=(value:unknown):unknown=>typeof value==="string"?value.startsWith("/api/message-assets/")?publicUrl(value):value:Array.isArray(value)?value.map(absolute):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,absolute(v)])):value;
  const hex=dispatchId?createHash('sha256').update('canvas-line:'+dispatchId).digest('hex'):null,retryKey=hex?`${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-${((parseInt(hex[16],16)&3)|8).toString(16)}${hex.slice(17,20)}-${hex.slice(20,32)}`:crypto.randomUUID();
  response=await fetch("https://api.line.me/v2/bot/message/push",{method:"POST",headers:{Authorization:`Bearer ${lineToken}`,"Content-Type":"application/json","X-Line-Retry-Key":retryKey},body:JSON.stringify({to:recipient,messages:absolute(message.messages)}),signal:AbortSignal.timeout(20000)});
  if(response.status===409&&response.headers.get('x-line-accepted-request-id'))return{mode:'provider',status:'accepted',delivered:false,providerId:response.headers.get('x-line-accepted-request-id')!};
 }else{
  const endpoint=new URL(process.env.MESSAGE_DELIVERY_ENDPOINT!);if(endpoint.protocol!=="https:"&&!(process.env.NODE_ENV!=="production"&&["localhost","127.0.0.1"].includes(endpoint.hostname)))throw new Error("The message delivery connector must use HTTPS.");
  const sendThroughGateway=()=>fetch(endpoint,{method:"POST",headers:{Authorization:`Bearer ${process.env.MESSAGE_DELIVERY_API_KEY}`,"Content-Type":"application/json",...idempotencyHeaders},body:JSON.stringify({campaignId:campaign.id,channel:campaign.channel,recipient,message,test,...(["line","kakao"].includes(campaign.channel)?{subscriptionGroupId:campaign.config?.subscriptionGroupId}:{})}),signal:AbortSignal.timeout(20000)});
  response=await sendThroughGateway();
  if(campaign.channel==="kakao"&&dispatchId&&[502,503,504].includes(response.status)){
   await response.body?.cancel();
   response=await sendThroughGateway();
  }
 }
 const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(String(payload.message??payload.error?.message??payload.error??`Provider returned ${response.status}.`));
 const delivered=payload.status==="delivered"||payload.delivered===true;
 return{mode:"provider",status:delivered?"delivered":"accepted",delivered,providerId:String(payload.id??payload.sid??response.headers.get("x-line-request-id")??"")};
}
