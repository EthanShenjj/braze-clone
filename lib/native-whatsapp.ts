import { createHmac, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { MessageDraft } from "./campaign-shared";
import { atomic, envObject, field, NativeMessagingError, object, property, safeEqual, type DispatchContext, type WriteFact } from "./native-messaging/core.ts";

type Stage = "pending" | "accepted" | "sent" | "failed" | "delivered" | "read";
type Attempt = {
  id: string; workspace_id: string; phone_id: string; user_id: string; owner_id: string; dispatch_id: string;
  status: Stage; provider_id: string | null; details_json: string; updated_at: number;
};
type StatusEvent = { status: Exclude<Stage, "pending" | "accepted">; timestamp: number };

function migrate(database: DatabaseSync) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS native_whatsapp_messages (
      id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,phone_id TEXT NOT NULL,user_id TEXT NOT NULL,owner_id TEXT NOT NULL,
      dispatch_id TEXT NOT NULL,status TEXT NOT NULL,provider_id TEXT,details_json TEXT NOT NULL,updated_at INTEGER NOT NULL,
      UNIQUE(workspace_id,owner_id,user_id,dispatch_id), UNIQUE(phone_id,provider_id)
    );
    CREATE TABLE IF NOT EXISTS native_whatsapp_events (
      phone_id TEXT NOT NULL,provider_id TEXT NOT NULL,status TEXT NOT NULL,timestamp INTEGER NOT NULL,
      PRIMARY KEY(phone_id,provider_id,status)
    );
    CREATE TABLE IF NOT EXISTS native_whatsapp_facts (
      id TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(id,status)
    );
  `);
}

export function nativeWhatsAppConfigured(workspaceId?: string) {
  const senders = envObject("BRAZE_WHATSAPP_SENDERS");
  const workspaces = workspaceId === undefined ? Object.values(senders) : [property(senders, workspaceId)];
  return workspaces.some(groups => Object.keys(object(groups)).length > 0);
}

function sender(workspaceId: string, groupId: string) {
  return object(property(property(envObject("BRAZE_WHATSAPP_SENDERS"), workspaceId), groupId));
}

function contentUrl(value: unknown) {
  const input = field(value, "WhatsApp HTTPS URL", 2048);
  const base = process.env.BRAZE_PUBLIC_URL;
  let url: URL;
  try { url = new URL(input, base); } catch { throw new NativeMessagingError("Provide a public HTTPS URL for WhatsApp content."); }
  if (url.protocol !== "https:" || url.username || url.password) throw new NativeMessagingError("Provide a public HTTPS URL for WhatsApp content.");
  return url.href;
}

function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function media(value: unknown) { return ["image", "video", "document", "audio"].find(x => x === String(value).toLowerCase()) ?? "image"; }

function metaTemplate(message: Record<string, unknown>, config: Record<string, unknown>) {
  const id = field(message.templateId, "approved template ID");
  const template = object(property(config.templates, id));
  const name = field(template.name, "approved Meta template name"), language = field(template.language, "Meta template locale");
  if (!/^[a-z0-9_]+$/.test(name) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) throw new NativeMessagingError("Configure a valid Meta template name and locale.");
  const values = object(message.templateVariables);
  const value = (key: unknown) => field(property(values, String(key)), "template variable", 1024);
  const parameters = (keys: unknown) => array(keys).map(key => ({ type: "text", text: value(key) }));
  const body = parameters(template.bodyParameters), header: Record<string, unknown>[] = parameters(template.headerParameters);
  const components: Record<string, unknown>[] = [];
  if (body.length) components.push({ type: "body", parameters: body });
  if (message.mediaUrl) header.push({ type: "image", image: { link: contentUrl(message.mediaUrl) } });
  if (header.length) components.push({ type: "header", parameters: header });
  for (const [subType, rows] of [["url", template.urlButtons], ["quick_reply", template.quickReplies], ["copy_code", template.copyCodeButtons]] as const) {
    for (const entry of array(rows).map(object)) {
      if (typeof entry.index !== "number" || !Number.isInteger(entry.index) || entry.index < 0 || entry.index > 9) throw new NativeMessagingError("Configure a valid Meta button index.");
      const parameter = subType === "quick_reply" ? { type: "payload", payload: field(entry.payload, "quick reply payload") }
        : subType === "copy_code" ? { type: "coupon_code", coupon_code: value(entry.variable) }
          : { type: "text", text: value(entry.variable) };
      components.push({ type: "button", sub_type: subType, index: String(entry.index), parameters: [parameter] });
    }
  }
  return { type: "template", template: { name, language: { code: language }, components } };
}

export function metaWhatsAppPayload(message: Record<string, unknown>, config: Record<string, unknown>) {
  if (message.mode === "template") return metaTemplate(message, config);
  if (message.mode !== "response") throw new NativeMessagingError("Choose a template or a WhatsApp conversation response.");
  const text = String(message.message ?? "");
  const buttons = array(message.buttons).map(object);
  if (message.layout === "text") return { type: "text", text: { body: text, preview_url: message.urlPreview === true } };
  if (message.layout === "media") {
    const type = media(message.mediaType);
    return { type, [type]: { link: contentUrl(message.mediaUrl), ...(text && type !== "audio" ? { caption: text } : {}) } };
  }
  const header = message.mediaUrl ? { type: media(message.mediaType), [media(message.mediaType)]: { link: contentUrl(message.mediaUrl) } }
    : message.headerText ? { type: "text", text: message.headerText } : undefined;
  const shared = { ...(text ? { body: { text } } : {}), ...(header ? { header } : {}), ...(message.footer ? { footer: { text: message.footer } } : {}) };
  const interactive = (type: string, action: object) => ({ type: "interactive", interactive: { type, ...shared, action } });
  if (message.layout === "quick_reply") return interactive("button", {
    buttons: buttons.map((button, index) => ({ type: "reply", reply: { id: `reply-${index + 1}`, title: button.label } })),
  });
  if (message.layout === "cta") return interactive("cta_url", {
    name: "cta_url", parameters: { display_text: buttons[0]?.label, url: contentUrl(buttons[0]?.url) },
  });
  if (message.layout === "list") {
    const sections = array(message.listSections).map(object);
    const configured = sections.length ? sections : [{ title: "Options", rows: message.listOptions }];
    return interactive("list", {
      button: message.listButton,
      sections: configured.map((section, s) => ({ title: section.title, rows: array(section.rows).map((row, r) => ({ id: `row-${s + 1}-${r + 1}`, title: row })) })),
    });
  }
  if (message.layout === "flow") {
    const flow = object(message.flow);
    return interactive("flow", {
      name: "flow", parameters: {
        flow_message_version: "3", flow_id: field(flow.id, "flow ID"), flow_token: field(flow.token, "flow token"),
        flow_cta: field(flow.cta, "flow call to action"),
        ...(flow.screen ? { flow_action: "navigate", flow_action_payload: { screen: flow.screen } } : {}),
      },
    });
  }
  if (message.layout === "product") {
    const product = object(message.product), catalogId = field(product.catalogId, "Meta catalog ID");
    const ids = array(product.ids).map(id => field(id, "product retailer ID"));
    if (product.layout === "catalog") return interactive("catalog_message", {
      name: "catalog_message", ...(ids[0] ? { parameters: { thumbnail_product_retailer_id: ids[0] } } : {}),
    });
    if (product.layout === "single" && ids.length === 1) return interactive("product", { catalog_id: catalogId, product_retailer_id: ids[0] });
    return { type: "interactive", interactive: {
      ...shared, type: "product_list", header: { type: "text", text: message.headerText || "Products" },
      action: { catalog_id: catalogId, sections: [{ title: "Products", product_items: ids.map(id => ({ product_retailer_id: id })) }] },
    } };
  }
  if (message.layout === "carousel") {
    const cards = array(message.carouselCards).map(object);
    const type = message.carouselMediaType === "video" ? "video" : "image";
    return interactive("carousel", { cards: cards.map((card, index) => {
      const buttons = array(card.buttons).map(object);
      const action = buttons[0]?.url ? {
        name: "cta_url", parameters: { display_text: buttons[0].label, url: contentUrl(buttons[0].url) },
      } : { buttons: buttons.map((button, position) => ({
        type: "quick_reply", quick_reply: { id: `carousel-${index + 1}-${position + 1}`, title: button.label },
      })) };
      return { card_index: index, type: "cta_url", header: { type, [type]: { link: contentUrl(card.mediaUrl) } }, body: { text: card.body }, action };
    }) });
  }
  throw new NativeMessagingError("Choose a supported Meta WhatsApp message layout.");
}

const stages: Record<Stage, number> = { pending: 0, accepted: 1, sent: 2, failed: 3, delivered: 4, read: 5 };

function settle(database: DatabaseSync, message: Attempt, writeFact?: WriteFact) {
  if (!message.provider_id) return;
  const events = database.prepare("SELECT status,timestamp FROM native_whatsapp_events WHERE phone_id=? AND provider_id=? ORDER BY timestamp,status")
    .all(message.phone_id, message.provider_id) as StatusEvent[];
  let stage = message.status;
  const highest = events.reduce((max, next) => Math.max(max, stages[next.status]), stages[stage]);
  for (const receipt of events) {
    const status = receipt.status;
    if (stages[status] > stages[stage]) stage = status;
    if (!writeFact || status === "sent" || status === "failed" && highest >= stages.delivered) continue;
    if (!database.prepare("INSERT OR IGNORE INTO native_whatsapp_facts VALUES(?,?)").run(message.id, status).changes) continue;
    writeFact({
      ownerId: message.owner_id, userId: message.user_id, event: status,
      attributes: { ...object(JSON.parse(message.details_json)), receiptSource: "meta", providerId: message.provider_id, providerStatus: status, providerTimestamp: new Date(receipt.timestamp * 1000).toISOString() },
    });
  }
  if (stage !== message.status) database.prepare("UPDATE native_whatsapp_messages SET status=?,updated_at=? WHERE id=?").run(stage, Date.now(), message.id);
}

export async function sendNativeWhatsApp(campaign: MessageDraft, recipient: string, message: Record<string, unknown>, context: DispatchContext, test: boolean) {
  const { database, userId, dispatchId } = context, workspaceId = String(campaign.config?.workspaceId ?? "local");
  const groupId = field(message.subscriptionGroupId ?? campaign.config?.subscriptionGroupId, "WhatsApp subscription group");
  const ownerId = field(campaign.id, "message owner"), route = sender(workspaceId, groupId);
  const phoneId = field(route.phoneNumberId, "Meta sender phone number ID");
  const apiVersion = field(route.apiVersion, "Graph API version");
  const token = field(route.accessToken, "Meta sender access token", 4096);
  if (!/^\d{5,40}$/.test(phoneId) || !/^v\d{2}\.\d+$/.test(apiVersion)) throw new NativeMessagingError("Configure a valid Meta sender phone number ID and API version.", 503);
  if (!/^\+?[1-9]\d{7,14}$/.test(recipient)) throw new NativeMessagingError("Choose a recipient with a valid WhatsApp phone number.");
  const content = metaWhatsAppPayload(message, route);
  const id = randomUUID();
  const details = { channel: "whatsapp", test, dispatchId, runtimeDispatchId: dispatchId, canvasRunId: campaign.config?.canvasRunId, nodeId: campaign.config?.canvasNodeId ?? campaign.config?.nodeId };
  migrate(database);
  const insert = database.prepare("INSERT OR IGNORE INTO native_whatsapp_messages VALUES(?,?,?,?,?,?,'pending',NULL,?,?)")
    .run(id, workspaceId, phoneId, userId, ownerId, dispatchId, JSON.stringify(details), Date.now());
  if (!insert.changes) {
    const previous = database.prepare("SELECT provider_id FROM native_whatsapp_messages WHERE workspace_id=? AND owner_id=? AND user_id=? AND dispatch_id=?")
      .get(workspaceId, ownerId, userId, dispatchId);
    if (typeof previous?.provider_id === "string") return previous.provider_id;
    throw new NativeMessagingError("Meta acceptance has not been confirmed. Check the WhatsApp status before resending.", 409);
  }
  let response: Response;
  try {
    response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: recipient.replace(/^\+/, ""), biz_opaque_callback_data: id, ...content }),
      signal: AbortSignal.timeout(20_000), redirect: "error",
    });
  } catch {
    throw new NativeMessagingError("The WhatsApp provider could not confirm acceptance.", 502);
  }
  const payload = object(await response.json().catch(() => ({})));
  const providerId = object(array(payload.messages)[0]).id;
  if (!response.ok || typeof providerId !== "string" || !providerId) {
    if (response.status < 500 && !response.ok) database.prepare("UPDATE native_whatsapp_messages SET status='failed',updated_at=? WHERE id=? AND status='pending'").run(Date.now(), id);
    throw new NativeMessagingError(`Meta did not confirm acceptance (HTTP ${response.status}).`, 502);
  }
  atomic(database, () => {
    database.prepare(`UPDATE native_whatsapp_messages SET provider_id=?, status=CASE WHEN status='pending' THEN 'accepted' ELSE status END,updated_at=?
      WHERE id=? AND (provider_id IS NULL OR provider_id=?)`).run(providerId, Date.now(), id, providerId);
    const attempt = database.prepare("SELECT * FROM native_whatsapp_messages WHERE id=?").get(id) as Attempt;
    if (attempt.provider_id !== providerId) throw new NativeMessagingError("Meta returned inconsistent message IDs.", 502);
    settle(database, attempt, context.writeFact);
  });
  return providerId;
}

export function verifyMetaChallenge(url: URL) {
  const token = process.env.BRAZE_WHATSAPP_VERIFY_TOKEN;
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (!token || !safeEqual(token, url.searchParams.get("hub.verify_token") ?? "") || url.searchParams.get("hub.mode") !== "subscribe" || !/^\d{1,100}$/.test(challenge)) {
    throw new NativeMessagingError("Invalid WhatsApp verification request.", 403);
  }
  return challenge;
}

export function receiveMetaWebhook(database: DatabaseSync, signature: string, raw: Uint8Array, writeFact: WriteFact) {
  const secret = process.env.BRAZE_WHATSAPP_APP_SECRET;
  if (!secret) throw new NativeMessagingError("This webhook is unavailable.", 404);
  const expected = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  if (!safeEqual(signature, expected)) throw new NativeMessagingError("Invalid webhook signature.", 401);
  const webhook = object(JSON.parse(Buffer.from(raw).toString("utf8")));
  if (webhook.object !== "whatsapp_business_account") return { recorded: 0 };
  const phoneIds = new Set(Object.values(envObject("BRAZE_WHATSAPP_SENDERS")).flatMap(groups => Object.values(object(groups)).map(record => object(record).phoneNumberId)));
  migrate(database);
  return atomic(database, () => {
    let recorded = 0;
    for (const entry of array(webhook.entry).map(object)) {
      for (const change of array(entry.changes).map(object)) {
        if (change.field !== "messages") continue;
        const value = object(change.value), phoneId = object(value.metadata).phone_number_id;
        if (typeof phoneId !== "string" || !phoneIds.has(phoneId)) continue;
        for (const event of array(value.statuses).map(object)) {
          const providerId = typeof event.id === "string" ? event.id : "";
          const status = String(event.status), timestamp = Number(event.timestamp);
          if (!providerId || providerId.length > 200 || !["sent", "failed", "delivered", "read"].includes(status) ||
              !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > 4_102_444_800) continue;
          const opaque = typeof event.biz_opaque_callback_data === "string" ? event.biz_opaque_callback_data : null;
          const known = database.prepare("SELECT * FROM native_whatsapp_messages WHERE phone_id=? AND provider_id=?").get(phoneId, providerId) as Attempt | undefined;
          if (!known && opaque) {
            database.prepare("UPDATE native_whatsapp_messages SET provider_id=?,status='accepted',updated_at=? WHERE id=? AND phone_id=? AND provider_id IS NULL AND status='pending'")
              .run(providerId, Date.now(), opaque, phoneId);
          }
          if (database.prepare("INSERT OR IGNORE INTO native_whatsapp_events VALUES(?,?,?,?)").run(phoneId, providerId, status, timestamp).changes) recorded++;
          const row = known ?? database.prepare("SELECT * FROM native_whatsapp_messages WHERE phone_id=? AND provider_id=?").get(phoneId, providerId) as Attempt | undefined;
          if (row) settle(database, row, writeFact);
        }
      }
    }
    return { recorded };
  });
}

export function nativeWhatsAppStatus(database: DatabaseSync, workspaceId: string, providerId: string) {
  migrate(database);
  const row = database.prepare("SELECT * FROM native_whatsapp_messages WHERE workspace_id=? AND provider_id=?").get(workspaceId, providerId) as Attempt | undefined;
  if (!row) throw new NativeMessagingError("WhatsApp message not found.", 404);
  const history = database.prepare("SELECT status,timestamp FROM native_whatsapp_events WHERE phone_id=? AND provider_id=? ORDER BY timestamp,status")
    .all(row.phone_id, providerId) as StatusEvent[];
  return { providerId, status: row.status, updatedAt: new Date(row.updated_at).toISOString(), history };
}
