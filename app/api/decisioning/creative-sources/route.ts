import {decisioningCreativeSources} from '@/lib/decisioning-creative-sources';
import {mlResponse} from '@/lib/ml-common';

export const runtime='nodejs';

export function GET(request:Request){
 return mlResponse(()=>decisioningCreativeSources(new URL(request.url).searchParams));
}
