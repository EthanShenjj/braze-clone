import {canvasContextFilter,canvasContextReference,canvasPathValue} from './canvas-context-model.ts';
import type {CanvasGraph,CanvasNode} from './canvas-model.ts';
import type {AudienceGroup,AudienceRule} from './campaign-shared.ts';
import {audienceRuleIssues} from './campaign-shared.ts';
import {compareAudienceValue} from './audience-rule-model.ts';
import {canvasDelayDue,canvasDurationMs} from './canvas-step-model.ts';

// Observed in the Braze Canvas rate selector, including its custom-rate dialog.
export const canvasRatePresets=[10,25,50,100,250,500,1000,2500,5000,10000,25000,50000,100000,250000,500000,1000000];
export function canvasCustomRateValid(value:number){return Number.isInteger(value)&&value>=10&&value<=1000000;}
export const canvasOptimizerComponentTypes=['Subject','Preheader','Sender Name','Body Header','Body Content','Primary CTA','Image','Title','Message','Hook','Body','CTA'] as const;
export type CanvasOptimizerComponent={id:string;type:typeof canvasOptimizerComponentTypes[number];variants:Array<{id:string;value:string;active?:boolean}>};
export function canvasOptimizerComponents(config:Record<string,unknown>):CanvasOptimizerComponent[]{return Array.isArray(config.optimizerComponents)?config.optimizerComponents.map((value,index)=>{const item=value&&typeof value==='object'?value:{};return{id:String(item.id??`component-${index}`),type:String(item.type??'') as CanvasOptimizerComponent['type'],variants:Array.isArray(item.variants)?item.variants.map((value:unknown,variantIndex:number)=>{const variant=value&&typeof value==='object'?value as Record<string,unknown>:{};return{id:String(variant.id??`variant-${variantIndex}`),value:typeof variant.value==='string'?variant.value:'',...(variant.active===false?{active:false}:{})};}):[]};}):[];}
export function canvasOptimizerCombinations(components:CanvasOptimizerComponent[]){return components.length?components.reduce((total,component)=>{const count=component.variants.filter(variant=>variant.active!==false&&variant.value.trim()).length;return total*(count>=2?count:0);},1):0;}
export function canvasComponentSnippet(type:string){return "{% message_component '"+type.replace(/'/g,'')+"' %}";}
export function canvasOptimizerGoals(config:Record<string,unknown>){
 if(config.channel==='push')return ['opens'];
 if(config.channel==='sms')return String(config.messageType??'').toLowerCase()==='rcs'?['reads','clicks']:['clicks'];
 return ['opens','clicks'];
}
export function canvasOptimizerTypes(config:Record<string,unknown>){
 const allowed:readonly string[]=config.channel==='push'?['Title','Message','Image']:
  config.channel==='sms'?['Hook','Body','CTA',...(canvasOptimizerGoals(config).includes('reads')?['Image']:[])]:
  ['Subject','Preheader','Sender Name','Body Header','Body Content','Primary CTA','Image'];
 return canvasOptimizerComponentTypes.filter(type=>allowed.includes(type));
}
export function canvasOptimizerIssues(config:Record<string,unknown>){
 const components=canvasOptimizerComponents(config),issues:string[]=[];
 const rcs=config.channel==='sms'&&canvasOptimizerGoals(config).includes('reads');
 if(rcs&&[config.smsFallback,config.fallbackToSms,config.rcsFallback,config.fallbackSms].some(value=>value&&value!=='none'&&value!=='disabled'))
  issues.push('SMS fallback is unavailable for RCS Content Optimizer steps.');
 const maximum=config.channel==='email'||rcs?4:3;
 if(!['email','push','sms'].includes(String(config.channel??'')))issues.push('Choose Email, Push notifications, or SMS/MMS/RCS.');
 if(!components.length||components.length>maximum)issues.push(`Choose 1–${maximum} content components for this channel.`);
 if(new Set(components.map(component=>component.type)).size!==components.length)issues.push('Add each component only once.');
 for(const component of components){
  if(!canvasOptimizerTypes(config).includes(component.type)&&!((config.channel==='push'||config.channel==='sms')&&['Subject','Body Content','Body Header','Primary CTA'].includes(component.type)))issues.push('Choose an available content component.');
  const active=component.variants.filter(variant=>variant.active!==false&&variant.value.trim());
  if(active.length<2)issues.push(`Add at least 2 variants for ${component.type}.`);
  if(active.length>5)issues.push(`Choose at most 5 active variants for ${component.type}.`);
 }
 const goals=canvasOptimizerGoals(config);
 if(!goals.includes(String(config.optimizationEvent??goals[0])))issues.push('Choose an optimization event supported by this channel.');
 return issues;
}
export function canvasLongestDuration(graph:CanvasGraph,at=new Date()){
 const entry=graph.nodes.find(node=>node.kind==='entry'),nodes=new Map(graph.nodes.map(node=>[node.id,node]));
 let personalized=false,cycle=false;
 const visiting=new Set<string>(),memo=new Map<string,number>();
 const visit=(id:string,arrival:number):number=>{
  if(visiting.has(id)){cycle=true;return arrival;}
  const key=JSON.stringify([id,arrival]),previous=memo.get(key),node=nodes.get(id);
  if(previous!==undefined)return previous;
  if(!node)return arrival;
  visiting.add(id);
  const config=node.config??{};
  let departure=arrival;
  if(config.personalizeDelay||config.personalizeEvaluation)personalized=true;
  else if(node.kind==='delay'){
   try{departure=Math.max(arrival,Date.parse(canvasDelayDue(config,new Date(arrival))));}catch{}
  }else if(node.kind==='action_paths'){
   const duration=canvasDurationMs(config.evaluationValue??1,config.evaluationUnit??'Days');
   if(Number.isFinite(duration))departure+=Math.max(0,duration);
  }
  const end=Math.max(departure,...graph.edges.filter(([from])=>from===id).map(([,to])=>visit(to,departure)));
  visiting.delete(id);
  memo.set(key,end);
  return end;
 };
 const start=at.getTime(),seconds=entry?(visit(entry.id,start)-start)/1000:0;
 return {seconds,personalized,cycle};
}
export function formatCanvasDuration(seconds:number){let rest=Math.max(0,Math.ceil(seconds));const parts:string[]=[];for(const [unit,size] of [['day',86400],['hour',3600],['minute',60],['second',1]] as const){const count=Math.floor(rest/size);if(count)parts.push(`${count} ${unit}${count===1?'':'s'}`);rest%=size;}return parts.join(' ')||'0 seconds';}
export function canvasDeliverySettings(config:Record<string,unknown>){return{
 intelligentTiming:config.intelligentTiming===true,intelligentFallback:(config.intelligentFallback??config.timingFallback)==='custom'?'custom':'popular',intelligentFallbackTime:String(config.intelligentFallbackTime??config.timingTime??'17:00'),
 messageQuietHours:config.messageQuietHours!==false,deliveryValidationEnabled:(config.deliveryValidationEnabled??config.deliveryValidation)===true,deliverySegmentIds:Array.isArray(config.deliverySegmentIds)?config.deliverySegmentIds.filter((id):id is string=>typeof id==='string'):[],deliveryFilterGroups:normalizeCanvasPropertyGroups(config.deliveryFilterGroups).map(group=>({...group,exclude:Boolean(Array.isArray(config.deliveryFilterGroups)&&(config.deliveryFilterGroups.find(item=>item?.id===group.id)?.exclude))})) as AudienceGroup[],deliveryFailure:config.deliveryFailure==='skip'?'skip':'exit',
};}
export function canvasDeliveryIssues(config:Record<string,unknown>){const settings=canvasDeliverySettings(config),issues:string[]=[];if(settings.intelligentTiming&&settings.intelligentFallback==='custom'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.intelligentFallbackTime))issues.push('Choose a valid Intelligent Timing fallback time.');if(settings.deliveryValidationEnabled)for(const group of settings.deliveryFilterGroups)for(const rule of group.rules)issues.push(...audienceRuleIssues(rule));if(config.priorityRetryDays!==undefined&&(typeof config.priorityRetryDays!=="number"||!Number.isInteger(config.priorityRetryDays)||config.priorityRetryDays<0||config.priorityRetryDays>3))issues.push("Choose a priority retry window from 0 to 3 days.");return issues;}
export type CanvasPropertyGroup={id:string;operator:'AND'|'OR';rules:AudienceRule[]};
export function normalizeCanvasPropertyGroups(value:unknown):CanvasPropertyGroup[]{if(!Array.isArray(value))return[];return value.map((value,index)=>{const group=value&&typeof value==='object'?value as Record<string,unknown>:{};return{id:String(group.id??`group-${index}`),operator:group.operator==='OR'?'OR':'AND',rules:Array.isArray(group.rules)?group.rules.map((value,index)=>{const rule=value&&typeof value==='object'?value as Record<string,unknown>:{};return{...rule,id:String(rule.id??`rule-${index}`),field:typeof rule.field==='string'?rule.field:'',operator:typeof rule.operator==='string'?rule.operator:'equals',value:typeof rule.value==='string'?rule.value:''} as AudienceRule;}):[]};});}
export function canvasPropertyGroupsMatch(properties:Record<string,unknown>,groups:CanvasPropertyGroup[]){return groups.filter(group=>group.rules.length).every(group=>{const matches=group.rules.map(rule=>{const actual=Object.hasOwn(properties,rule.field)?properties[rule.field]:rule.field.split('.').reduce<unknown>((value,key)=>value&&typeof value==='object'&&!['__proto__','constructor','prototype'].includes(key)?(value as Record<string,unknown>)[key]:undefined,properties),kind=typeof actual==='number'?'number':typeof actual==='boolean'?'boolean':typeof actual==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(actual)?'date':'text';return compareAudienceValue(actual,rule,kind);});return group.operator==='AND'?matches.every(Boolean):matches.some(Boolean);});}

