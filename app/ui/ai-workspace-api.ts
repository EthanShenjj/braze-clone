export async function aiRequest<T>(url:string,init?:RequestInit):Promise<T>{
 const response=await fetch(url,{cache:'no-store',...init,headers:{'Content-Type':'application/json',...init?.headers}});
 const data=await response.json();
 if(!response.ok)throw new Error(data.error??'Unable to complete this request.');
 return data as T;
}
export const aiDate=(value?:string|null)=>value?new Date(value).toLocaleString():'—';
export const aiNumber=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value.toLocaleString(undefined,{maximumFractionDigits:3}):'—';
