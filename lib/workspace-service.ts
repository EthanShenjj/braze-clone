import "server-only";
import { randomUUID } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import { applyProfileRows, approvalFingerprint, createResource, getCampaign, getResource, getUser, listCampaigns, listCanvases, listResources, queryWorkspaceMessageEvents, trackProfileEvent, updateResource, userFeatureFlags, workspaceAudit, workspaceEventRows, workspacePerformanceOverview, workspaceUsage, workspaceTransaction, workspaceLandingLeadByEmail, calendarMessageMetrics, type ResourceRecord } from "./braze-store";
import { evaluateFlag, objectValue, transformPayload, validateModule, WorkspaceValidationError } from "./workspace-modules";
import { issueIntegrationKey, listIntegrationKeys, revokeIntegrationKey } from "./integration-auth";
import { variantsFor } from "./in-app-model";
import { isCanvasGraph } from "./canvas-model";
import type { CalendarItem } from "./content-calendar-model";
import { landingSurveyAnswers, publishedLandingData, type LandingQuestion } from "./landing-page-model";

const resourceScope = (row: ResourceRecord) => String(row.data.workspaceId ?? "local");

import { nativePushCapabilities } from "./native-push";

export function workspaceSnapshot(module: string, params: URLSearchParams) {
  const workspaceId = params.get("workspaceId") ?? params.get("workspace") ?? "local";
  if (module === "delivery-metadata") {
    const blocked = new Set(listResources("event-blocklist").filter(row => row.status === "Blocked").map(row => row.name));
    const events = new Map<string, Record<string, string>>();
    for (const row of listResources("user-events")) {
      if (blocked.has(row.name) || row.data.productId) continue;
      const properties = events.get(row.name) ?? {};
      for (const [key, value] of Object.entries(objectValue(row.data.properties))) if (value !== null && ["string", "number", "boolean"].includes(typeof value)) properties[key] = typeof value;
      events.set(row.name, properties);
    }
    return { events: [...events].sort(([a], [b]) => a.localeCompare(b)).map(([name, properties]) => ({ name, properties })), apps: listResources("app-settings").map(row => ({ id: row.id, name: row.name })), campaigns: listCampaigns({ limit: 1000, status: "All" }).data.map(row => ({ id: row.id, name: row.name, status: row.status, channel: row.channel, priority: String(objectValue(row.config?.delivery).iamPriority ?? "Medium") })) };
  }
  if (module === "api-keys") return { data: listIntegrationKeys(), apps: listResources("app-settings") };
  if (module === "calendar") {
    const metrics = calendarMessageMetrics();
    const totals = (id: string) => metrics.get(id) ?? { delivered: 0, failed: 0, conversions: 0 };
    const campaigns = listCampaigns({ limit: 1000, status: "All", workspaceId }).data;
    const entries: CalendarItem[] = campaigns.flatMap(({ id, name, channel, status, config, schedule }) => {
      const delivery = objectValue(config.delivery);
      if (schedule === "Action-based" || schedule === "API-triggered" || delivery.timing === "now" || typeof delivery.startDate !== "string" || !delivery.startDate) return [];
      return [{ id, name, channel, status, date: delivery.startDate, time: String(delivery.sendTime ?? ""), timezone: delivery.localTime ? "User local time" : String(delivery.timezone ?? ""), frequency: String(delivery.frequency ?? "One time"), endDate: delivery.endEnabled ? String(delivery.endDate ?? "") || undefined : undefined, weekday: delivery.frequency === "Weekly" ? Number(delivery.weekday ?? 1) : undefined, metrics: totals(id) }];
    });
    for (const canvas of listCanvases(workspaceId)) {
      const { entry } = canvas.wizard;
      if (entry.type === "scheduled" && entry.timing === "designated" && entry.startDate) entries.push({ id: canvas.id, name: canvas.name, channel: "canvas", status: canvas.status, date: entry.startDate, time: entry.startTime, timezone: entry.localTimeZone ? "User local time" : entry.timeZone, frequency: entry.frequency || "Once", endDate: entry.endEnabled ? entry.endDate : undefined, metrics: totals(canvas.id) });
    }
    return { entries };
  }
  if (module === "survey-library") {
    const scoped = (type: string) => listResources(type).filter(row => resourceScope(row) === workspaceId);
    const pages = new Map(listResources("landing-pages").map(row => [row.id, row]));
    const responses: ResourceRecord[] = [
      ...listResources("landing-page-submissions").filter(row => row.data.surveyId && (row.data.workspaceId ?? pages.get(String(row.data.pageId))?.data.workspaceId ?? "local") === workspaceId).map(row => {
        const page = pages.get(String(row.data.pageId));
        return { ...row, data: { ...row.data, source: "Landing Page", pageSlug: page && publishedLandingData(page)?.slug } };
      }),
      ...scoped("survey-responses").filter(row => row.data.test !== true).map(row => ({ ...row, data: { ...row.data, source: row.data.canvasId ? "Canvas" : "Campaign" } })),
      ...listResources("nps-responses").filter(row => String(getCampaign(String(row.data.campaignId))?.config.workspaceId ?? "local") === workspaceId).map(row => ({ ...row, data: { ...row.data, source: "Campaign" } })),
    ];
    const campaigns = listCampaigns({ limit: 1000, includeArchived: true, workspaceId }).data.filter(campaign => campaign.channel === "iam");
    const campaignSurveys = campaigns.flatMap(campaign => variantsFor(campaign).filter(v => v.editorMode === "survey" && v.survey).map(variant => ({
      id: `${campaign.id}:${variant.id}`, name: variant.survey!.title, description: `${campaign.name} / ${variant.name}`, status: campaign.status, updatedAt: campaign.edited,
      data: { source: "Campaign", ownerId: campaign.id, surveyId: variant.id, responses: responses.filter(row => row.data.campaignId === campaign.id && row.data.surveyId === variant.id).length },
    })));
    const canvasSurveys = scoped("canvas").flatMap(canvas => !isCanvasGraph(canvas.data) ? [] : canvas.data.nodes.flatMap(node => {
      if (node.config?.channel !== "iam") return [];
      return variantsFor({ config: node.config }).filter(v => v.editorMode === "survey" && v.survey).map(variant => ({
        id: `${canvas.id}:${node.id}:${variant.id}`, name: variant.survey!.title, description: `${canvas.name} / ${node.label} / ${variant.name}`, status: canvas.status, updatedAt: canvas.updatedAt,
        data: { source: "Canvas", ownerId: canvas.id, stepId: node.id, surveyId: variant.id, responses: responses.filter(row => row.data.canvasId === canvas.id && row.data.stepId === node.id && row.data.surveyId === variant.id).length },
      }));
    }));
    const landingResponses: Record<string, number> = {};
    for (const { data } of responses) {
      if (data.source !== "Landing Page" || typeof data.surveyId !== "string") continue;
      landingResponses[data.surveyId] = (landingResponses[data.surveyId] ?? 0) + 1;
    }
    return { entries: [...campaignSurveys, ...canvasSurveys], responses, landingResponses };
  }
  if (module === "events") {
    const scope=params.get('workspaceId')??params.get('workspace')??'local';
    return { data: workspaceEventRows(10000,scope).filter(row => !params.get("user") || String(row.user_id).includes(params.get("user")!)), userEvents: listResources("user-events").filter(r=>String(r.data.workspaceId??"local")===scope), audit: workspaceAudit(500).filter(r=>String(JSON.parse(r.detail_json).workspaceId??"local")===scope) }; }
  if (module === "usage") return { usage: workspaceUsage(), plan: "Local workspace", externalBilling: false };
  if (module === "performance") return workspacePerformanceOverview(workspaceId, params);
  if (module === "approvals") {
    const campaigns=listCampaigns({limit:1000,status:"All",workspaceId}).data, canvases=listCanvases(workspaceId);
    const ids=new Set([...campaigns,...canvases].map(row=>row.id));
    return {settings:listResources("approval-workflow").find(row=>String(row.data.workspaceId??"local")===workspaceId)??null,
      requests:listResources("approval-requests").filter(row=>ids.has(String(row.data.entityId))), campaigns,canvases};
  }
  if (module === "diagnostics") {
    const page = queryWorkspaceMessageEvents(workspaceId, params);
    return { ...page, issues: page.data.filter(row => ["failed", "unreachable", "suppressed", "deferred", "frequency_capped"].includes(String(row.event_type))), credentials: { ...nativePushCapabilities(workspaceId), ai: Boolean(process.env.WORKSPACE_AI_ENDPOINT && process.env.WORKSPACE_AI_API_KEY) } };
  }
  if (module === "flag-evaluation") {
    const user = getUser(params.get("userId") ?? ""); if (!user || String(user.attributes.workspaceId ?? user.attributes.workspace_id ?? "local") !== workspaceId) throw new WorkspaceValidationError("Select an existing user from this workspace.");
    return { data: userFeatureFlags(user.id) };
  }
  throw new WorkspaceValidationError("Unknown workspace view.");
}