export function canvasContextRuleMatches(rule:AudienceRule,context:Record<string,unknown>,profile:Record<string,unknown>){
 if(rule.field!==canvasContextFilter)return false;
 const params=rule.params??{};
 const actual=canvasPathValue(context,String(params.path??'').trim());
 const source=params.source??'fixed';
 const expected=source==='fixed'?rule.value:canvasContextReference(source,rule.value,context,profile);
 if(actual===undefined||actual===null)return false;
 const type=params.type??'String';
 if(!['exists','not_exists'].includes(rule.operator)&&(expected===undefined||expected===null))return false;
 if(source!=='fixed'&&typeof actual!==typeof expected)return false;
 if(type==='Number'&&typeof actual==='number')return compareAudienceValue(actual,{...rule,value:String(expected)},'number');
 if(type==='Boolean'&&typeof actual==='boolean')return compareAudienceValue(actual,{...rule,value:String(expected)},'boolean');
 if(typeof actual!=='string')return false;
 if(type==='Time'){
  const left=Date.parse(actual),right=Date.parse(String(expected));
  if(!Number.isFinite(left)||!Number.isFinite(right))return false;
  return compareAudienceValue(left,{...rule,value:String(right)},'number');
 }
 if(type==='Day of Year'){
  const day=(value:string)=>/^(?:\d{4}-)?(\d{2}-\d{2})(?:$|T)/.exec(value)?.[1];
  const left=day(actual),right=day(String(expected));
  return Boolean(left&&right&&compareAudienceValue('2000-'+left,{...rule,value:'2000-'+right},'date'));
 }
 return type==='String'&&compareAudienceValue(actual,{...rule,value:String(expected)},'text');
}
