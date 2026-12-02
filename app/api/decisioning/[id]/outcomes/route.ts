import {exportDecisioningOutcomes} from '@/lib/decisioning-feature-sync';
import {mlResponse} from '@/lib/ml-common';

export const runtime = 'nodejs';
type Context = {params: Promise<{id: string}>};

export function GET(request: Request, {params}: Context) {
  return mlResponse(async () => exportDecisioningOutcomes((await params).id, new URL(request.url), request.headers.get('authorization')));
}
