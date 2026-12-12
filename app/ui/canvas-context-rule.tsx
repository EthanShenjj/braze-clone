"use client";

import type {AudienceRule} from '@/lib/campaign-shared';
import {canvasContextTypes} from '@/lib/canvas-context-model';
import styles from './canvas-step-editor.module.css';

export default function CanvasContextRule({rule,change}:{rule:AudienceRule;change:(value:Partial<AudienceRule>)=>void}){
 const params=rule.params??{};
 const set=(key:string,value:string)=>change({params:{...params,[key]:value}});
 return <div className={styles.row}>
  <label>Context variable<input aria-label="Context variable path" placeholder="product.stock" value={String(params.path??'')} onChange={event=>set('path',event.target.value)}/></label>
  <label>Type<select aria-label="Context variable type" value={String(params.type??'String')} onChange={event=>set('type',event.target.value)}>
   {canvasContextTypes.map(type=><option key={type}>{type}</option>)}
  </select></label>
  <label>Comparison<select value={rule.operator} onChange={event=>change({operator:event.target.value as AudienceRule['operator']})}>
   <option value="equals">Equals</option><option value="not_equals">Does not equal</option>
   <option value="greater_than">Greater than</option><option value="less_than">Less than</option>
   <option value="greater_or_equal">Greater than or equal to</option><option value="less_or_equal">Less than or equal to</option>
   <option value="contains">Contains</option>
  </select></label>
  <label>Compare with<select value={String(params.source??'fixed')} onChange={event=>set('source',event.target.value)}>
   <option value="fixed">Fixed value</option><option value="context">Context variable</option><option value="profile">Custom attribute</option>
  </select></label>
  <label>Value<input value={rule.value} onChange={event=>change({value:event.target.value})}/></label>
 </div>;
}
