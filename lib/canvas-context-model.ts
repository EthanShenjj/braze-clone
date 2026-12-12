import type { CanvasContextVariable } from './canvas-step-model.ts';
import { canvasDelayDue,canvasDurationMs } from './canvas-step-model.ts';

export const canvasContextByteLimit = 50 * 1024;

export function canvasValueBytes(value: unknown) {
 return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function typedValue(raw: string, type: CanvasContextVariable['type']): unknown {
 if (!raw.trim()) throw new Error('The value is empty.');
 switch (type) {
  case 'String': return raw;
  case 'Number':
   if (Number.isFinite(Number(raw))) return Number(raw);
   break;
  case 'Boolean':
   if (/^(true|false)$/i.test(raw.trim())) return raw.trim().toLowerCase() === 'true';
   break;
  case 'Object':
  case 'Array': {
   const value = JSON.parse(raw);
   if (value && typeof value === 'object' && (type === 'Array') === Array.isArray(value)) return value;
   break;
  }
  case 'Time':
   if (Number.isFinite(Date.parse(raw))) return new Date(raw).toISOString();
   break;
 }
 throw new Error(`Expected a ${type} value.`);
}

export function evaluateCanvasVariables(
 variables: CanvasContextVariable[],
 prior: Record<string, unknown>,
 render: (source: string, values: Record<string, unknown>) => string,
 pending?: (error: unknown) => boolean,
) {
 let updates: Record<string, unknown> = {};
 const notUpdated: Array<{ name: string; reason: string }> = [];
 for (const variable of variables) {
  try {
   const raw = render(variable.value, { ...prior, ...updates });
   const candidate = { ...updates, [variable.name]: typedValue(raw, variable.type) };
   if (canvasValueBytes(candidate) > canvasContextByteLimit) throw new Error('The step exceeds its 50 KB limit.');
   updates = candidate;
  } catch (error) {
   if (pending?.(error)) throw error;
   notUpdated.push({ name: variable.name, reason: error instanceof Error && error.message.startsWith('Expected a ') ? error.message : 'The value is empty, invalid, or exceeds the step limit.' });
  }
 }
 return { values: { ...prior, ...updates }, notUpdated };
}

export function canvasPathValue(source: Record<string, unknown>, path: string): unknown {
 if (Object.hasOwn(source, path)) return source[path];
 return path.split('.').reduce<unknown>((value, key) =>
  value !== null && typeof value === 'object' && Object.hasOwn(value, key)
   ? (value as Record<string, unknown>)[key]
   : undefined, source);
}

export function canvasUserTimeZone(profile: Record<string, unknown>, fallback = 'UTC') {
 const candidate = String(profile.time_zone || profile.timezone || fallback);
 try { new Intl.DateTimeFormat('en', { timeZone: candidate }); return candidate; }
 catch { return fallback; }
}

export function canvasResolvedDelay(config: Record<string, unknown>, at: string, userZone: string, companyZone: string, render: (source: string) => string) {
 if (!config.personalizeDelay) return canvasDelayDue(config, at, userZone, companyZone);
 const value = render(String(config.delayExpression ?? '')).trim();
 if (config.delayMode === 'date') {
  if (!Number.isFinite(Date.parse(value))) throw new Error('The personalized delay must return a valid date.');
  if (!config.specificTime && /T/.test(value)) return new Date(value).toISOString();
  const offset = /([+-])(\d{2}):?(\d{2})$/.exec(value);
  const date = value.slice(0, 10);
  if (offset || /Z$/i.test(value)) {
   const suffix = offset ? `${offset[1]}${offset[2]}:${offset[3]}` : 'Z';
   return new Date(`${date}T${String(config.delayTime ?? '12:00')}:00${suffix}`).toISOString();
  }
  return canvasDelayDue({ ...config, delayDate: date }, at, userZone, companyZone);
 }
 const delayValue = Number(value);
 if (!Number.isFinite(delayValue) || delayValue <= 0) throw new Error('The personalized delay must return a positive number.');
 const due = canvasDelayDue({ ...config, delayValue }, at, userZone, companyZone);
 if (Date.parse(due) - Date.parse(at) > 730 * 86400000) throw new Error('The personalized delay exceeds 730 days.');
 return due;
}

export const canvasContextFilter = 'canvas_context_variable';
export const canvasContextTypes = ['String','Number','Boolean','Time','Day of Year'] as const;

export function canvasContextReference(source:unknown,path:string,context:Record<string,unknown>,profile:Record<string,unknown>){
 return canvasPathValue(source==='profile'?profile:context,path.trim());
}

export function canvasActionEvaluationMs(config:Record<string,unknown>,render:(source:string)=>string){
 const value=config.personalizeEvaluation?render(String(config.evaluationExpression??'')):config.evaluationValue??1;
 const duration=canvasDurationMs(value,config.evaluationUnit??'Days');
 if(!Number.isFinite(duration)||duration<=0||duration>31*86400000)throw new Error('The Action Paths window must be positive and at most 31 days.');
 return duration;
}

export function canvasContextReferences(value:unknown){
 const paths=new Set<string>();
 const visit=(item:unknown)=>{
  if(typeof item==='string'){
   for(const match of item.matchAll(/(?:context|canvas_entry_properties|canvas_context)\.(?:\$\{([^}]+)\}|([\w]+))((?:\.[\w]+)*)/g))
    paths.add((match[1]??match[2])+match[3]);
   return;
  }
  if(Array.isArray(item)){for(const child of item)visit(child);return;}
  if(!item||typeof item!=='object')return;
  const row=item as Record<string,unknown>;
  const params=row.params as Record<string,unknown>|undefined;
  if(row.field===canvasContextFilter&&typeof params?.path==='string'&&params.path)paths.add(params.path);
  if(params?.comparisonSource==='context'&&typeof row.value==='string'&&row.value)paths.add(row.value);
  for(const child of Object.values(row))visit(child);
 };
 visit(value);
 return [...paths].sort();
}
