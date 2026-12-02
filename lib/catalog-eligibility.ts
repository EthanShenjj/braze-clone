import type {DatabaseSync} from 'node:sqlite';
import {isRealPredictiveRecord} from './predictive-data';

export const realCatalogRecord=(value:Record<string,unknown>)=>isRealPredictiveRecord(value)&&!['demo','test','synthetic'].includes(String(value.mode??''));
type CatalogMetadata=Record<string,unknown>&{settings?:{inventoryField?:string}};

export function eligibleCatalogItem(meta:CatalogMetadata,fields:Record<string,unknown>){
 const inventory=meta.settings?.inventoryField;
 return realCatalogRecord(fields)&&(!inventory||Number(fields[inventory])>0)&&
  ![fields.in_stock,fields.inStock,fields.available].some(flag=>flag===false||flag===0||flag==='false'||flag==='0')&&
  !['inventory_quantity','stock_quantity','stock'].some(key=>fields[key]!=null&&Number(fields[key])<=0);
}

export function resolveEligibleCatalogItem(db:DatabaseSync,workspaceId:string,reference:string){
 const separator=reference.indexOf(':'),catalogId=separator<0?null:reference.slice(0,separator);
 const itemId=separator<0?reference:reference.slice(separator+1);
 const rows=db.prepare(`SELECT i.id,r.data_json,i.fields_json FROM catalog_items i JOIN resources r ON r.id=i.catalog_id
  WHERE r.type='catalogs' AND r.status<>'Archived' AND COALESCE(json_extract(r.data_json,'$.workspaceId'),'local')=?
  AND i.id=? AND (? IS NULL OR i.catalog_id=?) LIMIT 2`).all(workspaceId,itemId,catalogId,catalogId);
 if(rows.length!==1)return null;
 const meta=JSON.parse(String(rows[0].data_json)),fields=JSON.parse(String(rows[0].fields_json));
 return realCatalogRecord(meta)&&eligibleCatalogItem(meta,fields)?String(rows[0].id):null;
}
