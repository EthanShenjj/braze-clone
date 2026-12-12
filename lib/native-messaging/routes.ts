import { recordExternalEvent } from "@/lib/braze-store";
import { WorkspaceFeatureError } from "@/lib/workspace-feature-auth";
import { field, NativeMessagingError, type ChannelFact } from "./core.ts";

export function workspaceFromRequest(request: Request) {
  return field(new URL(request.url).searchParams.get("workspaceId"), "workspace ID");
}

export async function requestBytes(request: Request, maximum = 100_000) {
  const reader = request.body?.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  if (!reader) return Buffer.alloc(0);
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.length;
      if (total > maximum) {
        await reader.cancel();
        throw new NativeMessagingError("Request body is too large.", 413);
      }
      parts.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(parts, total);
}

export async function requestObject(request: Request) {
  const input: unknown = JSON.parse((await requestBytes(request)).toString("utf8"));
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new NativeMessagingError("Provide a JSON object.");
  return input as Record<string, unknown>;
}

export function writeNativeMessageFact({ ownerId, userId, event, attributes }: ChannelFact) {
  recordExternalEvent(ownerId, { userId, event, attributes });
}

export function nativeRouteError(error: unknown) {
  if (error instanceof NativeMessagingError || error instanceof WorkspaceFeatureError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof SyntaxError) return Response.json({ error: "Provide valid JSON." }, { status: 400 });
  return Response.json({ error: "Messaging service could not process this request." }, { status: 500 });
}
