import {getDecisioningFeatureSyncStatus, syncDecisioningFeatures} from '@/lib/decisioning-feature-sync';
import {mlBody, mlResponse} from '@/lib/ml-common';

export const runtime = 'nodejs';
type Context = {params: Promise<{id: string}>};

export function GET(request: Request, {params}: Context) {
  return mlResponse(async () => getDecisioningFeatureSyncStatus((await params).id, new URL(request.url).searchParams.get('workspaceId')));
}

export function POST(request: Request, {params}: Context) {
  return mlResponse(async () => syncDecisioningFeatures((await params).id, (await mlBody(request, 2048)).workspaceId));
}
