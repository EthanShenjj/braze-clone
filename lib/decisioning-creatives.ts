import type {DecisioningAction,DecisioningConfig} from './decisioning-model';

export type GoCreativeOrigin={
 type:'template'|'campaign'|'canvas';
 id:string;
 label:string;
 revision:string;
 stepId?:string;
 variantIndex?:number;
};

type TextOption={id:string;value:string};
type CtaOption={id:string;text:string;url:string};

export type GoCreative={
 id:string;
 name:string;
 subject:string;
 body:string;
 ctaText:string;
 ctaUrl:string;
 imageUrl:string;
 subjects:TextOption[];
 ctas:CtaOption[];
 images:TextOption[];
 source?:GoCreativeOrigin;
};

type GoConfig=Pick<DecisioningConfig,'tier'|'actions'|'schedule'>&{goCreatives?:GoCreative[]};
export const goActionLimit=256;
const maxOptions=32;
const isText=(value:unknown,max:number):value is string=>typeof value==='string'&&value.length<=max;
const validId=(value:unknown)=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(value);
const takesCtaUrl=/\{\{\s*decisioning\.cta_url\s*\}\}/;
const takesImageUrl=/\{\{\s*decisioning\.image_url\s*\}\}/;

export function goCreativeId(){return crypto.randomUUID().replaceAll('-','');}
export function defaultGoCreative():GoCreative{
 return {id:goCreativeId(),name:'New email creative',subject:'',body:'',ctaText:'',ctaUrl:'',imageUrl:'',subjects:[],ctas:[],images:[]};
}

