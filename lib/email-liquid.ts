import { Liquid, Drop } from "liquidjs";

// Braze names (${first_name}, custom_attribute.${key}) become ordinary Liquid lookups.
export function brazeLiquidSource(source: string) {
  return source.replace(/(\{%\s*assign\s+[A-Za-z_]\w*\s*=\s*)\{\{\s*(product_recommendation[\s\S]*?)\s*\}\}(\s*%\})/g,'$1$2$3').replace(/(product_recommendation|custom_attribute|event_properties|api_trigger_properties|campaign|canvas_entry_properties|canvas_context|canvas|context|most_recently_used_device|sms|whats_app|whatsapp|content_blocks|preference_center|landing_page)((?:\.[A-Za-z_]\w*)*)\.\$\{([^}]+)\}/g, (_m, scope,path,key) => `${scope}${path}[${JSON.stringify(key)}]`).replace(/\$\{([^}]+)\}/g, (_m, key) => `braze[${JSON.stringify(key)}]`);
}
/** Liquid resolves only the object member used by the executed template branch. */
export function recommendationLiquidObject(resolve:(reference:string)=>Array<Record<string,unknown>>) {
 const cache=new Map<string,Array<Record<string,unknown>>>();
 return new class extends Drop {
  liquidMethodMissing(reference:string){
   if(typeof reference!=='string'||!reference||reference.length>150)throw new Error('Choose an item recommendation.');
   if(!cache.has(reference))cache.set(reference,resolve(reference));
   return cache.get(reference);
  }
 };
}
function zonedLiquidTime(value: unknown, zone: string) {
 const at = new Date(String(value));
 if (!Number.isFinite(at.getTime())) return value;
 const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
 }).formatToParts(at);
 const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
 return `${date.year}-${date.month}-${date.day}T${date.hour}:${date.minute}:${date.second}${date.timeZoneName.slice(3) || '+00:00'}`;
}