export async function workspaceAction(module: string, input: Record<string, unknown>) {
  const action = String(input.action ?? "");
  if (module === "api-keys" && action === "create") return issueIntegrationKey(String(input.name ?? ""), input.scopes as string[]);
  if (module === "api-keys" && action === "revoke") return revokeIntegrationKey(String(input.id), String(input.expectedUpdatedAt));
  if (module === "approvals") {
    if (action === "request") {
      const entity = input.entity === "canvas" ? "canvas" : "campaign"; const id = String(input.entityId ?? "");
      const fingerprint = approvalFingerprint(entity, id);
      const duplicate = listResources("approval-requests").find(r => r.data.entityId === id && r.data.fingerprint === fingerprint && ["Pending", "Approved"].includes(r.status));
      if (duplicate) return duplicate;
      const name = entity === "campaign" ? getCampaign(id)?.name : getResource(id)?.name;
      return createResource({ type: "approval-requests", name: name!, status: "Pending", data: { entity, entityId: id, fingerprint, requestedAt: new Date().toISOString(), comment: String(input.comment ?? "") } });
    }
    if (["approve", "reject"].includes(action)) {
      const request = requireResource(input.id, "approval-requests");
      if (request.data.sections !== undefined) throw new WorkspaceValidationError("Review each section from the message Summary.");
      if (request.status !== "Pending") throw new WorkspaceValidationError("This request has already been reviewed.");
      const currentHash = approvalFingerprint(request.data.entity as "canvas" | "campaign", String(request.data.entityId));
      if (currentHash !== request.data.fingerprint) throw new WorkspaceValidationError("The content changed after this request. Request a new review.");
      return updateResource(request.id, { status: action === "approve" ? "Approved" : "Rejected", data: { ...request.data, reviewedAt: new Date().toISOString(), reviewComment: String(input.comment ?? "") } }, String(input.expectedUpdatedAt ?? ""));
    }
  }
  if (module === "profiles" && action === "apply") return applyProfileRows(input.rows as Array<Record<string, unknown>>);
  if (module === "profiles" && action === "track") {
    const properties = objectValue(input.properties);
    return trackProfileEvent({ userId: String(input.userId ?? ""), name: String(input.name ?? ""), properties, ...(input.productId ? { productId: String(input.productId), price: Number(input.price), quantity: Number(input.quantity ?? 1), currency: String(input.currency ?? "USD") } : {}) });
  }
  if (module === "cloud-data-ingestion" && ["validate", "sync"].includes(action)) {
    const record = requireResource(input.id, module);
    const workspaceId = resourceScope(record);
    if (String(input.workspaceId ?? "local") !== workspaceId) throw new WorkspaceValidationError("Choose an integration from this workspace.");
    const rows = record.data.rows as Array<Record<string, unknown>>;
    if (record.status === "Paused") throw new WorkspaceValidationError("Resume this integration before syncing.");
    if (!rows?.length) throw new WorkspaceValidationError("Source contains no rows.");
    for (const row of rows) if (!row || typeof (row.external_id ?? row.id) !== "string") throw new WorkspaceValidationError("Each source row needs an external_id.");
    if (action === "validate") return { valid: true, rows: rows.length, preview: rows.slice(0, 10), connectionTested: false };
    return workspaceTransaction(() => {
      const startedAt = new Date().toISOString();
      let result: unknown;
      if (record.data.dataType === "User attributes") result = applyProfileRows(rows, workspaceId);
      else {
        for (const row of rows) {
          const id = String(row.external_id ?? row.id);
          const user = getUser(id);
          if (!user || String(user.attributes.workspaceId ?? user.attributes.workspace_id ?? "local") !== workspaceId) {
            throw new WorkspaceValidationError("A source row refers to a user outside this workspace. Sync attributes first.");
          }
          if (!row.name && !row.product_id) throw new WorkspaceValidationError("Each event needs name or product_id.");
          trackProfileEvent({ userId: id, name: String(row.name ?? "purchase"), properties: objectValue(row.properties),
            ...(row.product_id ? { productId: String(row.product_id), price: Number(row.price ?? 0), quantity: Number(row.quantity ?? 1), currency: String(row.currency ?? "USD") } : {}) });
        }
        result = { processed: rows.length };
      }
      const run = createResource({ type: "ingestion-runs", name: record.name, status: "Completed",
        data: { integrationId: record.id, startedAt, result, mode: "Manual source rows", workspaceId } });
      updateResource(record.id, { data: { ...record.data, lastSync: startedAt } }, record.updatedAt);
      return run;
    });
  }
  if (module === "data-transformation" && ["preview", "apply"].includes(action)) {
    const record = requireResource(input.id, module); const payload = input.payload ?? record.data.samplePayload; const result = transformPayload(record.data, payload);
    if (action === "preview") return result;
    if (record.status !== "Active") throw new WorkspaceValidationError("Activate the transformation before applying it.");
    const applied = record.data.destination === "Custom event" ? trackProfileEvent({ userId: result.external_id, name: String(record.data.eventName ?? ""), properties: result.attributes }) : applyProfileRows([{ ...result.attributes, external_id: result.external_id }]);
    createResource({ type: "transformation-runs", name: record.name, status: "Completed", data: { transformationId: record.id, result } });
    updateResource(record.id, { data: { ...record.data, lastRun: new Date().toISOString() } }, record.updatedAt);
    return applied;
  }
  if (module === "landing-pages" && action === "preview") return { html: landingPageHtml(String(input.html ?? "")) };
  if (module === "landing-pages" && action === "publish") return workspaceTransaction(() => {
    const record = requireResource(input.id, module);
    if (input.workspaceId !== undefined && resourceScope(record) !== input.workspaceId) throw new WorkspaceValidationError("Landing page not found in this workspace.");
    if (!landingPageHtml(String(record.data.html ?? "")).trim()) throw new WorkspaceValidationError("Add page content before publishing.");
    const survey = record.data.surveyId ? requireResource(record.data.surveyId, "surveys") : null;
    if (survey && (survey.status !== "Active" || resourceScope(survey) !== resourceScope(record))) throw new WorkspaceValidationError("Choose an active survey from this workspace.");
    if (survey) validateModule("surveys", survey);
    const draft = Object.fromEntries(Object.entries(record.data).filter(([key]) => !["published", "publishedAt"].includes(key)));
    return updateResource(record.id, { status: "Published", data: { ...record.data, publishedAt: new Date().toISOString(), published: { ...draft, publicationId: randomUUID(), surveySnapshot: survey } } }, String(input.expectedUpdatedAt ?? ""));
  });
  if (["currents", "data-sharing"].includes(module) && action === "export") {
    const record = requireResource(input.id, module);
    const workspaceId = resourceScope(record);
    if (String(input.workspaceId ?? "local") !== workspaceId) throw new WorkspaceValidationError("Choose an export configuration from this workspace.");
    const datasets = Array.isArray(record.data.datasets) ? record.data.datasets as string[] : ["message_events"];
    const selectedEvents = Array.isArray(record.data.events) ? record.data.events as string[] : [];
    const payload: Record<string, unknown> = {};
    if (module === "currents" || datasets.includes("message_events")) payload.message_events = workspaceEventRows(10000, workspaceId).filter(e => module !== "currents" || selectedEvents.includes(String(e.event_type)));
    if (datasets.includes("user_events")) payload.user_events = listResources("user-events").filter(row => resourceScope(row) === workspaceId);
    if (datasets.includes("campaigns")) payload.campaigns = listCampaigns({ limit: 1000, status: "All", workspaceId }).data;
    const exportedAt = new Date().toISOString();
    createResource({ type: "exports-log", name: `${record.name} export`, status: "Completed", data: { sourceId: record.id, workspaceId, exportedAt, payload, rowCount: Object.values(payload).reduce<number>((n, v) => n + (Array.isArray(v) ? v.length : 0), 0), destination: "Download" } });
    updateResource(record.id, { data: { ...record.data, lastExport: exportedAt } }, record.updatedAt);
    return payload;
  }
  if (module === "technology-partners" && action === "check") {
    const record = requireResource(input.id, module); const variable = String(record.data.credentialEnv ?? "");
    if (!/^[A-Z][A-Z0-9_]+$/.test(variable)) throw new WorkspaceValidationError("Enter a server environment variable name.");
    return { credentialAvailable: Boolean(process.env[variable]), externalConnectionTested: false, message: process.env[variable] ? "Server credential is present. External delivery has not been tested." : "The server environment variable is missing." };
  }
  if (module === "agents" && action === "run") {
    const record = getResource(String(input.id));
    if (!record || !["canvas-step-agents", "data-agents", "catalog-agents", "ai-decisioning"].includes(record.type)) throw new WorkspaceValidationError("Agent not found.");
    if(record.type==='ai-decisioning'&&record.data.engine==='linucb-v1'){
      const workspaceId=resourceScope(record);
      if(input.workspaceId!==undefined&&input.workspaceId!==workspaceId)throw new WorkspaceValidationError('Agent not found in this workspace.');
      if(record.status!=='Active')throw new WorkspaceValidationError('Promote and launch this agent in Decisioning Studio first.');
      const {processDecisioningWork}=await import('./decisioning-service');
      return processDecisioningWork({workspaceId,agentId:record.id,limit:1});
    }
    if (!process.env.WORKSPACE_AI_ENDPOINT || !process.env.WORKSPACE_AI_API_KEY) throw new WorkspaceValidationError("Configure WORKSPACE_AI_ENDPOINT and WORKSPACE_AI_API_KEY on the server to run agents.");
    // Keep provider configuration on the server; no model is fabricated when unavailable.
    const endpoint = new URL(process.env.WORKSPACE_AI_ENDPOINT);
    if (endpoint.protocol !== "https:") throw new WorkspaceValidationError("The workspace AI endpoint must use HTTPS.");
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.WORKSPACE_AI_API_KEY}` }, body: JSON.stringify({ model: process.env.WORKSPACE_AI_MODEL, messages: [{ role: "system", content: String(record.data.instructions ?? record.data.objective) }, { role: "user", content: String(input.prompt ?? "") }] }), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new WorkspaceValidationError(`The configured AI provider returned ${response.status}.`);
    const result = await response.json(); return createResource({ type: "agent-runs", name: record.name, status: "Completed", data: { agentId: record.id, result } });
  }
  if (module === "exports" && action === "create") {
    const allowed = ["message_events", "campaigns", "user_events"];
    if (!allowed.includes(String(input.dataset))) throw new WorkspaceValidationError("Select an export dataset.");
    const exportWorkspace=String(input.workspaceId??'local');
    const payload = input.dataset === "campaigns" ? listCampaigns({ limit: 1000, status: "All",workspaceId:exportWorkspace }).data : input.dataset === "user_events" ? listResources("user-events").filter(r=>String(r.data.workspaceId??'local')===exportWorkspace) : workspaceEventRows(10000,exportWorkspace);
    return createResource({ type: "exports-log", name: `${input.dataset} export`, status: "Completed", data: { dataset: input.dataset, payload, rowCount: payload.length, exportedAt: new Date().toISOString() } });
  }
  throw new WorkspaceValidationError("This action is not supported.");
}

function requireResource(id: unknown, type: string) { const resource = getResource(String(id ?? "")); if (!resource || resource.type !== type) throw new WorkspaceValidationError("Resource not found."); return resource; }

export function landingPageHtml(html: string) {
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img"],
    allowedAttributes: { ...sanitizeHtml.defaults.allowedAttributes, "*": ["style"], img: ["src", "alt", "width", "height"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedStyles: { "*": { color: [/^#[a-f0-9]{3,8}$/i, /^[a-z]+$/i], "background-color": [/^#[a-f0-9]{3,8}$/i, /^[a-z]+$/i], "text-align": [/^(left|right|center)$/], "font-size": [/^\d+(?:px|em|rem|%)$/], "max-width": [/^\d+(?:px|%)$/] } },
  });
}

export function getPublishedPage(slug: string) {
  const row = listResources("landing-pages").find(page => publishedLandingData(page)?.slug === slug);
  if (!row) return null;
  const data = publishedLandingData(row)!;
  const survey = Object.hasOwn(data, "surveySnapshot")
    ? data.surveySnapshot as ResourceRecord | null
    : data.surveyId ? getResource(String(data.surveyId)) : null;
  return { ...row, workspaceId: resourceScope(row), data, survey: survey?.type === "surveys" && resourceScope(survey) === resourceScope(row) ? survey : null };
}

export function submitLandingPage(slug: string, input: Record<string, unknown>) {
  return workspaceTransaction(() => {
    const page = getPublishedPage(slug);
    if (!page) throw new WorkspaceValidationError("Published page not found.");
    if (input.publicationId !== undefined && input.publicationId !== page.data.publicationId) throw new WorkspaceValidationError("This page was updated. Reload it and submit the current form.");
    const email = page.data.collectEmail ? String(input.email ?? "").trim().toLowerCase() : "";
    if (page.data.collectEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new WorkspaceValidationError("Enter a valid email address.");
    const questions = (page.survey?.data.questions ?? []) as LandingQuestion[];
    if (!email && !questions.length) throw new WorkspaceValidationError("This page has no form to submit.");
    const answers = landingSurveyAnswers(questions, objectValue(input.answers));
    // A public form can reuse its captured leads. An entered address does not authenticate an imported profile.
    const existing = email ? workspaceLandingLeadByEmail(page.workspaceId, email) : null;
    const userId = email ? existing?.id ?? `lead_${randomUUID()}` : null;
    if (userId) applyProfileRows([{
      external_id: userId,
      email,
      email_subscription_status: input.consent === true ? "opted_in" : existing?.emailSubscriptionStatus ?? "unsubscribed",
      attributes: { source_landing_page: page.id, ...Object.fromEntries(questions.map(q => [`survey_${q.id}`, answers[q.id]])) },
    }], page.workspaceId);
    const submission = createResource({ type: "landing-page-submissions", name: page.name, status: "Received", data: {
      pageId: page.id, surveyId: page.survey?.id, userId, workspaceId: page.workspaceId, publicationId: page.data.publicationId,
      answers, questionLabels: Object.fromEntries(questions.map(question => [question.id, question.label])),
    } });
    if (userId) {
      const interactions = questions.length ? ["form", "survey"] : ["form"];
      for (const interaction of interactions) trackProfileEvent({
        userId, name: `landing_page_${interaction}_submitted`,
        properties: { kind: "landing_page", landingPageId: page.id, interaction, submissionId: submission.id },
      });
    }
    return { success: true, message: String(page.data.successMessage || page.survey?.data.successMessage || "Thank you.") };
  });
}