function validUrl(url:unknown){
 if(!isText(url,2048)||(url&&/[\s<>"']/.test(url)))return false;
 if(!url||url.startsWith('/api/message-assets/'))return true;
 try{const parsed=new URL(url);return parsed.protocol==='https:'&&!parsed.username&&!parsed.password;}catch{return false;}
}

function validOptions<T>(options:T[],valid:(option:T)=>boolean){
 return Array.isArray(options)&&options.length<=maxOptions&&options.every(valid)&&new Set(options.map(option=>(option as {id?:string}).id)).size===options.length;
}

function validSource(source:GoCreativeOrigin){
 return source&&['template','campaign','canvas'].includes(source.type)&&isText(source.id,200)&&Boolean(source.id)&&isText(source.label,600)&&
  isText(source.revision,100)&&(source.stepId===undefined||isText(source.stepId,200))&&
  (source.variantIndex===undefined||Number.isInteger(source.variantIndex)&&source.variantIndex>=0&&source.variantIndex<maxOptions);
}

export function goCreativeCombinationCount(creatives:GoCreative[],hours:number[]){
 return creatives.reduce((total,creative)=>total+Math.max(1,creative.subjects.length)*Math.max(1,creative.ctas.length)*Math.max(1,creative.images.length)*hours.length,0);
}

export function goCreativeIssues(config:GoConfig,complete:boolean):string[]{
 const creatives=config.goCreatives;
 if(creatives===undefined)return [];
 if(!Array.isArray(creatives)||creatives.length>maxOptions)return ['Provide at most 32 base email creatives.'];
 if(!creatives.length)return [];
 if(config.tier!=='go')return ['The email creative library requires a Go agent.'];
 const ids=new Set<string>();
 for(const creative of creatives){
  if(!creative||!validId(creative.id)||ids.has(creative.id))return ['Give each base creative a stable, unique ID.'];
  ids.add(creative.id);
  if(!isText(creative.name,150)||!isText(creative.subject,2048)||!isText(creative.body,50000)||!isText(creative.ctaText,2048)||!validUrl(creative.ctaUrl)||!validUrl(creative.imageUrl)||
   (creative.source!==undefined&&!validSource(creative.source)))return ['Provide valid creative fields and HTTPS image and CTA URLs.'];
  if(!validOptions(creative.subjects,v=>Boolean(v&&validId(v.id)&&isText(v.value,2048)))||
   !validOptions(creative.ctas,v=>Boolean(v&&validId(v.id)&&isText(v.text,2048)&&validUrl(v.url)))||
   !validOptions(creative.images,v=>Boolean(v&&validId(v.id)&&validUrl(v.value))))return ['Provide at most 32 valid, uniquely identified options for each creative component.'];
  if(!complete)continue;
  if(!creative.name.trim()||!creative.body.trim()||(!creative.subjects.length&&!creative.subject.trim())||creative.subjects.some(v=>!v.value.trim()))return ['Provide a creative name, email body and a subject for each combination.'];
  if(creative.ctas.some(v=>!v.text.trim()||!(v.url||creative.ctaUrl))||creative.images.some(v=>!v.value))return ['Complete every CTA and image option. A CTA may use the base destination.'];
  if(!creative.ctas.length&&!creative.ctaUrl&&(creative.ctaText.trim()||takesCtaUrl.test(creative.body)))return ['Provide a destination for the base CTA.'];
  if(!creative.images.length&&!creative.imageUrl&&takesImageUrl.test(creative.body))return ['Provide an image URL for the image slot.'];
 }
 const hours=config.schedule?.hours;
 if(!Array.isArray(hours)||hours.length>24||new Set(hours).size!==hours.length||hours.some(hour=>!Number.isInteger(hour)||hour<0||hour>23)||complete&&!hours.length)return ['Choose valid allowed send hours for the creative library.'];
 if(goCreativeCombinationCount(creatives,hours)>goActionLimit)return ['Reduce creative options or send hours to at most 256 combinations.'];
 return [];
}

const defaultOption='d';
const optionKey=(id:string)=>id?'v'+id:defaultOption;
const slotPattern=/\{\{\s*decisioning\.(cta_text|cta_url|image_url)\s*\}\}/g;
const escapeSlot=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);

function trackInlineCta(body:string){
 return body.replace(/<a\b[^>]*>/gi,anchor=>{
  if(!/\bhref\s*=\s*["']\s*\{\{\s*decisioning\.cta_url\s*\}\}\s*["']/i.test(anchor)||/\b(?:data-link-alias|alias)\s*=/i.test(anchor))return anchor;
  return anchor.replace(/>$/, ' data-link-alias="decisioning_cta">');
 });
}

/** Published libraries expand to bounded contextual-bandit arms. Legacy drafts retain their authored actions. */
export function resolveGoActions(config:GoConfig):DecisioningAction[]{
 if(config.tier!=='go'||!config.goCreatives?.length)return config.actions;
 if(goCreativeIssues(config,true).length||!Array.isArray(config.schedule.hours))return [];
 return config.goCreatives.flatMap(creative=>{
  const subjects=creative.subjects.length?creative.subjects:[{id:'',value:creative.subject}];
  const ctas=creative.ctas.length?creative.ctas:[{id:'',text:creative.ctaText,url:creative.ctaUrl}];
  const images=creative.images.length?creative.images:[{id:'',value:creative.imageUrl}];
  const template=trackInlineCta(creative.body);
  const actions:Array<DecisioningAction&{creativeKey:string}>=[];
  for(const subject of subjects)for(const cta of ctas)for(const image of images){
   const ctaUrl=cta.url||creative.ctaUrl;
   const values={cta_text:cta.text||(ctaUrl?'Learn more':''),cta_url:ctaUrl,image_url:image.value};
   let inlineCta=false,inlineImage=false;
   const body=template.replace(slotPattern,(_,key:keyof typeof values)=>{
    if(key==='image_url')inlineImage=true;
    if(key==='cta_url')inlineCta=true;
    return escapeSlot(values[key]);
   });
   const creativeKey=['go',creative.id,optionKey(subject.id),optionKey(cta.id),optionKey(image.id)].join(':');
   for(const sendHour of config.schedule.hours){
    const id=`${creativeKey}:${sendHour}`;
    const name=[creative.name,subject.id?subject.value.slice(0,60):'',cta.id?cta.text.slice(0,40):'',image.id?`Image ${images.indexOf(image)+1}`:'',`${String(sendHour).padStart(2,'0')}:00`].filter(Boolean).join(' · ');
    actions.push({id,creativeKey,name,channel:'email',subject:subject.value,body,ctaText:inlineCta?'':values.cta_text,ctaUrl:inlineCta?'':values.cta_url,imageUrl:inlineImage?'':values.image_url,
     sendHour,frequencyDays:1,subscriptionGroupId:'',offerId:'',itemId:'',cost:0,activeFrom:'',activeUntil:''});
   }
  }
  return actions;
 });
}
