import { Liquid } from "liquidjs";
import sanitizeHtml from "sanitize-html";
import { getCampaign, getResource } from "@/lib/braze-store";
import { canvasOptimizerTypes } from "@/lib/canvas-builder-model";
import { brazeLiquidSource } from "@/lib/email-liquid";
import { dashboardAccess, workspaceOptimizationPaused } from "@/lib/workspace-feature-auth";

export const runtime = "nodejs";

const liquid = new Liquid({ parseLimit: 50000, strictFilters: true });
const plainChannels = ["line", "banner", "sms", "push", "content", "whatsapp"];
const headers = { "Cache-Control": "no-store" };

function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}

function validateText(value: unknown, length: number, scoped = false) {
  if (typeof value !== "string" || !value.trim() || value.length > length)
    throw new Error("The AI service returned empty or oversized content.");
  if (scoped && /{%[-\s]*(?:include|render|layout|liquid)\b/i.test(value))
    throw new Error("The AI service returned an unsupported Liquid directive.");
  liquid.parse(brazeLiquidSource(value));
  return value;
}

function generatedHtml(value: unknown) {
  const html = validateText(value, 50000, true);
  let removed = false;
  const clean = sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "center"],
    allowedAttributes: {
      "*": ["class", "dir", "align", "width", "height", "bgcolor"],
      a: ["href", "title"], img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan", "align", "valign"], table: ["cellpadding", "cellspacing", "border"],
    },
    allowedSchemes: ["https", "mailto"],
    allowProtocolRelative: false,
    nonTextTags: ["script", "style", "textarea", "option", "iframe"],
    onOpenTag(tag, attrs) {
      if (/^(script|iframe|object|embed|form|input|meta|base|svg|link)$/.test(tag) ||
          Object.keys(attrs).some(key => key.startsWith("on")) ||
          [attrs.href, attrs.src].some(url => url && !/^(https:\/\/|mailto:|#)/i.test(url)))
        removed = true;
    },
  });
  if (removed || !clean.trim()) throw new Error("The AI service returned unsupported email markup.");
  liquid.parse(brazeLiquidSource(clean));
  return clean;
}

export async function POST(request: Request) {
  const input = await request.json().catch(() => null);
  if (!input || typeof input.prompt !== "string" || !input.prompt.trim() || input.prompt.length > 10000)
    return reply({ error: "Enter a prompt up to 10,000 characters." }, 400);
  const workspace = input.workspaceId ?? "local";
  if (typeof workspace !== "string" || !workspace || workspace.length > 200)
    return reply({ error: "Choose a workspace." }, 400);
  const access = dashboardAccess(request, workspace);
  const denied = access.deny("messaging.manage");
  if (denied) return denied;

  const scoped = input.operation === "canvas-email" || input.operation === "canvas-variants";
  if (input.operation !== undefined && !scoped) return reply({ error: "Choose a generation action." }, 400);
  if (scoped && workspaceOptimizationPaused(workspace)) return reply({error:"AI generation is paused in this workspace."},503);
  if (scoped || input.canvasId !== undefined) {
    if (typeof input.canvasId !== "string" || typeof input.nodeId !== "string" ||
        !input.canvasId || !input.nodeId || input.nodeId.length > 200)
      return reply({ error: "Choose a Canvas step." }, 400);
    const canvas = getResource(input.canvasId);
    if (canvas?.type !== "canvas" || (canvas.data.workspaceId ?? "local") !== workspace ||
        !access.visible(Array.isArray(canvas.data.teamIds) ? canvas.data.teamIds : []))
      return reply({ error: "Canvas not found in this workspace." }, 404);
    const graph = canvas.data as { nodes?: Array<{id: string; kind: string; config?: {linkedCampaignId?: string}}> } | undefined;
    const node = graph?.nodes?.find(row => row.id === input.nodeId);
    if (node?.config?.linkedCampaignId || node && (input.operation === "canvas-variants" ? node.kind !== "optimizer" : !["message", "optimizer"].includes(node.kind)))
      return reply({ error: "This step does not support this generation action." }, 400);
  } else if (input.campaignId !== undefined) {
    const campaign = typeof input.campaignId === "string" ? getCampaign(input.campaignId) : null;
    if (!campaign || (campaign.config.workspaceId ?? "local") !== workspace ||
        !access.visible(Array.isArray(campaign.config.teamIds) ? campaign.config.teamIds : []))
      return reply({ error: "Campaign not found in this workspace." }, 404);
  } else if (access.limited) {
    return reply({ error: "Choose a message from your team." }, 403);
  }

  const variants = input.operation === "canvas-variants";
  const plain = !scoped && plainChannels.includes(input.channel);
  if (variants && (!["email", "push", "sms"].includes(input.channel) || input.component === "Image" ||
      !canvasOptimizerTypes({ channel: input.channel, messageType: input.messageType }).some(type => type === input.component)))
    return reply({ error: "Choose a text component supported by this channel." }, 400);

  const mock = process.env.NODE_ENV !== "production" && process.env.BRAZE_ASSIST_TEST_MODE === "1";
  const address = process.env.WORKSPACE_AI_ENDPOINT;
  const key = process.env.WORKSPACE_AI_API_KEY;
  const endpoint = URL.canParse(address ?? "") ? new URL(address!) : null;
  if (!mock && (!endpoint || endpoint.protocol !== "https:" || !key))
    return reply({ error: "Connect an AI service to generate content. Contact your workspace administrator." }, 503);

  const system = variants
    ? `Write up to five distinct options for the ${input.component} text component of ${input.channel}. Return JSON {"suggestions":["text"]}. Preserve exact Liquid expressions in the source.`
    : plain ? `Write message copy for ${input.channel}. Return only JSON with a text string field. Preserve Liquid expressions and do not use HTML.`
    : "Write an email. Return only JSON with subject and html string fields. Use simple HTML with no remote assets, scripts or forms. Preserve any supplied Liquid expressions.";
  try {
    let result;
    if (mock) {
      const sampleTokens = [...input.prompt.matchAll(/{{[\s\S]*?}}/g)].map(match => match[0]).join(" ");
      result = variants ? { suggestions: ["Start here", "See what’s new", "Make the most of it"].map(value => [value, sampleTokens].filter(Boolean).join(" ")) }
        : plain ? { text: "Try the sample message." } : { subject: "Welcome to your workspace", html: "<h1>Welcome</h1><p>Here is a quick way to get started.</p>" };
    } else {
      const response = await fetch(endpoint!, {
        method: "POST", redirect: "error",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: process.env.WORKSPACE_AI_MODEL, messages: [
          { role: "system", content: system }, { role: "user", content: input.prompt },
        ] }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(45000)]),
      });
      if (!response.ok) throw new Error("The AI service could not generate content.");
      const raw = await response.json();
      const content = raw?.choices?.[0]?.message?.content;
      result = typeof content === "string" ? JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, "")) : raw;
    }
    if (variants) {
      if (!Array.isArray(result?.suggestions) || !result.suggestions.length || result.suggestions.length > 5)
        throw new Error("The AI service returned invalid variants.");
      return reply({ suggestions: result.suggestions.map((value: unknown) => validateText(value, 5000, true)), ...(mock ? { simulated: true } : {}) });
    }
    if (plain) return reply({ text: validateText(result?.text, 10000) });
    const subject = validateText(result?.subject, 500, scoped);
    if (/[\r\n]/.test(subject)) throw new Error("The AI service returned an invalid subject.");
    return reply({ subject, html: scoped ? generatedHtml(result?.html) : validateText(result?.html, 50000), ...(mock ? { simulated: true } : {}) });
  } catch {
    return reply({ error: "Generation failed. Try again or continue editing manually." }, 502);
  }
}
