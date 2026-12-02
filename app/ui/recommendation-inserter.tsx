"use client";
import {useEffect,useState} from 'react';
import {usePathname,useSearchParams} from 'next/navigation';
import {audienceWorkspaceId} from '@/lib/audience-navigation';
import {aiRequest} from './ai-workspace-api';
import styles from './email-dnd.module.css';
export default function RecommendationInserter({onInsert}:{onInsert:(snippet:string)=>void}){
 const pathname=usePathname(),params=useSearchParams(),workspaceId=audienceWorkspaceId(pathname,params);
 const [models,setModels]=useState<Array<{id:string;name:string;status:string}>>([]),[id,setId]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let alive=true;void aiRequest<{models:Array<{id:string;name:string;status:string}>}>(`/api/recommendations?workspaceId=${encodeURIComponent(workspaceId)}`).then(result=>{if(alive)setModels(result.models.filter(model=>model.status==='Active'));}).catch(failure=>{if(alive)setError(failure.message);});return()=>{alive=false;};},[workspaceId]);
 const snippet=`{% assign items = product_recommendation[${JSON.stringify(id)}] %}\n{% for item in items %}\n  {{ item.name }}\n{% endfor %}`;
 return <><label>Item Recommendation<select aria-label="Item Recommendation" value={id} onChange={e=>setId(e.target.value)}><option value="">Select an active recommendation</option>{models.map(model=><option key={model.id} value={model.id}>{model.name}</option>)}</select></label>{error&&<p role="alert">{error}</p>}{!error&&!models.length&&<p>Create and build a recommendation in Content → Item Recommendations.</p>}{id&&<><label className={styles.snippetLabel}>Liquid Snippet<code style={{whiteSpace:'pre-wrap'}}>{snippet}</code></label><button type="button" className={styles.insertSnippet} onClick={()=>onInsert(snippet)}>Insert into message</button></>}</>;
}
