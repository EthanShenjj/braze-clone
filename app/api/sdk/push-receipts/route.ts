import { predictiveDatabase, workspaceTransaction } from "@/lib/braze-store";
import { nativeRouteError, requestObject, writeNativeMessageFact } from "@/lib/native-messaging/routes";
import { receivePushReceipt } from "@/lib/native-push";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const input = await requestObject(request);
    return Response.json(workspaceTransaction(() => receivePushReceipt(predictiveDatabase(), input, writeNativeMessageFact)));
  } catch (error) { return nativeRouteError(error); }
}