export class AbortMessageError extends Error {constructor(reason="Message aborted."){super(`Message aborted: ${reason}`);this.name="AbortMessageError";}}
export type ConnectedContentRequest={
 url:string;
 retry:boolean;
 method?:'GET'|'POST';
 contentType?:string;
 headers?:Record<string,string>;
 body?:string;
 cacheMaxAge?:number;
 noCache?:boolean;
 userSpecific?:boolean;
};
function connectedContentRequest(args:string,url:string,source:string):ConnectedContentRequest{
 const options:Record<string,string>={};
 const pattern=/(?:^|\s):(save|retry|method|headers|content_type|body|cache_max_age|no_cache)(?=\s|$)/g;
 const flags=[...args.matchAll(pattern)];
 for(const [index,flag] of flags.entries()){
  const start=flag.index!+flag[0].length,end=flags[index+1]?.index??args.length;
  options[flag[1]]=args.slice(start,end).trim();
 }
 const method=(options.method||'get').toUpperCase();
 if(method!=='GET'&&method!=='POST')throw new Error('Connected Content supports GET and POST.');
 const contentType=options.content_type||(method==='POST'?'application/x-www-form-urlencoded':undefined);
 let body=options.body;
 if(body&&method==='GET')throw new Error('A Connected Content body requires POST.');
 if(body&&contentType==='application/json'&&!/^\s*[\[{]/.test(body))body=JSON.stringify(Object.fromEntries(new URLSearchParams(body)));
 let headers:Record<string,string>|undefined;
 if(options.headers){
  const parsed=JSON.parse(options.headers);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.values(parsed).some(value=>typeof value!=='string'))
   throw new Error('Connected Content headers must be a JSON object of strings.');
  headers=parsed;
 }
 const noCache=Object.hasOwn(options,'no_cache');
 const cacheMaxAge=Object.hasOwn(options,'cache_max_age')?Number(options.cache_max_age):undefined;
 if(!noCache&&cacheMaxAge!==undefined&&(!Number.isInteger(cacheMaxAge)||cacheMaxAge<300||cacheMaxAge>14400))
  throw new Error('Connected Content caching requires between 300 and 14400 seconds.');
 const userSpecific=[...source.matchAll(/\{\{([\s\S]*?)\}\}/g)].some(([,expression])=>
  /(?:^|\s|\()(?:(?:braze|custom_attribute)(?:\[["']|\.))?(?:user_id|braze_id|email|email_address|phone_number|date_of_birth)(?=["']\]|\s|\||$)/i.test(expression));
 return {url,method,retry:Object.hasOwn(options,'retry'),contentType,body,headers,...(noCache?{noCache}:{}),
  ...(cacheMaxAge===undefined||noCache?{}:{cacheMaxAge}),...(userSpecific?{userSpecific}:{})};
}
export function registerBrazeRuntimeTags(engine:Liquid){
 const blockDepth = new WeakMap<object, number>();
 engine.registerTag("renderblock", {
  parse(token) {
   this.name = token.args.trim().replace(/^['"]|['"]$/g, "");
  },
  render(ctx) {
   const name = String(this.name);
   const blocks = ctx.get(["content_blocks"]) as Record<string, unknown> | undefined;
   if (!blocks || !Object.hasOwn(blocks, name)) return "";
   const source = blocks[name];
   if (typeof source !== "string") return "";
   const depth = blockDepth.get(ctx) ?? 0;
   if (depth >= 2) return "";
   blockDepth.set(ctx, depth + 1);
   try { return engine.renderSync(engine.parse(brazeLiquidSource(source)), ctx); }
   finally { blockDepth.set(ctx, depth); }
  },
 });

 engine.registerFilter('as_json_string', value => JSON.stringify(value) ?? '');
 engine.registerFilter('time_zone', (value, zone) => zonedLiquidTime(value, String(zone)));
 engine.registerTag('message_extras',{parse(token){this.args=token.args;},render(ctx){const match=String(this.args).match(/^:key\s+(\S+)\s+:value\s+([\s\S]+)$/);if(!match)throw new Error('Message Extras require a key and value.');const extras=ctx.get(['__messageExtras']) as Record<string,unknown>|undefined;if(extras)extras[match[1]]=match[2];return '';}});
 engine.registerTag('catalog_selection_items',{
  parse(token){this.args=token.args;},
  render(ctx){
   const args=String(this.args).trim();
   // The previous SMS composer emitted a single JSON-quoted recommendation name.
   const legacy=/^"(?:[^"\\]|\\.)*"$/.test(args);
   const recommendations=legacy?ctx.get(['product_recommendation']):undefined;
   if(recommendations instanceof Drop){
    ctx.bottom().items=ctx.get(['product_recommendation',JSON.parse(args)]);
    return '';
   }
   const name=[...args.matchAll(/"([^"]*)"|'([^']*)'|([^\s]+)/g)].map(match=>match[1]??match[2]??match[3]).join(' ');
   const selections=ctx.get(['__catalogSelections']) as Record<string,unknown[]>|undefined;
   if(!selections||!Object.hasOwn(selections,name))throw new Error(`Catalog Selection ${name} is unavailable in this render context.`);
   ctx.bottom().items=selections[name];
   return '';
  }
 });
 engine.registerTag("abort_message",{parse(token){this.reason=token.args.replace(/^\(|\)$/g,"");},render(ctx){throw new AbortMessageError(String(engine.evalValueSync(String(this.reason),ctx)??"Message aborted."));}});
 engine.registerTag('connected_content',{
  parse(token){this.args=token.args;},
  render(ctx){
   const args=String(this.args).replace(/\{\{([\s\S]*?)\}\}/g,(_,source)=>String(engine.evalValueSync(source.trim(),ctx)??''));
   const url=(args.trim().match(/^"([^"]+)"|^'([^']+)'|^(\S+)/)?.slice(1).find(Boolean)??'');
   const name=/:save\s+([a-zA-Z_]\w*)/.exec(args)?.[1]??'connected';
   const resolver=ctx.getAll().__resolveConnectedContent as ((request:ConnectedContentRequest)=>unknown)|undefined;
   const responses=ctx.get(['__connectedContent']) as Record<string,unknown>|undefined;
   if(resolver){
    const value=resolver(connectedContentRequest(args,url,String(this.args)));
    if(value!==undefined)ctx.bottom()[name]=value;
   }
   else if(responses&&Object.hasOwn(responses,url))ctx.bottom()[name]=responses[url];
   else throw new Error('Connected Content response is unavailable.');
   return '';
  }
 });
  engine.registerTag("catalog_items",{parse(token){this.args=token.args;},render(ctx){const args=String(this.args).match(/"[^"]*"|'[^']*'|[^\s]+/g)?.map(s=>s.replace(/^['"]|['"]$/g,""))??[],name=args.shift()??"",catalogs=ctx.get(["__catalogs"]) as Record<string,Array<Record<string,unknown>>>|undefined;if(!catalogs?.[name])throw new Error(`Catalog ${name} is unavailable in this render context.`);ctx.bottom().items=args.map(id=>catalogs[name].find(row=>String(row.id)===id)).filter(Boolean);return"";}});
 return engine;
}
export function renderBrazeLiquid(source: string, profile: Record<string, unknown> = {}, variables: Record<string, unknown> = {}) {
  const engine = registerBrazeRuntimeTags(new Liquid({ strictFilters: true, strictVariables: false, ownPropertyOnly: true, outputEscape: undefined, renderLimit: 100, parseLimit: 1000000, memoryLimit: 10000000 }));

  const attributes = { ...(profile.attributes as Record<string, unknown> ?? {}), ...profile };
  return String(engine.parseAndRenderSync(brazeLiquidSource(source), { ...attributes, braze: attributes, custom_attribute: attributes, ...variables, context: canvasLiquidContext({...attributes,...variables}) }));
}
export function canvasLiquidContext(profile: Record<string, unknown>) {
 return {
  ...profile.canvas_entry_properties as Record<string, unknown>,
  ...profile.context as Record<string, unknown>,
  ...profile.canvas_context as Record<string, unknown>,
 };
}
export function validateLiquidHttps(source: string) {
  try {
    // Check each literal URL branch. At delivery time the resolved URL is validated again.
    new Liquid().parse(brazeLiquidSource(source));
    const branches = source.replace(/\{%[\s\S]*?%\}/g, "\n").split("\n").map(value => value.trim()).filter(Boolean);
    return branches.length > 0 && branches.every(branch => /^https:\/\//i.test(branch) && !/[\r\n<>]/.test(branch));
  } catch { return false; }
}
export function htmlToPlainText(html: string) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<a\b[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)").replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|tr)>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function workspaceContentBlockHtml(content: string, width?: unknown) {
  if (width === undefined) return content;
  const maxWidth = typeof width === "number" && Number.isFinite(width) && width >= 1 && width <= 2000 ? `${width}px` : "100%";
  return `<div style="width:100%;max-width:${maxWidth};margin-left:auto;margin-right:auto">${content}</div>`;
}
