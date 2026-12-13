import { agentTeamIds, consoleAgentTypes, redactAgentSample } from "./agent-console-model";
import { approvalStatus, type ApprovalEntity, type SectionDecisions } from "./message-approval-sections";
import { compileKakaoMessage, kakaoConfigurationIssues, kakaoRecipient } from "./kakao-message-model";
import { canvasAudienceGroups, canvasRateChannelConflict } from "./canvas-wizard-model";
import { campaignEmailSubscriptionStates } from "./campaign-audience-model";
import { withoutWebhookCredentialIds } from "./webhook-access.ts";
import { canvasPreviewMessages } from "./canvas-preview.ts";
import { canvasMessageConfigs, canvasRateChannel } from "./canvas-message-channels.ts";
import "server-only";
import {initializePredictive,listPredictiveModels,predictionRuleSQL} from "./predictive-store";
import {frequencyPolicy, prioritizedChannels} from "./frequency-capping-model";
import {canvasWorkspaceRateLimited} from './canvas-workspace-rate';
import {frequencyWorkspaceTimeZone,messagePrioritizationLimits,frequencySnapshot,saveFrequencySettings,validateFrequencyResource,validateFrequencyAssignment,reserveDispatch,finishDispatch,type FrequencyDispatch,type PriorityBlock,type PriorityCandidate} from "./frequency-capping-store";
import {compareAudienceValue,audienceComparisonIssues,type AudienceValueKind} from "./audience-rule-model";
import { validateModule, workspaceModules, objectValue, evaluateFlag, stableBucket } from "./workspace-modules";
import { prepareInAppPreview } from "./in-app-runtime";
import { variantsFor as inAppVariants, type InAppVariant } from "./in-app-model";
import { surveyAnswerLabels } from "./in-app-survey";
import { publishedLandingData } from "./landing-page-model";
import {findTagInteraction,findCampaignInteraction,type TaggedInteraction} from "./tag-interactions";
import { initializeTags, assignTags, listTags, listTagAliases, createTag, changeTag, tagCampaigns, tagResources } from "./tag-store";
import type { BulkTagMode } from "./tag-model";

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { globalControlCohort, hasGlobalControlExemption, normalizeGlobalControl, validateGlobalControlCommand, type GlobalControlSettings, type GlobalControlSnapshot } from "./global-control-model";
import { mkdirSync,readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrateSubscriptionGroupNames } from "./subscription-group-migration";
import { emailPreferenceCampaignDefaults, normalizeEmailPreferences, validateEmailPreferences, type EmailPreferences } from "./email-preferences";
import {canvasConnectedContentDestination,fetchCanvasConnectedContent} from './canvas-connected-content';
import {aggregateOptimizerAnalytics,optimizerObservations} from './canvas-optimizer-analytics';
import {localReportDate} from './engagement-report-model';
import {initializeMessageHistory,userMessageHistory} from './message-history';
import {initializeContentJobs,taskController,contentProgress,claimContentTask,dueContentTasks,type ContentTask} from './campaign-content-jobs';
import {initializeConnectedContentCache,pruneConnectedContentCache,readConnectedContent,renderWithConnectedContent} from './connected-content-cache';
import type {ConnectedContentRequest} from './email-liquid';
import { renderBrazeLiquid,workspaceContentBlockHtml,recommendationLiquidObject } from "./email-liquid";
import {initializeDecisioning,isLocalDecisioningAgent,requireAgent as requireLocalDecisioningAgent,version as localDecisioningVersion,enrollDecisioningMember,decisioningMembershipSQL} from "./decisioning-store";
import {initializeDecisioningWarehouse} from './decisioning-warehouse-data';
import {initializeMLCommon} from "./ml-common";
import {initializeRecommendations,resolveRecommendationItems} from "./recommendation-store";
import { smsIssues, smsMetrics, smsPreview } from "./sms-model";
import {canvasSmsDeliveryTime,popularCanvasSmsTime} from './canvas-sms-runtime';
import {compileSmsSnapshot,smsCapabilityIssues,smsProfile,normalizeSmsSnapshot,smsSnapshotDraft} from './sms-composer-model';
import { latestWhatsAppInbound, whatsAppResponseEligibility, normalizeWhatsAppVariants, customWhatsAppTemplates, prepareWhatsAppMessage, validateWhatsAppCampaign, whatsAppSubscriptionGroupId } from "./whatsapp-model";
import { compileWorkspaceEmail, emailSendingIssues, emailVariantSendingIssues, extractEmailLinks, isBotClick } from "./email-runtime";
import { resolveLiquidPreview, type WorkspaceLiquid } from "./email-editor-model";
import { analyticsDateRange, campaignMonitoringIssues, defaultCampaignMonitoring, realCampaignEvents, type CampaignMonitoring } from "./campaign-analytics-model";
import { buildPerformanceOverview, readPerformanceQuery, type ChannelStatistic, type PerformanceActivity, type PerformanceMessageCount } from "./performance-overview-model";
import { validateExtensionDefinition, type SegmentExtensionDefinition } from "./segment-extension-model";
import { campaignAudienceFieldKind,intelligentTimingRequirements,type DeliveryTimePreview } from "./campaign-audience-model";
import {
  campaignConversionWindowMs, campaignOptimizationEnabled, campaignOptimizationIssues, campaignOptimizationReviewMs,
  campaignOptimizationStopPolicy, campaignReentryMs, reviewCampaignOptimization, stopCampaignOptimization,
  type CampaignOptimizationSnapshot, type CampaignOptimizationTrial,
} from "./campaign-optimization";
import { selectWinningVariant, winningVariantEnabled, winningVariantSettings } from "./campaign-experiment";
import {
  campaignExperimentView, experimentFacts, getCampaignExperiment, initializeCampaignExperiments,
  type CampaignExperiment, type CampaignExperimentDelivery, type ExperimentMember,
} from "./campaign-experiment-store";
import { conversionCatalog, resolveConversionEvents, conversionConfigurationIssues } from "./campaign-form-model";
import { campaignValidationIssues, campaignComposeIssues, campaignAudienceIssues, subscriptionCapabilityIssues } from "./campaign-validation";
import { compileLineMessages } from "./line-model";
import { allocation, allocationIssues, campaignVariants, variantDraft, variantKey, pickVariant, isMultichannelCampaign, multichannelChannels, multichannelDeliveryChannels, audienceConfigurationIssues, type MessageDraft, type AudienceGroup, type AudienceRule } from "./campaign-shared";
import { dispatchPreparedMessage, messageDeliveryCapability } from "./message-delivery";
import { hasNativePushDevice, nativePushConfigured } from "./native-push";
import { resolveWarehouseCanvasEvent } from "./data-platform/canvas-context";
import { warehouseMembershipOptions, warehouseMembershipSQL } from "./data-platform/audience-membership";
import { acceptPushTestDispatch, applyPushTestReceipt, hasPushTestDevice, listPushTestAttempts, pushTestGatewayEnabled, savePushTestDevice } from "./push-test-gateway";
import { compileSms,compilePush,compileBanner,compileContentCard,contentCardExpiresAt,contentCardRemovalRules,channelConfigurationIssues,smsShortLinkPlaceholder } from "./channel-message-model";
import { campaignTriggeredBy,nextScheduledTime,nextAllowedDeliveryTime,nextPriorityRetry,inQuietHours,isWithinCampaignDuration } from "./campaign-scheduling";
import { initialCanvasGraph, isCanvasGraph, type CanvasGraph, type CanvasNode, type CanvasRun, type CanvasTrace, validateCanvasGraph } from "./canvas-model";
import {canvasActionEvaluationMs,canvasContextFilter,canvasContextByteLimit,canvasValueBytes,canvasResolvedDelay,canvasUserTimeZone,evaluateCanvasVariables} from './canvas-context-model';
import {canvasContextRuleMatches,canvasDeliverySettings,canvasLongestDuration,canvasOptimizerComponents,canvasOptimizerGoals} from './canvas-builder-model';
import {canvasDurationMs,canvasPaths,canvasDelayDue,canvasStepIssues,canvasUpdatedProfile,type CanvasContextVariable} from './canvas-step-model';
import { canvasWizardIssues, defaultCanvasWizard, normalizeCanvasWizard, type CanvasFilter, type CanvasWizardConfig } from "./canvas-wizard-model";
import {canvasConversionMatches} from './canvas-conversion-model';
import {CanvasRuntimePersistence} from './canvas-runtime-persistence';
import {canvasNextEntryAt,canvasTriggerMatches,canvasAssignedVariant,canvasActionPathDecision,canvasWinningPathDecision,canvasOptimizerDecision,type CanvasRuntimeEvent} from './canvas-runtime-model';
import {CanvasConnectorError,canvasConnectorCapability,executeCanvasConnector,renderCanvasAgentFallback,validateCanvasAgentFallback} from './canvas-connectors';
import {canvasProfileRuntimeEvent,canvasMessageRuntimeEvent,canvasProfileRuntimeChanges} from './canvas-event-model';
import {canvasOptimizerPreviewDraft} from './canvas-optimizer-preview-model';
import { sampleCatalogId, sampleCatalogRows, sampleRecommendationId } from "./sample-catalog";
import { sampleSegmentByName, sampleSegments } from "./sample-segments";
import { deliverWebhook, webhookDeliveryCapability, type WebhookDeliveryOptions, type WebhookDeliveryResult } from "./webhook-delivery";
import { matchesWebhookCredentialHost } from "./webhook-credential-host";
import { webhookRetryDelay } from "./webhook-retry";
import { normalizeWebhookVariants, redactHeaders, renderWebhookBody, renderWebhookText, webhookPreviewUser, webhookRenderLocale, type WebhookVariant } from "./webhook-model";
import { normalizePreferenceCenterConfig, preferenceCenterDefaultConfig, preferenceConfigIssues,type PreferenceCenterConfig } from "./preference-center-model";
import { CatalogValidationError, catalogFields, selectionMatches, selectCatalogRows, validateCatalogItem, validateCatalogName, validateFields, validateSelection, type CatalogField, type CatalogFilter, type CatalogSelectionInput } from "./catalog-model";
import { segmentGroups, segmentOptions,validateGeofenceSet,validateAudienceMergeSettings,validateAudienceSuppressionList,audienceMergeRules,duplicateProfileGroups } from "./audience-management-model";
import {audienceSuppressionIssues,matchingAudienceSuppressions,type SuppressionContext} from './audience-suppression-model';

export type Channel = "email" | "push" | "iam" | "content" | "banner" | "sms" | "webhook" | "whatsapp" | "line" | "kakao" | "multichannel" | "operator" | "feature" | "api";
export type CampaignStatus = "Draft" | "Active" | "Stopped" | "Archived" | "Idle";
export type CampaignRecord = {
  id: string; name: string; channel: Channel; status: CampaignStatus; schedule: string; sent: number;
  edited: string; subject?: string; body?: string; audience?: string; conversion?: string; config: Record<string, unknown>;
};
export type ResourceRecord = { id: string; type: string; name: string; status: string; description: string; updatedAt: string; data: Record<string, unknown> };
export type UserRecord = { id: string; email: string; firstName: string; country: string; lifecycle: string; subscribed: boolean; emailSubscriptionStatus: "opted_in" | "subscribed" | "unsubscribed"; reachable: boolean; attributes: Record<string, unknown>; globalControlGroup?: boolean };
export type CatalogSelectionRecord = {
  catalogId: string; name: string; description: string; filters: CatalogFilter[];
  randomSort: boolean; sortField: string; sortDirection: string; resultLimit: number; updatedAt: string;
};
export type RecommendationRecord = ResourceRecord & {
  data: { catalogId?: string; selectionName?: string; recommendationType?: string; trackingType?: string; propertyName?: string };
};
export type SubscriptionChannel = "Email" | "SMS" | "WhatsApp" | "LINE" | "KakaoTalk";
export type SubscriptionState = "subscribed" | "unsubscribed";
export type SubscriptionGroupRecord = {
  id: string; name: string; description: string; channel: SubscriptionChannel; status: "Active" | "Archived";
  createdAt: string; updatedAt: string; subscriberCount: number; capabilities?: {sms:boolean;mms:boolean;rcs:boolean};
};
export type SubscriptionMemberRecord = UserRecord & { state: SubscriptionState; updatedAt: string };
export type PreferenceCenterRecord = {
  id: string; name: string; description: string; groupIds: string[]; status: "Active" | "Draft" | "Archived"; updatedAt: string;
  config: PreferenceCenterConfig; version: number; publishedVersion: number | null;
};
export type PreferenceCenterEvent = { id: string; centerId: string; userId: string; eventType: "viewed" | "submitted" | "submission_failed"; createdAt: string; details: Record<string, unknown> };
export type PreferenceCenterVersion = { version: number; createdAt: string; name: string; status: PreferenceCenterRecord["status"] };

const databasePath = process.env.BRAZE_DATABASE_PATH ?? (process.env.VERCEL ? join(tmpdir(), "braze-local-demo", "braze-local.sqlite") : join(process.cwd(), ".data", "braze-local.sqlite"));
let database: DatabaseSync | undefined;

function now() { return new Date().toISOString(); }
export function messagePublicOrigin(){const host=process.env.VERCEL_PROJECT_PRODUCTION_URL??process.env.VERCEL_URL;return (process.env.BRAZE_PUBLIC_URL??(host?`https://${host}`:"http://localhost:3100")).replace(/\/$/,"");}
export function messageShortLinkPlaceholder(){return smsShortLinkPlaceholder(messagePublicOrigin());}
export function shortenMessageLink(url:string,campaignId:string,userId:string,nodeId?:string,test=false,runtimeDispatchId?:string,decisioning?:Record<string,unknown>,canvasRunId?:string){
  if(!/^https?:\/\//i.test(url))throw new Error("Only HTTP and HTTPS links can be shortened.");
  const trackedRun=decisioning?canvasRunId:undefined;
  const existing=listResources("message-links").find(r=>r.data.campaignId===campaignId&&r.data.userId===userId&&r.data.url===url&&r.data.nodeId===nodeId&&Boolean(r.data.test)===test&&r.data.runtimeDispatchId===runtimeDispatchId&&r.data.canvasRunId===trackedRun);
  const record=existing??createResource({type:"message-links",name:"Message link",status:"Active",data:{campaignId,userId,url,nodeId,runtimeDispatchId,decisioning,canvasRunId:trackedRun,...(test?{test:true}:{})}});
  return `${messagePublicOrigin()}/api/message-links/${record.id}`;
}
export function followMessageLink(id:string){
 const resource=getResource(id);if(!resource||resource.type!=='message-links'||resource.status!=='Active')return null;const url=String(resource.data.url);if(!/^https?:\/\//i.test(url))return null;
 const ownerId=String(resource.data.campaignId);if(getCampaign(ownerId)||getCanvas(ownerId))recordExternalEvent(ownerId,{userId:String(resource.data.userId),event:'clicked',attributes:{linkId:id,url,nodeId:resource.data.nodeId,runtimeDispatchId:resource.data.runtimeDispatchId,decisioning:resource.data.decisioning,test:resource.data.test===true}});
 return url;
}
export function predictiveDatabase() { return db(); }
function uid(prefix: string) { return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`; }
function parseJson<T>(value: string | null | undefined, fallback: T): T { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } }

function db() {
  if (database) return database;
  mkdirSync(dirname(databasePath), { recursive: true });
  database = new DatabaseSync(databasePath);
  database.function("audience_compare",(actual,serialized,kind)=>{let value:unknown=actual;if(typeof value==="string"&&value.startsWith("["))value=parseJson(value,value);return Number(compareAudienceValue(value,JSON.parse(String(serialized)),String(kind) as AudienceValueKind));});
  database.function("audience_distance",(lat,lon,centerLat,centerLon)=>{if([lat,lon,centerLat,centerLon].some(v=>v===null||!Number.isFinite(Number(v))))return null;const radians=(v:unknown)=>Number(v)*Math.PI/180,a=Math.sin((radians(centerLat)-radians(lat))/2)**2+Math.cos(radians(lat))*Math.cos(radians(centerLat))*Math.sin((radians(centerLon)-radians(lon))/2)**2;return 6371*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));});
  database.function("campaign_random_bucket",{deterministic:true},value=>Math.floor(stableBucket(String(value))*100));
  database.function("campaign_flag_enabled",{deterministic:true},(flag,id,country,lifecycle,attributes)=>Number(evaluateFlag(parseJson(String(flag),{}),{id:String(id),country:String(country),lifecycle:String(lifecycle),attributes:parseJson(String(attributes),{})}).enabled));
  database.function("campaign_median",{deterministic:true},value=>{
    const numbers=parseJson<unknown[]>(String(value),[]).filter((item):item is number=>typeof item==="number"&&Number.isFinite(item)&&item>=0).sort((a,b)=>a-b);
    if(!numbers.length)return null;const middle=Math.floor(numbers.length/2);return numbers.length%2?numbers[middle]:(numbers[middle-1]+numbers[middle])/2;
  });
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS workspace_write_lock (id INTEGER PRIMARY KEY, version INTEGER NOT NULL);
    INSERT OR IGNORE INTO workspace_write_lock VALUES (1,0);
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, channel TEXT NOT NULL, status TEXT NOT NULL,
      schedule TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, edited_at TEXT NOT NULL,
      subject TEXT, body TEXT, audience TEXT, conversion_event TEXT, config_json TEXT NOT NULL DEFAULT '{}', archived_at TEXT
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL, first_name TEXT NOT NULL, country TEXT NOT NULL,
      lifecycle TEXT NOT NULL, subscribed INTEGER NOT NULL, reachable INTEGER NOT NULL, attributes_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resources (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL,
      description TEXT NOT NULL, updated_at TEXT NOT NULL, data_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS catalog_items (
      id TEXT NOT NULL, catalog_id TEXT NOT NULL, name TEXT NOT NULL, fields_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL, PRIMARY KEY (catalog_id, id)
    );
    CREATE TABLE IF NOT EXISTS catalog_selections (
      catalog_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, filters_json TEXT NOT NULL,
      random_sort INTEGER NOT NULL DEFAULT 0, sort_field TEXT NOT NULL DEFAULT '', sort_direction TEXT NOT NULL DEFAULT '',
      result_limit INTEGER NOT NULL DEFAULT 3, updated_at TEXT NOT NULL, PRIMARY KEY (catalog_id, name)
    );
    CREATE TABLE IF NOT EXISTS catalog_subscriptions (
      catalog_id TEXT NOT NULL, user_id TEXT NOT NULL, item_id TEXT NOT NULL, subscription_type TEXT NOT NULL,
      created_at TEXT NOT NULL, PRIMARY KEY (catalog_id, user_id, item_id, subscription_type)
    );
    CREATE TABLE IF NOT EXISTS subscription_groups (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, channel TEXT NOT NULL,
      status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS subscription_group_memberships (
      group_id TEXT NOT NULL, user_id TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS preference_centers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, group_ids_json TEXT NOT NULL,
      status TEXT NOT NULL, updated_at TEXT NOT NULL, config_json TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 1,
      published_version INTEGER
    );
    CREATE TABLE IF NOT EXISTS preference_center_versions (
      center_id TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL,
      config_json TEXT NOT NULL, created_at TEXT NOT NULL, group_ids_json TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '', PRIMARY KEY (center_id, version)
    );
    CREATE TABLE IF NOT EXISTS preference_center_events (
      id TEXT PRIMARY KEY, center_id TEXT NOT NULL, user_id TEXT NOT NULL, event_type TEXT NOT NULL,
      created_at TEXT NOT NULL, detail_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS message_events (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, channel TEXT NOT NULL, user_id TEXT NOT NULL,
      event_type TEXT NOT NULL, created_at TEXT NOT NULL, data_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS message_events_created ON message_events (created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS campaign_message_events_by_type ON message_events (campaign_id, event_type, created_at);
    CREATE TABLE IF NOT EXISTS campaign_variant_optimization (
      campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
      signature TEXT NOT NULL, generation TEXT NOT NULL, snapshot_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS execution_runs (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, state TEXT NOT NULL, eligible_count INTEGER NOT NULL,
      delivered_count INTEGER NOT NULL, failed_count INTEGER NOT NULL, created_at TEXT NOT NULL, snapshot_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS webhook_attempts (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, user_id TEXT NOT NULL, is_test INTEGER NOT NULL,
      variant_id TEXT NOT NULL, attempt INTEGER NOT NULL, status_code INTEGER, outcome TEXT NOT NULL,
      method TEXT NOT NULL, url TEXT NOT NULL, response_body TEXT NOT NULL, error TEXT NOT NULL,
      duration_ms INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS canvas_runs (
      id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL, created_at TEXT NOT NULL,
      entered_count INTEGER NOT NULL, completed_count INTEGER NOT NULL, message_count INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL, traces_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS canvas_pending_steps (
      run_id TEXT NOT NULL, user_id TEXT NOT NULL, next_node_id TEXT NOT NULL, due_at TEXT NOT NULL,
      PRIMARY KEY (run_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS canvas_entry_history (
      canvas_id TEXT NOT NULL, user_id TEXT NOT NULL, last_entered_at TEXT NOT NULL,
      PRIMARY KEY (canvas_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS demo_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS demo_receipts (delivery_id TEXT PRIMARY KEY, generated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL,
      created_at TEXT NOT NULL, detail_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
  database.exec(`
   CREATE INDEX IF NOT EXISTS resources_by_type_updated ON resources(type,updated_at DESC);
   CREATE INDEX IF NOT EXISTS resources_by_type_name ON resources(type,name);
   CREATE INDEX IF NOT EXISTS canvas_pending_by_user ON canvas_pending_steps(user_id,due_at);
   CREATE INDEX IF NOT EXISTS canvas_runtime_events_queue ON resources(
    json_extract(data_json,'$.workspaceId'),json_extract(data_json,'$.event.at'),id)
    WHERE type='canvas-runtime-state' AND status='Recorded' AND json_extract(data_json,'$.kind')='event';
   CREATE INDEX IF NOT EXISTS canvas_runtime_enrollments_user ON resources(
    json_extract(data_json,'$.workspaceId'),json_extract(data_json,'$.userId'),updated_at DESC,id)
    WHERE type='canvas-runtime-state' AND json_valid(data_json) AND json_extract(data_json,'$.kind')='enrollment';
   CREATE INDEX IF NOT EXISTS sdk_messages_canvas_recipient ON resources(
    json_extract(data_json,'$.workspaceId'),json_extract(data_json,'$.canvasId'),json_extract(data_json,'$.userId'),json_extract(data_json,'$.canvasRunId'))
    WHERE type='sdk-messages' AND status='Available';
  `);
  initializeConnectedContentCache(database);
  initializeContentJobs(database);
  initializeMessageHistory(database);
  initializeCampaignExperiments(database);
  migrateSubscriptionGroupNames(database);
  const preferenceColumns = database.prepare("PRAGMA table_info(preference_centers)").all() as Array<{ name: string }>;
  if (!preferenceColumns.some(column => column.name === "config_json")) database.exec("ALTER TABLE preference_centers ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}'");
  if (!preferenceColumns.some(column => column.name === "version")) database.exec("ALTER TABLE preference_centers ADD COLUMN version INTEGER NOT NULL DEFAULT 1");
  if (!preferenceColumns.some(column => column.name === "published_version")) database.exec("ALTER TABLE preference_centers ADD COLUMN published_version INTEGER");
  const versionColumns = database.prepare("PRAGMA table_info(preference_center_versions)").all() as Array<{ name: string }>;
  if (!versionColumns.some(column => column.name === "group_ids_json")) {
    database.exec("ALTER TABLE preference_center_versions ADD COLUMN group_ids_json TEXT NOT NULL DEFAULT '[]'");
    database.exec("UPDATE preference_center_versions SET group_ids_json = (SELECT group_ids_json FROM preference_centers WHERE id = center_id) WHERE EXISTS (SELECT 1 FROM preference_centers WHERE id = center_id)");
  }
  if (!versionColumns.some(column => column.name === "description")) {
    database.exec("ALTER TABLE preference_center_versions ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    database.exec("UPDATE preference_center_versions SET description = (SELECT description FROM preference_centers WHERE id = center_id) WHERE EXISTS (SELECT 1 FROM preference_centers WHERE id = center_id)");
  }
  const userColumns = database.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
  if (!userColumns.some(column => column.name === "email_subscription_status")) {
    database.exec("ALTER TABLE users ADD COLUMN email_subscription_status TEXT NOT NULL DEFAULT 'subscribed'");
    database.exec("UPDATE users SET email_subscription_status = CASE WHEN subscribed = 1 THEN 'subscribed' ELSE 'unsubscribed' END");
  }
  seed(database);
  database.prepare("UPDATE preference_centers SET config_json = ? WHERE config_json = '{}' OR config_json IS NULL").run(JSON.stringify(preferenceCenterDefaultConfig));
  database.exec("INSERT OR IGNORE INTO preference_center_versions (center_id, version, name, status, config_json, created_at, group_ids_json, description) SELECT id, version, name, status, config_json, updated_at, group_ids_json, description FROM preference_centers");
  database.exec("UPDATE preference_centers SET published_version = version WHERE status = 'Active' AND published_version IS NULL");
  seedSampleCatalog(database);
  initializeTags(database);
  initializeMLCommon(database);
  initializePredictive(database);
  initializeRecommendations(database);
  initializeDecisioning(database);
  initializeDecisioningWarehouse(database);
  database.exec(`CREATE TABLE IF NOT EXISTS decisioning_canvas_runs(
    dispatch_id TEXT PRIMARY KEY, decision_id TEXT NOT NULL UNIQUE, workspace_id TEXT NOT NULL,
    agent_id TEXT NOT NULL, canvas_id TEXT NOT NULL, run_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL, channel TEXT NOT NULL, metadata_json TEXT NOT NULL
  )`);
  return database;
}

function seedSampleCatalog(conn: DatabaseSync) {
  const timestamp = "2026-09-13T22:38:00.000Z";
  conn.prepare("INSERT OR IGNORE INTO resources VALUES (?, 'catalogs', ?, 'View only', ?, ?, ?)").run(
    sampleCatalogId, "Sample_Catalog", "Sample catalog items for Decorumsoft", timestamp,
    JSON.stringify({ fields: ["Product_id", "Product_type", "Product_category", "item_name", "description", "price", "image"], source: "Braze", size: "4KB", sample: true }),
  );
  const insert = conn.prepare("INSERT OR IGNORE INTO catalog_items VALUES (?, ?, ?, ?, ?)");
  for (const row of sampleCatalogRows) insert.run(row.id, sampleCatalogId, row.name, JSON.stringify(row.fields), timestamp);
  conn.prepare("INSERT OR IGNORE INTO catalog_selections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    sampleCatalogId,
    "Gaming",
    "Selection for Gaming Catalog Items",
    JSON.stringify([{ field: "Product_type", operator: "equals", value: "Gaming" }]),
    1,
    "",
    "",
    3,
    timestamp,
  );
  conn.prepare("INSERT OR IGNORE INTO resources VALUES (?, 'recommendations', ?, 'Draft', ?, ?, ?)").run(
    sampleRecommendationId,
    "New Recommendation",
    "Recommend relevant Sample_Catalog items to each customer.",
    timestamp,
    JSON.stringify({ catalogId: "", selectionName: "", recommendationType: "", trackingType: "purchase_object", propertyName: "product_id" }),
  );
}

function seed(conn: DatabaseSync) {
  const existing = conn.prepare("SELECT count(*) AS count FROM campaigns").get() as { count: number };
  const created = now();
  const campaigns: CampaignRecord[] = [
    { id: "cmp_3d084f2b", name: "New Campaign - September 16, 2026", channel: "email", status: "Draft", schedule: "One time", sent: 0, edited: created, subject: "{% if ${language} == 'zh' %}九月专属优惠｜立减 20%{% else %}Your September Offer | 20% Off{% endif %}", body: "Thanks for being with us. Use code SEPTEMBER20 to get 20% off.", audience: "All Users", conversion: "Make Purchase", config: { variants: [{ id: "var_1", name: "Variant 1" }], delivery: { timezone: "UTC+08:00" } } },
    { id: "cmp_newsletter", name: "Newsletter Welcome", channel: "email", status: "Active", schedule: "Action-based", sent: 420, edited: created, subject: "Welcome to Braze", body: "Your latest offers are waiting.", audience: "New Users", conversion: "Start Session", config: {} },
    { id: "cmp_push_primer", name: "Push Primer", channel: "push", status: "Active", schedule: "Action-based", sent: 301, edited: created, subject: "New offers are ready", body: "Open the app to see your personalized offer.", audience: "All Users", conversion: "Make Purchase", config: { platform: "iOS" } },
    { id: "cmp_banner", name: "Referral Banner", channel: "banner", status: "Draft", schedule: "One time", sent: 0, edited: created, subject: "Invite a friend", body: "Give $10, get $10.", audience: "Recent Purchasers", conversion: "Make Purchase", config: { placement: "home_top" } },
    { id: "cmp_iam", name: "Welcome Offer IAM", channel: "iam", status: "Active", schedule: "One time", sent: 4784, edited: created, subject: "WELCOME", body: "Thanks for signing up! Use this offer code for 10% off your next order. WELCOME10", audience: "New Users", conversion: "Start Session", config: { channelValues: { sendTo: "Both Mobile Apps & Web Browsers", layout: "Modal" }, delivery: { timing: "designated", frequency: "One time", startDate: "2026-09-17", sendTime: "10:00" } } },
    { id: "cmp_sms_early_access", name: "Early Access", channel: "sms", status: "Draft", schedule: "One time", sent: 0, edited: created, body: "Thanks for being a loyal customer, {{${first_name} | default: 'aficionado'}}! Your reward for being so loyal? Early access to our limited edition sale: https://www.braze.com/", audience: "Loyal Customers", conversion: "Make Purchase", config: { subscriptionGroupId: "sg_sms_alerts", smsVariants: [{ id: "sms_variant_1", name: "Early Access", body: "Thanks for being a loyal customer, {{${first_name} | default: 'aficionado'}}! Your reward for being so loyal? Early access to our limited edition sale: https://www.braze.com/" }], channelValues: { messageType: "SMS", subscriptionGroup: "SMS alerts", linkShortening: true, appendStop: true } } },
  ];
  const insertCampaign = conn.prepare("INSERT OR IGNORE INTO campaigns VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)");
  for (const campaign of campaigns) insertCampaign.run(campaign.id, campaign.name, campaign.channel, campaign.status, campaign.schedule, campaign.sent, campaign.edited, campaign.subject ?? null, campaign.body ?? null, campaign.audience ?? null, campaign.conversion ?? null, JSON.stringify(campaign.config));
  if (existing.count) { seedSampleSegments(conn, created); seedCatalogItems(conn); seedSubscriptionGroups(conn); return; }
  const insertUser = conn.prepare("INSERT INTO users (id, email, first_name, country, lifecycle, subscribed, reachable, attributes_json, email_subscription_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const countries = ["US", "GB", "CN", "SG", "DE"];
  for (let index = 1; index <= 1000; index += 1) {
    const lifecycle = index % 5 === 0 ? "New Users" : index % 3 === 0 ? "Recent Purchasers" : "All Users";
    insertUser.run(`user_${index}`, `user${index}@example.test`, `Customer ${index}`, countries[index % countries.length], lifecycle, index % 11 ? 1 : 0, index % 13 ? 1 : 0, JSON.stringify({ language: index % 4 === 0 ? "zh" : "en", plan: index % 2 ? "pro" : "free" }), index % 11 ? "subscribed" : "unsubscribed");
  }
  const insertResource = conn.prepare("INSERT INTO resources VALUES (?, ?, ?, ?, ?, ?, ?)");
  const resources: Array<[string, string, string, string, string, Record<string, unknown>]> = [
    ["tmpl_september", "email-templates", "September offer", "Active", "Reusable email template with Liquid localization", { editor: "html" }],
    ["catalog_featured", "catalogs", "Featured collection", "Active", "20 products with price and image fields", { fields: ["sku", "name", "price", "image"] }],
    ["canvas_welcome", "canvas", "Welcome journey", "Draft", "Entry, delay, email and conversion journey", { nodes: [], edges: [] }],
  ];
  for (const [id, type, name, status, description, data] of resources) insertResource.run(id, type, name, status, description, created, JSON.stringify(data));
  seedSampleSegments(conn, created);
  seedCatalogItems(conn);
  seedSubscriptionGroups(conn);
}

function seedSampleSegments(conn: DatabaseSync, timestamp: string) {
  const insert = conn.prepare(`INSERT INTO resources VALUES (?, 'segments', ?, 'Active', ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET type = excluded.type, name = excluded.name, status = excluded.status,
      description = excluded.description, updated_at = excluded.updated_at, data_json = excluded.data_json`);
  for (const segment of sampleSegments) insert.run(segment.id, segment.name, segment.description, timestamp, JSON.stringify({ filters: [segment.rule] }));
}

function seedCatalogItems(conn: DatabaseSync) {
  const existing = conn.prepare("SELECT count(*) AS count FROM catalog_items WHERE catalog_id = 'catalog_featured'").get() as { count: number };
  if (existing.count) return;
  const insert = conn.prepare("INSERT INTO catalog_items VALUES (?, ?, ?, ?, ?)"); const timestamp = now();
  const items: Array<[string, string, Record<string, unknown>]> = [
    ["SKU-0926-01", "September Knit", { price: 89, inventory: 42, category: "Apparel", image: "https://images.example.test/knit.jpg" }],
    ["SKU-0926-02", "Everyday Tote", { price: 64, inventory: 15, category: "Accessories", image: "https://images.example.test/tote.jpg" }],
    ["SKU-0926-03", "Travel Bottle", { price: 28, inventory: 88, category: "Home", image: "https://images.example.test/bottle.jpg" }],
  ];
  items.forEach(([id, name, fields]) => insert.run(id, "catalog_featured", name, JSON.stringify(fields), timestamp));
}

function seedSubscriptionGroups(conn: DatabaseSync) {
  const existing = conn.prepare("SELECT count(*) AS count FROM subscription_groups").get() as { count: number };
  if (existing.count) return;
  const timestamp = "2026-09-16T10:49:34.230Z";
  const groups: Array<[string, string, string, SubscriptionChannel]> = [
    ["sg_product_updates", "Product updates", "Feature launches, release notes, and product education.", "Email"],
    ["sg_promotions", "Promotions", "Offers, seasonal campaigns, and member-only savings.", "Email"],
    ["sg_sms_alerts", "SMS alerts", "Time-sensitive order and account notifications.", "SMS"],
    ["sg_whatsapp_updates", "WhatsApp updates", "Approved WhatsApp template updates.", "WhatsApp"],
  ];
  const insertGroup = conn.prepare("INSERT INTO subscription_groups VALUES (?, ?, ?, ?, 'Active', ?, ?)");
  const insertMembership = conn.prepare("INSERT INTO subscription_group_memberships VALUES (?, ?, ?, ?)");
  for (const [id, name, description, channel] of groups) insertGroup.run(id, name, description, channel, timestamp, timestamp);
  for (let index = 1; index <= 1000; index += 1) {
    const userId = `user_${index}`;
    if (index % 2 !== 0) insertMembership.run("sg_product_updates", userId, "subscribed", timestamp);
    if (index % 3 !== 0) insertMembership.run("sg_promotions", userId, "subscribed", timestamp);
    if (index % 4 !== 0) insertMembership.run("sg_sms_alerts", userId, index % 11 === 0 ? "unsubscribed" : "subscribed", timestamp);
    if (index % 5 !== 0) insertMembership.run("sg_whatsapp_updates", userId, "subscribed", timestamp);
  }
  conn.prepare("INSERT INTO preference_centers (id, name, description, group_ids_json, status, updated_at, config_json, version, published_version) VALUES (?, ?, ?, ?, 'Active', ?, ?, 1, 1)").run(
    "pc_marketing_preferences", "Marketing preferences", "Let users choose the email updates they want to receive.",
    JSON.stringify(["sg_product_updates", "sg_promotions"]), timestamp, JSON.stringify(preferenceCenterDefaultConfig),
  );
  conn.prepare("INSERT OR IGNORE INTO preference_center_versions (center_id, version, name, status, config_json, created_at, group_ids_json, description) VALUES (?, 1, ?, 'Active', ?, ?, ?, ?)").run(
    "pc_marketing_preferences", "Marketing preferences", JSON.stringify(preferenceCenterDefaultConfig), timestamp, JSON.stringify(["sg_product_updates", "sg_promotions"]), "Let users choose the email updates they want to receive.",
  );
}

function stableCampaignIdentifier(id:string){const hex=createHash("sha256").update(`braze-local-campaign:${id}`).digest("hex");return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-${((parseInt(hex[16],16)&3)|8).toString(16)}${hex.slice(17,20)}-${hex.slice(20,32)}`;}
function mapCampaign(row: Record<string, unknown>): CampaignRecord {
  const config=parseJson<Record<string,unknown>>(String(row.config_json??"{}"),{}),first=db().prepare("SELECT min(created_at) AS created FROM audit_log WHERE entity_type='campaign' AND entity_id=? AND action='created'").get(String(row.id)) as {created:string|null};
  return { id: String(row.id), name: String(row.name), channel: row.channel as Channel, status: row.status as CampaignStatus, schedule: String(row.schedule), sent: Number(row.sent), edited: String(row.edited_at), subject: row.subject ? String(row.subject) : undefined, body: row.body ? String(row.body) : undefined, audience: row.audience ? String(row.audience) : undefined, conversion: row.conversion_event ? String(row.conversion_event) : undefined, config:{...config,apiIdentifier:config.apiIdentifier??stableCampaignIdentifier(String(row.id)),createdAt:config.createdAt??first.created??String(row.edited_at),createdBy:config.createdBy??"Local user",lastEditedBy:config.lastEditedBy??"Local user",workspaceId:config.workspaceId??"local"} };
}

export function listCampaigns(input: { q?: string; status?: string; limit?: number; offset?: number; sort?: string; includeArchived?:boolean; workspaceId?:string } = {}) {
  const conn=db(),clauses:string[]=["COALESCE(json_extract(config_json,'$.workspaceId'),'local') = ?"],values:(string|number)[]=[input.workspaceId??"local"];
  if(input.status==="Archived")clauses.push("(archived_at IS NOT NULL OR status='Archived')");else if(!input.includeArchived)clauses.push("archived_at IS NULL AND status != 'Archived'");
  if(input.q){clauses.push("lower(name) LIKE lower(?)");values.push(`%${input.q}%`);}
  if(input.status&&!["All","Archived"].includes(input.status)){clauses.push("status = ?");values.push(input.status);}
  const order=input.sort==="name"?"name COLLATE NOCASE ASC":"edited_at DESC",where=clauses.join(" AND ");
  const count=conn.prepare(`SELECT count(*) AS count FROM campaigns WHERE ${where}`).get(...values) as {count:number};
  const limit=Math.min(Math.max(input.limit??12,1),1000),offset=Math.max(input.offset??0,0);
  const rows=conn.prepare(`SELECT * FROM campaigns WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...values,limit,offset) as Record<string,unknown>[];
  return {data:rows.map(mapCampaign),total:count.count,limit,offset};
}
export function getCampaign(id:string){const row=db().prepare("SELECT * FROM campaigns WHERE id=?").get(id) as Record<string,unknown>|undefined;return row?mapCampaign(row):null;}
function campaignAuditSnapshot(campaign:CampaignRecord|null){
 if(!campaign)return null;
 const redact=(value:unknown,key=""):unknown=>{if(/authorization|password|api.?key|secret|bearer|token|base64|content$/i.test(key))return "[redacted]";if(Array.isArray(value))return value.map(v=>redact(v));if(value&&typeof value==="object"&&"key" in value&&/authorization|password|api.?key|secret|bearer|token/i.test(String((value as Record<string,unknown>).key)))return{...(value as object),value:"[redacted]"};if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,redact(v,k)]));return typeof value==="string"&&value.length>2000?`${value.slice(0,2000)}…`:value;};
 return redact({name:campaign.name,channel:campaign.channel,status:campaign.status,schedule:campaign.schedule,audience:campaign.audience,subject:campaign.subject,body:campaign.body,conversion:campaign.conversion,config:campaign.config});
}
export function upsertCampaign(input:Partial<CampaignRecord>&Pick<CampaignRecord,"id"|"name"|"channel">){ return workspaceTransaction(()=>upsertCampaignRecord(input)); }
function upsertCampaignRecord(input:Partial<CampaignRecord>&Pick<CampaignRecord,"id"|"name"|"channel">){
 const conn=db(),current=getCampaign(input.id);
 if(current?.status==="Archived"&&input.status!==undefined&&input.status!=="Archived")throw new Error("Archived Campaigns cannot be restored by saving an editor snapshot. Copy to a new Draft instead.");
 if(input.status!==undefined&&!["Draft","Active","Stopped","Archived","Idle"].includes(input.status))throw new Error("Choose a valid Campaign status.");
 if(current&&(current.status==="Active"||Boolean(conn.prepare("SELECT id FROM execution_runs WHERE campaign_id=? LIMIT 1").get(current.id)))&&(input.conversion!==undefined&&input.conversion!==current.conversion||input.config!==undefined&&Object.hasOwn(input.config,"conversionEvents")&&JSON.stringify(input.config.conversionEvents??[])!==JSON.stringify(current.config.conversionEvents??[])))throw new Error("Conversion events cannot be changed after a Campaign has launched.");
 const timestamp=now(),record:CampaignRecord={id:input.id,name:input.name,channel:input.channel,status:input.status??current?.status??"Draft",schedule:input.schedule??current?.schedule??"One time",sent:input.sent??current?.sent??0,edited:timestamp,subject:input.subject??current?.subject,body:input.body??current?.body,audience:input.audience??current?.audience??"All Users",conversion:input.conversion??current?.conversion??"Start Session",config:{...current?.config,...input.config,apiIdentifier:current?.config.apiIdentifier??(typeof input.config?.apiIdentifier==="string"&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.config.apiIdentifier)?input.config.apiIdentifier:crypto.randomUUID()),createdAt:current?.config.createdAt??timestamp,createdBy:current?.config.createdBy??"Local user",lastEditedBy:"Local user",workspaceId:current?.config.workspaceId??input.config?.workspaceId??"local"}};
 if(campaignOptimizationEnabled(record)&&record.status==="Active"){
  const optimizationIssues=[...campaignOptimizationIssues(record),...allocationIssues(record)];
  if(optimizationIssues.length)throw new Error(optimizationIssues.join(" "));
 }
 if(current?.status==="Active"&&winningVariantEnabled(record)&&!getCampaignExperiment(conn,current.id)){
  throw new Error("Winning Variant must be configured before the Campaign is launched.");
 }
 if(current&&campaignOptimizationEnabled(current)){
  const saved=savedCampaignOptimization(current.id);
  if(saved){
   const snapshot=JSON.parse(saved.snapshot_json) as CampaignOptimizationSnapshot;
   if(snapshot.state==="stopped"&&(!campaignOptimizationEnabled(record)||campaignOptimizationSignature(current)!==campaignOptimizationSignature(record))){
    throw new Error("The winner is locked. Copy this Campaign to start a new experiment.");
   }
   if(campaignOptimizationStopPolicy(current)!==campaignOptimizationStopPolicy(record)){
    throw new Error("The optimization stopping policy cannot change after the first send.");
   }
  }
 }
 if(current&&campaignOptimizationEnabled(current)&&(!campaignOptimizationEnabled(record)||campaignOptimizationSignature(current)!==campaignOptimizationSignature(record))){
  conn.prepare("DELETE FROM campaign_variant_optimization WHERE campaign_id=?").run(record.id);
 }
 if(record.channel==="email"){const preferences=getEmailPreferences().data;if(!current)record.config={...emailPreferenceCampaignDefaults(preferences),...record.config};const issues=emailVariantSendingIssues(record,preferences);if(issues.length)throw new Error(issues.join(" "));}
 validateFrequencyAssignment(conn,String(record.config.workspaceId??"local"),{...record.config,...objectValue(record.config.delivery)});
 record.config={...record.config,tags:assignTags(conn,record.config.tags,"campaign",String(record.config.workspaceId??"local"))};
 conn.prepare(`INSERT INTO campaigns (id,name,channel,status,schedule,sent,edited_at,subject,body,audience,conversion_event,config_json,archived_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,channel=excluded.channel,status=excluded.status,schedule=excluded.schedule,sent=excluded.sent,edited_at=excluded.edited_at,subject=excluded.subject,body=excluded.body,audience=excluded.audience,conversion_event=excluded.conversion_event,config_json=excluded.config_json,archived_at=CASE WHEN excluded.status='Archived' THEN COALESCE(campaigns.archived_at,excluded.archived_at) ELSE campaigns.archived_at END`).run(record.id,record.name,record.channel,record.status,record.schedule,record.sent,record.edited,record.subject??null,record.body??null,record.audience??null,record.conversion??null,JSON.stringify(record.config),record.status==="Archived"?timestamp:null);
 if(record.channel==="email")syncEmailLinkAliases(record);
 audit("campaign",record.id,current?"updated":"created",{channel:record.channel,user:"Local user",category:"Campaign settings",before:campaignAuditSnapshot(current),after:campaignAuditSnapshot(record)});return record;
}
export function archiveCampaign(id:string){const current=getCampaign(id);if(!current)throw new Error("Campaign not found.");const timestamp=now();db().prepare("UPDATE campaigns SET archived_at=?,status='Archived',edited_at=? WHERE id=?").run(timestamp,timestamp,id);audit("campaign",id,"archived",{user:"Local user",category:"Status",before:{status:current.status},after:{status:"Archived"}});return getCampaign(id);}
export function stopCampaign(id:string){const current=getCampaign(id);if(!current)throw new Error("Campaign not found.");if(current.status==="Archived")throw new Error("Archived Campaigns cannot be stopped.");db().prepare("UPDATE campaigns SET status='Stopped',edited_at=? WHERE id=?").run(now(),id);audit("campaign",id,"stopped",{user:"Local user",category:"Status",before:{status:current.status},after:{status:"Stopped"}});return getCampaign(id);}

function audienceCondition(audience: string) {
  const segment = sampleSegmentByName(audience);
  if (!segment) return { sql: "1 = 1", values: [] as (string | number)[] };
  const { rule } = segment;
  if (rule.field === "attribute") {
    if (!rule.attribute) return { sql: "1 = 1", values: [] as (string | number)[] };
    return { sql: `json_extract(u.attributes_json, '$.${rule.attribute}') = ?`, values: [rule.value] };
  }
  const columns = { lifecycle: "u.lifecycle", country: "u.country", subscribed: "u.subscribed", reachable: "u.reachable" } as const;
  return { sql: `${columns[rule.field]} = ?`, values: [rule.value] };
}

export type AudienceFilter = { field: string; operator: string; value: string;value2?:string;params?:Record<string,string|number|boolean>;timeUnit?:string;tagInteraction?:string };

// Translates saved segment filters into SQL clauses shared by estimates and launches.
function audienceFilterClauses(filters: AudienceFilter[],workspaceId="local") {
  const clauses: string[] = [];
  const values: (string | number)[] = [];
  for (const filter of filters) {
    if(['event_likelihood_score','event_likelihood_category','churn_risk_score'].includes(filter.field)){clauses.push(configuredAudienceRuleSQL(filter,values,workspaceId));continue;}
    if(filter.operator&&!["is","is_not"].includes(filter.operator)){clauses.push(configuredAudienceRuleSQL(filter,values,workspaceId));continue;}
    if (!filter.value) continue;
    const operator = filter.operator;
    const columns: Record<string, string> = { country: "u.country", lifecycle: "u.lifecycle", email: "u.email" };
    if (filter.field === "subscribed") { clauses.push(operator === "not_equals" ? "u.subscribed != ?" : "u.subscribed = ?"); values.push(String(filter.value) === "true" ? 1 : 0); }
    else if (columns[filter.field] || filter.field.startsWith("attr:")) {
      const expression = columns[filter.field] ?? "CAST(json_extract(u.attributes_json, ?) AS TEXT)";
      if (!columns[filter.field]) values.push(`$.${JSON.stringify(filter.field.slice(5))}`);
      clauses.push(operator === "contains" ? `instr(lower(COALESCE(${expression}, '')), lower(?)) > 0` : `lower(COALESCE(${expression}, '')) ${operator === "not_equals" ? "!=" : "="} lower(?)`);
      values.push(filter.value);
    }
  }
  return { clauses, values };
}

export function savedSegmentFilters(name?: string | null,workspaceId="local"): AudienceFilter[] {
  if (!name) return [];
  const saved = listResources("segments").find(row => row.name.toLowerCase() === name.toLowerCase() && String(row.data.workspaceId??"local")===workspaceId);
  const data = (saved?.data ?? {}) as Record<string, unknown>;
  return (Array.isArray(data.filters) ? data.filters : []) as AudienceFilter[];
}

function subscriptionGroupForChannel(groupId: string | undefined, channel: Channel,workspaceId='local') {
  if (!groupId) return null;
  const group = getSubscriptionGroup(groupId);
  const expected = channel === "email" ? "Email" : channel === "sms" ? "SMS" : channel === "whatsapp" ? "WhatsApp" : channel === "line" ? "LINE" : channel === "kakao" ? "KakaoTalk" : null;
  if (!group || group.status !== "Active" || group.channel !== expected||audienceSubscriptionGroupWorkspace(groupId)!==workspaceId) throw new Error("Select an active subscription group for this channel from this workspace.");
  return group;
}

function campaignVariantForUser(campaign: MessageDraft, userId: string, allocation?: CampaignOptimizationSnapshot) {
  if (Number(campaign.config?.controlGroup ?? 20) === 100) return 0;
  const draft=allocation?{...campaign,config:{...campaign.config,variantSplits:allocation.variants.map(variant=>variant.weight)}}:campaign;
  return pickVariant(draft, createHash("sha256").update(`${campaign.id}:${userId}:variant`).digest().readUInt32BE(0) / 0x100000000);
}

function campaignOptimizationSignature(campaign: CampaignRecord) {
  return createHash("sha256").update(JSON.stringify(canonical([
    campaign.channel, campaign.schedule, resolveConversionEvents(campaign)[0], allocation(campaign),
    campaignVariants(campaign), campaign.subject, campaign.body, campaign.config.channelValues,
  ]))).digest("hex");
}

function savedCampaignOptimization(id: string) {
  return db().prepare("SELECT signature,generation,snapshot_json FROM campaign_variant_optimization WHERE campaign_id=?").get(id) as
    { signature:string; generation:string; snapshot_json:string } | undefined;
}

function campaignOptimizationForSend(campaign: CampaignRecord, at: string) {
  if(!campaignOptimizationEnabled(campaign))return;
  const signature=campaignOptimizationSignature(campaign);
  const read=()=>{
    const stored=savedCampaignOptimization(campaign.id);
    return stored?.signature===signature?{generation:stored.generation,snapshot:JSON.parse(stored.snapshot_json) as CampaignOptimizationSnapshot}:undefined;
  };
  const latest=read();
  if(latest&&(latest.snapshot.state==="stopped"||latest.snapshot.nextReviewAt>at))return latest;

  return workspaceTransaction(()=>{
    const current=read();
    if(current&&(current.snapshot.state==="stopped"||current.snapshot.nextReviewAt>at))return current;
    const generation=current?.generation??uid("variant_opt");
    const windowMs=campaignConversionWindowMs(resolveConversionEvents(campaign)[0]);
    const rows=current?db().prepare(`
      WITH receipts AS (
        SELECT e.id, e.user_id, e.created_at,
          json_extract(e.data_json,'$.runtimeDispatchId') AS dispatch_id,
          json_extract(e.data_json,'$.variantId') AS variant_id
        FROM message_events e
        WHERE e.campaign_id=? AND e.channel=? AND e.created_at<=?
          AND e.event_type IN ('delivered','sent','impression','impressed')
          AND json_extract(e.data_json,'$.campaignOptimizationId')=?
          AND json_extract(e.data_json,'$.runtimeDispatchId') IS NOT NULL
          AND ${audienceRealEventSQL()} AND ${campaignOptimizationUnseededSQL("e")}
      ), conversions AS (
        SELECT json_extract(c.data_json,'$.entryEventId') AS entry_id, c.user_id, MIN(c.created_at) AS converted_at
        FROM message_events c
        WHERE c.campaign_id=? AND c.channel=? AND c.event_type='conversion' AND c.created_at<=?
          AND json_extract(c.data_json,'$.conversionIndex')=0 AND ${audienceRealEventSQL("c")} AND ${campaignOptimizationUnseededSQL("c")}
        GROUP BY entry_id, c.user_id
      )
      SELECT receipts.user_id AS userId, receipts.dispatch_id AS dispatchId, receipts.variant_id AS variantId,
        receipts.created_at AS at, conversions.converted_at AS convertedAt
      FROM receipts LEFT JOIN conversions ON conversions.entry_id=receipts.id AND conversions.user_id=receipts.user_id
      ORDER BY receipts.created_at, receipts.id
    `).all(campaign.id,campaign.channel,at,generation,campaign.id,campaign.channel,at) as CampaignOptimizationTrial[]:[];
    const stamp=Date.parse(at),firstDeadline=rows.length?Date.parse(rows[0].at)+windowMs:undefined;
    const nextCheck=firstDeadline&&firstDeadline>stamp?firstDeadline:stamp+(current?campaignOptimizationReviewMs:windowMs);
    const snapshot=stopCampaignOptimization(campaign,{
      ...reviewCampaignOptimization(campaign,rows,at),
      ...(firstDeadline!==undefined&&firstDeadline<=stamp?{lastReviewAt:at}:{}),
      nextReviewAt:new Date(nextCheck).toISOString(),
    },rows[0]?.at,at);
    db().prepare(`INSERT INTO campaign_variant_optimization (campaign_id,signature,generation,snapshot_json) VALUES (?,?,?,?)
      ON CONFLICT(campaign_id) DO UPDATE SET signature=excluded.signature,generation=excluded.generation,snapshot_json=excluded.snapshot_json`)
      .run(campaign.id,signature,generation,JSON.stringify(snapshot));
    return {generation,snapshot};
  });
}

function campaignOptimizationUnseededSQL(alias: string) {
  return ["seed","attributes.seed"].map(path=>`lower(CAST(COALESCE(json_extract(${alias}.data_json,'$.${path}'),0) AS TEXT)) NOT IN ('1','true')`).join(" AND ");
}

function whatsAppCampaignGroups(campaign: MessageDraft) {
  const workspaceId = String(campaign.config?.workspaceId ?? "local");
  const variants = normalizeWhatsAppVariants(campaign);
  return variants.map(variant => {
    const groupId = whatsAppSubscriptionGroupId(variant, campaign.config);
    if (groupId) subscriptionGroupForChannel(groupId, "whatsapp", workspaceId);
    return groupId;
  });
}

function whatsappConversation(variant: ReturnType<typeof normalizeWhatsAppVariants>[number], groupId: string, user: UserRecord | null | undefined, at: string) {
  const activity = variant.mode === "response" && user
    ? latestWhatsAppInbound(user.attributes, listResources("user-events").filter(event => event.data.userId === user.id), at, groupId)
    : undefined;
  return whatsAppResponseEligibility(variant.mode, activity, at);
}

function subscriptionCondition(channel: Channel, eligibility: string, groupId?: string) {
  if (channel === "email") {
    const states = campaignEmailSubscriptionStates(eligibility).map(state => `'${state}'`).join(", ");
    const status = `u.email_subscription_status IN (${states})`;
    return `trim(u.email)!='' AND ${status}${groupId ? " AND m.state = 'subscribed'" : ""}`;
  }
  if (channel === "sms" || channel === "whatsapp" || channel === "line" || channel === "kakao") return groupId ? "m.state = 'subscribed'" : "0 = 1";
  return "1 = 1";
}

function globalControlRecord(workspaceId='local') {
  const records = listResources("global-control-group").filter(record=>String(record.data.workspaceId??'local')===workspaceId);
  return records.find(record => record.id === "workspace_global_control") ?? records[0];
}

function globalControlSettings(workspaceId='local') {
  const record = globalControlRecord(workspaceId);
  return normalizeGlobalControl(record?.data, record ? `legacy:${record.id}` : undefined);
}

function userGlobalCohort(userId: string, settings: GlobalControlSettings) {
  const bucket = createHash("sha256").update(`${settings.seed}:${userId}`).digest().readUInt32BE(0) / 0x100000000;
  return globalControlCohort(settings, bucket);
}

function heldByGlobalControl(userId: string, settings: GlobalControlSettings, tags: unknown, channel?: string) {
  return !hasGlobalControlExemption(settings, tags, channel) && userGlobalCohort(userId, settings) === "control";
}

function activeEngagementTags(workspaceId='local') {
  const campaigns = (db().prepare("SELECT * FROM campaigns WHERE status = 'Active' AND archived_at IS NULL").all() as Record<string, unknown>[]).map(mapCampaign).filter(campaign=>String(campaign.config.workspaceId??'local')===workspaceId);
  const tags = campaigns.flatMap(campaign => Array.isArray(campaign.config.tags) ? campaign.config.tags.filter((tag): tag is string => typeof tag === "string") : []);
  tags.push(...listResources("canvas").filter(canvas => canvas.status === "Active"&&String(canvas.data.workspaceId??'local')===workspaceId).flatMap(canvas => Array.isArray(canvas.data.tags) ? canvas.data.tags.filter((tag): tag is string => typeof tag === "string") : []));
  return [...new Set(tags)].sort((a, b) => a.localeCompare(b));
}

export function getGlobalControlSnapshot(workspaceId='local'): GlobalControlSnapshot {
  const record = globalControlRecord(workspaceId);
  const settings = normalizeGlobalControl(record?.data, record ? `legacy:${record.id}` : undefined);
  const users = db().prepare("SELECT id FROM users WHERE COALESCE(json_extract(attributes_json,'$.workspaceId'),json_extract(attributes_json,'$.workspace_id'),'local')=?").all(workspaceId) as { id: string }[];
  let control = 0; let sample = 0;
  for (const user of users) {
    const cohort = userGlobalCohort(user.id, settings);
    if (cohort === "control") control++;
    if (cohort === "sample") sample++;
  }
  const { seed: _seed, ...publicSettings } = settings;
  return { settings: publicSettings, counts: { total: users.length, control, treatment: users.length - control, sample }, availableTags: activeEngagementTags(workspaceId), updatedAt: record?.updatedAt ?? null,capabilities:{canEdit:record?.data.canEdit!==false} };
}

export function saveGlobalControl(command: unknown, expectedUpdatedAt: unknown,workspaceId='local') {
  validateGlobalControlCommand(command);
  const conn = db();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const record = globalControlRecord(workspaceId);
    if(record?.data.canEdit===false)throw Object.assign(new Error('You need Edit Global Control Group permission to change these settings.'),{status:403});
    if ((record?.updatedAt ?? null) !== expectedUpdatedAt) throw new Error("Global Control Group changed in another tab. Reload before saving.");
    const current = normalizeGlobalControl(record?.data, record ? `legacy:${record.id}` : undefined);
    let settings = { ...current };
    if (command.action === "enable") {
      if (current.enabled) throw new Error("Disable the current Global Control Group before changing its percentage.");
      settings = { ...current, enabled: true, percentage: command.percentage, seed: randomBytes(24).toString("hex"), enabledAt: now() };
    } else if (command.action === "disable") {
      settings = { ...current, enabled: false, percentage: null, seed: null, enabledAt: null };
    } else {
      const available = new Set([...activeEngagementTags(workspaceId), ...current.exclusionTags]),aliases=workspaceTagAliases(workspaceId);
      const tags = [...new Set(command.exclusionTags.map(tag => {const name=tag.trim();if(Object.hasOwn(aliases,name)){if(aliases[name]===null)throw new Error('This exclusion tag was deleted.');return aliases[name]!;}return name;}))];
      if (tags.some(tag => !available.has(tag))) throw new Error("Exclusion tags must be applied to an active campaign or Canvas first.");
      settings.exclusionTags = tags;
    }
    // A monotonic revision prevents two same-millisecond updates sharing a token.
    const updatedAt = new Date(Math.max(Date.now(), new Date(record?.updatedAt ?? 0).getTime() + 1)).toISOString();
    conn.prepare("INSERT INTO resources VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at, data_json=excluded.data_json")
      .run(record?.id??(workspaceId==='local'?"workspace_global_control":`workspace_global_control:${workspaceId}`), "global-control-group", "Global Control Group", settings.enabled ? "Active" : "Draft", "Workspace Global Control Group", updatedAt, JSON.stringify({...record?.data,...settings,workspaceId}));
    audit("global_control_group", record?.id??(workspaceId==='local'?"workspace_global_control":`workspace_global_control:${workspaceId}`), command.action, { percentage: settings.percentage, exclusionTags: settings.exclusionTags,workspaceId });
    conn.exec("COMMIT");
    return getGlobalControlSnapshot(workspaceId);
  } catch (error) { conn.exec("ROLLBACK"); throw error; }
}

export function exportGlobalControlMembers(workspaceId='local') {
  const settings = globalControlSettings(workspaceId);
  if (!settings.enabled) throw new Error("Enable a Global Control Group before exporting members.");
  return (db().prepare("SELECT id FROM users WHERE COALESCE(json_extract(attributes_json,'$.workspaceId'),json_extract(attributes_json,'$.workspace_id'),'local')=? ORDER BY id").all(workspaceId) as { id: string }[]).filter(user => userGlobalCohort(user.id, settings) === "control").map(user => user.id);
}

export function globalControlReport(days = 30,workspaceId='local') {
  const snapshot = getGlobalControlSnapshot(workspaceId);
  const settings = globalControlSettings(workspaceId);
  const deliveries = { control: 0, treatment: 0, sample: 0 };
  if (settings.enabled) {
    const since = new Date(Date.now() - Math.max(1, Math.min(365, Number.isFinite(days) ? days : 30)) * 86400000).toISOString();
    const rows = db().prepare("SELECT json_extract(data_json, '$.globalControlCohort') AS cohort, count(*) AS count FROM message_events WHERE event_type = 'delivered' AND created_at >= ? AND json_extract(data_json, '$.globalControlGeneration') = ? GROUP BY cohort").all(since, settings.seed) as Array<{ cohort: string; count: number }>;
    for (const row of rows) {
      if (row.cohort === "control") deliveries.control = row.count;
      else { deliveries.treatment += row.count; if (row.cohort === "sample") deliveries.sample = row.count; }
    }
  }
  return { ...snapshot, deliveries };
}

export function estimateAudience(audience = "All Users", country?: string, excludeCountry?: string, eligibility = "subscribed", subscriptionGroupId?: string, filters: AudienceFilter[] = [], channel: Channel = "email", engagement?: { tags?: unknown },workspaceId='local') {
  subscriptionGroupForChannel(subscriptionGroupId, channel,workspaceId);
  const audienceRule = audienceCondition(audience);
  const clauses: string[] = [audienceProfileWorkspaceSQL('u')+'=?',...(audienceRule.sql === "1 = 1" ? [] : [audienceRule.sql])];
  const values: (string | number)[] = [workspaceId,...audienceRule.values];
  const saved=listResources('segments').find(row=>row.name.toLowerCase()===audience.toLowerCase()&&row.status!=='Archived'&&String(row.data.workspaceId??'local')===workspaceId);
  if(saved){clauses.push(audienceSegmentExpression(saved,values,workspaceId)+'=1');}
  const filterClauses = audienceFilterClauses(filters,workspaceId);
  clauses.push(...filterClauses.clauses);
  values.push(...filterClauses.values);
  if (country && ["US", "GB", "CN", "SG", "DE"].includes(country)) { clauses.push("u.country = ?"); values.push(country); }
  if (excludeCountry && ["US", "GB", "CN", "SG", "DE"].includes(excludeCountry)) { clauses.push("u.country != ?"); values.push(excludeCountry); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const eligible = `u.reachable = 1 AND ${subscriptionCondition(channel, eligibility, subscriptionGroupId)}`;
  const membership = subscriptionGroupId ? "LEFT JOIN subscription_group_memberships m ON m.user_id = u.id AND m.group_id = ?" : "";
  const result = db().prepare(`SELECT count(*) AS matching, sum(CASE WHEN ${eligible} THEN 1 ELSE 0 END) AS reachable FROM users u ${membership} ${where}`).get(...(subscriptionGroupId ? [subscriptionGroupId] : []), ...values) as { matching: number; reachable: number | null };
  const workspace = db().prepare(`SELECT count(*) AS total FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=?`).get(workspaceId) as { total: number };
  const settings = globalControlSettings(workspaceId);
  const excluded = engagement && settings.enabled ? (db().prepare(`SELECT u.id FROM users u ${membership} ${where}${where ? " AND" : "WHERE"} ${eligible}`).all(...(subscriptionGroupId ? [subscriptionGroupId] : []), ...values) as { id: string }[]).filter(user => heldByGlobalControl(user.id, settings, engagement.tags, channel)).length : 0;
  return { matching: result.matching, reachable: (result.reachable ?? 0) - excluded, total: workspace.total, globalControlExcluded: excluded };
}

/** References are resolved before SQL execution, including empty and short-circuited audiences. */
function audienceScopedResource(id:unknown,types:string[],workspaceId:string){
 const resource=typeof id==='string'?getResource(id):null;
 if(!resource||!types.includes(resource.type)||resource.status==='Archived'||String(resource.data.workspaceId??'local')!==workspaceId){
  const label=types.some(type=>['csv-imports','profile-imports','import-users'].includes(type))?'CSV import':types.includes('segments')?'segment':types.includes('segment-extensions')?'Segment Extension':types.includes('canvas')?'Canvas':types.includes('landing-pages')?'landing page':types.includes('cohorts')?'cohort':'item';
  throw new Error('Choose an available '+label+' from this workspace.');
 }
 return resource;
}
export function decisioningSegmentPredicate(segmentId:string,values:(string|number)[],workspaceId:string){return audienceSegmentExpression(audienceScopedResource(segmentId,['segments'],workspaceId),values,workspaceId);}
const audienceSegmentStack=new Set<string>();
function audienceSegmentExpression(resource:ResourceRecord,values:(string|number)[],workspaceId:string){
 if(audienceSegmentStack.has(resource.id))throw new Error('Audience segments cannot reference themselves or contain circular membership rules.');
 audienceSegmentStack.add(resource.id);
 try{
  if(resource.data.audienceGroups!==undefined){const clauses=segmentGroupClauses(resource.data,values,workspaceId);return `CASE WHEN ${clauses.length?clauses.join(' AND '):'1 = 1'} THEN 1 ELSE 0 END`;}
  const filters=Array.isArray(resource.data.filters)?resource.data.filters as AudienceFilter[]:[],base=audienceCondition(resource.name),extra=audienceFilterClauses(filters,workspaceId);values.push(...base.values,...extra.values);const apps=segmentAppClause(resource.data.segmentOptions,values,workspaceId);return `CASE WHEN ${[base.sql,...extra.clauses,...(apps?[apps]:[])].map(sql=>'('+sql+')').join(' AND ')} THEN 1 ELSE 0 END`;
 }finally{audienceSegmentStack.delete(resource.id);}
}
function segmentAppClause(input:unknown,values:(string|number)[],workspaceId:string){
 const options=segmentOptions(input);if(!options.appIds.length)return '';
 const ids=options.appIds.filter(id=>id!=='__no_apps__');for(const id of ids)audienceScopedResource(id,['app-settings'],workspaceId);
 const profileApps="CASE WHEN json_type(u.attributes_json,'$.appIds')='array' THEN json_extract(u.attributes_json,'$.appIds') WHEN json_type(u.attributes_json,'$.app_ids')='array' THEN json_extract(u.attributes_json,'$.app_ids') WHEN json_type(u.attributes_json,'$.apps')='array' THEN json_extract(u.attributes_json,'$.apps') ELSE '[]' END";
 const eventWhere="app_event.type='user-events' AND app_event.name IN ('session_start','Start Session') AND json_extract(app_event.data_json,'$.userId')=u.id AND COALESCE(json_extract(app_event.data_json,'$.workspaceId'),'local')=?";
 const clauses:string[]=[];
 if(ids.length){values.push(JSON.stringify(ids),workspaceId);clauses.push(`EXISTS(SELECT 1 FROM json_each(?) selected WHERE CAST(selected.value AS TEXT) IN (CAST(json_extract(u.attributes_json,'$.appId') AS TEXT),CAST(json_extract(u.attributes_json,'$.app_id') AS TEXT)) OR EXISTS(SELECT 1 FROM json_each(${profileApps}) app WHERE CAST(CASE WHEN app.type='object' THEN json_extract(app.value,'$.id') ELSE app.value END AS TEXT)=CAST(selected.value AS TEXT)) OR EXISTS(SELECT 1 FROM resources app_event WHERE ${eventWhere} AND CAST(COALESCE(json_extract(app_event.data_json,'$.properties.appId'),json_extract(app_event.data_json,'$.properties.app_id')) AS TEXT)=CAST(selected.value AS TEXT)))`);}
 if(options.appIds.includes('__no_apps__')){values.push(workspaceId);clauses.push(`(COALESCE(json_extract(u.attributes_json,'$.appId'),json_extract(u.attributes_json,'$.app_id'),'')='' AND json_array_length(${profileApps})=0 AND NOT EXISTS(SELECT 1 FROM resources app_event WHERE ${eventWhere} AND COALESCE(json_extract(app_event.data_json,'$.properties.appId'),json_extract(app_event.data_json,'$.properties.app_id'),'')!=''))`);}
 return '('+clauses.join(' OR ')+')';
}
function audienceGroupClauses<T>(
  groups: Array<{ operator: string; exclude?: boolean; rules: T[] }>, groupOperator: unknown,
  expression: (rule: T) => string,
) {
  // Compile in SQL order so bound parameters stay with their rule.
  const includes = groups.filter(group => !group.exclude && group.rules.length)
    .map(group => `(${group.rules.map(expression).join(group.operator === "OR" ? " OR " : " AND ")})`);
  const excludes = groups.filter(group => group.exclude && group.rules.length)
    .map(group => `NOT (${group.rules.map(expression).join(group.operator === "OR" ? " OR " : " AND ")})`);
  return [...(includes.length ? [`(${includes.join(groupOperator === "OR" ? " OR " : " AND ")})`] : []), ...excludes];
}
function segmentGroupClauses(data:Record<string,unknown>,values:(string|number)[],workspaceId:string){
 const groups=segmentGroups(data.audienceGroups),options=segmentOptions(data.segmentOptions);
 const clauses=audienceGroupClauses(groups,options.groupOperator,rule=>configuredAudienceRuleSQL(rule,values,workspaceId));
 const apps=segmentAppClause(data.segmentOptions,values,workspaceId);if(apps)clauses.push(apps);return clauses;
}
function canonicalAudienceTags(value:unknown,workspaceId:string,strict=false){
 const registry=listWorkspaceTags(workspaceId),aliases=workspaceTagAliases(workspaceId),names:string[]=[];
 for(const item of Array.isArray(value)?value:[]){if(typeof item!=='string')continue;const name=item.trim(),tag=registry.find(tag=>tag.id===name||tag.name===name),canonical=tag?.name??(Object.hasOwn(aliases,name)?aliases[name]:undefined);if(!canonical){if(strict)throw new Error('Choose available exception tags from this workspace.');continue;}if(!names.includes(canonical))names.push(canonical);}
 return names;
}
function audienceSuppressionConfig(data:Record<string,unknown>,workspaceId:string){return{workspaceId,audienceGroups:data.audienceGroups??[],segmentOptions:{appIds:[],analyticsTracking:false,...objectValue(data.segmentOptions),groupOperator:data.groupOperator??objectValue(data.segmentOptions).groupOperator??'AND'}};}
function normalizeAudienceSuppressionData(data:Record<string,unknown>,status:string){
 const issues=audienceSuppressionIssues(status,data);if(issues.length)throw new Error(issues.join(' '));const workspaceId=String(data.workspaceId??'local'),normalized={...data,exceptionTags:canonicalAudienceTags(data.exceptionTags,workspaceId,status==='Active')};
 if(status==='Active'&&Array.isArray(data.audienceGroups))configuredAudienceSQL({channel:'push',config:audienceSuppressionConfig(normalized,workspaceId)});
 return normalized;
}
function audienceSuppressionMatcher(context:SuppressionContext){
 const workspaceId=context.workspaceId??'local',source=listResources('audience-suppression-lists').filter(row=>row.status==='Active'&&String(row.data.workspaceId??'local')===workspaceId);if(context.channel==='feature'||!source.length)return(_userId:string)=>[] as ResourceRecord[];
 const rows=source.map(row=>({...row,data:{...row.data,exceptionTags:canonicalAudienceTags(row.data.exceptionTags,workspaceId)}}));
 const applicable=matchingAudienceSuppressions(rows,{...context,tags:canonicalAudienceTags(context.tags,workspaceId)},()=>true);
 // Build independent membership sets; criteria evaluation never calls eligibility.
 const sets=applicable.map(row=>{const query=configuredAudienceSQL({channel:'push',config:audienceSuppressionConfig(row.data,workspaceId)});return{row,ids:new Set((db().prepare(`SELECT id FROM users u WHERE ${query.sql}`).all(...query.values) as {id:string}[]).map(user=>user.id))};});
 return(userId:string)=>sets.filter(item=>item.ids.has(userId)).map(item=>item.row);
}
export function audienceSuppressionMatches(userId:string,context:SuppressionContext){
 const workspaceId=context.workspaceId??'local',source=listResources('audience-suppression-lists').filter(row=>row.status==='Active'&&String(row.data.workspaceId??'local')===workspaceId);if(context.channel==='feature'||!source.length)return [] as ResourceRecord[];
 const rows=source.map(row=>({...row,data:{...row.data,exceptionTags:canonicalAudienceTags(row.data.exceptionTags,workspaceId)}}));
 return matchingAudienceSuppressions(rows,{...context,tags:canonicalAudienceTags(context.tags,workspaceId)},(_groups,data)=>{const query=configuredAudienceSQL({channel:'push',config:audienceSuppressionConfig(data,workspaceId)});return Boolean(db().prepare(`SELECT 1 FROM users u WHERE u.id=? AND ${query.sql}`).get(userId,...query.values));});
}
function legacySuppressionEntries(workspaceId='local'){return listResources('suppression-lists').filter(row=>row.status!=='Archived'&&String(row.data.workspaceId??'local')===workspaceId).map(row=>row.name.toLowerCase().replace(/^@/,''));}
function audienceRealEventSQL(alias='e'){
 return ['test','attributes.test','simulated','attributes.simulated','bot','attributes.bot','filtered','attributes.filtered'].map(path=>`lower(CAST(COALESCE(json_extract(${alias}.data_json,'$.${path}'),0) AS TEXT)) NOT IN ('1','true')`).join(' AND ');
}
function audienceInteractionSQL(interaction:TaggedInteraction,values:(string|number)[],params:AudienceFilter['params']={}):string{
 let sql:string;
 if(interaction.id.startsWith('viewed_')){sql="(e.event_type IN ('impression','impressed') OR (e.event_type='delivered' AND json_extract(e.data_json,'$.sdkMessageId') IS NOT NULL)) AND e.channel=?";values.push(interaction.channel);}else if(interaction.channel==="kakao"){
  sql="e.event_type=? AND e.channel IN ('kakao','kakaotalk')";values.push(interaction.event);
 }else{sql='e.event_type=? AND e.channel=?';values.push(interaction.event,interaction.channel);}
 const button="COALESCE(json_extract(e.data_json,'$.buttonId'),json_extract(e.data_json,'$.attributes.buttonId'),json_extract(e.data_json,'$.button_id'),json_extract(e.data_json,'$.attributes.button_id'),json_extract(e.data_json,'$.button'),json_extract(e.data_json,'$.attributes.button'),json_extract(e.data_json,'$.actionId'),json_extract(e.data_json,'$.attributes.actionId'))";
 if(interaction.button!==undefined){sql+=` AND CAST(${button} AS TEXT)=?`;values.push(String(interaction.button));}
 if(interaction.selector){
  const selector=interaction.selector==='button'?button:"COALESCE(json_extract(e.data_json,'$.pageId'),json_extract(e.data_json,'$.attributes.pageId'),json_extract(e.data_json,'$.page_id'),json_extract(e.data_json,'$.attributes.page_id'),json_extract(e.data_json,'$.storyPageId'),json_extract(e.data_json,'$.attributes.storyPageId'),json_extract(e.data_json,'$.story_page_id'),json_extract(e.data_json,'$.attributes.story_page_id'))",key=interaction.selector==='button'?'buttonId':'pageId';
  sql+=` AND COALESCE(CAST(${selector} AS TEXT),'')!=''`;
  if(params[key]!==undefined&&String(params[key]).trim()){const value=String(params[key]);if(value.length>200)throw new Error('Choose a valid Push interaction '+key+'.');sql+=` AND CAST(${selector} AS TEXT)=?`;values.push(value);}
 }
 if(interaction.machine!==undefined){const machine="(lower(CAST(COALESCE(json_extract(e.data_json,'$.machine'),0) AS TEXT)) IN ('1','true') OR lower(CAST(COALESCE(json_extract(e.data_json,'$.attributes.machine'),0) AS TEXT)) IN ('1','true') OR lower(CAST(COALESCE(json_extract(e.data_json,'$.machineOpen'),0) AS TEXT)) IN ('1','true') OR lower(CAST(COALESCE(json_extract(e.data_json,'$.attributes.machineOpen'),0) AS TEXT)) IN ('1','true') OR lower(CAST(COALESCE(json_extract(e.data_json,'$.machine_open'),0) AS TEXT)) IN ('1','true') OR lower(CAST(COALESCE(json_extract(e.data_json,'$.attributes.machine_open'),0) AS TEXT)) IN ('1','true'))";sql+=' AND '+(interaction.machine?machine:'NOT '+machine);}
 return sql;
}
function audienceEngagedSQL(rule:AudienceFilter,values:(string|number)[]){
 if(rule.tagInteraction===undefined)return "e.event_type IN ('opened','clicked')";
 const interaction=findCampaignInteraction(rule.tagInteraction);if(!interaction)throw new Error('Choose an Interaction for the Campaign or Canvas filter.');
 return audienceInteractionSQL(interaction,values,rule.params);
}
function audienceCampaignVariants(campaign:MessageDraft&{id?:string}){
 const declared=campaignVariants(campaign).map(({id,name})=>({id,name}));
 if(campaign.id){const rows=db().prepare("SELECT DISTINCT COALESCE(json_extract(data_json,'$.variantId'),json_extract(data_json,'$.attributes.variantId')) AS id FROM message_events e WHERE campaign_id=? AND "+audienceRealEventSQL()+" AND COALESCE(json_extract(data_json,'$.variantId'),json_extract(data_json,'$.attributes.variantId')) IS NOT NULL").all(campaign.id) as Array<{id:string}>;for(const row of rows)if(!declared.some(v=>v.id===row.id))declared.push({id:row.id,name:row.id});}
 return declared;
}
function audienceCampaignInteractionTargets(campaign:MessageDraft&{id?:string},stepId?:string){
 const buttons=new Map<string,{id:string;name:string}>(),pages=new Map<string,{id:string;name:string}>();
 const add=(items:unknown,target:Map<string,{id:string;name:string}>,page=false)=>{if(!Array.isArray(items))return;for(const value of items){const item=objectValue(value),id=String(item.id??item[page?'pageId':'buttonId']??'').trim();if(id)target.set(id,{id,name:String(item.label??item.name??item.title??id)});}};
 if(campaign.channel==='push')for(const [index] of campaignVariants(campaign).entries()){const values=objectValue(variantDraft(campaign,index).config?.channelValues);for(const key of ['actions','actionButtons','buttons'])add(values[key],buttons);for(const key of ['stories','pages'])add(values[key],pages,true);}
 if(campaign.id){const rows=db().prepare("SELECT e.data_json FROM message_events e WHERE e.campaign_id=? AND e.channel='push' AND e.event_type='clicked' AND "+audienceRealEventSQL()+(stepId?" AND COALESCE(json_extract(e.data_json,'$.nodeId'),json_extract(e.data_json,'$.attributes.nodeId'))=?":"")).all(campaign.id,...(stepId?[stepId]:[])) as Array<{data_json:string}>;
  for(const row of rows){const data=parseJson<Record<string,unknown>>(row.data_json,{}),attrs=objectValue(data.attributes),button=data.buttonId??attrs.buttonId??data.button_id??attrs.button_id??data.button??attrs.button??data.actionId??attrs.actionId,page=data.pageId??attrs.pageId??data.page_id??attrs.page_id??data.storyPageId??attrs.storyPageId??data.story_page_id??attrs.story_page_id;for(const [id,target] of [[button,buttons],[page,pages]] as const)if(id!==undefined&&id!==null&&String(id).trim()&&!target.has(String(id)))target.set(String(id),{id:String(id),name:String(id)});}
 }
 return {buttons:[...buttons.values()],pages:[...pages.values()]};
}
function audienceCanvasStepTargets(canvas:ResourceRecord,node:CanvasGraph['nodes'][number]){
 const linked=node.config?.linkedCampaignId?getCampaign(node.config.linkedCampaignId):null,source=linked&&String(linked.config.workspaceId??'local')===String(canvas.data.workspaceId??'local')?linked:null;
 return audienceCampaignInteractionTargets({id:canvas.id,channel:String(node.config?.channel??source?.channel??''),config:{...source?.config,...node.config,channelValues:{...objectValue(source?.config.channelValues),...objectValue(node.config?.channelValues)}}},node.id);
}
function audienceCanvasVariants(resource:ResourceRecord){
 const wizard=normalizeCanvasWizard(resource.data.wizard),rows=objectValue(wizard as unknown as Record<string,unknown>);
 const candidates=[rows.variants,objectValue(rows.entry).variants,resource.data.variants].find(Array.isArray) as Array<Record<string,unknown>>|undefined;
 return (candidates??[]).filter(row=>typeof row.id==='string').map(row=>({id:String(row.id),name:String(row.name??row.id)}));
}
/** CSV log rows predate explicit membership IDs; only successful imports can supply legacy IDs. */
function audienceCsvImportUsers(resource:ResourceRecord):string[]|null{
 const data=resource.data;
 if(resource.type!=='import-users')return null;
 const imported=Number(data.imported??0),skipped=Number(data.skipped??0);
 if(['Failed','Cancelled'].includes(resource.status)||![imported,skipped].every(count=>Number.isSafeInteger(count)&&count>=0)||imported+skipped<=0)return null;
 if(Array.isArray(data.userIds))return [...new Set(data.userIds.filter((id):id is string=>typeof id==='string'&&Boolean(getUser(id))))];
 if(!Array.isArray(data.header)||!Array.isArray(data.rows))return null;
 const header=data.header.map(value=>String(value).trim()),column=['id','user_id','external_id'].map(key=>header.indexOf(key)).find(index=>index>=0);
 if(column===undefined)return null;
 return [...new Set(data.rows.flatMap(row=>{const id=Array.isArray(row)?String(row[column]??'').trim():'';return id&&getUser(id)?[id]:[];}))];
}
function audienceSubscriptionGroupWorkspace(id:string){
 return String(listResources('subscription-group-metadata').find(resource=>resource.data.groupId===id)?.data.workspaceId??'local');
}
const inboundSMSKeywordCategories=[{id:'opt_in',name:'Opt-in'},{id:'opt_out',name:'Opt-out'},{id:'help',name:'Help'}];
function extendedAudienceExpression(rule:AudienceFilter,values:(string|number)[],workspaceId:string):string|undefined{
 const params=rule.params??{},field=rule.field;
 if(field==='inbound_sms_keyword_last'){
  const groupId=String(params.subscriptionGroupId??''),group=getSubscriptionGroup(groupId);if(!group||group.channel!=='SMS'||group.status!=='Active'||audienceSubscriptionGroupWorkspace(groupId)!==workspaceId)throw new Error('Choose an active SMS subscription group from this workspace.');
  const groupExpression=(alias:string)=>`CAST(COALESCE(json_extract(${alias}.data_json,'$.properties.subscriptionGroupId'),json_extract(${alias}.data_json,'$.properties.subscription_group_id'),json_extract(${alias}.data_json,'$.properties.groupId'),json_extract(${alias}.data_json,'$.subscriptionGroupId'),json_extract(${alias}.data_json,'$.subscription_group_id'),json_extract(${alias}.data_json,'$.groupId'),json_extract(${alias}.data_json,'$.attributes.subscriptionGroupId'),json_extract(${alias}.data_json,'$.attributes.subscription_group_id'),json_extract(${alias}.data_json,'$.attributes.groupId')) AS TEXT)=?`;
  const category=String(params.category??'').trim().toLowerCase().replace(/[- ]/g,'_');if(!inboundSMSKeywordCategories.some(choice=>choice.id===category))throw new Error('Choose an inbound SMS keyword category.');
  const categoryExpression=(alias:string)=>`replace(replace(lower(CAST(COALESCE(json_extract(${alias}.data_json,'$.properties.keywordCategory'),json_extract(${alias}.data_json,'$.properties.keyword_category'),json_extract(${alias}.data_json,'$.properties.category'),json_extract(${alias}.data_json,'$.keywordCategory'),json_extract(${alias}.data_json,'$.keyword_category'),json_extract(${alias}.data_json,'$.category'),json_extract(${alias}.data_json,'$.attributes.keywordCategory'),json_extract(${alias}.data_json,'$.attributes.keyword_category'),json_extract(${alias}.data_json,'$.attributes.category')) AS TEXT)),'-','_'),' ','_')=?`;
  values.push(workspaceId,groupId,category,workspaceId,workspaceId,groupId,category);
  const records=[`SELECT COALESCE(json_extract(inbound.data_json,'$.createdAt'),inbound.updated_at) AS at FROM resources inbound WHERE inbound.type='user-events' AND json_extract(inbound.data_json,'$.userId')=u.id AND inbound.name IN ('inbound_sms','Send Inbound SMS','Send an SMS inbound message') AND COALESCE(json_extract(inbound.data_json,'$.workspaceId'),'local')=? AND ${groupExpression('inbound')} AND ${categoryExpression('inbound')} AND ${audienceRealEventSQL('inbound')}`,
  `SELECT inbound.created_at AS at FROM message_events inbound WHERE inbound.user_id=u.id AND inbound.channel='sms' AND inbound.event_type IN ('replied','inbound_sms') AND (EXISTS(SELECT 1 FROM campaigns source WHERE source.id=inbound.campaign_id AND COALESCE(json_extract(source.config_json,'$.workspaceId'),'local')=?) OR EXISTS(SELECT 1 FROM resources source WHERE source.id=inbound.campaign_id AND source.type='canvas' AND COALESCE(json_extract(source.data_json,'$.workspaceId'),'local')=?)) AND ${groupExpression('inbound')} AND ${categoryExpression('inbound')} AND ${audienceRealEventSQL('inbound')}`];
  records.push('SELECT profile.value AS at FROM json_each(u.attributes_json,?) profile WHERE replace(replace(lower(profile.key),\'-\',\'_\'),\' \',\'_\')=?');values.push('$.'+JSON.stringify('inbound_sms_keyword_last_by_group')+'.'+JSON.stringify(groupId),category);
  return `(SELECT strftime('%Y-%m-%dT%H:%M:%fZ',max(julianday(at))) FROM (${records.join(' UNION ALL ')}))`;
 }
 if(field.startsWith('membership:')){
  const family=field.slice(11);if(!['segment','extension','csv'].includes(family))throw new Error('Choose a supported membership filter.');
  if(family==='extension'){
   const warehouse=warehouseMembershipSQL(db(),workspaceId,String(params.extensionId??''),values);
   if(warehouse)return warehouse;
  }
  const resource=audienceScopedResource(params[family==='segment'?'segmentId':family==='extension'?'extensionId':'importId'],family==='segment'?['segments']:family==='extension'?['segment-extensions']:['csv-imports','profile-imports','import-users'],workspaceId);
  if(family==='segment')return audienceSegmentExpression(resource,values,workspaceId);
  if(resource.type==='import-users'){const members=audienceCsvImportUsers(resource);if(members===null)throw new Error('Choose a completed CSV import with recorded user memberships.');values.push(JSON.stringify(members));return 'EXISTS(SELECT 1 FROM json_each(?) member WHERE CAST(member.value AS TEXT)=u.id)';}
  if(!Array.isArray(resource.data.userIds??resource.data.members))throw new Error('The selected membership source does not contain a user membership list.');
  values.push(JSON.stringify(resource.data.userIds??resource.data.members));
  return "EXISTS(SELECT 1 FROM json_each(?) member WHERE CAST(CASE WHEN member.type='object' THEN COALESCE(json_extract(member.value,'$.userId'),json_extract(member.value,'$.external_id')) ELSE member.value END AS TEXT)=u.id)";
 }
 if(field.startsWith('cohort:')){
  const provider=field.slice(7).toLowerCase().replace(/[- ]/g,'_'),allowed=['amplitude','appsflyer','census','heap','hightouch','kubit','mixpanel','segment','shopify','tinyclues','treasure_data','decisioning_studio_agent'];
  if(!allowed.includes(provider))throw new Error('Choose a supported cohort provider.');
  const resource=audienceScopedResource(params.cohortId,provider==='decisioning_studio_agent'?['cohorts','ai-decisioning']:['cohorts'],workspaceId);if(resource.type!=='ai-decisioning'&&String(resource.data.provider).toLowerCase().replace(/[- ]/g,'_')!==provider)throw new Error('Choose a cohort from the selected provider.');
  if(resource.type==='ai-decisioning'&&isLocalDecisioningAgent(db(),resource.id,workspaceId))return decisioningMembershipSQL(db(),resource.id,values,workspaceId);
  if(!Array.isArray(resource.data.userIds??resource.data.members))throw new Error('The selected membership source does not contain a user membership list.');
  values.push(JSON.stringify(resource.data.userIds??resource.data.members));return "EXISTS(SELECT 1 FROM json_each(?) member WHERE CAST(CASE WHEN member.type='object' THEN COALESCE(json_extract(member.value,'$.userId'),json_extract(member.value,'$.external_id')) ELSE member.value END AS TEXT)=u.id)";
 }
 if(field.startsWith('canvas_receipt_')||field==='canvas_alias'||field==='canvas_entered'){
  const canvas=audienceScopedResource(params.canvasId,['canvas'],workspaceId),steps=canvasGraph(canvas).nodes;
  if(params.stepId&&!steps.some(step=>step.id===params.stepId&&step.kind==='message'))throw new Error('Choose an available message step from this Canvas.');
  if(params.variantId&&!audienceCanvasVariants(canvas).some(variant=>variant.id===params.variantId))throw new Error('Choose an available variant from this Canvas.');
  if(field==='canvas_entered'){
   if(params.variantId){values.push(canvas.id,String(params.variantId));return "EXISTS(SELECT 1 FROM canvas_runs run,json_each(run.traces_json) trace WHERE run.canvas_id=? AND json_extract(trace.value,'$.userId')=u.id AND json_extract(trace.value,'$.variantId')=?)";}
   values.push(canvas.id);return 'EXISTS(SELECT 1 FROM canvas_entry_history history WHERE history.canvas_id=? AND history.user_id=u.id)';
  }
  const [kind,event]=field.split(':');if(field!=='canvas_alias'&&(!['delivered','engaged','conversion','control'].includes(event)||kind==='canvas_receipt_last'&&event!=='delivered'))throw new Error('Choose a supported Canvas receipt.');
  let where='e.user_id=u.id AND e.campaign_id=? AND '+audienceRealEventSQL();values.push(canvas.id);
  if(params.stepId){where+=" AND COALESCE(json_extract(e.data_json,'$.nodeId'),json_extract(e.data_json,'$.attributes.nodeId'))=?";values.push(String(params.stepId));}
  if(params.variantId){where+=" AND COALESCE(json_extract(e.data_json,'$.variantId'),json_extract(e.data_json,'$.attributes.variantId'))=?";values.push(String(params.variantId));}
  if(field==='canvas_alias'){if(!params.stepId||!String(params.alias??'').trim())throw new Error('Choose a Canvas step and link alias.');where+=" AND e.event_type='clicked' AND COALESCE(json_extract(e.data_json,'$.alias'),json_extract(e.data_json,'$.attributes.alias'))=?";values.push(String(params.alias));}
  else if(event==='engaged')where+=' AND '+audienceEngagedSQL(rule,values);
  else {where+=' AND e.event_type=?';values.push(event);}
  return `(SELECT ${kind==='canvas_receipt_last'?'max(e.created_at)':'count(*)'} FROM message_events e WHERE ${where})`;
 }
 if(field==='landing_form'||field.startsWith('survey_submitted:')){
  const source=field==='landing_form'?'landing':field.slice(17);if(!['landing','campaign','canvas'].includes(source))throw new Error('Choose a supported survey source.');
  const id=String(params.resourceId??'');
  if(params.surveyId)audienceScopedResource(params.surveyId,['surveys'],workspaceId);
  if(source==='landing'){
   const resource=audienceScopedResource(id,['landing-pages','surveys'],workspaceId);values.push(resource.id);
   let predicate=resource.type==='surveys'?"json_extract(e.data_json,'$.surveyId')=?":"json_extract(e.data_json,'$.pageId')=?";if(params.surveyId){predicate+=" AND json_extract(e.data_json,'$.surveyId')=?";values.push(String(params.surveyId));}
   if(field==='landing_form')return `EXISTS(SELECT 1 FROM resources e WHERE e.type='landing-page-submissions' AND json_extract(e.data_json,'$.userId')=u.id AND ${predicate})`;
   return `(SELECT count(*) FROM resources e WHERE e.type='landing-page-submissions' AND json_extract(e.data_json,'$.userId')=u.id AND json_extract(e.data_json,'$.surveyId') IS NOT NULL AND ${predicate})`;
  }
  if(source==='campaign'){const campaign=getCampaign(id);if(!campaign||String(campaign.config.workspaceId??'local')!==workspaceId)throw new Error('Choose an available survey Campaign from this workspace.');}
  else {const canvas=audienceScopedResource(id,['canvas'],workspaceId);if(params.stepId&&!canvasGraph(canvas).nodes.some(step=>step.id===params.stepId))throw new Error('Choose an available Canvas survey step.');}
  values.push(id);let step='';if(params.stepId){step=" AND json_extract(e.data_json,'$.nodeId')=?";values.push(String(params.stepId));}
  if(params.surveyId){step+=" AND json_extract(e.data_json,'$.surveyId')=?";values.push(String(params.surveyId));}
  return `(SELECT count(*) FROM resources e WHERE e.type IN ('nps-responses','survey-responses') AND json_extract(e.data_json,'$.userId')=u.id AND json_extract(e.data_json,'$.${source==='campaign'?'campaignId':'canvasId'}')=?${step} AND ${audienceRealEventSQL()})`;
 }
 if(field==='attr:live_activity_push_to_start'&&params.appId){const app=audienceScopedResource(params.appId,['app-settings'],workspaceId);values.push('$.'+JSON.stringify('live_activity_push_to_start_by_app')+'.'+JSON.stringify(app.id));return 'json_extract(u.attributes_json,?)';}
 if(field==='push_app_enabled'){
  const app=audienceScopedResource(params.appId,['app-settings'],workspaceId);values.push('$.'+JSON.stringify('push_enabled_by_app')+'.'+JSON.stringify(app.id));return 'json_extract(u.attributes_json,?)';
 }
 if(field==='location_recent'){
  const latitude=Number(params.latitude),longitude=Number(params.longitude),radius=Number(params.radius);if(params.latitude===undefined||params.longitude===undefined||params.radius===undefined||!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180||!Number.isFinite(radius)||radius<0||!['km','mi','miles','kilometers'].includes(String(params.unit)))throw new Error('Enter a valid latitude, longitude, radius and distance unit.');
  values.push(latitude,longitude,radius*(['mi','miles'].includes(String(params.unit))?1.609344:1));
  return "(audience_distance(COALESCE(json_extract(u.attributes_json,'$.location.latitude'),json_extract(u.attributes_json,'$.latitude')),COALESCE(json_extract(u.attributes_json,'$.location.longitude'),json_extract(u.attributes_json,'$.longitude')),?,?)<=?)";
 }
 if(field==='intelligent_channel')return "json_extract(u.attributes_json,'$.intelligent_channel')";
 if(field==='message_open_likelihood'){if(params.channel&&!['email','push','sms','whatsapp','iam','content','banner','line','webhook'].includes(String(params.channel)))throw new Error('Choose a supported likelihood channel.');if(params.channel){values.push('$.'+JSON.stringify('message_open_likelihood')+'.'+JSON.stringify(String(params.channel)));return 'json_extract(u.attributes_json,?)';}return "json_extract(u.attributes_json,'$.message_open_likelihood')";}
}

function configuredAudienceRuleSQL(rule:AudienceFilter,values:(string|number)[],workspaceId="local"){
 if(['event_likelihood_score','event_likelihood_category','churn_risk_score'].includes(rule.field))return predictionRuleSQL(predictiveDatabase(),rule,values,workspaceId)!;
 const parameterStart=values.length;
 const columns:Record<string,string>={id:"u.id",country:"u.country",lifecycle:"u.lifecycle",email:"u.email",first_name:"u.first_name",subscribed:"u.subscribed",reachable:"u.reachable",emailSubscriptionStatus:"u.email_subscription_status",created_at:"COALESCE(json_extract(u.attributes_json,'$.created_at'),(SELECT min(a.created_at) FROM audit_log a WHERE a.entity_type='user' AND a.entity_id=u.id AND a.action IN ('created','imported')))"};
 let expression=columns[rule.field];
 if(rule.field.startsWith('receipt_tag_count:')||rule.field.startsWith('receipt_tag_last:')){
  const [kind,event,...parts]=rule.field.split(':'),tagId=parts.join(':'),tag=getResource(tagId);
  if(!tag||tag.type!=='tag-management'||String(tag.data.workspaceId??'local')!==workspaceId)throw new Error('The selected tag is no longer available in this workspace. Choose another tag or remove the filter.');
  if(!['delivered','engaged'].includes(event)||(kind==='receipt_tag_last'&&event!=='delivered'))throw new Error('Choose a supported tagged message receipt.');
  const real=['test','attributes.test','simulated','attributes.simulated','bot','attributes.bot','filtered','attributes.filtered'].map(path=>`lower(CAST(COALESCE(json_extract(e.data_json,'$.${path}'),0) AS TEXT)) NOT IN ('1','true')`).join(' AND ');
  let interactionSQL="e.event_type='delivered'";
  if(event==='engaged'){
   const interaction=findTagInteraction(rule.tagInteraction);if(!interaction)throw new Error('Select a supported tagged message interaction.');
   interactionSQL=audienceInteractionSQL(interaction,values,rule.params);
  }
  expression=`(SELECT ${kind==='receipt_tag_last'?'max(e.created_at)':'count(*)'} FROM message_events e WHERE e.user_id=u.id AND ${interactionSQL} AND ${real} AND (EXISTS(SELECT 1 FROM campaigns c JOIN json_each(c.config_json,'$.tags') t WHERE c.id=e.campaign_id AND COALESCE(json_extract(c.config_json,'$.workspaceId'),'local')=? AND t.value=?) OR EXISTS(SELECT 1 FROM resources r JOIN json_each(r.data_json,'$.tags') t WHERE r.id=e.campaign_id AND r.type='canvas' AND COALESCE(json_extract(r.data_json,'$.workspaceId'),'local')=? AND t.value=?)))`;
  values.push(workspaceId,tag.name,workspaceId,tag.name);
 }

 if(rule.field==="random_bucket")expression="campaign_random_bucket(u.id)";
 if(rule.field==="created_from")expression="COALESCE(json_extract(u.attributes_json,'$.created_from'),CASE (SELECT action FROM audit_log a WHERE a.entity_type='user' AND a.entity_id=u.id AND a.action IN ('created','imported') ORDER BY a.created_at LIMIT 1) WHEN 'imported' THEN 'CSV Import' WHEN 'created' THEN 'REST API' END)";
 if(rule.field==="pending_deletion")expression="COALESCE(json_extract(u.attributes_json,'$.pending_deletion'),0)";
 if(rule.field==="first_session_at"||rule.field==="last_session_at")expression=`(SELECT ${rule.field==="first_session_at"?"min":"max"}(COALESCE(json_extract(e.data_json,'$.createdAt'),e.updated_at)) FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND e.name IN ('session_start','Start Session'))`;
 if(rule.field==="median_session_duration_seconds")expression="(SELECT campaign_median(json_group_array(COALESCE(json_extract(e.data_json,'$.properties.session_duration_seconds'),json_extract(e.data_json,'$.properties.duration_seconds'),json_extract(e.data_json,'$.properties.duration_ms')/1000.0))) FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND e.name IN ('session_start','Start Session'))";

 if(rule.field==="age")expression="CAST(strftime('%Y','now')-strftime('%Y',json_extract(u.attributes_json,'$.dob'))-(strftime('%m-%d','now')<strftime('%m-%d',json_extract(u.attributes_json,'$.dob'))) AS INTEGER)";
 if(rule.field==="phone_unformatted")expression="replace(replace(replace(replace(replace(replace(COALESCE(json_extract(u.attributes_json,'$.phone'),json_extract(u.attributes_json,'$.phone_number')),'+',''),' ',''),'-',''),'(',''),')',''),'.','')";
 if(rule.field==="email_available")expression="CASE WHEN instr(u.email,'@')>1 AND instr(substr(u.email,instr(u.email,'@')+1),'.')>1 THEN 1 ELSE 0 END";
 if(rule.field==="location_available")expression="CASE WHEN json_type(u.attributes_json,'$.location')='object' OR (json_extract(u.attributes_json,'$.latitude') IS NOT NULL AND json_extract(u.attributes_json,'$.longitude') IS NOT NULL) THEN 1 ELSE 0 END";
 if(["ecommerce_order_count","ecommerce_revenue","ecommerce_refund_total"].includes(rule.field))expression=`(SELECT ${rule.field==="ecommerce_order_count"?"count(*)":"COALESCE(sum(COALESCE(json_extract(e.data_json,'$.properties.total_price'),json_extract(e.data_json,'$.properties.total'),json_extract(e.data_json,'$.properties.revenue'),json_extract(e.data_json,'$.price')*COALESCE(json_extract(e.data_json,'$.quantity'),1),0)),0)"} FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND e.name='${rule.field==="ecommerce_refund_total"?"ecommerce.order_refunded":"ecommerce.order_placed"}')`;
 if(rule.field.startsWith("subscription_group:")){const id=rule.field.slice(19);if(!getSubscriptionGroup(id)||audienceSubscriptionGroupWorkspace(id)!==workspaceId)throw new Error("Choose an available subscription group from this workspace.");expression="(SELECT m.state FROM subscription_group_memberships m WHERE m.user_id=u.id AND m.group_id=?)";values.push(id);}
 if(["last_received_message_at","last_engaged_message_at","last_control_at"].includes(rule.field))expression=`(SELECT max(e.created_at) FROM message_events e WHERE e.user_id=u.id AND e.event_type IN (${rule.field==="last_received_message_at"?"'delivered'":rule.field==="last_control_at"?"'control','global_control'":"'clicked','opened'"}) AND COALESCE(json_extract(e.data_json,'$.test'),json_extract(e.data_json,'$.attributes.test'),0)!=1 AND COALESCE(json_extract(e.data_json,'$.simulated'),json_extract(e.data_json,'$.attributes.simulated'),0)!=1)`;
 if(rule.field.startsWith("receipt_channel_last:")){const channel=rule.field.slice(21);if(!["email","push","iam","sms","webhook","whatsapp"].includes(channel))throw new Error("Choose a supported receipt channel.");expression="(SELECT max(e.created_at) FROM message_events e WHERE e.user_id=u.id AND e.channel=? AND e.event_type='delivered' AND COALESCE(json_extract(e.data_json,'$.test'),json_extract(e.data_json,'$.attributes.test'),0)!=1 AND COALESCE(json_extract(e.data_json,'$.simulated'),json_extract(e.data_json,'$.attributes.simulated'),0)!=1)";values.push(channel);}
 if(["receipt_count:","receipt_last:"].some(prefix=>rule.field.startsWith(prefix))){
  const [kind,event,...idParts]=rule.field.split(":"),id=idParts.join(":"),campaign=id?getCampaign(id):null,allCampaigns=!id&&kind==='receipt_count'&&event==='engaged'&&rule.tagInteraction!==undefined;
  if(!["delivered","conversion","control","engaged"].includes(event)||!allCampaigns&&(!campaign||String(campaign.config.workspaceId??"local")!==workspaceId))throw new Error("Choose an available Campaign and receipt from this workspace.");
  if(id)values.push(id);let receipt:string;if(event==='engaged')receipt=audienceEngagedSQL(rule,values);else{receipt='e.event_type=?';values.push(event);}
  if(allCampaigns){receipt+=" AND EXISTS(SELECT 1 FROM campaigns source WHERE source.id=e.campaign_id AND COALESCE(json_extract(source.config_json,'$.workspaceId'),'local')=?)";values.push(workspaceId);}
  expression=`(SELECT ${kind==="receipt_last"?"max(e.created_at)":"count(*)"} FROM message_events e WHERE e.user_id=u.id ${id?'AND e.campaign_id=?':''} AND ${receipt} AND ${audienceRealEventSQL()})`;
 }

 if(rule.field.startsWith("receipt_variant:")||rule.field.startsWith("feature_variant:")){const [,id,...variantParts]=rule.field.split(":"),variant=variantParts.join(":");const campaign=getCampaign(id);if(!campaign||String(campaign.config.workspaceId??"local")!==workspaceId||!audienceCampaignVariants(campaign).some(v=>v.id===variant)||rule.field.startsWith("feature_variant:")&&campaign.channel!=="feature")throw new Error("Choose an available Campaign variant from this workspace.");expression="(SELECT count(*) FROM message_events e WHERE e.user_id=u.id AND e.campaign_id=? AND e.event_type='delivered' AND COALESCE(json_extract(e.data_json,'$.variantId'),json_extract(e.data_json,'$.attributes.variantId'))=? AND COALESCE(json_extract(e.data_json,'$.test'),json_extract(e.data_json,'$.attributes.test'),0)!=1 AND COALESCE(json_extract(e.data_json,'$.simulated'),json_extract(e.data_json,'$.attributes.simulated'),0)!=1)";values.push(id,variant);}
 if(rule.field==="never_received_message")expression="CASE WHEN EXISTS (SELECT 1 FROM message_events e WHERE e.user_id=u.id AND e.event_type='delivered' AND COALESCE(json_extract(e.data_json,'$.test'),json_extract(e.data_json,'$.attributes.test'),0)!=1 AND COALESCE(json_extract(e.data_json,'$.simulated'),json_extract(e.data_json,'$.attributes.simulated'),0)!=1) THEN 0 ELSE 1 END";
 if(rule.field.startsWith("receipt_alias:")||rule.field.startsWith("receipt_alias_any:")){if(!rule.field.slice(rule.field.indexOf(":")+1).trim())throw new Error("Choose an available link alias.");expression="(SELECT count(*) FROM message_events e WHERE e.user_id=u.id AND e.event_type='clicked' AND COALESCE(json_extract(e.data_json,'$.alias'),json_extract(e.data_json,'$.attributes.alias'))=? AND COALESCE(json_extract(e.data_json,'$.test'),json_extract(e.data_json,'$.attributes.test'),0)!=1 AND COALESCE(json_extract(e.data_json,'$.simulated'),json_extract(e.data_json,'$.attributes.simulated'),0)!=1)";values.push(rule.field.slice(rule.field.indexOf(":")+1));if(rule.params?.campaignId){const campaign=getCampaign(String(rule.params.campaignId));if(!campaign||String(campaign.config.workspaceId??"local")!==workspaceId)throw new Error("Choose an available alias Campaign from this workspace.");expression=expression.slice(0,-1)+" AND e.campaign_id=?)";values.push(campaign.id);}}
 if(rule.field.startsWith("feature_enabled:")){
  const flagId=rule.field.slice(16),flag=listResources("feature-flags").find(flag=>flag.data.flagId===flagId&&flag.status!=="Archived"&&String(flag.data.workspaceId??"local")===workspaceId);
  if(!flag)throw new Error("Choose an available feature flag.");
  expression=`COALESCE((SELECT COALESCE(json_extract(e.data_json,'$.enabled'),0) FROM resources e
   LEFT JOIN resources canvas ON canvas.type='canvas' AND canvas.id=COALESCE(json_extract(e.data_json,'$.canvasId'),json_extract(e.data_json,'$.campaignId'))
   LEFT JOIN campaigns c ON c.id=json_extract(e.data_json,'$.campaignId')
   WHERE e.type='feature-assignments' AND e.status!='Archived' AND json_extract(e.data_json,'$.userId')=u.id AND json_extract(e.data_json,'$.flagId')=?
   AND ((canvas.id IS NOT NULL AND canvas.status='Active' AND COALESCE(json_extract(canvas.data_json,'$.workspaceId'),'local')=? AND COALESCE(json_extract(e.data_json,'$.workspaceId'),json_extract(canvas.data_json,'$.workspaceId'),'local')=?)
    OR (canvas.id IS NULL AND c.status='Active' AND c.archived_at IS NULL AND COALESCE(json_extract(c.config_json,'$.workspaceId'),'local')=? AND COALESCE(json_extract(e.data_json,'$.workspaceId'),json_extract(c.config_json,'$.workspaceId'),'local')=?))
   ORDER BY e.updated_at DESC LIMIT 1),campaign_flag_enabled(?,u.id,u.country,u.lifecycle,u.attributes_json))`;
  values.push(flagId,workspaceId,workspaceId,workspaceId,workspaceId,JSON.stringify(flag.data));
 }
 if(rule.field.startsWith("session_app_count:")||rule.field.startsWith("session_app_first:")||rule.field.startsWith("session_app_last:")){const [kind,...parts]=rule.field.split(":"),id=parts.join(":");if(!getResource(id)||getResource(id)?.type!=="app-settings"||String(getResource(id)?.data.workspaceId??"local")!==workspaceId)throw new Error("Choose an available app.");expression=`(SELECT ${kind==="session_app_count"?"count(*)":kind==="session_app_first"?"min(COALESCE(json_extract(e.data_json,'$.createdAt'),e.updated_at))":"max(COALESCE(json_extract(e.data_json,'$.createdAt'),e.updated_at))"} FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND e.name IN ('session_start','Start Session') AND COALESCE(json_extract(e.data_json,'$.properties.appId'),json_extract(e.data_json,'$.properties.app_id'))=?)`;values.push(id);}
 if(rule.field.startsWith("session_recent:")){const days=Number(rule.field.slice(15));if(!Number.isInteger(days)||days<1||days>30)throw new Error("Choose between 1 and 30 days for session history.");expression="(SELECT count(*) FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND e.name IN ('session_start','Start Session') AND julianday(COALESCE(json_extract(e.data_json,'$.createdAt'),e.updated_at)) BETWEEN julianday('now',?) AND julianday('now'))";values.push(`-${days} days`);}

 if(rule.field==="session_count")expression="(SELECT count(*) FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND e.name IN ('session_start','Start Session'))";
 else if(rule.field.startsWith("event_count:")&&rule.field.slice(12)){expression="(SELECT count(*) FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND e.name=?)";values.push(rule.field.slice(12));}
 else if(["purchase_count","purchase_total"].includes(rule.field))expression=`(SELECT ${rule.field==="purchase_count"?"count(*)":"COALESCE(sum(COALESCE(json_extract(e.data_json,'$.price'),0)*COALESCE(json_extract(e.data_json,'$.quantity'),1)),0)"} FROM resources e WHERE e.type='user-events' AND json_extract(e.data_json,'$.userId')=u.id AND (json_extract(e.data_json,'$.productId') IS NOT NULL OR e.name='purchase'))`;
 else if(rule.field.startsWith("campaign_interaction:")){const kind=rule.field.slice(21);if(!["opened","clicked","delivered","conversion","control"].includes(kind))throw new Error("Choose a supported Campaign interaction.");expression="(SELECT count(*) FROM message_events e WHERE e.user_id=u.id AND e.event_type=? AND COALESCE(json_extract(e.data_json,'$.test'),json_extract(e.data_json,'$.attributes.test'),0)!=1 AND COALESCE(json_extract(e.data_json,'$.simulated'),json_extract(e.data_json,'$.attributes.simulated'),0)!=1)";values.push(kind);}
 else if(rule.field.startsWith("segment:")){const reference=rule.field.slice(8),resource=listResources('segments').find(r=>(r.id===reference||r.name===reference)&&r.status!=='Archived'&&String(r.data.workspaceId??'local')===workspaceId);if(!resource)throw new Error(`Unknown audience segment: ${reference}.`);expression=audienceSegmentExpression(resource,values,workspaceId);}

 expression=extendedAudienceExpression(rule,values,workspaceId)??expression;
 if(rule.field==='created_from'){
  expression=`CASE lower(${expression}) WHEN 'api' THEN 'REST API' WHEN 'rest api' THEN 'REST API' WHEN 'import' THEN 'CSV Import' WHEN 'csv import' THEN 'CSV Import' ELSE ${expression} END`;
  const canonical=(value:string)=>({api:'REST API',import:'CSV Import'} as Record<string,string>)[value.toLowerCase()]??value;
  rule={...rule,value:['is_any_of','is_none_of'].includes(rule.operator)?(()=>{try{return JSON.stringify(JSON.parse(rule.value).map((value:unknown)=>canonical(String(value))));}catch{return rule.value;}})():canonical(rule.value)};
 }

 if(!expression){if(!rule.field.startsWith("attr:")||!rule.field.slice(5))throw new Error("Choose a supported audience filter field.");expression="json_extract(u.attributes_json, ?)";values.push(`$.${JSON.stringify(rule.field.slice(5))}`);}
 // Session and message history share the same workspace and preview exclusions as scoped retargeting.
 if(!rule.field.startsWith("segment:")&&rule.field!=="membership:segment"&&expression.includes("e.type='user-events'")){expression=expression.replace("e.type='user-events'", "e.type='user-events' AND COALESCE(json_extract(e.data_json,'$.workspaceId'),'local')=?");values.splice(parameterStart,0,workspaceId);}
 if(!rule.field.startsWith('segment:')&&rule.field!=='membership:segment'&&expression.includes('FROM message_events e WHERE e.user_id=u.id')){
  expression=expression.replace('FROM message_events e WHERE e.user_id=u.id',`FROM message_events e WHERE e.user_id=u.id AND ${audienceRealEventSQL()} AND (EXISTS(SELECT 1 FROM campaigns scope WHERE scope.id=e.campaign_id AND COALESCE(json_extract(scope.config_json,'$.workspaceId'),'local')=?) OR EXISTS(SELECT 1 FROM resources scope WHERE scope.id=e.campaign_id AND scope.type='canvas' AND COALESCE(json_extract(scope.data_json,'$.workspaceId'),'local')=?))`);
  values.splice(parameterStart,0,workspaceId,workspaceId);
 }
 const declaredKind=campaignAudienceFieldKind(rule.field),inferredKind=rule.field.startsWith('attr:')?audienceAttributeKind(rule.field.slice(5),workspaceId):declaredKind,kind=inferredKind==='text'&&rule.field.startsWith('attr:')&&['less_than_ago','more_than_ago'].includes(rule.operator)&&!listUserAttributeNames(workspaceId).includes(rule.field.slice(5))?'date':inferredKind;
 const issues=audienceComparisonIssues(rule,kind);if(issues.length)throw new Error(issues.join(' '));
 values.push(JSON.stringify(rule),kind);
 return `audience_compare(${expression},?,?)=1`;
}
export function configuredAudienceRuleMatches(userId:string,rule:AudienceFilter,workspaceId="local"){
 const values:(string|number)[]=[],clause=configuredAudienceRuleSQL(rule,values,workspaceId);
 return Boolean(db().prepare(`SELECT 1 FROM users u WHERE u.id=? AND (${clause})`).get(userId,...values));
}
function audienceAttributeKind(name:string,workspaceId='local'):AudienceValueKind{
 if(name==='user_labels')return 'array';
 const declared=campaignAudienceFieldKind('attr:'+name);if(declared!=='text')return declared;
 const rows=db().prepare(`SELECT json_type(attributes_json,?) AS kind,json_extract(attributes_json,?) AS value FROM users u WHERE json_type(attributes_json,?) IS NOT NULL AND ${audienceProfileWorkspaceSQL('u')}=? LIMIT 100`).all(...Array(3).fill('$.'+JSON.stringify(name)),workspaceId) as Array<{kind:string;value:unknown}>;
 const kinds=new Set(rows.map(row=>row.kind));
 if(kinds.size===1){if(kinds.has('integer')||kinds.has('real'))return 'number';if(kinds.has('true')||kinds.has('false'))return 'boolean';if(kinds.has('array'))return 'array';if(kinds.has('text')&&rows.length&&rows.every(row=>/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(String(row.value))&&Number.isFinite(Date.parse(String(row.value)))))return 'date';}
 if([...kinds].every(kind=>['integer','real'].includes(kind))&&kinds.size)return 'number';if([...kinds].every(kind=>['true','false'].includes(kind))&&kinds.size)return 'boolean';
 return 'text';
}

function configuredAudienceSQL(campaign: MessageDraft) {
  const config=campaign.config??{},workspaceId=String(config.workspaceId??"local"),issues=campaignAudienceIssues(campaign);if(issues.length)throw new Error(issues.join(" "));
  if(config.segmentOptions!==undefined&&config.audienceGroups!==undefined)segmentGroups(config.audienceGroups);
  const clauses:string[]=[audienceProfileWorkspaceSQL('u')+'=?'],values:(string|number)[]=[workspaceId];
  const names=Array.isArray(config.audienceSegments)?config.audienceSegments as string[]:[campaign.audience??"All Users"];
  const segments=names.filter(name=>name!=="All Users").map(name=>{
    const saved=listResources("segments").find(row=>row.name===name&&row.status!=="Archived"&&String(row.data.workspaceId??"local")===workspaceId);
    if(saved)return `(${audienceSegmentExpression(saved,values,workspaceId)}=1)`;
    if(!sampleSegmentByName(name))throw new Error(`Unknown audience segment: ${name}.`);
    const base=audienceCondition(name);values.push(...base.values);return `(${base.sql})`;
  });
  if(segments.length)clauses.push(`(${segments.join(config.audienceSegmentOperator==="OR"?" OR ":" AND ")})`);
  if(config.segmentOptions!==undefined&&config.audienceGroups!==undefined){
    const segmentOptions=objectValue(config.segmentOptions);
    clauses.push(...segmentGroupClauses({...config,segmentOptions:{...segmentOptions,groupOperator:config.audienceGroupOperator??segmentOptions.groupOperator}},values,workspaceId));
  }
  else clauses.push(...audienceGroupClauses((config.audienceGroups??[]) as AudienceGroup[],config.audienceGroupOperator,
    rule=>configuredAudienceRuleSQL(rule,values,workspaceId)));
  if(!Array.isArray(config.audienceGroups)){if(config.audienceCountry){clauses.push("u.country = ?");values.push(String(config.audienceCountry));}if(config.audienceExcludeCountry){clauses.push("u.country != ?");values.push(String(config.audienceExcludeCountry));}}
  if(config.segmentOptions===undefined||config.audienceGroups===undefined){const apps=segmentAppClause(config.segmentOptions,values,workspaceId);if(apps)clauses.push(apps);}
  return {sql:clauses.length?clauses.join(" AND "):"1 = 1",values};
}
export function estimateConfiguredAudience(campaign: MessageDraft,lookup?:string){
  const query=configuredAudienceSQL(campaign),channel=campaign.channel as Channel;
  const whatsAppGroups=channel==="whatsapp"?whatsAppCampaignGroups(campaign):null;
  const groupId=whatsAppGroups?"":String(campaign.config?.subscriptionGroupId??"");
  subscriptionGroupForChannel(groupId,channel,String(campaign.config?.workspaceId??'local'));
  const membership=groupId?"LEFT JOIN subscription_group_memberships m ON m.user_id=u.id AND m.group_id=?":"",parameters=groupId?[groupId,...query.values]:query.values;
  const rows=db().prepare(`SELECT u.*,${groupId?"m.state":"NULL"} AS subscription_state FROM users u ${membership} WHERE ${query.sql}`).all(...parameters) as Record<string,unknown>[];
  const workspaceId=String(campaign.config?.workspaceId??'local'),settings=globalControlSettings(workspaceId),suppressions=legacySuppressionEntries(workspaceId),suppressionMatches=audienceSuppressionMatcher({workspaceId,channel,tags:campaign.config?.tags});
  const reasons=(row:Record<string,unknown>)=>{
    const result:string[]=[];if(!row.reachable)result.push("No reachable channel");
    if(channel==='email'&&!String(row.email??'').trim())result.push('No email address');
    if(channel==="kakao"&&!kakaoRecipient(parseJson(row.attributes_json as string,{})))result.push("No KakaoTalk recipient phone number");
    if(channel==="email"&&!campaignEmailSubscriptionStates(campaign.config?.subscribeEligibility).includes(String(row.email_subscription_status)))result.push("Email subscription status");
    if(whatsAppGroups){
      const variantIndex=allocationIssues(campaign).length?0:campaignVariantForUser(campaign,String(row.id));
      const assigned=whatsAppGroups[variantIndex];
      if(!assigned||getAudienceUserSubscriptionState(assigned,String(row.id))!=="subscribed")result.push("Not subscribed to the assigned WhatsApp variant’s subscription group");
    }else if(groupId&&row.subscription_state!=="subscribed"||["sms","line","kakao"].includes(channel)&&!groupId)result.push("Not subscribed to the selected subscription group");
    if(heldByGlobalControl(String(row.id),settings,campaign.config?.tags,channel))result.push("Global Control Group");
    const email=String(row.email).toLowerCase();if(suppressions.some(s=>email===s||email.endsWith(`@${s}`)))result.push("Suppression list");for(const list of suppressionMatches(String(row.id)))result.push('Suppression list: '+list.name);return result;
  };
  const lookupRow=lookup?db().prepare(`SELECT * FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=? AND (id=? OR lower(email)=lower(?) OR json_extract(attributes_json,'$.external_id')=? OR json_extract(attributes_json,'$.external_user_id')=? OR json_extract(attributes_json,'$.braze_id')=?) LIMIT 1`).get(String(campaign.config?.workspaceId??'local'),lookup,lookup,lookup,lookup,lookup) as Record<string,unknown>|undefined:undefined;
  const user=lookupRow?mapUser(lookupRow):null,match=user?rows.find(r=>r.id===user.id):null;
  const lookupReasons=user?match?reasons(match):["Does not match the current segments and filters"]:["User not found"];
  const matchedIds=new Set(rows.map(row=>String(row.id))),purchases=listResources("user-events").filter(event=>matchedIds.has(String(event.data.userId))&&Boolean(event.data.productId)&&String(event.data.workspaceId??"local")===String(campaign.config?.workspaceId??"local")),currencies=[...new Set(purchases.map(event=>typeof event.data.currency==='string'&&/^[A-Z]{3}$/i.test(event.data.currency.trim())?event.data.currency.trim().toUpperCase():''))];
  const ltv=purchases.length&&currencies.length===1&&currencies[0]?purchases.reduce((sum,event)=>sum+Number(event.data.price??0)*Number(event.data.quantity??1),0):null;
  return {ltv,ltvCurrency:currencies.length===1&&currencies[0]?currencies[0]:null,calculatedAt:now(),matching:rows.length,reachable:rows.filter(r=>!reasons(r).length).length,total:(db().prepare(`SELECT count(*) AS n FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=?`).get(String(campaign.config?.workspaceId??'local')) as {n:number}).n,globalControlExcluded:rows.filter(r=>heldByGlobalControl(String(r.id),settings,campaign.config?.tags,channel)).length,...(lookup?{lookup:{exists:Boolean(user),matchesFilters:Boolean(match),eligible:Boolean(match&&!lookupReasons.length),reasons:lookupReasons}}:{})};
}
export function configuredAudienceUsers(campaign:MessageDraft){
 const query=configuredAudienceSQL(campaign);
 return (db().prepare(`SELECT u.* FROM users u WHERE ${query.sql} ORDER BY u.id`).all(...query.values) as Record<string,unknown>[]).map(mapUser);
}
export function audienceDuplicateUserRows(workspaceId='local'){
 const rows=db().prepare(`SELECT u.*,
 COALESCE(json_extract(u.attributes_json,'$.created_at'),(SELECT min(a.created_at) FROM audit_log a WHERE a.entity_type='user' AND a.entity_id=u.id AND a.action IN ('created','imported'))) AS profile_created_at,
 COALESCE(json_extract(u.attributes_json,'$.updated_at'),(SELECT max(a.created_at) FROM audit_log a WHERE a.entity_type='user' AND a.entity_id=u.id AND a.action IN ('created','imported','profile_updated','email_updated','subscription_changed'))) AS profile_updated_at,
 COALESCE(json_extract(u.attributes_json,'$.last_session_at'),(SELECT max(COALESCE(json_extract(e.data_json,'$.createdAt'),e.updated_at)) FROM resources e WHERE e.type='user-events' AND e.name IN ('session_start','Start Session') AND json_extract(e.data_json,'$.userId')=u.id AND COALESCE(json_extract(e.data_json,'$.workspaceId'),'local')=?)) AS profile_last_session
 FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=? ORDER BY u.id`).all(workspaceId,workspaceId) as Record<string,unknown>[];
 const date=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:null;
 return rows.map(row=>({...mapUser(row),createdAt:date(row.profile_created_at),updatedAt:date(row.profile_updated_at),lastSessionAt:date(row.profile_last_session)}));
}
export function audienceDuplicatePreview(workspaceId='local'){
 const settings=listResources('audience-merge-settings').find(row=>String(row.data.workspaceId??'local')===workspaceId),rules=audienceMergeRules(settings?.data.rules),groups=duplicateProfileGroups(audienceDuplicateUserRows(workspaceId),rules),settingsUpdatedAt=settings?.updatedAt??null;
 const fingerprint=createHash('sha256').update(JSON.stringify({workspaceId,rules,settingsUpdatedAt,groups})).digest('hex');
 return{rules,groups,settingsUpdatedAt,fingerprint,profileCount:groups.reduce((sum,group)=>sum+group.profiles.length,0),duplicateCount:groups.reduce((sum,group)=>sum+group.profiles.length-1,0),mergeableCount:groups.reduce((sum,group)=>sum+(group.mergeable?group.profiles.length-1:0),0),calculatedAt:now()};
}
export function generateAudienceDuplicatePreview(workspaceId='local'){
 return workspaceTransaction(()=>{const preview=audienceDuplicatePreview(workspaceId),history=createResource({type:'audience-merge-history',name:'Duplicate profiles preview',status:'Previewed',description:'Generated duplicate profiles using the saved merge rules.',data:{workspaceId,requester:'Local user',type:'Manual',runDate:preview.calculatedAt,profilesPreviewed:preview.profileCount,profilesMerged:0,fingerprint:preview.fingerprint,rules:preview.rules}});return{previewId:history.id,...preview};});
}
function mergeResourceWorkspace(resource:ResourceRecord){
 if(resource.data.workspaceId!==undefined)return String(resource.data.workspaceId);
 const campaignId=typeof resource.data.campaignId==='string'?resource.data.campaignId:undefined,canvasId=typeof resource.data.canvasId==='string'?resource.data.canvasId:undefined;
 return String((campaignId?getCampaign(campaignId)?.config.workspaceId??getResource(campaignId)?.data.workspaceId:undefined)??(canvasId?getResource(canvasId)?.data.workspaceId:undefined)??'local');
}
function assertMergeProfileRelations(ids:string[],workspaceId:string){
 const conn=db();for(const id of ids){
  const groups=conn.prepare('SELECT group_id FROM subscription_group_memberships WHERE user_id=?').all(id) as {group_id:string}[];
  if(groups.some(row=>audienceSubscriptionGroupWorkspace(row.group_id)!==workspaceId))throw new Error('A duplicate profile has subscription memberships in another workspace. Resolve these memberships before merging.');
  const events=conn.prepare('SELECT DISTINCT campaign_id FROM message_events WHERE user_id=? UNION SELECT DISTINCT campaign_id FROM webhook_attempts WHERE user_id=?').all(id,id) as {campaign_id:string}[];
  for(const row of events){const campaign=getCampaign(row.campaign_id),canvas=getResource(row.campaign_id);if(campaign&&String(campaign.config.workspaceId??'local')!==workspaceId||canvas&&String(canvas.data.workspaceId??'local')!==workspaceId)throw new Error('A duplicate profile has messaging history in another workspace. Resolve these records before merging.');}
  const canvasIds=conn.prepare('SELECT canvas_id AS id FROM canvas_entry_history WHERE user_id=? UNION SELECT r.canvas_id AS id FROM canvas_pending_steps p JOIN canvas_runs r ON r.id=p.run_id WHERE p.user_id=?').all(id,id) as {id:string}[];
  if(canvasIds.some(row=>String(getResource(row.id)?.data.workspaceId??'local')!==workspaceId))throw new Error('A duplicate profile has Canvas activity in another workspace.');
  const centers=conn.prepare('SELECT DISTINCT center_id FROM preference_center_events WHERE user_id=?').all(id) as {center_id:string}[];
  if(centers.some(row=>{const center=getPreferenceCenter(row.center_id);return center&&preferenceCenterWorkspace(center.config)!==workspaceId;}))throw new Error('A duplicate profile has preference center activity in another workspace.');
  const catalogs=conn.prepare('SELECT DISTINCT catalog_id FROM catalog_subscriptions WHERE user_id=?').all(id) as {catalog_id:string}[];if(catalogs.some(row=>{const catalog=getResource(row.catalog_id);return catalog&&String(catalog.data.workspaceId??'local')!==workspaceId;}))throw new Error('A duplicate profile has catalog subscriptions in another workspace.');
  const resources=conn.prepare("SELECT id FROM resources WHERE json_extract(data_json,'$.userId')=? AND type NOT IN ('audience-merge-history','exports-log')").all(id) as {id:string}[];if(resources.some(row=>{const resource=getResource(row.id);return resource&&mergeResourceWorkspace(resource)!==workspaceId;}))throw new Error('A duplicate profile has associated records in another workspace.');
 }
}
function mergeProfileAttributes(profiles:UserRecord[],winnerId:string){
 const winner=profiles.find(profile=>profile.id===winnerId)!,attributes={...winner.attributes};
 for(const profile of profiles)for(const [key,value] of Object.entries(profile.attributes))if(!['workspaceId','workspace_id','external_id','braze_id'].includes(key)&&(attributes[key]===undefined||attributes[key]===null||attributes[key]===''))attributes[key]=value;
 const aliases:Array<{alias_name:string;alias_label:string}>=[];
 const addAlias=(name:unknown,label:unknown='')=>{if(typeof name!=='string'||!name)return;const alias_label=String(label);if(!aliases.some(alias=>alias.alias_name===name&&alias.alias_label===alias_label))aliases.push({alias_name:name,alias_label});};
 for(const profile of profiles){for(const key of ['user_aliases','aliases'])for(const value of Array.isArray(profile.attributes[key])?profile.attributes[key] as unknown[]:[]){if(typeof value==='string')addAlias(value);else{const alias=objectValue(value);addAlias(alias.alias_name??alias.name,alias.alias_label??alias.label);}}if(profile.id!==winnerId){addAlias(profile.id,'merged_user_id');addAlias(profile.attributes.external_id,'merged_external_id');addAlias(profile.attributes.braze_id,'merged_braze_id');if(profile.email&&profile.email.toLowerCase()!==winner.email.toLowerCase())addAlias(profile.email.toLowerCase(),'merged_email');}}
 if(aliases.length)attributes.user_aliases=aliases;
 const devices=profiles.flatMap(profile=>Array.isArray(profile.attributes.devices)?profile.attributes.devices:[]),uniqueDevices=new Map<string,unknown>();for(const device of devices){const row=objectValue(device);uniqueDevices.set(String(row.id??row.device_id??JSON.stringify(row)),device);}if(uniqueDevices.size)attributes.devices=[...uniqueDevices.values()];
 const tokens=[...new Set(profiles.flatMap(profile=>[...(typeof profile.attributes.push_token==='string'?[profile.attributes.push_token]:[]),...(Array.isArray(profile.attributes.push_tokens)?profile.attributes.push_tokens.filter((token):token is string=>typeof token==='string'):[])]))];if(tokens.length)attributes.push_tokens=tokens;
 return attributes;
}
function migrateMergedProfile(winnerId:string,loserId:string,workspaceId:string,timestamp:string){
 const conn=db();
 const memberships=conn.prepare('SELECT group_id,state FROM subscription_group_memberships WHERE user_id=?').all(loserId) as {group_id:string;state:string}[];
 for(const row of memberships)conn.prepare("INSERT INTO subscription_group_memberships VALUES(?,?,?,?) ON CONFLICT(group_id,user_id) DO UPDATE SET state=CASE WHEN subscription_group_memberships.state='unsubscribed' OR excluded.state='unsubscribed' THEN 'unsubscribed' ELSE 'subscribed' END,updated_at=excluded.updated_at").run(row.group_id,winnerId,row.state,timestamp);
 conn.prepare('DELETE FROM subscription_group_memberships WHERE user_id=?').run(loserId);
 conn.prepare('INSERT OR IGNORE INTO catalog_subscriptions SELECT catalog_id,?,item_id,subscription_type,created_at FROM catalog_subscriptions WHERE user_id=?').run(winnerId,loserId);conn.prepare('DELETE FROM catalog_subscriptions WHERE user_id=?').run(loserId);
 conn.prepare('INSERT INTO canvas_entry_history SELECT canvas_id,?,last_entered_at FROM canvas_entry_history WHERE user_id=? ON CONFLICT(canvas_id,user_id) DO UPDATE SET last_entered_at=max(canvas_entry_history.last_entered_at,excluded.last_entered_at)').run(winnerId,loserId);conn.prepare('DELETE FROM canvas_entry_history WHERE user_id=?').run(loserId);
 conn.prepare('INSERT OR IGNORE INTO canvas_pending_steps SELECT run_id,?,next_node_id,due_at FROM canvas_pending_steps WHERE user_id=?').run(winnerId,loserId);conn.prepare('DELETE FROM canvas_pending_steps WHERE user_id=?').run(loserId);
 for(const table of ['message_events','webhook_attempts','preference_center_events'])conn.prepare(`UPDATE ${table} SET user_id=? WHERE user_id=?`).run(winnerId,loserId);
 conn.prepare("UPDATE audit_log SET entity_id=? WHERE entity_type='user' AND entity_id=?").run(winnerId,loserId);
 const runs=conn.prepare('SELECT id,canvas_id,traces_json FROM canvas_runs WHERE EXISTS(SELECT 1 FROM json_each(traces_json) trace WHERE json_extract(trace.value,\'$.userId\')=?)').all(loserId) as {id:string;canvas_id:string;traces_json:string}[];
 for(const run of runs){if(String(getResource(run.canvas_id)?.data.workspaceId??'local')!==workspaceId)throw new Error('A duplicate profile has a Canvas run in another workspace.');const traces=parseJson<CanvasTrace[]>(run.traces_json,[]),merged=new Map<string,CanvasTrace>();for(const trace of traces){const id=trace.userId===loserId?winnerId:trace.userId,existing=merged.get(id);if(existing)existing.steps.push(...trace.steps);else merged.set(id,{...trace,userId:id,steps:[...trace.steps]});}for(const trace of merged.values())trace.steps.sort((a,b)=>a.at.localeCompare(b.at));conn.prepare('UPDATE canvas_runs SET traces_json=? WHERE id=?').run(JSON.stringify([...merged.values()]),run.id);}
 const resources=conn.prepare("SELECT id FROM resources WHERE type NOT IN ('audience-merge-history','exports-log') AND (json_extract(data_json,'$.userId')=? OR EXISTS(SELECT 1 FROM json_each(CASE WHEN json_type(data_json,'$.userIds')='array' THEN json_extract(data_json,'$.userIds') ELSE '[]' END) item WHERE CAST(item.value AS TEXT)=?) OR json_type(data_json,'$.members')='array')").all(loserId,loserId) as {id:string}[];
 for(const row of resources){const resource=getResource(row.id)!;if(mergeResourceWorkspace(resource)!==workspaceId)continue;const data={...resource.data};let changed=false;if(data.userId===loserId){data.userId=winnerId;if(['campaign-jobs','sdk-messages'].includes(resource.type))data.mergedFromUserIds=[...new Set([...(Array.isArray(data.mergedFromUserIds)?data.mergedFromUserIds:[]),loserId])];changed=true;}if(Array.isArray(data.userIds)&&data.userIds.includes(loserId)){data.userIds=[...new Set(data.userIds.map(id=>id===loserId?winnerId:id))];changed=true;}
  if(Array.isArray(data.members)){data.members=data.members.map(member=>{if(member===loserId){changed=true;return winnerId;}if(member&&typeof member==='object'&&!Array.isArray(member)){const item={...member};for(const key of ['userId','external_id'])if(item[key]===loserId){item[key]=winnerId;changed=true;}return item;}return member;});if(changed)data.members=[...new Map((data.members as unknown[]).map(member=>[JSON.stringify(member),member])).values()];}
  if(changed)conn.prepare('UPDATE resources SET data_json=?,updated_at=? WHERE id=?').run(JSON.stringify(data),timestamp,resource.id);
 }
 conn.prepare('DELETE FROM users WHERE id=?').run(loserId);
}
export function mergeAudienceDuplicates(workspaceId:string,expectedFingerprint:unknown,previewId?:string,type:'Manual'|'Scheduled'='Manual',runAt=now()){
 return workspaceTransaction(()=>{
  const preview=audienceDuplicatePreview(workspaceId);if(typeof expectedFingerprint!=='string'||expectedFingerprint!==preview.fingerprint)throw Object.assign(new Error('Duplicate profiles or merge rules changed. Generate a new list before merging.'),{status:409});
  if(type==='Manual'&&!preview.mergeableCount)throw new Error('No duplicate group has a unique highest-priority profile. Change the merge rules and generate a new list.');
  const previous=previewId?getResource(previewId):null;if(previewId&&(!previous||previous.type!=='audience-merge-history'||String(previous.data.workspaceId??'local')!==workspaceId||previous.status!=='Previewed'||previous.data.fingerprint!==expectedFingerprint))throw Object.assign(new Error('This duplicate preview is no longer available. Generate a new list.'),{status:409});
  const participants=preview.groups.filter(group=>group.mergeable).flatMap(group=>group.profiles.map(profile=>profile.id));assertMergeProfileRelations(participants,workspaceId);
  const merges:Array<{winnerId:string;mergedIds:string[]}>=[],conn=db();
  for(const group of preview.groups.filter(group=>group.mergeable)){const winner=group.profiles[0],losers=group.profiles.slice(1),attributes=mergeProfileAttributes(group.profiles,winner.id),statuses=group.profiles.map(profile=>profile.emailSubscriptionStatus),status=statuses.includes('unsubscribed')?'unsubscribed':statuses.includes('subscribed')?'subscribed':'opted_in';
   const firstName=winner.firstName||group.profiles.find(profile=>profile.firstName)?.firstName||'',email=winner.email||group.profiles.find(profile=>profile.email)?.email||'',country=winner.country||group.profiles.find(profile=>profile.country)?.country||'';
   conn.prepare('UPDATE users SET email=?,first_name=?,country=?,subscribed=?,email_subscription_status=?,reachable=?,attributes_json=? WHERE id=?').run(email,firstName,country,status==='unsubscribed'?0:1,status,Number(group.profiles.some(profile=>profile.reachable)),JSON.stringify(attributes),winner.id);
   for(const loser of losers)migrateMergedProfile(winner.id,loser.id,workspaceId,runAt);
   audit('user',winner.id,'merged',{workspaceId,mergedUserIds:losers.map(profile=>profile.id),rules:preview.rules});merges.push({winnerId:winner.id,mergedIds:losers.map(profile=>profile.id)});
  }
  const winnerIds=new Set(merges.map(merge=>merge.winnerId)),pending=listResources('campaign-jobs').filter(row=>row.status==='Pending'&&mergeResourceWorkspace(row)===workspaceId&&winnerIds.has(String(row.data.userId))).sort((a,b)=>Number(Array.isArray(a.data.mergedFromUserIds))-Number(Array.isArray(b.data.mergedFromUserIds))),seen=new Map<string,string>();for(const job of pending){const key=JSON.stringify([job.data.campaignId,job.data.userId,job.data.dueAt,job.data.triggerProperties]);if(seen.has(key)&&Array.isArray(job.data.mergedFromUserIds))updateResource(job.id,{status:'Merged',data:{...job.data,deduplicatedInto:seen.get(key)}});else if(!seen.has(key))seen.set(key,job.id);}
  const cards=listResources('sdk-messages').filter(row=>row.status==='Available'&&winnerIds.has(String(row.data.userId))&&mergeResourceWorkspace(row)===workspaceId).sort((a,b)=>Number(Array.isArray(a.data.mergedFromUserIds))-Number(Array.isArray(b.data.mergedFromUserIds))),seenCards=new Map<string,string>();for(const card of cards){const key=JSON.stringify([card.data.campaignId,card.data.userId,card.data.channel,card.data.variantId,card.data.payload]);if(seenCards.has(key)&&Array.isArray(card.data.mergedFromUserIds))updateResource(card.id,{status:'Removed',data:{...card.data,deduplicatedInto:seenCards.get(key)}});else if(!seenCards.has(key))seenCards.set(key,card.id);}
  const data={workspaceId,requester:type==='Scheduled'?'Scheduled merge':'Local user',type,runDate:runAt,profilesPreviewed:preview.profileCount,profilesMerged:preview.mergeableCount,unresolvedGroups:preview.groups.filter(group=>!group.mergeable).length,fingerprint:expectedFingerprint,rules:preview.rules,merges};
  const history=previous?updateResource(previous.id,{name:'Merged duplicate profiles',status:'Completed',data}):createResource({type:'audience-merge-history',name:'Merged duplicate profiles',status:'Completed',description:'Merged profiles and migrated their existing associations.',data});
  return{history,merges,profilesMerged:preview.mergeableCount,profilesPreviewed:preview.profileCount};
 });
}
/** The authenticated delivery worker also runs one due merge per workspace/day. */
export function processScheduledAudienceMerges(at:Date|string=new Date()){
 const timestamp=new Date(at).toISOString(),day=timestamp.slice(0,10),results:Array<{workspaceId:string;status:string;profilesMerged?:number;error?:string}>=[];
 for(const settings of listResources('audience-merge-settings').filter(row=>row.status!=='Archived'&&row.data.scheduled===true)){
  const workspaceId=String(settings.data.workspaceId??'local'),enabledDay=String(settings.data.scheduledEnabledAt??settings.updatedAt).slice(0,10);
  if(day<=enabledDay||listResources('audience-merge-history').some(row=>String(row.data.workspaceId??'local')===workspaceId&&row.data.type==='Scheduled'&&String(row.data.runDate).slice(0,10)===day))continue;
  try{const result=workspaceTransaction(()=>{const prior=listResources('audience-merge-history').some(row=>String(row.data.workspaceId??'local')===workspaceId&&row.data.type==='Scheduled'&&String(row.data.runDate).slice(0,10)===day);if(prior)return null;const preview=audienceDuplicatePreview(workspaceId);return mergeAudienceDuplicates(workspaceId,preview.fingerprint,undefined,'Scheduled',timestamp);});if(result)results.push({workspaceId,status:'Completed',profilesMerged:result.profilesMerged});}
  catch(error){const message=error instanceof Error?error.message:'Scheduled merge failed.';createResource({type:'audience-merge-history',name:'Scheduled merge failed',status:'Failed',data:{workspaceId,requester:'Scheduled merge',type:'Scheduled',runDate:timestamp,profilesPreviewed:0,profilesMerged:0,error:message}});results.push({workspaceId,status:'Failed',error:message});}
 }
 return{processed:results.length,results};
}
export function calculateCampaignAudienceStatistics(campaign:MessageDraft){
 const result=estimateConfiguredAudience(campaign),values=objectValue(campaign.config?.channelValues),children=objectValue(campaign.config?.multichannelMessages),channels:Record<string,string>={...multichannelChannels,SMS:"sms"};
 const targets=["multichannel","operator"].includes(campaign.channel)&&Array.isArray(values.channels)?values.channels.map(label=>channels[String(label)]).filter(Boolean):[campaign.channel];
 const channelBreakdown=[...new Set(targets)].map(channel=>{const child=objectValue(children[channel]),config=objectValue(child.config),stats=channel===campaign.channel?result:estimateConfiguredAudience({...campaign,channel,config:{...campaign.config,subscriptionGroupId:config.subscriptionGroupId,subscribeEligibility:config.subscribeEligibility??campaign.config?.subscribeEligibility}});return{channel,reachable:stats.reachable,ltv:stats.ltv};});
 return{...result,channelBreakdown};
}
export function campaignFormCapabilities(workspaceId="local"){
 const scoped=(type:string)=>listResources(type).filter(resource=>resource.status!=='Archived'&&String(resource.data.workspaceId??'local')===workspaceId),choices=(type:string)=>scoped(type).map(({id,name})=>({id,name})),attributes=listUserAttributeNames(workspaceId).filter(name=>!['workspaceId','workspace_id'].includes(name)),attributeTypes=Object.fromEntries(attributes.map(name=>[name,audienceAttributeKind(name,workspaceId)])),attributeValues:Record<string,string[]>={};
 const rows=db().prepare(`SELECT attributes_json FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=?`).all(workspaceId) as Array<{attributes_json:string}>;
 for(const name of attributes){const values=new Set<string>();for(const row of rows){const value=parseJson<Record<string,unknown>>(row.attributes_json,{})[name];for(const item of Array.isArray(value)?value:[value])if(['string','number','boolean'].includes(typeof item))values.add(String(item));if(values.size>=100)break;}attributeValues[name]=[...values].slice(0,100).sort();}
 const smsGroups=listSubscriptionGroups({channel:'SMS',status:'Active'}).filter(group=>audienceSubscriptionGroupWorkspace(group.id)===workspaceId).map(({id,name})=>({id,name,keywordCategories:inboundSMSKeywordCategories}));
 const eventProperties:Record<string,string[]>={};for(const event of scoped('user-events')){eventProperties[event.name]=[...new Set([...(eventProperties[event.name]??[]),...Object.keys(objectValue(event.data.properties))])].sort();}
 return {predictions:listPredictiveModels(predictiveDatabase(),workspaceId).filter(model=>model.mode==='full'&&model.generationId&&['Active','Training','Collecting'].includes(model.status)).map(({id,name,kind})=>({id,name,kind})),tags:listWorkspaceTags(workspaceId).map(({id,name,path})=>({id,name,path})),brazeAI:{available:false,reason:"Optimize with BrazeAI™ is not available for this workspace."},attributes,attributeTypes,attributeValues,smsGroups,smsSubscriptionGroups:smsGroups,smsKeywordCategories:smsGroups.flatMap(group=>inboundSMSKeywordCategories.map(category=>({...category,subscriptionGroupId:group.id}))),eventProperties,geofenceSets:choices('geofence-sets'),whatsappFlows:choices('whatsapp-flows'),events:[...new Set(scoped('user-events').filter(event=>!event.data.productId).map(event=>event.name))].sort(),segments:choices('segments'),extensions:[...scoped('segment-extensions').filter(row=>Array.isArray(row.data.userIds??row.data.members)).map(({id,name})=>({id,name})),...warehouseMembershipOptions(db(),workspaceId)],csvImports:[...choices('csv-imports'),...choices('profile-imports'),...scoped('import-users').filter(resource=>audienceCsvImportUsers(resource)!==null).map(({id,name})=>({id,name}))],canvases:scoped('canvas').map(canvas=>{const steps=canvasGraph(canvas).nodes.filter(node=>node.kind==='message').map(node=>({id:node.id,name:node.label,...audienceCanvasStepTargets(canvas,node)})),unique=(key:'buttons'|'pages')=>[...new Map(steps.flatMap(step=>step[key]).map(item=>[item.id,item])).values()];return{id:canvas.id,name:canvas.name,steps,variants:audienceCanvasVariants(canvas),buttons:unique('buttons'),pages:unique('pages')};}),cohorts:[...scoped('cohorts'),...scoped('ai-decisioning')].map(({id,name,data,type,status})=>({id,name,status,local:type==='ai-decisioning'&&data.engine==='linucb-v1',mode:String(objectValue(data.config).mode??'real'),provider:String(data.provider??(type==='ai-decisioning'?'decisioning_studio_agent':'')).toLowerCase().replace(/[- ]/g,'_')})),surveys:choices('surveys'),landingPages:choices('landing-pages'),apps:scoped('app-settings').map(({id,name,data})=>({id,name,platform:String(data.platform??"Other")})),
 conversionApps:[...scoped('app-settings').map(({id,name,data})=>({id,name,platform:String(data.platform??"Other")})),
 ...scoped('landing-pages').filter(row=>row.status==="Published").map(({id,name})=>({id,name,platform:"Landing Page"}))],subscriptionGroups:listSubscriptionGroups().filter(group=>group.status!=="Archived"&&audienceSubscriptionGroupWorkspace(group.id)===workspaceId).map(({id,name,channel})=>({id,name,channel})),campaigns:listCampaigns({includeArchived:true,limit:1000,workspaceId}).data.map(campaign=>({id:campaign.id,name:campaign.name,channel:campaign.channel,variants:audienceCampaignVariants(campaign),...audienceCampaignInteractionTargets(campaign)})),featureFlags:scoped('feature-flags').map(flag=>({id:String(flag.data.flagId),name:flag.name})),linkAliases:scoped('link-aliases').filter(alias=>alias.status==='Active').map(alias=>({name:alias.name})),filters:{randomBucket:true,createdFrom:true,pendingDeletion:true,sessionDates:true},intelligentTiming:{profileTimes:true,activityFallback:true,deliveryPreview:true}};
}
export function intelligentTimingFallback(campaign:MessageDraft){
 const delivery=objectValue(campaign.config?.delivery);if(delivery.intelligentFallback==="custom")return{time:String(delivery.intelligentFallbackTime??"10:00"),source:"custom" as const};
 const hours=new Map<number,number>(),profiles=new Map((db().prepare("SELECT id,attributes_json FROM users").all() as Array<{id:string;attributes_json:string}>).map(row=>[row.id,parseJson<Record<string,unknown>>(row.attributes_json,{})]));
 for(const event of listResources("user-events").filter(row=>["session_start","Start Session"].includes(row.name))){const at=new Date(String(event.data.createdAt??event.updatedAt)),profile=profiles.get(String(event.data.userId))??{};if(!Number.isFinite(at.getTime()))continue;try{const hour=Number(new Intl.DateTimeFormat("en-US",{timeZone:String(profile.time_zone??profile.timezone??"UTC"),hour:"2-digit",hourCycle:"h23"}).format(at));hours.set(hour,(hours.get(hour)??0)+1);}catch{}}
 if(hours.size){const hour=[...hours.entries()].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0][0];return{time:`${String(hour).padStart(2,"0")}:00`,source:"activity" as const};}
 for(const profile of profiles.values()){const hour=Number(profile.best_send_hour);if(profile.best_send_hour!==undefined&&Number.isFinite(hour)&&hour>=0&&hour<=23)hours.set(Math.floor(hour),(hours.get(Math.floor(hour))??0)+1);}
 if(hours.size){const hour=[...hours.entries()].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0][0];return{time:`${String(hour).padStart(2,"0")}:00`,source:"profile" as const};}
 return{time:String(delivery.sendTime??"10:00"),source:"default" as const};
}
function withIntelligentTimingData<T extends MessageDraft>(campaign:T):T{const delivery=objectValue(campaign.config?.delivery);if(delivery.timing!=="intelligent"||delivery.intelligentFallback==="custom")return campaign;return{...campaign,config:{...campaign.config,delivery:{...delivery,intelligentPopularTime:intelligentTimingFallback(campaign).time}}};}
export function previewCampaignDeliveryTimes(campaign:MessageDraft,channel=campaign.channel,at=new Date()):DeliveryTimePreview{
 const actual={...campaign,channel},requirements=intelligentTimingRequirements(actual,at),fallback=intelligentTimingFallback(actual),result:DeliveryTimePreview={calculatedAt:now(),channel,timezone:"UTC",matching:0,reachable:0,withOptimalTime:0,usingFallback:0,fallbackTime:fallback.time,fallbackSource:fallback.source,bins:[],requirements};
 if(requirements.length)return result;
 const query=configuredAudienceSQL(actual),rows=db().prepare(`SELECT id,attributes_json FROM users u WHERE ${query.sql}`).all(...query.values) as Array<{id:string;attributes_json:string}>;result.matching=rows.length;
 const bins=new Map<string,number>(),effective=withIntelligentTimingData(actual);
 for(const row of rows){if(!isCampaignUserEligible(actual,row.id))continue;const profile=parseJson<Record<string,unknown>>(row.attributes_json,{}),hour=Number(profile.best_send_hour),hasOptimal=profile.best_send_hour!==undefined&&profile.best_send_hour!==null&&Number.isFinite(hour)&&hour>=0&&hour<=23;const zone=String(profile.time_zone??profile.timezone??objectValue(effective.config?.delivery).timezone??"UTC"),time=nextAllowedDeliveryTime(nextScheduledTime(effective,at,profile),objectValue(effective.config?.delivery),zone).toISOString().slice(0,13)+":00:00.000Z";bins.set(time,(bins.get(time)??0)+1);result.reachable++;hasOptimal?result.withOptimalTime++:result.usingFallback++;}
 result.bins=[...bins.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([at,users])=>({at,users}));return result;
}
function isCampaignUserEligible(campaign:MessageDraft,userId:string){
 const query=configuredAudienceSQL(campaign),workspaceId=String(campaign.config?.workspaceId??"local"),channel=campaign.channel as Channel;
 const groups=channel==="whatsapp"?whatsAppCampaignGroups(campaign):[];
 const adaptiveWhatsApp=channel==="whatsapp"&&campaignOptimizationEnabled(campaign);
 const group=channel==="whatsapp" ? (adaptiveWhatsApp?"":groups[campaignVariantForUser(campaign,userId)]) : String(campaign.config?.subscriptionGroupId??"");
 subscriptionGroupForChannel(group,channel,workspaceId);
 if(adaptiveWhatsApp&&!groups.some(groupId=>groupId&&getAudienceUserSubscriptionState(groupId,userId)==="subscribed"))return false;
 const membership=adaptiveWhatsApp?"1=1":subscriptionCondition(channel,String(campaign.config?.subscribeEligibility??"subscribed"),group);
 const row=db().prepare(`SELECT u.email,u.attributes_json FROM users u ${group?"LEFT JOIN subscription_group_memberships m ON m.user_id=u.id AND m.group_id=?":""}
   WHERE (${query.sql}) AND u.id=? AND u.reachable=1 AND ${membership}`)
   .get(...(group?[group]:[]),...query.values,userId) as {email:string;attributes_json:string}|undefined;
 if(!row||channel==="kakao"&&!kakaoRecipient(parseJson(row.attributes_json,{}))||heldByGlobalControl(userId,globalControlSettings(workspaceId),campaign.config?.tags,channel))return false;
 const email=row.email.toLowerCase();
 return !legacySuppressionEntries(workspaceId).some(entry=>email===entry||email.endsWith(`@${entry}`))
   &&!audienceSuppressionMatches(userId,{workspaceId,channel,tags:campaign.config?.tags}).length;
}

function campaignUsesPriority(campaign: CampaignRecord | null) {
  if (!campaign || campaign.schedule === "API-triggered" || campaign.config.decisioning || !prioritizedChannels.has(campaign.channel)) return false;
  const policy = frequencyPolicy({ ...campaign.config, ...objectValue(campaign.config.delivery) });
  return policy.frequencyCapping && policy.prioritizeMessages === true;
}

function assertPrioritySlots(workspaceId:string,entityId:string,idType:'campaign'|'canvas',action:boolean){
 const snapshot=frequencySnapshot(db(),workspaceId);
 if(!snapshot.settings.prioritization?.enabled)return;
 const limits=messagePrioritizationLimits(db(),workspaceId);
 const campaigns=(db().prepare("SELECT id,channel,schedule,config_json FROM campaigns WHERE status='Active'").all() as Array<{id:string;channel:string;schedule:string;config_json:string}>)
  .filter(row=>{
   if(row.id===entityId&&idType==='campaign'||!prioritizedChannels.has(row.channel)||row.schedule==='API-triggered'||(row.schedule==='Action-based')!==action)return false;
   const config=parseJson<Record<string,unknown>>(row.config_json,{});
   return String(config.workspaceId??'local')===workspaceId&&frequencyPolicy({...config,...objectValue(config.delivery)}).prioritizeMessages;
  }).length;
 const canvases=listResources('canvas').filter(row=>{
  if(row.status!=='Active'||String(row.data.workspaceId??'local')!==workspaceId||row.id===entityId&&idType==='canvas')return false;
  const wizard=normalizeCanvasWizard(row.data.wizard);
  return wizard.entry.type===(action?'action':'scheduled')&&wizard.send.prioritizeMessages;
 }).length;
 if(campaigns+canvases>=(action?limits.action:limits.scheduled))throw new Error('The workspace has reached its active Message Prioritization limit.');
}
function priorityRetryLimit(delivery:Record<string,unknown>){
 const frequency=String(delivery.frequency??'');
 const step=Math.max(1,Number(delivery.repeatEvery??1)||1);
 if(frequency==='Daily')return step;
 if(frequency==='Weekly')return 7*step;
 if(frequency==='Monthly')return 28*step;
 return Infinity;
}

function recordPriorityDecision(input: {
  workspaceId: string; entityType: "campaign" | "canvas"; entityId: string; channel: string; userId: string;
  dispatchId: string; at: string; jobId: string; block: PriorityBlock; retryAt: string | null; runId?: string; nodeId?: string;
}) {
  const { workspaceId, entityType, entityId, channel, userId, dispatchId, at, jobId, block, retryAt, runId, nodeId } = input;
  const event = retryAt ? "priority_retry" : "priority_skipped";
  db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), entityId, channel, userId, event, at, JSON.stringify({
    workspaceId, entityType, jobId, frequencyDispatchId: dispatchId, canvasRunId: runId, nodeId, frequencyCounted: false,
    reason: "higher_priority_message", retryAt, priority: block,
  }));
}

function priorityDeliveryConfigured(channel: string, user: UserRecord, workspaceId: string, config: Record<string, unknown>) {
  if(channel==="webhook"){
    const capability=webhookDeliveryCapability();
    return capability.enabled&&capability.allowedHosts.length>0;
  }
  if(channel==="push"&&nativePushConfigured(workspaceId)){
    return messageDeliveryCapability(channel,workspaceId).enabled&&hasNativePushDevice(db(),workspaceId,user.id,config);
  }
  if(channel==="push"&&pushTestGatewayEnabled()){
    const fields=objectValue(config.channelValues), appIds=fields.appIds??config.appIds;
    return hasPushTestDevice(db(),workspaceId,user.id,Array.isArray(appIds)?appIds:[],Array.isArray(fields.platforms)?fields.platforms:["iOS","Android"]);
  }
  if(channel==="kakao"){
    if(!kakaoRecipient(user.attributes)||kakaoConfigurationIssues({channel,config}).length)return false;
    if(!subscriptionGroupForChannel(String(config.subscriptionGroupId??""),"kakao",workspaceId))return false;
  }
  const capability=messageDeliveryCapability(channel,workspaceId);
  return capability.configured&&capability.enabled;
}

function canvasPriorityEnteredAt(canvasId:string,userId:string,runId?:string){
 if(runId){
  const result=db().prepare('SELECT created_at FROM canvas_runs WHERE id=? AND canvas_id=?').get(runId,canvasId) as {created_at:string}|undefined;
  if(result)return result.created_at;
 }
 const history=db().prepare('SELECT last_entered_at FROM canvas_entry_history WHERE canvas_id=? AND user_id=?').get(canvasId,userId) as {last_entered_at:string}|undefined;
 return history?.last_entered_at;
}
function canvasPriorityForecast(graph:CanvasGraph,start:string,dueAt:string,until:string,user:UserRecord){
 const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
 const candidates=new Map<string,{node:CanvasNode;dueAt:string}>();
 const pending=[{id:start,dueAt,branched:false}];
 const visited=new Set<string>();
 while(pending.length&&visited.size<1000){
  const next=pending.pop()!;
  if(next.dueAt>until||visited.has(next.id))continue;
  visited.add(next.id);
  const node=nodes.get(next.id);
  if(!node)continue;
  const config=node.config??{};
  if(node.kind==='message'||node.kind==='optimizer'){
   const channel=String(config.channel??'');
   if(canvasMessageConfigs(config).length===1&&prioritizedChannels.has(channel)){
    const previous=candidates.get(channel);
    if(!previous||next.dueAt<previous.dueAt)candidates.set(channel,{node,dueAt:next.dueAt});
   }
   continue;
  }
  if(!['entry','delay','context','update','audience_sync','feature_flag','branch','audience_paths'].includes(node.kind))continue;
  const branched=next.branched||node.kind==='branch'||node.kind==='audience_paths';
  if(node.kind==='delay'&&(branched||config.personalizeDelay))continue;
  const at=node.kind==='delay'?canvasDelayDue(config,next.dueAt,canvasUserTimeZone(user.attributes)):next.dueAt;
  if(at<next.dueAt)continue;
  for(const [from,to] of graph.edges)if(from===node.id)pending.push({id:to,dueAt:at,branched});
 }
 return [...candidates.values()];
}

function priorityCandidateRows(ctx: FrequencyDispatch, until: string): PriorityCandidate[] {
  const user = getUser(ctx.userId);
  if (!user?.reachable || userProfileWorkspace(user) !== ctx.workspaceId) return [];
  const rows = db().prepare(`SELECT id, type, data_json FROM resources
    WHERE status IN ('Pending','Processing') AND json_extract(data_json,'$.userId') = ?
      AND json_extract(data_json,'$.dueAt') <= ?
      AND (type IN ('campaign-jobs','canvas-sms-deliveries') OR type = 'canvas-runtime-state' AND json_extract(data_json,'$.kind') = 'delivery')
    ORDER BY json_extract(data_json,'$.dueAt'), id`).all(ctx.userId, until) as {id:string;type:string;data_json:string}[];
  const pending = db().prepare(`SELECT p.run_id,p.next_node_id,p.due_at,r.canvas_id,r.created_at,r.snapshot_json FROM canvas_pending_steps p
    JOIN canvas_runs r ON r.id=p.run_id JOIN resources c ON c.id=r.canvas_id AND c.type='canvas'
    WHERE p.user_id=? AND p.due_at<=? AND c.status='Active' AND COALESCE(json_extract(c.data_json,'$.workspaceId'),'local')=?`)
    .all(ctx.userId,until,ctx.workspaceId) as {run_id:string;next_node_id:string;due_at:string;canvas_id:string;created_at:string;snapshot_json:string}[];
  const addForecast=(graph:CanvasGraph,start:string,at:string,runId:string,canvasId:string,enteredAt:string)=>{
   for(const {node,dueAt} of canvasPriorityForecast(graph,start,at,until,user)){
    rows.push({id:`pending:${runId}:${node.id}`,type:'canvas-runtime-state',data_json:JSON.stringify({
     workspaceId:ctx.workspaceId,canvasId,runId,nodeId:node.id,dueAt,enteredAt,channel:node.config?.channel,draft:{config:node.config},forecast:true,
    })});
   }
  };
  for(const item of pending){
   const graph=parseJson<CanvasGraph>(item.snapshot_json,{nodes:[],edges:[]});
   addForecast(graph,item.next_node_id,item.due_at,item.run_id,item.canvas_id,item.created_at);
  }
  for(const canvas of listResources('canvas')){
   if(canvas.status!=='Active'||canvas.data.workspaceId!==ctx.workspaceId)continue;
   const wizard=normalizeCanvasWizard(canvas.data.wizard);
   if(!wizard.send.prioritizeMessages||wizard.entry.type!=='scheduled'||wizard.entry.timing!=='designated')continue;
   const next=canvasNextEntryAt(wizard.entry,ctx.timestamp,canvasUserTimeZone(user.attributes));
   if(!next||next>until||!canvasAudienceMatches(wizard.audience,user,ctx.workspaceId))continue;
   const graph=canvasGraph(canvas),entry=graph.nodes.find(node=>node.kind==='entry');
   if(entry)addForecast(graph,entry.id,next,`scheduled:${canvas.id}:${next}`,canvas.id,next);
  }
  const candidates=rows.flatMap<PriorityCandidate>(row => {
    if (row.id === ctx.priorityJobId) return [];
    const data = parseJson<Record<string, unknown>>(row.data_json, {});
    const dueAt = typeof data.dueAt === "string" && Number.isFinite(Date.parse(data.dueAt)) ? data.dueAt : "";
    if (!dueAt) return [];
    const sendAt = new Date(dueAt > ctx.timestamp ? dueAt : ctx.timestamp);
    try {
      if (row.type === "campaign-jobs") {
        const campaign = getCampaign(String(data.campaignId));
        if (!campaign || !campaignUsesPriority(campaign) || campaign.status !== "Active" || String(campaign.config.workspaceId ?? "local") !== ctx.workspaceId) return [];
        const bucket = createHash("sha256").update(`${campaign.config.holdoutSeed ?? campaign.id}:${ctx.userId}`).digest()[0] / 256 * 100;
        const delivery=objectValue(campaign.config.delivery);
        const zone=String(user.attributes.time_zone??user.attributes.timezone??delivery.timezone??"UTC");
        if (bucket < Number(campaign.config.controlGroup ?? 20) || !isCampaignUserEligible(campaign, ctx.userId) || !isWithinCampaignDuration(campaign,sendAt)
          || inQuietHours(sendAt,delivery,["Company time","User local time"].includes(zone)?"UTC":zone)) return [];
        const variant=pickVariant(campaign,createHash("sha256").update(`${campaign.id}:${user.id}:variant`).digest().readUInt32BE(0)/0x100000000);
        if (!priorityDeliveryConfigured(campaign.channel,user,ctx.workspaceId,variantDraft(campaign,variant).config)) return [];
        return [{ jobId: row.id, dispatchId: row.id, entityId: campaign.id, entityType: "campaign" as const, channel: campaign.channel, dueAt,priorityOrderAt:new Date(Date.parse(String(data.originalDueAt??dueAt))+Number(delivery.priorityRetryDays??0)*86400000).toISOString() }];
      }
      if (data.workspaceId !== ctx.workspaceId || (data.prioritizationEligible === false || data.parallelMessage === true)) return [];
      const canvas = canvasResource(String(data.canvasId)), channel = row.type === "canvas-sms-deliveries" ? "sms" : String(data.channel);
      if (!canvas || canvas.status !== "Active" || !data.forecast&&canvasRuntimeUserExited(canvas.id, user.id, String(data.runId), ctx.timestamp)
        || heldByGlobalControl(user.id,globalControlSettings(ctx.workspaceId),canvas.data.tags,channel as Channel)
        || audienceSuppressionMatches(user.id,{workspaceId:ctx.workspaceId,channel,tags:canvas.data.tags}).length) return [];
      const config=objectValue(objectValue(data.draft).config), settings=canvasDeliverySettings(row.type==="canvas-sms-deliveries"?objectValue(data.deliverySettings):config);
      if (settings.deliveryValidationEnabled && !canvasStepAudienceMatches({segmentIds:settings.deliverySegmentIds,filterGroups:settings.deliveryFilterGroups},user,ctx.workspaceId)) return [];
      const groupId = String(config.subscriptionGroupId ?? objectValue(data.snapshot).subscriptionGroupId ?? "");
      if (["sms","whatsapp","line","kakao"].includes(channel) && (!groupId || getSubscriptionGroup(groupId)?.status !== "Active" ||
          (db().prepare("SELECT state FROM subscription_group_memberships WHERE group_id=? AND user_id=?").get(groupId,user.id)?.state !== "subscribed"))) return [];
      const send=normalizeCanvasWizard(canvas.data.wizard).send;
      if (channel === "email" && (!user.email || send.subscriptionMode!=="all"&&user.emailSubscriptionStatus==="unsubscribed" || send.subscriptionMode==="opted_in_only"&&user.emailSubscriptionStatus!=="opted_in")) return [];
      if (legacySuppressionEntries(ctx.workspaceId).some(entry=>user.email.toLowerCase()===entry||user.email.toLowerCase().endsWith("@"+entry))) return [];
      const workspaceQuiet=send.quietMode==="workspace"?canvasWorkspaceQuietHours(ctx.workspaceId):null;
      if (inQuietHours(sendAt,{quietHours:send.quietEnabled&&config.messageQuietHours!==false,quietStart:workspaceQuiet?.start??send.quietStart,quietEnd:workspaceQuiet?.end??send.quietEnd},
        String(user.attributes.timezone??user.attributes.time_zone??"UTC")) || !priorityDeliveryConfigured(channel,user,ctx.workspaceId,config)) return [];
      return [{ jobId: row.id, dispatchId: String(objectValue(data.frequencyContext).dispatchId ?? `${data.runId}:${data.nodeId}:${user.id}`),
        entityId: canvas.id, entityType: "canvas" as const, channel, dueAt,
        priorityOrderAt:typeof data.enteredAt==='string'?data.enteredAt:canvasPriorityEnteredAt(canvas.id,user.id,String(data.runId)) }];
    } catch { return []; }
  });
  return [...new Map(candidates.map(candidate=>[candidate.dispatchId,candidate])).values()];
}
export function decisioningChannelEligible(workspaceId:string,userId:string,channel:'email'|'sms'|'push'|'iam',subscriptionGroupId='',destination?:{campaign?:CampaignRecord;tags?:string[]}){
 const profile=getUser(userId);if(!profile||String(userProfileWorkspace(profile))!==workspaceId)return false;
 if(channel==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))return false;
 if(channel==='sms'&&(!subscriptionGroupId||!/^\+\d{8,15}$/.test(String(profile.attributes.phone??profile.attributes.phone_number??''))))return false;
 try{return isCampaignUserEligible(destination?.campaign??{channel,config:{workspaceId,subscriptionGroupId:subscriptionGroupId||undefined,controlGroup:0,subscribeEligibility:'subscribed',tags:destination?.tags}},userId);}catch{return false;}
}
function materializeSdkMessage(message:MessageDraft,userId:string,payload:unknown,campaignId:string,variantId:string,force=false,sentAt=now()){
  const values=objectValue(message.config?.channelValues);if(message.channel==="content"&&values.creationMode!=="launch"&&!force)return null;
  const canvas=getCanvas(campaignId),canvasRunId=message.config?.canvasRunId,nodeId=message.config?.canvasNodeId??message.config?.nodeId;
  const identity=canvas?JSON.stringify([campaignId,canvasRunId,nodeId,message.channel,userId]):`${campaignId}:${message.channel}:${userId}${message.config?.runtimeDispatchId?":"+String(message.config.runtimeDispatchId):""}`;
  const id=`sdk_${createHash("sha256").update(identity).digest("hex").slice(0,24)}`,existing=getResource(id);if(existing)return existing;
  const test=message.config?.test===true;
  const expiresAt=test?new Date(Date.now()+3600000).toISOString():message.channel==="content"?contentCardExpiresAt(message,sentAt):message.config?.canvasExpiresAt;
  return createResource({id,type:"sdk-messages",name:message.name??"Message",status:"Available",data:{campaignId,workspaceId:String(message.config?.workspaceId??'local'),runtimeDispatchId:message.config?.runtimeDispatchId,campaignOptimizationId:message.config?.campaignOptimizationId,decisioning:message.config?.decisioning,...(canvas?{canvasId:campaignId,canvasRunId,nodeId,workspaceId:canvas.workspaceId,deliverySettings:canvasDeliverySettings(message.config??{})}:{}),...(test?{test:true}:{}),userId,channel:message.channel,payload,variantId,createdAt:now(),expiresAt,pinned:values.pinned===true,priority:values.priority??objectValue(message.config?.delivery).iamPriority??"Medium",order:Number(objectValue(message.config?.delivery).iamOrder??0),placement:values.placement,removalRules:contentCardRemovalRules(values)}});
}
function enqueueCampaignJob(campaign:CampaignRecord,userId:string,dueAt:string,triggerProperties:Record<string,unknown>={},key=dueAt,triggeredAt?:string,experiment?:CampaignExperimentDelivery){
 const id=`job_${createHash("sha256").update(`${campaign.id}:${userId}:${key}`).digest("hex").slice(0,28)}`;if(getResource(id))return null;
 return createResource({id,type:"campaign-jobs",name:campaign.name,status:"Pending",data:{campaignId:campaign.id,userId,dueAt,triggerProperties,triggeredAt,createdAt:now(),attempts:0,...experiment}});
}
function campaignExperimentDueAt(campaign:CampaignRecord,user:UserRecord,at:string,scheduled:boolean){
 const delivery=objectValue(campaign.config.delivery);
 const zone=String(user.attributes.time_zone??user.attributes.timezone??delivery.timezone??"UTC");
 const base=scheduled?nextScheduledTime(withIntelligentTimingData(campaign),new Date(at),user.attributes):new Date(at);
 return nextAllowedDeliveryTime(base,delivery,["Company time","User local time"].includes(zone)?"UTC":zone).toISOString();
}

function activateWinningVariant(campaign:CampaignRecord):CampaignLaunchResult {
 return workspaceTransaction(()=>{
  const conn=db(),existing=getCampaignExperiment(conn,campaign.id);
  if(existing){
   if(existing.state==="Cancelled")throw new Error("Copy this Campaign to launch a new Winning Variant experiment.");
   return {campaign:getCampaign(campaign.id),run:{id:existing.id,eligible:0,delivered:0,failed:0,alreadyLaunched:true}};
  }
  const started=now(),id=uid("campaign_experiment"),settings=winningVariantSettings(campaign);
  const query=configuredAudienceSQL(campaign),rows=conn.prepare(`SELECT u.id FROM users u WHERE ${query.sql} ORDER BY u.id`).all(...query.values) as Array<{id:string}>;
  const eligible=rows.filter(({id})=>isCampaignUserEligible(campaign,id));
  const {control}=allocation(campaign),holdouts:string[]=[],treatments=new Map<number,string[]>();
  const max=campaign.config.limitVolume?Number(campaign.config.maxUsers):Infinity;
  let treatmentCount=0;
  for(const {id} of eligible){
   const bucket=createHash("sha256").update(`${campaign.config.holdoutSeed??campaign.id}:${id}`).digest()[0]/256*100;
   if(bucket<control){holdouts.push(id);continue;}
   if(treatmentCount>=max)continue;
   const index=campaignVariantForUser(campaign,id),group=treatments.get(index)??[];
   group.push(id);treatments.set(index,group);treatmentCount++;
  }
  if(treatmentCount<3||treatments.size<2)throw new Error("Winning Variant needs eligible recipients for at least two test variants and the remaining send.");
  const member=conn.prepare("INSERT INTO campaign_experiment_members(experiment_id,user_id,group_name,variant_id) VALUES(?,?,?,?)");
  const variants=campaignVariants(campaign);
  let lastDue=started,sampled=0;
  for(const [index,users] of treatments){
   const size=Math.max(1,Math.round(users.length*settings.samplePercent/100));
   const take=Math.min(size,users.length>1?users.length-1:1);
   const sorted=[...users].sort((a,b)=>stableBucket(`${id}:sample:${a}`)-stableBucket(`${id}:sample:${b}`)||a.localeCompare(b));
   for(const [position,userId] of sorted.entries()){
    const isSample=position<take,variantId=variants[index].id;
    member.run(id,userId,isSample?"sample":"reserve",isSample?variantId:null);
    if(!isSample)continue;
    const dueAt=campaignExperimentDueAt(campaign,getUser(userId)!,started,true);
    if(dueAt>lastDue)lastDue=dueAt;
    enqueueCampaignJob(campaign,userId,dueAt,{},`${id}:sample`,undefined,{experimentId:id,phase:"sample",variantId});
    sampled++;
   }
  }
  if(sampled===treatmentCount)throw new Error("Increase the eligible audience so some recipients remain for the winner.");
  const writeEvent=conn.prepare("INSERT INTO message_events VALUES(?,?,?,?,?,?,?)");
  for(const userId of holdouts){
   member.run(id,userId,"holdout",null);
   const dueAt=campaignExperimentDueAt(campaign,getUser(userId)!,started,true);
   writeEvent.run(uid("evt"),campaign.id,campaign.channel,userId,"control",dueAt,JSON.stringify({
    runId:id,campaignExperimentId:id,campaignExperimentPhase:"holdout",workspaceId:String(campaign.config.workspaceId??"local"),
   }));
  }
  const closes=new Date(Date.parse(lastDue)+settings.hours*3600000).toISOString();
  conn.prepare("INSERT INTO campaign_experiments VALUES (?,?,?,?,NULL,'Testing',?,NULL)").run(id,campaign.id,started,closes,JSON.stringify(campaign));
  conn.prepare("UPDATE campaigns SET status='Active',edited_at=? WHERE id=?").run(started,campaign.id);
  conn.prepare("INSERT INTO execution_runs VALUES (?,?,?,?,?,?,?,?)").run(id,campaign.id,"scheduled",eligible.length,0,0,started,JSON.stringify({queued:sampled,experimentId:id}));
  audit("campaign",campaign.id,"winning_variant_started",{experimentId:id,sampled,held:treatmentCount-sampled,control:holdouts.length,closeAt:closes});
  return {campaign:getCampaign(campaign.id),run:{id,eligible:eligible.length,delivered:0,failed:0,queued:sampled}};
 });
}

function advanceCampaignExperiments(at:string,limit:number){
 return workspaceTransaction(()=>{
  const conn=db();
  const expired=new Date(Date.parse(at)-30*60000).toISOString();
  // A crash between submission and receipt persistence has an unknown outcome. Never release that recipient a second time.
  conn.prepare(`UPDATE resources SET status=CASE WHEN EXISTS(
    SELECT 1 FROM message_events e WHERE e.campaign_id=json_extract(resources.data_json,'$.campaignId')
      AND json_extract(e.data_json,'$.runtimeDispatchId')=resources.id
  ) THEN 'Completed' ELSE 'Needs review' END,updated_at=?
   WHERE type='campaign-jobs' AND status='Processing' AND updated_at<?
     AND json_extract(data_json,'$.experimentId') IS NOT NULL`).run(at,expired);
  const experiments=conn.prepare(`SELECT * FROM campaign_experiments WHERE state='Rolling out'
    OR (state='Testing' AND scheduled_close_at<=?) ORDER BY scheduled_close_at,id LIMIT ?`).all(at,Math.min(20,limit)) as CampaignExperiment[];
  const jobs=conn.prepare(`SELECT status,MAX(json_extract(data_json,'$.completedAt')) AS lastAt FROM resources WHERE type='campaign-jobs'
    AND json_extract(data_json,'$.experimentId')=? AND json_extract(data_json,'$.phase')=? GROUP BY status`);
  const setState=conn.prepare("UPDATE campaign_experiments SET state=? WHERE id=?");
  let affected=0;
  for(const experiment of experiments){
   if(getCampaign(experiment.campaign_id)?.status!=="Active"){setState.run("Cancelled",experiment.id);continue;}
   const draft=JSON.parse(experiment.draft_json) as CampaignRecord;
   const settings=winningVariantSettings(draft);
   let result=experiment.result_json?JSON.parse(experiment.result_json).result as ReturnType<typeof selectWinningVariant>:null;
   if(experiment.state==="Testing"){
    const sample=jobs.all(experiment.id,"sample") as Array<{status:string;lastAt:string}>;
    if(sample.some(row=>["Pending","Processing"].includes(row.status)))continue;
    const lastAt=sample.filter(row=>row.status==="Completed").map(row=>row.lastAt).sort().at(-1);
    const closeAt=lastAt?new Date(Date.parse(lastAt)+settings.hours*3600000).toISOString():experiment.scheduled_close_at;
    if(closeAt>at){conn.prepare("UPDATE campaign_experiments SET scheduled_close_at=? WHERE id=?").run(closeAt,experiment.id);continue;}
    const variants=experimentFacts(conn,experiment,draft,closeAt);
    result=selectWinningVariant(variants,settings.fallback);
    conn.prepare("UPDATE campaign_experiments SET state=?,closed_at=?,result_json=? WHERE id=?")
      .run(result.winnerId?"Rolling out":"Paused",closeAt,JSON.stringify({result,variants}),experiment.id);
    audit("campaign",experiment.campaign_id,"winning_variant_decided",{experimentId:experiment.id,...result});
    affected++;
   }
   if(!result?.winnerId)continue;
   const upcoming=conn.prepare(`SELECT user_id FROM campaign_experiment_members WHERE experiment_id=? AND group_name='reserve'
      AND released=0 ORDER BY user_id LIMIT ?`).all(experiment.id,Math.min(limit,500)) as Pick<ExperimentMember,"user_id">[];
   for(const {user_id:userId} of upcoming){
    const user=getUser(userId);
    if(user)enqueueCampaignJob(draft,userId,campaignExperimentDueAt(draft,user,at,false),{},`${experiment.id}:rollout`,undefined,{
     experimentId:experiment.id,phase:"rollout",variantId:result.winnerId,
    });
    conn.prepare("UPDATE campaign_experiment_members SET released=1 WHERE experiment_id=? AND user_id=?").run(experiment.id,userId);
   }
   if(!upcoming.length&&!jobs.all(experiment.id,"rollout").some(row=>["Pending","Processing"].includes(String(row.status))))setState.run("Completed",experiment.id);
  }
  return affected;
 });
}
function campaignReentryBlocked(campaign: CampaignRecord,userId: string,at: string) {
 const cutoff=new Date(Date.parse(at)-campaignReentryMs(campaign)).toISOString();
 return Boolean(db().prepare(`
   SELECT 1 FROM message_events WHERE campaign_id=? AND user_id=? AND created_at>? AND created_at<=?
     AND event_type IN ('accepted','delivered','available','control')
     AND json_extract(data_json,'$.runId') IS NOT NULL AND ${audienceRealEventSQL("message_events")}
   LIMIT 1
 `).get(campaign.id,userId,cutoff,at));
}

function enqueueCampaignTrigger(campaign: CampaignRecord,userId: string,dueAt: string,properties: Record<string,unknown>,key: string,triggeredAt?:string) {
 if(!campaignOptimizationEnabled(campaign))return enqueueCampaignJob(campaign,userId,dueAt,properties,key,triggeredAt);
 return workspaceTransaction(()=>{
  if(campaignReentryBlocked(campaign,userId,now()) || db().prepare(`SELECT 1 FROM resources
    WHERE type='campaign-jobs' AND status IN ('Pending','Processing') AND json_extract(data_json,'$.campaignId')=?
      AND json_extract(data_json,'$.userId')=? LIMIT 1`).get(campaign.id,userId))return null;
  return enqueueCampaignJob(campaign,userId,dueAt,properties,key,triggeredAt);
 });
}

function enqueueNextCampaignOccurrence(campaign:CampaignRecord,user:UserRecord,at:string,zone:string) {
 const delivery=objectValue(campaign.config.delivery);
 if(campaign.schedule!=="One time"||!delivery.frequency||delivery.frequency==="One time")return;
 const dueAt=nextAllowedDeliveryTime(nextScheduledTime(withIntelligentTimingData(campaign),new Date(at),user.attributes,true),delivery,zone);
 enqueueCampaignJob(campaign,user.id,dueAt.toISOString());
}

function activateCampaignSchedule(campaign:CampaignRecord):CampaignLaunchResult{
 const effective=withIntelligentTimingData(campaign),query=configuredAudienceSQL(campaign),users=db().prepare(`SELECT u.id FROM users u WHERE ${query.sql}`).all(...query.values) as {id:string}[];let queued=0;
 if(campaign.schedule!=="Action-based"&&campaign.schedule!=="API-triggered")for(const {id} of users){if(!isCampaignUserEligible(campaign,id))continue;const user=getUser(id)!;if(enqueueCampaignJob(campaign,id,nextAllowedDeliveryTime(nextScheduledTime(effective,new Date(),user.attributes),objectValue(effective.config?.delivery),String(user.attributes.time_zone??user.attributes.timezone??objectValue(effective.config?.delivery).timezone??"UTC")).toISOString()))queued++;}
 const id=uid("run"),timestamp=now();db().prepare("INSERT INTO execution_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id,campaign.id,"scheduled",users.length,0,0,timestamp,JSON.stringify({queued,schedule:campaign.schedule}));db().prepare("UPDATE campaigns SET status='Active',edited_at=? WHERE id=?").run(timestamp,campaign.id);audit("campaign",campaign.id,"schedule_activated",{queued});return{campaign:getCampaign(campaign.id),run:{id,eligible:users.length,delivered:0,failed:0,queued}};
}
export function triggerCampaign(id:string,userIds:string[],properties:Record<string,unknown>={}){const campaign=getCampaign(id);if(!campaign||campaign.status!=="Active"||campaign.schedule!=="API-triggered")throw new Error("Choose an active API-triggered Campaign.");if(!userIds.length||userIds.length>1000)throw new Error("Provide 1–1,000 user IDs.");let queued=0;const requestId=uid("trigger");for(const userId of [...new Set(userIds)])if(getUser(userId)&&isCampaignUserEligible(campaign,userId)&&enqueueCampaignTrigger(campaign,userId,now(),properties,requestId))queued++;return{queued,requestId};}
async function processPendingCampaignJobs(limit: number, at: string, optedInOnly = false) {
 await processContentTasks(at,limit);
 advanceCampaignExperiments(at,limit);
 const due=listResources("campaign-jobs").filter(r=>r.status==="Pending"&&String(r.data.dueAt)<=at&&(!optedInOnly||(()=>{
   const campaign=getCampaign(String(r.data.campaignId));
   return Boolean(r.data.experimentId)||campaignUsesPriority(campaign)||Boolean(campaign&&campaignOptimizationEnabled(campaign));
 })())).sort((a,b)=>String(a.data.dueAt).localeCompare(String(b.data.dueAt))||a.id.localeCompare(b.id)).slice(0,Math.min(100,Math.max(1,limit))),results:Array<{id:string;status:string;error?:string}>=[];
 for(const job of due){
  const active=getCampaign(String(job.data.campaignId)),userId=String(job.data.userId),user=getUser(userId);
  const experiment=job.data.experimentId&&active?getCampaignExperiment(db(),active.id):undefined;
  const phase=job.data.phase;
  const experimentAttempt=experiment&&experiment.id===job.data.experimentId
   && (phase==="sample"&&experiment.state==="Testing"||phase==="rollout"&&experiment.state==="Rolling out")
   ? {experimentId:experiment.id,phase,variantId:String(job.data.variantId),at,jobId:job.id} as CampaignExperimentDelivery & {at:string;jobId:string}
   : undefined;
  const campaign=experimentAttempt?JSON.parse(experiment!.draft_json) as CampaignRecord:active;
  const adaptive=Boolean(campaign&&campaignOptimizationEnabled(campaign));
  const claimed=db().prepare(`UPDATE resources SET status='Processing',updated_at=? WHERE id=? AND status='Pending'
    AND (?=0 OR NOT EXISTS (SELECT 1 FROM resources WHERE type='campaign-jobs' AND status='Processing'
      AND json_extract(data_json,'$.campaignId')=? AND json_extract(data_json,'$.userId')=?))`)
    .run(at,job.id,Number(adaptive),String(job.data.campaignId),userId);
  if(!claimed.changes)continue;
  try{
   if(!campaign||active?.status!=="Active"||!user||job.data.experimentId&&!experimentAttempt){updateResource(job.id,{status:"Cancelled"});continue;}
   const d=objectValue(campaign.config.delivery);
   if(campaign.schedule!=="API-triggered"&&d.endEnabled&&!isWithinCampaignDuration(campaign,new Date(at))){
    updateResource(job.id,{status:"Expired"});continue;
   }
   const zone=String(user.attributes.time_zone??user.attributes.timezone??d.timezone??"UTC");
   const quietActive=inQuietHours(new Date(at),d,["Company time","User local time"].includes(zone)?"UTC":zone);
   if(quietActive){
    const workspaceId=String(campaign.config.workspaceId??'local'),policy=frequencyPolicy({...campaign.config,...d});
    const eligible=isCampaignUserEligible(campaign,userId);
    const cap=eligible?reserveFrequencyDispatch({workspaceId,userId,entityType:'campaign',entityId:campaign.id,
     channel:campaign.channel,dispatchId:job.id,timestamp:at,obey:policy.frequencyCapping,count:false}):{allowed:true,cappedRuleIds:[]};
    if(!cap.allowed){
     updateResource(job.id,{status:'Frequency capped',data:{...job.data,completedAt:at,cappedRuleIds:cap.cappedRuleIds}});
     db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),campaign.id,campaign.channel,userId,'frequency_capped',at,JSON.stringify({workspaceId,jobId:job.id,cappedRuleIds:cap.cappedRuleIds}));
     enqueueNextCampaignOccurrence(campaign,user,at,zone);
     results.push({id:job.id,status:'Frequency capped'});continue;
    }
   }
   if(quietActive&&campaign.schedule==='API-triggered'){
    updateResource(job.id,{status:'Quiet hours skipped',data:{...job.data,completedAt:at}});
    results.push({id:job.id,status:'Quiet hours skipped'});continue;
   }
   if(quietActive||workspaceRateLimited(at,0,String(campaign.config.workspaceId??'local'))){updateResource(job.id,{status:"Pending",data:{...job.data,originalDueAt:job.data.originalDueAt??job.data.dueAt,dueAt:new Date(Date.parse(at)+15*60000).toISOString()}});results.push({id:job.id,status:"Deferred"});continue;}
   if(adaptive&&campaignReentryBlocked(campaign,userId,at)){
    updateResource(job.id,{status:"Re-eligibility skipped",data:{...job.data,completedAt:at}});
    enqueueNextCampaignOccurrence(campaign,user,at,zone);
    results.push({id:job.id,status:"Re-eligibility skipped"});continue;
   }
   const priorityJob=campaignUsesPriority(campaign)?job:undefined;
   const result=await launchCampaign(campaign.id,campaign.id,{...campaign,status:"Draft",config:{...campaign.config,triggerProperties:job.data.triggerProperties,...(campaign.channel==="kakao"?{runtimeDispatchId:job.id}:{}),cardSentAt:job.data.triggeredAt??job.data.originalDueAt??job.data.dueAt,delivery:{...d,quietHours:false}}},userId,undefined,priorityJob?{job:priorityJob,at}:undefined,adaptive?{jobId:job.id,at}:undefined,experimentAttempt,undefined,job.id);
   if(result.run.waiting||result.run.reconciliation){
    updateResource(job.id,{status:'Waiting for content',data:{...job.data,run:result.run}});
    results.push({id:job.id,status:'Waiting for content'});continue;
   }
   const originalDueAt=String(job.data.originalDueAt??job.data.dueAt);
   const retryAt=result.run.priorityBlock?nextPriorityRetry(originalDueAt,at,Number(d.priorityRetryDays??0),zone):
    experimentAttempt&&result.run.deferred?new Date(Date.parse(at)+15*60000).toISOString():null;
   const status=retryAt?"Pending":result.run.priorityBlock?"Priority skipped":"Completed";
   updateResource(job.id,{status,data:{...job.data,originalDueAt,...(retryAt?{dueAt:retryAt}:{completedAt:at}),run:result.run}});
   if(result.run.priorityBlock)recordPriorityDecision({workspaceId:String(campaign.config.workspaceId??"local"),entityType:"campaign",entityId:campaign.id,channel:campaign.channel,userId,dispatchId:job.id,at,jobId:job.id,block:result.run.priorityBlock,retryAt});
   if(retryAt){results.push({id:job.id,status:"Priority retry"});continue;}
   if(result.run.delivered&&result.run.waiting===undefined)db().prepare("UPDATE campaigns SET sent=sent+? WHERE id=?").run(result.run.delivered,campaign.id);
   enqueueNextCampaignOccurrence(campaign,user,at,zone);results.push({id:job.id,status});
  }catch(e){updateResource(job.id,{status:"Failed",data:{...job.data,error:e instanceof Error?e.message:"Delivery failed.",completedAt:now()}});results.push({id:job.id,status:"Failed",error:e instanceof Error?e.message:"Delivery failed."});}
 }
 return{processed:results.length,results};
}
export async function processCampaignJobs(limit=100){
 const audienceMerges=processScheduledAudienceMerges(),resumedCanvasSteps=processDueCanvasSteps(now());
 return{...await processPendingCampaignJobs(limit,now()),webhookRetries:await processWebhookRetries(limit),audienceMerges,resumedCanvasSteps,canvasSms:await processCanvasSmsDeliveries(limit)};
}
export function sdkCampaignMessages(userId:string){
  const user=getUser(userId);if(!user)return{banners:[],content_cards:[],in_app_messages:[]};const profile={...user.attributes,first_name:user.firstName,email:user.email,user_id:user.id};
  for(const campaign of runtimeActiveCampaigns().filter(c=>c.channel==="content")){
    if(!isCampaignUserEligible(campaign,userId))continue;
    const sent=db().prepare("SELECT created_at,data_json FROM message_events WHERE campaign_id=? AND user_id=? AND channel='content' AND event_type='available' ORDER BY created_at DESC LIMIT 1").get(campaign.id,userId) as {created_at:string;data_json:string}|undefined;
    if(!sent)continue;
    const data=parseJson(sent.data_json,{} as Record<string,unknown>),variants=campaignVariants(campaign),index=Math.max(0,variants.findIndex(variant=>variant.id===data.variantId));
    const draft=variantDraft(campaign,index),sentAt=String(data.cardSentAt??sent.created_at);
    if(data.campaignOptimizationId)draft.config={...draft.config,campaignOptimizationId:data.campaignOptimizationId,runtimeDispatchId:data.runtimeDispatchId};
    if(objectValue(draft.config.channelValues).creationMode==="launch"||Date.parse(contentCardExpiresAt(draft,sentAt))<=Date.now())continue;
    try{
      const personalized={...profile,event_properties:data.cardTriggerProperties,api_trigger_properties:data.cardTriggerProperties};
      materializeSdkMessage(draft,userId,compileContentCard(draft,personalized,smsWorkspaceVariables(String(draft.config.workspaceId??'local'),personalized,campaign.id)),campaign.id,variants[index].id,true,sentAt);
    }catch{ /* A card whose personalization fails is unavailable for this profile. */ }
  }
  const priority:Record<string,number>={High:0,Medium:1,Normal:1,Low:2},rows=listResources("sdk-messages").filter(r=>r.data.userId===userId&&r.status==="Available"&&(!r.data.expiresAt||new Date(String(r.data.expiresAt)).getTime()>Date.now()));
  const eligible=rows.filter(r=>{
   const campaign=getCampaign(String(r.data.campaignId));if(campaign)return campaign.status==='Active'&&isCampaignUserEligible(campaign,userId);
   const canvas=getCanvas(String(r.data.canvasId??r.data.campaignId));if(!canvas||canvas.workspaceId!==String(userProfileWorkspace(user)))return false;
   if(r.data.test===true)return String(r.data.workspaceId)===canvas.workspaceId;
   if(canvasRuntimeUserExited(canvas.id,userId,typeof r.data.canvasRunId==='string'?r.data.canvasRunId:undefined))return false;
   if(canvas.status!=='Active'||!user.reachable||heldByGlobalControl(userId,globalControlSettings(canvas.workspaceId),canvas.tags)||audienceSuppressionMatches(userId,{workspaceId:canvas.workspaceId,channel:String(r.data.channel),tags:canvas.tags}).length)return false;
   const delivery=canvasDeliverySettings(objectValue(r.data.deliverySettings));return !delivery.deliveryValidationEnabled||canvasStepAudienceMatches({segmentIds:delivery.deliverySegmentIds,filterGroups:delivery.deliveryFilterGroups},user,canvas.workspaceId);
  });
  const sorted = eligible.map(row => {
    if (row.data.channel !== "iam" || row.data.test) return row;
    const campaign = getCampaign(String(row.data.campaignId));
    const canvas = campaign ? null : canvasResource(String(row.data.canvasId ?? row.data.campaignId));
    const node = canvas ? canvasGraph(canvas).nodes.find(node => node.id === row.data.nodeId) : undefined;
    const delivery = objectValue(campaign?.config.delivery ?? canvasMessageConfigs(node?.config).find(config=>config.channel==="iam")?.delivery);
    return { ...row, data: { ...row.data, priority: delivery.iamPriority ?? row.data.priority, order: delivery.iamOrder ?? row.data.order } };
  }).sort((a,b)=>(priority[String(a.data.priority)]??1)-(priority[String(b.data.priority)]??1)||Number(a.data.order)-Number(b.data.order));
  return{banners:sorted.filter(r=>r.data.channel==="banner"),content_cards:sorted.filter(r=>r.data.channel==="content").sort((a,b)=>Number(b.data.pinned)-Number(a.data.pinned)),in_app_messages:sorted.filter(r=>r.data.channel==="iam").slice(0,1)};
}

export function sdkWorkspaceBanners(user: UserRecord) {
  const dismissed = db().prepare("SELECT json_extract(data_json,'$.bannerId') AS bannerId FROM resources WHERE type='banner-dismissals' AND json_extract(data_json,'$.userId')=?").all(user.id) as Array<{ bannerId: string }>;
  const hidden = new Set(dismissed.map(row => row.bannerId));
  return listResources("banners").filter(banner => banner.status === "Active"
    && String(banner.data.workspaceId ?? "local") === userProfileWorkspace(user)
    && !hidden.has(banner.id)
    && (!banner.data.expiresAt || Date.parse(String(banner.data.expiresAt)) > Date.now()))
    .sort((a, b) => Number(b.data.priority ?? 0) - Number(a.data.priority ?? 0));
}

export function sdkMessageReceipt(userId:string,messageId:string,event:string){
 const message=getResource(messageId),user=getUser(userId);
 if (message?.type === "banners" && event === "dismissed" && user && String(message.data.workspaceId ?? "local") === userProfileWorkspace(user)) {
   return workspaceTransaction(() => {
     const existing = db().prepare("SELECT 1 FROM resources WHERE type='banner-dismissals' AND json_extract(data_json,'$.bannerId')=? AND json_extract(data_json,'$.userId')=? LIMIT 1").get(message.id, user.id);
     if (!existing && message.status === "Active") {
       const workspaceId = userProfileWorkspace(user);
       createResource({ type: "banner-dismissals", name: message.name, status: "Dismissed", data: { bannerId: message.id, userId: user.id, workspaceId } });
       db().prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)").run(uid("evt"), message.id, "banner", user.id, event, now(),
         JSON.stringify({ bannerId: message.id, placement: message.data.placement, sdkEvent: event, workspaceId }));
     }
     return { recorded: true, event };
   });
 }
 if(!message||!user||message.type!=='sdk-messages'||message.data.userId!==userId)throw new Error('Message not found for this user.');
 const canvas=getCanvas(String(message.data.canvasId??message.data.campaignId));if(canvas&&canvas.workspaceId!==String(userProfileWorkspace(user)))throw new Error('Message not found in this workspace.');
 if(canvas&&message.data.test!==true)canvasRuntimeUserExited(canvas.id,userId,typeof message.data.canvasRunId==='string'?message.data.canvasRunId:undefined);
 if(!['impression','read','clicked','dismissed'].includes(event))throw new Error('Unsupported message receipt.');
 if(event==='dismissed')updateResource(message.id,{status:'Dismissed'});
 const eventType=event==='impression'?'delivered':event==='read'?'opened':event,ownerId=String(message.data.campaignId),channel=String(message.data.channel);
 const duplicate=db().prepare("SELECT id FROM message_events WHERE campaign_id=? AND user_id=? AND event_type=? AND json_extract(data_json,'$.sdkMessageId')=?").get(ownerId,userId,eventType,message.id);
 if(!duplicate){const id=uid('evt'),at=now(),data={workspaceId:String(message.data.workspaceId??userProfileWorkspace(user)),runtimeDispatchId:message.data.runtimeDispatchId,campaignOptimizationId:message.data.campaignOptimizationId,decisioning:message.data.decisioning,sdkMessageId:message.id,sdkEvent:event,variantId:message.data.variantId,test:message.data.test===true,...(canvas?{canvasId:canvas.id,nodeId:message.data.nodeId,canvasRunId:message.data.canvasRunId,workspaceId:canvas.workspaceId}:{})};db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(id,ownerId,channel,userId,eventType,at,JSON.stringify(data));ingestCanvasMessageFact({id,ownerId,channel,userId,event:eventType,at,data});}
 return{recorded:true,event:eventType};
}

export function submitSdkSurvey(userId: string, messageId: string, answer: unknown) {
  return workspaceTransaction(() => {
    const message = getResource(messageId);
    const variant = message?.data.payload as InAppVariant | undefined;
    const user = getUser(userId);
    if (!user || message?.type !== "sdk-messages" || message.data.channel !== "iam" || message.data.userId !== userId || variant?.editorMode !== "survey" || !variant.survey) throw new Error("Survey message not found for this user.");
    const ownerId = String(message.data.campaignId);
    const canvas = message.data.canvasId ? getCanvas(String(message.data.canvasId)) : null;
    const campaign = canvas ? null : getCampaign(ownerId);
    const workspaceId = String(canvas?.workspaceId ?? campaign?.config.workspaceId ?? "local");
    if ((!canvas && !campaign) || userProfileWorkspace(user) !== workspaceId) throw new Error("Survey message not found for this workspace.");
    const labels = surveyAnswerLabels(variant.survey, answer);
    const alreadySubmitted = db().prepare("SELECT 1 FROM resources WHERE type='survey-responses' AND json_extract(data_json,'$.messageId')=? LIMIT 1").get(message.id);
    if (alreadySubmitted) return { recorded: true, message: variant.survey.confirmationTitle };
    const test = message.data.test === true;
    const runId = typeof message.data.canvasRunId === "string" ? message.data.canvasRunId : undefined;
    if (message.status !== "Available" || message.data.expiresAt && Date.parse(String(message.data.expiresAt)) <= Date.now() || !test && ((canvas?.status ?? campaign?.status) !== "Active" || canvas && canvasRuntimeUserExited(canvas.id, userId, runId))) throw new Error("This survey is no longer available.");
    createResource({ type: "survey-responses", name: variant.survey.title, status: "Recorded", data: {
      messageId: message.id, userId, surveyId: variant.id, answers: labels, workspaceId, test,
      ...(canvas ? { canvasId: canvas.id, stepId: message.data.nodeId } : { campaignId: ownerId }),
    } });
    updateResource(message.id, { status: "Dismissed" });
    const id = uid("evt"), at = now();
    const data = { sdkMessageId: message.id, variantId: variant.id, surveyId: variant.id, workspaceId, test, ...(canvas ? { canvasId: canvas.id, nodeId: message.data.nodeId, canvasRunId: runId } : {}) };
    db().prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)").run(id, ownerId, "iam", userId, "survey_submitted", at, JSON.stringify(data));
    if (!test) ingestCanvasMessageFact({ id, ownerId, userId, channel: "iam", event: "survey_submitted", at, data });
    return { recorded: true, message: variant.survey.confirmationTitle };
  });
}

function mapUser(row: Record<string, unknown>): UserRecord {
  return { id: String(row.id), email: String(row.email), firstName: String(row.first_name), country: String(row.country), lifecycle: String(row.lifecycle), subscribed: Boolean(row.subscribed), emailSubscriptionStatus: String(row.email_subscription_status ?? (row.subscribed ? "subscribed" : "unsubscribed")) as UserRecord["emailSubscriptionStatus"], reachable: Boolean(row.reachable), attributes: parseJson(String(row.attributes_json), {}) };
}

export function searchUsers(query = "", start = 0, limit = 20, workspaceId?: string) {
  const offset = Number.isFinite(start) ? Math.max(0, Math.floor(start)) : 0;
  const pageSize = Number.isFinite(limit) ? Math.min(1000, Math.max(1, Math.floor(limit))) : 20;
  const term = query.trim().toLowerCase();
  const condition = `(instr(lower(id), ?) > 0 OR instr(lower(email), ?) > 0 OR instr(lower(first_name), ?) > 0)${workspaceId === undefined ? "" : ` AND ${audienceProfileWorkspaceSQL("u")} = ?`}`;
  const args = workspaceId === undefined ? [term, term, term] : [term, term, term, workspaceId];
  const total = (db().prepare(`SELECT count(*) AS count FROM users u WHERE ${condition}`).get(...args) as { count: number }).count;
  const rows = db().prepare(`SELECT * FROM users u WHERE ${condition} ORDER BY CAST(SUBSTR(id, 6) AS INTEGER),id LIMIT ? OFFSET ?`).all(...args, pageSize, offset) as Record<string, unknown>[];
  return { data: rows.map(row => ({ ...mapUser(row), globalControlGroup: userGlobalCohort(String(row.id), globalControlSettings(String(userProfileWorkspace(mapUser(row))))) === "control" })), total, start: offset, limit: pageSize };
}

export function workspacePreviewUser(workspaceId: string, identifier?: string) {
  const condition = identifier ? "AND (id = ? OR lower(email) = lower(?))" : "AND reachable = 1";
  const order = identifier ? "CASE WHEN id = ? THEN 0 ELSE 1 END,id" : "random()";
  const args = identifier ? [workspaceId, identifier, identifier, identifier] : [workspaceId];
  const row = db().prepare(`SELECT * FROM users u WHERE ${audienceProfileWorkspaceSQL("u")} = ? ${condition} ORDER BY ${order} LIMIT 1`).get(...args) as Record<string, unknown> | undefined;
  return row ? mapUser(row) : null;
}

export function workspaceLandingLeadByEmail(workspaceId: string, email: string) {
  const row = db().prepare(`SELECT * FROM users u WHERE ${audienceProfileWorkspaceSQL("u")} = ?
    AND lower(email) = lower(?) AND id GLOB 'lead_*' AND json_type(attributes_json,'$.source_landing_page') = 'text'
    ORDER BY id LIMIT 1`).get(workspaceId, email) as Record<string, unknown> | undefined;
  return row ? mapUser(row) : null;
}

export function listUserAttributeNames(workspaceId='local') {
  const rows = db().prepare(`SELECT attributes_json FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=?`).all(workspaceId) as Array<{ attributes_json: string }>;
  return [...new Set(rows.flatMap(row => Object.keys(parseJson<Record<string, unknown>>(row.attributes_json, {}))))].sort((left, right) => left.localeCompare(right));
}

export function setUserSubscription(id: string, subscribed: boolean) {
  return setUserEmailSubscriptionStatus(id, subscribed ? "subscribed" : "unsubscribed");
}

export function setUserEmailSubscriptionStatus(id: string, status: UserRecord["emailSubscriptionStatus"]) {
  const before=getUser(id);
  const result = db().prepare("UPDATE users SET subscribed = ?, email_subscription_status = ? WHERE id = ?").run(status === "unsubscribed" ? 0 : 1, status, id);
  if (!result.changes) return null;
  audit("user", id, "subscription_changed", { status });
  const row = db().prepare("SELECT * FROM users WHERE id = ?").get(id) as Record<string, unknown>;
  const after=mapUser(row);
  if(before)for(const event of canvasProfileRuntimeChanges(before,after,{id:uid('profile_change'),workspaceId:String(userProfileWorkspace(after)),userId:id,at:now(),updateSource:'api'}))ingestCanvasRuntimeEvent(event);
  return after;
}

const userField = (row: Record<string, string>, ...keys: string[]) => {
  for (const key of keys) {
    const value = row[key] ?? row[key.replace(/_/g, " ")] ?? row[key.replace(/_/g, "-")];
    if (value) return value.trim();
  }
  return "";
};

function audienceProfileWorkspaceSQL(alias:string){return `COALESCE(json_extract(${alias}.attributes_json,'$.workspaceId'),json_extract(${alias}.attributes_json,'$.workspace_id'),'local')`;}
function userProfileWorkspace(user:UserRecord){return user.attributes.workspaceId??user.attributes.workspace_id??'local';}
export function importUsers(rows: Array<Record<string, string>>,workspaceId='local') {return workspaceTransaction(()=>importUserRows(rows,workspaceId));}
function importUserRows(rows: Array<Record<string,string>>,workspaceId:string) {
  const insert = db().prepare("INSERT OR IGNORE INTO users (id, email, first_name, country, lifecycle, subscribed, reachable, attributes_json, email_subscription_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const now = Date.now();
  const userIds=new Set<string>();
  let imported = 0;
  let skipped = 0;
  rows.forEach((row, index) => {
    const id = userField(row, "id", "user_id", "external_id") || `user_import_${now}_${index + 1}`;
    const existing=getUser(id);if(existing&&userProfileWorkspace(existing)!==workspaceId)throw new Error('This user ID belongs to another workspace; import it with a distinct user ID.');
    if([row.workspaceId,row.workspace_id].some(value=>value!==undefined&&value!==workspaceId))throw new Error('Import rows must belong to the selected workspace.');
    const email = userField(row, "email");
    const firstName = userField(row, "first_name") || "Imported user";
    const country = userField(row, "country") || "US";
    const lifecycle = userField(row, "lifecycle", "segment") || "All Users";
    const subscribed = Number(!/^(false|0|no|unsubscribed)$/i.test(userField(row, "subscribed")));
    const importedStatus = userField(row, "email_subscription_status").replaceAll("-", "_");
    const emailStatus = ["opted_in", "subscribed", "unsubscribed"].includes(importedStatus) ? importedStatus : subscribed ? "subscribed" : "unsubscribed";
    const reachable = Number(!/^(false|0|no|unreachable)$/i.test(userField(row, "reachable")));
    const attributes: Record<string, string> = {};
    for (const [key, value] of Object.entries(row)) if (!["id", "user_id", "external_id", "email", "first_name", "country", "lifecycle", "segment", "subscribed", "reachable", "email_subscription_status"].includes(key) && value) attributes[key] = value.trim();
    if(workspaceId!=='local')attributes.workspaceId=workspaceId;
    const result = insert.run(id, email, firstName, country, lifecycle, emailStatus === "unsubscribed" ? 0 : 1, reachable, JSON.stringify(attributes), emailStatus);
    if(getUser(id))userIds.add(id);
    if (result.changes) { imported += 1; audit("user", id, "imported", { email }); } else skipped += 1;
  });
  return { imported, skipped, userIds:[...userIds] };
}

export function validateSubscriptionCapabilities(value:unknown):{sms:boolean;mms:boolean;rcs:boolean}{
 if(value===undefined)return{sms:true,mms:false,rcs:false};
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(key=>!["sms","mms","rcs"].includes(key))||["sms","mms","rcs"].some(key=>typeof (value as Record<string,unknown>)[key]!=="boolean"))throw new Error("Capabilities must contain boolean sms, mms and rcs values.");
 return value as {sms:boolean;mms:boolean;rcs:boolean};
}
function subscriptionGroupCapabilities(id:string){const saved=getResource(`subscription-capabilities:${id}`);return saved?validateSubscriptionCapabilities(saved.data):{sms:true,mms:false,rcs:false};}
function saveSubscriptionCapabilities(id:string,value:{sms:boolean;mms:boolean;rcs:boolean}){db().prepare("INSERT INTO resources VALUES (?, 'subscription-group-capabilities', ?, 'Active', 'Subscription channel capabilities', ?, ?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json,updated_at=excluded.updated_at").run(`subscription-capabilities:${id}`,id,now(),JSON.stringify(value));}
function assertCampaignSubscriptionCapabilities(campaign:MessageDraft){
 if(campaign.channel==="whatsapp"&&whatsAppCampaignGroups(campaign).some(group=>!group))throw new Error("Select an active WhatsApp subscription group for each variant.");
 if(campaign.channel!=="sms")return;const group=subscriptionGroupForChannel(String(campaign.config?.subscriptionGroupId??""),"sms",String(campaign.config?.workspaceId??'local'));if(!group)throw new Error("Select an active subscription group for SMS.");const issues=subscriptionCapabilityIssues(campaign,group.capabilities);if(issues.length)throw new Error(issues.join(" "));}
function mapSubscriptionGroup(row: Record<string, unknown>): SubscriptionGroupRecord {
  return {
    id: String(row.id), name: String(row.name), description: String(row.description), channel: row.channel as SubscriptionChannel,
    status: row.status as "Active" | "Archived", createdAt: String(row.created_at), updatedAt: String(row.updated_at), subscriberCount: Number(row.subscriber_count ?? 0),capabilities:subscriptionGroupCapabilities(String(row.id)),
  };
}

export function listSubscriptionGroups(input: { q?: string; channel?: string; status?: string } = {}) {
  const clauses: string[] = ["1 = 1"]; const values: string[] = [];
  if (input.q?.trim()) { clauses.push("(lower(g.name) LIKE lower(?) OR lower(g.description) LIKE lower(?))"); values.push(`%${input.q.trim()}%`, `%${input.q.trim()}%`); }
  if (input.channel && input.channel !== "All channels") { clauses.push("g.channel = ?"); values.push(input.channel); }
  if (input.status && input.status !== "All statuses") { clauses.push("g.status = ?"); values.push(input.status); }
  const rows = db().prepare(`SELECT g.*, sum(CASE WHEN m.state = 'subscribed' THEN 1 ELSE 0 END) AS subscriber_count
    FROM subscription_groups g LEFT JOIN subscription_group_memberships m ON m.group_id = g.id
    WHERE ${clauses.join(" AND ")} GROUP BY g.id ORDER BY g.updated_at DESC, g.name COLLATE NOCASE ASC`).all(...values) as Record<string, unknown>[];
  return rows.map(mapSubscriptionGroup);
}

export function getSubscriptionGroup(id: string) {
  const row = db().prepare(`SELECT g.*, sum(CASE WHEN m.state = 'subscribed' THEN 1 ELSE 0 END) AS subscriber_count
    FROM subscription_groups g LEFT JOIN subscription_group_memberships m ON m.group_id = g.id WHERE g.id = ? GROUP BY g.id`).get(id) as Record<string, unknown> | undefined;
  return row ? mapSubscriptionGroup(row) : null;
}

function validateSubscriptionGroupName(name:string,workspaceId:string,exceptId?:string){
  if(listSubscriptionGroups().some(group=>group.id!==exceptId&&group.name.toLowerCase()===name.toLowerCase()&&audienceSubscriptionGroupWorkspace(group.id)===workspaceId))throw new Error("A subscription group with this name already exists in this workspace.");
}

export function createSubscriptionGroup(input: { name: string; description?: string; channel: SubscriptionChannel; capabilities?:unknown },workspaceId='local') { return workspaceTransaction(()=>{
  const capabilities=validateSubscriptionCapabilities(input.capabilities),name = input.name.trim();
  if (!name) throw new Error("Subscription group name is required.");
  validateSubscriptionGroupName(name,workspaceId);
  const record: SubscriptionGroupRecord = { id: uid("sg"), name, description: input.description?.trim() || "", channel: input.channel, status: "Active", createdAt: now(), updatedAt: now(), subscriberCount: 0 };
  db().prepare("INSERT INTO subscription_groups VALUES (?, ?, ?, ?, ?, ?, ?)").run(record.id, record.name, record.description, record.channel, record.status, record.createdAt, record.updatedAt);
  saveSubscriptionCapabilities(record.id,capabilities);record.capabilities=capabilities;
  audit("subscription_group", record.id, "created", { channel: record.channel }); return record;
});
}

export function updateSubscriptionGroup(id: string, patch: Partial<Pick<SubscriptionGroupRecord, "name" | "description" | "channel" | "status" | "capabilities">>,workspaceId='local') { return workspaceTransaction(()=>{
  const current = getSubscriptionGroup(id); if (!current) return null;
  if(audienceSubscriptionGroupWorkspace(id)!==workspaceId)throw new Error("Subscription group not found in this workspace.");
  const capabilities=patch.capabilities===undefined?current.capabilities:validateSubscriptionCapabilities(patch.capabilities);
  const next = { ...current, name: patch.name?.trim() || current.name, description: patch.description ?? current.description, channel: patch.channel ?? current.channel, status: patch.status ?? current.status, updatedAt: new Date(Math.max(Date.now(),Date.parse(current.updatedAt)+1)).toISOString() };
  validateSubscriptionGroupName(next.name,workspaceId,id);
  db().prepare("UPDATE subscription_groups SET name = ?, description = ?, channel = ?, status = ?, updated_at = ? WHERE id = ?").run(next.name, next.description, next.channel, next.status, next.updatedAt, id);
  if(capabilities)saveSubscriptionCapabilities(id,capabilities);
  audit("subscription_group", id, next.status === "Archived" ? "archived" : "updated", { channel: next.channel });
  return getSubscriptionGroup(id);
});
}

export function listSubscriptionMembers(groupId: string, input: { q?: string; state?: string; start?: number; limit?: number } = {}) {
  if (!getSubscriptionGroup(groupId)) return null;
  const clauses = ["m.group_id = ?"]; const values: (string | number)[] = [groupId];
  if (input.q?.trim()) { clauses.push("(lower(u.id) LIKE lower(?) OR lower(u.email) LIKE lower(?) OR lower(u.first_name) LIKE lower(?))"); values.push(`%${input.q.trim()}%`, `%${input.q.trim()}%`, `%${input.q.trim()}%`); }
  if (input.state && input.state !== "All statuses") { clauses.push("m.state = ?"); values.push(input.state); }
  const where = clauses.join(" AND ");
  const total = (db().prepare(`SELECT count(*) AS count FROM subscription_group_memberships m JOIN users u ON u.id = m.user_id WHERE ${where}`).get(...values) as { count: number }).count;
  const start = Math.max(0, Math.floor(input.start ?? 0)); const limit = Math.min(100, Math.max(1, Math.floor(input.limit ?? 20)));
  const rows = db().prepare(`SELECT u.*, m.state, m.updated_at AS membership_updated_at FROM subscription_group_memberships m JOIN users u ON u.id = m.user_id WHERE ${where} ORDER BY m.updated_at DESC, u.id LIMIT ? OFFSET ?`).all(...values, limit, start) as Record<string, unknown>[];
  return { data: rows.map(row => ({ ...mapUser(row), state: row.state as SubscriptionState, updatedAt: String(row.membership_updated_at) })), total, start, limit };
}

export function setSubscriptionMember(groupId: string, userId: string, state: SubscriptionState) {
  if (!getSubscriptionGroup(groupId) || !getUser(userId)) return null;
  if(audienceSubscriptionGroupWorkspace(groupId)!==String(userProfileWorkspace(getUser(userId)!)))throw new Error('The user and subscription group must belong to the same workspace.');
  const previous=db().prepare('SELECT state FROM subscription_group_memberships WHERE group_id=? AND user_id=?').get(groupId,userId) as {state:string}|undefined;
  const timestamp = now();
  db().prepare("INSERT INTO subscription_group_memberships VALUES (?, ?, ?, ?) ON CONFLICT(group_id,user_id) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at").run(groupId, userId, state, timestamp);
  audit("subscription_group", groupId, "member_subscription_changed", { userId, state });
  if(previous?.state!==state)ingestCanvasRuntimeEvent({id:uid('membership_change'),workspaceId:audienceSubscriptionGroupWorkspace(groupId),userId,at:timestamp,kind:'subscription_group',subscriptionGroupId:groupId,subscriptionType:getSubscriptionGroup(groupId)!.channel.toLowerCase(),subscriptionState:state,previousValue:previous?.state,value:state,updateSource:'api'});
  return { groupId, userId, state, updatedAt: timestamp };
}

function mapPreferenceCenter(row: Record<string, unknown>): PreferenceCenterRecord {
  return {
    id: String(row.id), name: String(row.name), description: String(row.description), groupIds: parseJson(String(row.group_ids_json), []),
    status: row.status as PreferenceCenterRecord["status"], updatedAt: String(row.updated_at),
    config: normalizePreferenceCenterConfig(parseJson(String(row.config_json ?? "{}"), {})), version: Number(row.version ?? 1),
    publishedVersion: row.published_version == null ? null : Number(row.published_version),
  };
}

function preferenceCenterWorkspace(config:PreferenceCenterConfig){return String((config as unknown as Record<string,unknown>).workspaceId??'local');}
function validatePreferenceCenterSelection(name:string,groupIds:string[],config:PreferenceCenterConfig){
 if(!name.trim()||name.length>280)throw new Error('Preference center name is required (maximum 280 characters).');
 if(!Array.isArray(groupIds)||groupIds.some(id=>typeof id!=='string'||!id)||new Set(groupIds).size!==groupIds.length)throw new Error('Choose valid, unique subscription groups.');
 for(const id of groupIds){const group=getSubscriptionGroup(id);if(!group||group.channel!=='Email'||group.status!=='Active'||audienceSubscriptionGroupWorkspace(id)!==preferenceCenterWorkspace(config))throw new Error('Choose active Email subscription groups from this preference center workspace.');}
}
function assertPreferenceCenterVersion(center:PreferenceCenterRecord,expectedVersion:unknown){if(expectedVersion!==undefined&&expectedVersion!==center.version)throw Object.assign(new Error('Preference center changed in another tab. Reload before saving.'),{status:409});}
export function listPreferenceCenters(workspaceId='local') { return (db().prepare("SELECT * FROM preference_centers ORDER BY updated_at DESC").all() as Record<string, unknown>[]).map(mapPreferenceCenter).filter(center=>preferenceCenterWorkspace(center.config)===workspaceId); }
export function getPreferenceCenter(id: string) {
  const row = db().prepare("SELECT * FROM preference_centers WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? mapPreferenceCenter(row) : null;
}
export function createPreferenceCenter(input: { name: string; description?: string; groupIds?: string[]; status?: PreferenceCenterRecord["status"]; config?: PreferenceCenterConfig }) {
 return workspaceTransaction(()=>createPreferenceCenterRecord(input));
}
function createPreferenceCenterRecord(input: { name: string; description?: string; groupIds?: string[]; status?: PreferenceCenterRecord["status"]; config?: PreferenceCenterConfig }) {
  const name = input.name.trim(); if (!name) throw new Error("Preference center name is required.");
  const status = input.status === "Active" ? "Active" : "Draft";
  const record: PreferenceCenterRecord = { id: uid("pc"), name, description: input.description?.trim() || "", groupIds: input.groupIds ?? [], status, updatedAt: now(), config: normalizePreferenceCenterConfig(input.config), version: 1, publishedVersion: status === "Active" ? 1 : null };
  record.config={...record.config,createdBy:'Local user',createdAt:record.updatedAt};
  validatePreferenceCenterSelection(name,record.groupIds,record.config);
  if(status==='Active'){const issues=preferenceConfigIssues(record.config);if(issues.length)throw new Error(issues.join(' '));}
  db().prepare("INSERT INTO preference_centers (id, name, description, group_ids_json, status, updated_at, config_json, version, published_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(record.id, record.name, record.description, JSON.stringify(record.groupIds), record.status, record.updatedAt, JSON.stringify(record.config), record.version, record.publishedVersion);
  db().prepare("INSERT INTO preference_center_versions (center_id, version, name, status, config_json, created_at, group_ids_json, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(record.id, record.version, record.name, record.status, JSON.stringify(record.config), record.updatedAt, JSON.stringify(record.groupIds), record.description);
  audit("preference_center", record.id, "created", { groupCount: record.groupIds.length }); return record;
}

export function updatePreferenceCenter(id: string, patch: Partial<Pick<PreferenceCenterRecord, "name" | "description" | "groupIds" | "status" | "config">>,expectedVersion?:unknown) {
 return workspaceTransaction(()=>updatePreferenceCenterRecord(id,patch,expectedVersion));
}
function updatePreferenceCenterRecord(id: string, patch: Partial<Pick<PreferenceCenterRecord, "name" | "description" | "groupIds" | "status" | "config">>,expectedVersion?:unknown) {
  const current = getPreferenceCenter(id); if (!current) return null;
  assertPreferenceCenterVersion(current,expectedVersion);
  const name = patch.name===undefined?current.name:patch.name.trim();
  const description = patch.description === undefined ? current.description : patch.description.trim();
  const groupIds = patch.groupIds ?? current.groupIds;
  const publishNow = patch.status === "Active";
  const status = patch.status === "Archived" ? "Archived" : publishNow ? "Active" : current.publishedVersion && current.status === "Active" ? "Active" : "Draft";
  const config = patch.config ? normalizePreferenceCenterConfig(patch.config) : current.config;
  config.createdBy=current.config.createdBy;config.createdAt=current.config.createdAt;
  if(preferenceCenterWorkspace(config)!==preferenceCenterWorkspace(current.config))throw new Error('Preference centers cannot be moved between workspaces.');
  validatePreferenceCenterSelection(name,groupIds,config);
  if(publishNow){const issues=preferenceConfigIssues(config);if(issues.length)throw new Error(issues.join(' '));}
  const updatedAt = now();
  const version = current.version + 1;
  const publishedVersion = publishNow ? version : current.publishedVersion;
  db().prepare("UPDATE preference_centers SET name = ?, description = ?, group_ids_json = ?, status = ?, updated_at = ?, config_json = ?, version = ?, published_version = ? WHERE id = ?").run(name, description, JSON.stringify(groupIds), status, updatedAt, JSON.stringify(config), version, publishedVersion, id);
  db().prepare("INSERT INTO preference_center_versions (center_id, version, name, status, config_json, created_at, group_ids_json, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, version, name, publishNow ? "Active" : "Draft", JSON.stringify(config), updatedAt, JSON.stringify(groupIds), description);
  audit("preference_center", id, "updated", { groupCount: groupIds.length, status, version });
  return { id, name, description, groupIds, status, updatedAt, config, version, publishedVersion } satisfies PreferenceCenterRecord;
}

export function publishPreferenceCenter(id: string,expectedVersion?:unknown) {
 return workspaceTransaction(()=>publishPreferenceCenterRecord(id,expectedVersion));
}
function publishPreferenceCenterRecord(id: string,expectedVersion?:unknown) {
  const current = getPreferenceCenter(id); if (!current) return null;
  assertPreferenceCenterVersion(current,expectedVersion);
  validatePreferenceCenterSelection(current.name,current.groupIds,current.config);
  const issues=preferenceConfigIssues(current.config);if(issues.length)throw new Error(issues.join(' '));
  const updatedAt = now();
  db().prepare("UPDATE preference_centers SET status = 'Active', published_version = ?, updated_at = ? WHERE id = ?").run(current.version, updatedAt, id);
  db().prepare("UPDATE preference_center_versions SET status = 'Active' WHERE center_id = ? AND version = ?").run(id, current.version);
  audit("preference_center", id, "published", { version: current.version });
  return getPreferenceCenter(id);
}

export function archivePreferenceCenter(id: string) {
  const current = getPreferenceCenter(id); if (!current) return null;
  db().prepare("UPDATE preference_centers SET status = 'Archived', updated_at = ? WHERE id = ?").run(now(), id);
  audit("preference_center", id, "archived", { publishedVersion: current.publishedVersion });
  return getPreferenceCenter(id);
}

function getPublishedPreferenceCenter(id: string) {
  const center = getPreferenceCenter(id);
  if (!center || center.status !== "Active" || center.publishedVersion === null) return null;
  const version = db().prepare("SELECT * FROM preference_center_versions WHERE center_id = ? AND version = ?").get(id, center.publishedVersion) as Record<string, unknown> | undefined;
  if (!version) return null;
  return { ...center, name: String(version.name), description: String(version.description), groupIds: parseJson(String(version.group_ids_json), [] as string[]), config: normalizePreferenceCenterConfig(parseJson(String(version.config_json), {})), version: center.publishedVersion };
}

export function listPreferenceCenterVersions(id: string): PreferenceCenterVersion[] {
  return db().prepare("SELECT version, name, status, created_at FROM preference_center_versions WHERE center_id = ? ORDER BY version DESC LIMIT 20").all(id).map(row => {
    const value = row as Record<string, unknown>;
    return { version: Number(value.version), name: String(value.name), status: value.status as PreferenceCenterRecord["status"], createdAt: String(value.created_at) };
  });
}

function preferenceCenterSecret() {
  const conn = db();
  const existing = conn.prepare("SELECT value FROM demo_state WHERE key = 'preference_center_secret'").get() as { value: string } | undefined;
  if (existing) return existing.value;
  const secret = randomBytes(32).toString("hex");
  conn.prepare("INSERT OR IGNORE INTO demo_state VALUES ('preference_center_secret', ?)").run(secret);
  return (conn.prepare("SELECT value FROM demo_state WHERE key = 'preference_center_secret'").get() as { value: string }).value;
}
function preferenceCenterToken(centerId: string, userId: string) {
  const expires = Math.floor(Date.now() / 1000) + 30 * 86400;
  const signature = createHmac("sha256", preferenceCenterSecret()).update(`${centerId}:${userId}:${expires}`).digest("hex");
  return `${expires}.${signature}`;
}
function validPreferenceCenterToken(centerId: string, userId: string, token: string | null | undefined) {
  if (!token) return false;
  const [expiresText, signature] = token.split(".");
  const expires = Number(expiresText);
  if (!Number.isSafeInteger(expires) || expires <= Math.floor(Date.now() / 1000) || !signature || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", preferenceCenterSecret()).update(`${centerId}:${userId}:${expires}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
export function createPreferenceCenterLink(centerId: string, userId: string) {
  if (!getPublishedPreferenceCenter(centerId) || !getUser(userId)) return null;
  return { centerId, userId, token: preferenceCenterToken(centerId, userId) };
}
export function getPublicPreferenceCenter(centerId: string, userId: string, token?: string | null) {
  const center = getPublishedPreferenceCenter(centerId); const user = getUser(userId);
  if (!center || !user) return null;
  if (!validPreferenceCenterToken(centerId, userId, token)) return null;
  const groups = center.groupIds.map(id => getSubscriptionGroup(id)).filter((group): group is SubscriptionGroupRecord => group !== null).filter(group => group.channel === "Email" && group.status === "Active").map(group => {
    const membership = db().prepare("SELECT state FROM subscription_group_memberships WHERE group_id = ? AND user_id = ?").get(group.id, userId) as { state?: SubscriptionState } | undefined;
    return { ...group, state: membership?.state ?? "unsubscribed" };
  });
  const eventId = uid("pcevt");
  db().prepare("INSERT INTO preference_center_events VALUES (?, ?, ?, 'viewed', ?, ?)").run(eventId, centerId, userId, now(), JSON.stringify({ version: center.version }));
  return { center, user: { id: user.id, email: user.email, firstName: user.firstName, language:typeof user.attributes.language==='string'?user.attributes.language:'',emailSubscriptionStatus: user.emailSubscriptionStatus }, groups };
}
export function submitPublicPreferenceCenter(centerId: string, userId: string, token: string | null | undefined, states: Record<string, boolean>, action: "groups" | "global_unsubscribe" = "groups") {
  const center = getPublishedPreferenceCenter(centerId); const user = getUser(userId);
  if (!center || !user || !validPreferenceCenterToken(centerId, userId, token)) return null;
  const groupIds = center.groupIds.filter(id => {
    const group = getSubscriptionGroup(id); return group?.channel === "Email" && group.status === "Active";
  });
  if (action === "groups" && groupIds.some(id => typeof states[id] !== "boolean")) throw new Error("Provide a choice for every listed subscription group.");
  db().exec("BEGIN");
  try {
    if (action === "global_unsubscribe") setUserSubscription(userId, false);
    for (const groupId of groupIds) setSubscriptionMember(groupId, userId, action === "global_unsubscribe" || !states[groupId] ? "unsubscribed" : "subscribed");
    const eventId = uid("pcevt"); const timestamp = now();
    db().prepare("INSERT INTO preference_center_events VALUES (?, ?, ?, 'submitted', ?, ?)").run(eventId, centerId, userId, timestamp, JSON.stringify({ version: center.version, states, action }));
    audit("preference_center", centerId, "submitted", { userId, action, subscribedGroups: action === "groups" ? groupIds.filter(id => states[id]).length : 0 });
    db().exec("COMMIT");
    return { updatedAt: timestamp, groupIds };
  } catch (error) { db().exec("ROLLBACK"); throw error; }
}
export function preferenceCenterAnalytics(centerId: string) {
  const rows = db().prepare("SELECT event_type, count(*) AS count FROM preference_center_events WHERE center_id = ? GROUP BY event_type").all(centerId) as Array<{ event_type: string; count: number }>;
  const counts = Object.fromEntries(rows.map(row => [row.event_type, row.count]));
  return { views: counts.viewed ?? 0, submissions: counts.submitted ?? 0, failures: counts.submission_failed ?? 0 };
}

function normalizeWebhookCredential(data: Record<string, unknown>) {
 const fields = ["credentialEnv","scheme","headerName","headerReferences","workspaceId","allowedHost","includeSubdomains"];
 if (Object.keys(data).some(key => !fields.includes(key))) throw new Error("Choose server credential references and a destination host.");
 const scheme = String(data.scheme);
 const validEnv = (value: unknown): value is string => typeof value === "string" && /^[_A-Z][_A-Z0-9]{0,127}$/.test(value);
 const validHeader = (value: unknown): value is string => typeof value === "string" && value.length <= 128 &&
   /^[-!#$%&'*+.^_`|~0-9A-Za-z]+$/.test(value) && !/^(host|content-length|connection|transfer-encoding|proxy-.*)$/i.test(value);
 const references = data.headerReferences;
 let headerReferences: { headerName: string; credentialEnv: string }[] | undefined;
 if (scheme === "Headers") {
  if (!Array.isArray(references) || !references.length || references.length > 10)
   throw new Error("Add between one and ten credential headers.");
  const names = new Set<string>();
  headerReferences = references.map(value => {
   const {headerName, credentialEnv} = objectValue(value);
   if (!validHeader(headerName) || !validEnv(credentialEnv) || names.has(headerName.toLowerCase()))
    throw new Error("Use unique valid header names and environment variable references.");
   names.add(headerName.toLowerCase());
   return {headerName,credentialEnv};
  });
 } else {
  if (!["Bearer","Basic","Header"].includes(scheme) || !validEnv(data.credentialEnv))
   throw new Error("Choose a valid managed credential reference and scheme.");
  if (scheme === "Header" && !validHeader(data.headerName)) throw new Error("Choose a valid credential header name.");
 }
 const workspaceId=data.workspaceId??"local";
 if(typeof workspaceId!=="string"||!workspaceId.trim()||workspaceId.length>200)throw new Error("Choose a valid workspace.");
 const allowedHost=typeof data.allowedHost==="string"?data.allowedHost.trim().toLowerCase():"";
 if(data.allowedHost!==undefined&&(!allowedHost||allowedHost.length>253||!/^([a-z0-9-]+\.)*[a-z0-9-]+$/.test(allowedHost)))throw new Error("Enter an exact destination hostname.");
 if(data.includeSubdomains!==undefined&&typeof data.includeSubdomains!=="boolean")throw new Error("Choose a valid domain scope.");
 if(data.includeSubdomains===true&&(!allowedHost||!allowedHost.includes(".")||/^[\d.]+$/.test(allowedHost)))throw new Error("Choose a DNS domain to allow subdomains.");
 return { scheme, workspaceId, includeSubdomains: data.includeSubdomains===true,
   ...(allowedHost?{allowedHost}:{}), ...(headerReferences?{headerReferences}:{}),
   ...(scheme!=="Headers"?{credentialEnv:String(data.credentialEnv)}:{}),
   ...(scheme==="Header"?{headerName:String(data.headerName)}:{}) };
}
export function managedWebhookCredentialMetadata(record:ResourceRecord){
 const {id,type,name,status,description,updatedAt}=record;
 return {id,type,name,status,description,updatedAt,data:{
  credentialEnv:typeof record.data.credentialEnv==="string"?record.data.credentialEnv:"",
  scheme:["Bearer","Basic","Header","Headers"].includes(String(record.data.scheme))?record.data.scheme:"Bearer",
  ...(Array.isArray(record.data.headerReferences)?{headerReferences:record.data.headerReferences}:{}),
  ...(typeof record.data.headerName==="string"?{headerName:record.data.headerName}:{}),
  workspaceId:String(record.data.workspaceId??"local"),includeSubdomains:record.data.includeSubdomains===true,
  ...(typeof record.data.allowedHost==="string"?{allowedHost:record.data.allowedHost}:{}),
 }};
}
async function deliverManagedWebhook(variant:WebhookVariant,context:Record<string,unknown>,locale="en",attempts?:number,options?:WebhookDeliveryOptions&{workspaceId?:string}){
 if(!variant.credentialId){const result=await deliverWebhook(variant,context,locale,attempts,options),sensitive=result.requestHeaders.filter(header=>/authorization|token|secret|api[-_]?key/i.test(header.key)).map(header=>header.value).filter(Boolean);const scrub=(value:unknown):unknown=>typeof value==="string"?sensitive.reduce((text,secret)=>text.split(secret).join("[redacted]"),value):Array.isArray(value)?value.map(scrub):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,scrub(item)])):value;return scrub(result) as WebhookDeliveryResult;}
 const credential=getResource(variant.credentialId);if(!credential||credential.type!=="webhook-credentials"||credential.status!=="Active"||String(credential.data.workspaceId??"local")!==(options?.workspaceId??"local"))throw new Error("The selected managed credential is unavailable in this workspace.");
 let settings:ReturnType<typeof normalizeWebhookCredential>;try{settings=normalizeWebhookCredential(credential.data);}catch{throw new Error("The selected managed credential is unavailable.");}
 if(settings.allowedHost){
  let destination:string;
  try{destination=new URL(renderWebhookText(variant.url,context,locale,variant.translations)).hostname.toLowerCase();}
  catch{throw new Error("The Webhook destination could not be resolved for the managed credential.");}
  if(!matchesWebhookCredentialHost(destination,settings.allowedHost,settings.includeSubdomains))throw new Error("The Webhook destination does not match the managed credential's allowed host.");
 }
 const refs = settings.headerReferences ?? [{headerName:settings.headerName??"Authorization",credentialEnv:settings.credentialEnv!}];
 const sensitive: string[] = [];
 const managed = refs.map(({headerName,credentialEnv},index) => {
  const secret = process.env[credentialEnv];
  if (!secret || /[\x00-\x1f\x7f]/.test(secret)) throw new Error("The selected managed credential is unavailable.");
  const encoded = settings.scheme === "Basic" ? Buffer.from(secret).toString("base64") : secret;
  const value = settings.scheme === "Basic" ? `Basic ${encoded}` : settings.scheme === "Bearer" ? `Bearer ${secret}` : secret;
  sensitive.push(secret,encoded,value);
  return {id:"managed-credential-"+index,key:headerName,value};
 });
 const applied = new Set(managed.map(header=>header.key.toLowerCase()));
 const resolved = {...variant,headers:variant.headers.filter(header=>!applied.has(header.key.toLowerCase()))};
 const values = [...new Set(sensitive)].sort((a,b)=>b.length-a.length);
 const redact=(value:unknown):unknown=>typeof value==="string"?values.reduce((text,secret)=>text.split(secret).join("[redacted]"),value):Array.isArray(value)?value.map(redact):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).map(([key,item])=>[String(redact(key)),redact(item)])):value;
 try {
  const result = await deliverWebhook(resolved,context,locale,attempts,{...options,managedHeaders:managed});
  result.requestHeaders=result.requestHeaders.filter(header=>!applied.has(header.key.toLowerCase()));
  return redact(result) as WebhookDeliveryResult;
 } catch {
  throw new Error("Managed Webhook delivery failed. Check the credential availability and request configuration.");
 }
}
function webhookContext(user: { id: string; email?: string; firstName?: string; country?: string; attributes?: Record<string, unknown> } | null, custom: Record<string, unknown> = {}): Record<string, unknown> {
  if (!user) return { ...webhookPreviewUser, ...custom };
  return {
    user_id: user.id,
    external_id: user.id,
    email: user.email ?? "",
    first_name: user.firstName ?? "",
    country: user.country ?? "",
    ...(user.attributes ?? {}),
    attributes: user.attributes ?? {},
    ...custom,
  };
}

function recordWebhookResult(campaignId: string, userId: string, variant: WebhookVariant, result: WebhookDeliveryResult, isTest: boolean, canvas = false): WebhookDeliveryResult {
  const timestamp = now();
  const insert = db().prepare("INSERT INTO webhook_attempts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const attempt of result.attempts) insert.run(uid("wha"), campaignId, userId, isTest ? 1 : 0, variant.id, attempt.attempt, attempt.statusCode, attempt.outcome, result.method, result.url, attempt.responseBody, attempt.error, attempt.durationMs, timestamp);
  if(!canvas&&!isTest&&result.retryAt&&!result.delivered&&result.attempts.length<5)createResource({type:"webhook-retries",name:"Deferred Webhook",status:"Pending",data:{campaignId,userId,variant,attempts:result.attempts.length,dueAt:result.retryAt,expiresAt:new Date(Date.now()+86400000).toISOString()}});
  return {
    url: result.url,
    method: result.method,
    requestHeaders: redactHeaders(result.requestHeaders),
    requestBody: result.requestBody,
    attempts: result.attempts,
    delivered: result.delivered,
    retryAt:result.retryAt,
  };
}
async function processWebhookRetries(limit:number){
 const rows=listResources("webhook-retries").filter(r=>r.status==="Pending"&&new Date(String(r.data.dueAt)).getTime()<=Date.now()).slice(0,limit);let processed=0;
 for(const row of rows){const campaign=getCampaign(String(row.data.campaignId));if(!campaign||campaign.status!=="Active"||Date.now()>=new Date(String(row.data.expiresAt)).getTime()){updateResource(row.id,{status:"Expired"});continue;}if(!isCampaignUserEligible(campaign,String(row.data.userId))){updateResource(row.id,{status:'Suppressed',data:{...row.data,reason:'current_audience_eligibility'}});continue;}if(!db().prepare("UPDATE resources SET status='Processing' WHERE id=? AND status='Pending'").run(row.id).changes)continue;
  const policy=frequencyPolicy({...campaign.config,...objectValue(campaign.config.delivery)}),frequencyContext:FrequencyDispatch={workspaceId:String(campaign.config.workspaceId??'local'),userId:String(row.data.userId),entityType:'campaign',entityId:campaign.id,channel:'webhook',dispatchId:`${row.id}:${row.data.userId}`,timestamp:now(),obey:policy.frequencyCapping,count:!policy.excludeFromFrequencyCount};
  const decision=reserveFrequencyDispatch(frequencyContext);
  if(!decision.allowed){updateResource(row.id,{status:'Frequency capped'});db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),campaign.id,'webhook',frequencyContext.userId,'frequency_capped',frequencyContext.timestamp,JSON.stringify({workspaceId:frequencyContext.workspaceId,cappedRuleIds:decision.cappedRuleIds,retryId:row.id}));processed++;continue;}
  try{const user=getUser(String(row.data.userId)),variant=row.data.variant as WebhookVariant,result=await deliverManagedWebhook(variant,webhookContext(user),String(user?.attributes.language??"en"),1,{workspaceId:frequencyContext.workspaceId}),attempts=Number(row.data.attempts??0)+1,last=result.attempts.at(-1);for(const attempt of result.attempts)db().prepare("INSERT INTO webhook_attempts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(uid("wha"),campaign.id,String(row.data.userId),0,variant.id,attempts,attempt.statusCode,attempt.outcome,result.method,result.url,attempt.responseBody,attempt.error,attempt.durationMs,now());const retryable=last?.statusCode==null||last.statusCode===408||last.statusCode===429||last.statusCode>=500;
   finishFrequencyDispatch(frequencyContext,result.delivered);
   updateResource(row.id,{status:result.delivered?"Completed":attempts<5&&retryable?"Pending":"Failed",data:{...row.data,attempts,dueAt:result.retryAt??new Date(Date.now()+webhookRetryDelay(null,attempts)).toISOString(),lastStatus:last?.statusCode}});
   if(result.delivered)db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"),campaign.id,"webhook",String(row.data.userId),"delivered",now(),JSON.stringify({variantId:variant.id,retryId:row.id,workspaceId:frequencyContext.workspaceId,frequencyDispatchId:frequencyContext.dispatchId,frequencyCounted:frequencyContext.count}));processed++;
  }catch(error){finishFrequencyDispatch(frequencyContext,false);updateResource(row.id,{status:"Failed",data:{...row.data,error:error instanceof Error?error.message:"Webhook retry failed."}});}
 }
 return processed;
}

function recordBlockedWebhook(campaignId: string, userId: string, variant: WebhookVariant, error: string, isTest: boolean, suppliedContext?: Record<string, unknown>) {
  const timestamp = now();
  const context = suppliedContext ?? webhookContext(getUser(userId));
  let url = "";
  try { url=renderWebhookText(variant.url,context,webhookRenderLocale(context),variant.translations); } catch {}
  db().prepare("INSERT INTO webhook_attempts VALUES (?, ?, ?, ?, ?, 1, NULL, 'blocked', ?, ?, '', ?, 0, ?)")
    .run(uid("wha"), campaignId, userId, isTest ? 1 : 0, variant.id, variant.method, url, error, timestamp);
  return { url, method: variant.method, requestHeaders: redactHeaders(variant.headers), requestBody: variant.body, attempts: [{ attempt: 1, statusCode: null, outcome: "blocked" as const, responseBody: "", error, durationMs: 0 }], delivered: false };
}

type ContentSnapshot={
 campaign:CampaignRecord;frequencyGroupId?:string;blocks:ReturnType<typeof emailWorkspaceLiquid>['contentBlocks'];
 priorityAttempt?:{job:ResourceRecord;at:string};optimizationAttempt?:{jobId:string;at:string};
 experimentAttempt?:CampaignExperimentDelivery & {jobId:string;at:string};
};
type ContentAttempt={task:ContentTask;ticket:ReturnType<typeof taskController>;at:string;snapshot:ContentSnapshot};

function settleContentRun(runId:string,at:string,recovery=false){
 return workspaceTransaction(()=>{
  const conn=db(),progress=contentProgress(conn,runId);
  const state=progress.waiting?'waiting':progress.reconciliation?'reconcile':'completed';
  const row=conn.prepare("SELECT * FROM content_runs WHERE id=?").get(runId);
  if(!row||row.settled)return progress;
  conn.prepare("UPDATE execution_runs SET state=?,delivered_count=?,failed_count=?,snapshot_json=? WHERE id=?")
   .run(state,progress.delivered,progress.failed,JSON.stringify(progress),runId);
  if(state!=='completed')return progress;
  conn.prepare("UPDATE content_runs SET settled=1,snapshot=NULL WHERE id=?").run(runId);
  if(progress.delivered)conn.prepare("UPDATE campaigns SET sent=sent+? WHERE id=?").run(progress.delivered,row.campaign);
  if(row.parent_job){
   const job=getResource(String(row.parent_job)),campaign=getCampaign(String(row.campaign));
   const busy=conn.prepare("SELECT 1 FROM content_runs WHERE parent_job=? AND settled=0").get(row.parent_job);
   if(!busy&&job&&campaign&&(job.status==='Waiting for content'||recovery&&job.status==='Processing'&&job.data.contentRun===runId)){
    updateResource(job.id,{status:'Completed',data:{...job.data,completedAt:at,run:progress}});
    const user=getUser(String(job.data.userId));
    if(user&&campaign.status==='Active')enqueueNextCampaignOccurrence(campaign,user,at,String(user.attributes.time_zone??user.attributes.timezone??'UTC'));
   }
  }
  return progress;
 });
}

async function runContentTask(id:string,at:string){
 const conn=db(),task=claimContentTask(conn,id,at);
 if(!task)return;
 const row=conn.prepare('SELECT * FROM content_runs WHERE id=?').get(task.run)!;
 const snapshot=JSON.parse(String(row.snapshot)) as ContentSnapshot;
 const {campaign,frequencyGroupId,priorityAttempt,optimizationAttempt,experimentAttempt}=snapshot;
 const ticket=taskController(conn,task,at);
 try{
  const live=getCampaign(campaign.id),user=getUser(task.user_id),d=objectValue(live?.config.delivery);
  const zone=String(user?.attributes.time_zone??user?.attributes.timezone??d.timezone??'UTC');
  if(!live||live.status!=='Active'||!user||String(live.config.workspaceId??'local')!==row.workspace||
    (live.schedule!=='API-triggered'&&d.endEnabled&&!isWithinCampaignDuration(live,new Date(at)))){
   ticket.stop('Campaign stopped, expired or recipient unavailable');return;
  }
  const quiet=inQuietHours(new Date(at),d,['Company time','User local time'].includes(zone)?'UTC':zone);
  if(quiet&&live.schedule==='API-triggered'){ticket.stop('Quiet hours skipped');return;}
  if(quiet||workspaceRateLimited(at,0,String(row.workspace))){
   ticket.defer(new Date(Date.parse(at)+900000).toISOString(),quiet?'Quiet hours':'Rate limit');return;
  }
  const result=await launchCampaign(campaign.id,campaign.id,{...campaign,status:'Draft',config:{...campaign.config,
   delivery:{...objectValue(campaign.config.delivery),quietHours:false}}},task.user_id,frequencyGroupId,priorityAttempt,optimizationAttempt,experimentAttempt,
   {task,ticket,at,snapshot});
  if(ticket.state==='Rendering'){
   if(result.run.priorityBlock){
    const due=nextPriorityRetry(String(priorityAttempt?.job.data.originalDueAt??priorityAttempt?.job.data.dueAt??at),at,Number(d.priorityRetryDays??0),zone);
    if(due){ticket.defer(due,'Priority');return;}
   }
   ticket.stop('No longer eligible');
  }
 }catch{
  if(['Rendering','Submitting'].includes(ticket.state))ticket.stop('Rendering or submission interrupted');
 }
}
export async function processContentTasks(at=now(),limit=100){
 const tasks=dueContentTasks(db(),at,limit);
 for(const row of tasks)await runContentTask(row.id,at);
 const pending=db().prepare('SELECT id FROM content_runs WHERE settled=0').all() as {id:string}[];
 for(const row of pending)settleContentRun(row.id,at,true);
 db().prepare("DELETE FROM content_operations WHERE updated<? AND task IN (SELECT id FROM content_tasks WHERE state IN ('Completed','Cancelled','Aborted'))").run(new Date(Date.parse(at)-30*86400000).toISOString());
 for(const item of listResources('multichannel-runs').filter(r=>r.status==='Waiting'&&r.data.runId)){
  const campaign=getCampaign(String(item.data.campaignId));
  if(!campaign)continue;
  const result=campaignContentProgress(campaign.id,String(campaign.config.workspaceId??'local'),String(item.data.runId));
  if(!result||result.waiting||result.reconciliation)continue;
  db().prepare("UPDATE execution_runs SET state='completed',delivered_count=?,failed_count=? WHERE id=?").run(result.delivered,result.failed,String(item.data.runId));
  updateResource(item.id,{status:'Completed',data:{...item.data,...result}});
 }
 return tasks.length;
}
export function campaignContentProgress(campaignId:string,workspaceId:string,run?:string){
 const row=db().prepare('SELECT id FROM content_runs WHERE campaign=? AND workspace=? AND (? IS NULL OR id=?) ORDER BY created DESC,rowid DESC LIMIT 1')
  .get(campaignId,workspaceId,run??null,run??null);
 if(row)return contentProgress(db(),String(row.id));
 if(!run||String(getCampaign(campaignId)?.config.workspaceId??'local')!==workspaceId)return null;
 const parent=db().prepare('SELECT snapshot_json FROM execution_runs WHERE campaign_id=? AND id=?').get(campaignId,run);
 const children=(parent?JSON.parse(String(parent.snapshot_json)).children:undefined) as {run:LaunchRun}[]|undefined;
 if(!children?.length)return null;
 const total=contentProgress(db(),run);
 for(const child of children){
  const progress=child.run.waiting===undefined?child.run:contentProgress(db(),child.run.id);
  for(const key of ['delivered','failed','prepared','accepted','available','waiting','aborted','reconciliation'] as const)total[key]+=progress[key]??0;
  if(progress.nextDueAt&&(!total.nextDueAt||total.nextDueAt>progress.nextDueAt))total.nextDueAt=progress.nextDueAt;
 }
 return total;
}

async function startContentRun(snapshot:ContentSnapshot,run:string,users:{id:string;variant:number}[],eligible:number,at:string,parentJob?:string,activate=false){
 const conn=db(),{campaign}=snapshot,workspace=String(campaign.config.workspaceId??'local');
 const ids=workspaceTransaction(()=>{
  if(activate&&!conn.prepare("UPDATE campaigns SET status='Active',edited_at=? WHERE id=? AND status!='Active'").run(at,campaign.id).changes)
   throw Error('Campaign already launched.');
  conn.prepare('INSERT INTO content_runs(id,workspace,campaign,snapshot,parent_job,created) VALUES(?,?,?,?,?,?)')
   .run(run,workspace,campaign.id,JSON.stringify(snapshot),parentJob??null,at);
  conn.prepare("INSERT INTO execution_runs VALUES(?,?,'waiting',?,0,0,?,'{}')").run(run,campaign.id,eligible,at);
  if(parentJob)conn.prepare("UPDATE resources SET data_json=json_set(data_json,'$.contentRun',?) WHERE id=? AND status='Processing'").run(run,parentJob);
  const insert=conn.prepare("INSERT INTO content_tasks(id,run,user_id,variant,state,due) VALUES(?,?,?,?,'Registered',?)");
  return users.map(user=>{
   const id=uid('recipient');
   insert.run(id,run,user.id,user.variant,at);
   return id;
  });
 });
 const liveClock=Math.abs(Date.parse(at)-Date.now())<60000;
 for(const id of ids)await runContentTask(id,liveClock?now():at);
 const progress=settleContentRun(run,at);
 audit('campaign',campaign.id,'launched',{runId:run,eligible,...progress});
 return {campaign:getCampaign(campaign.id),run:{...progress,eligible}};
}

type LaunchRun = { waiting?:number;reconciliation?:number;aborted?:number;nextDueAt?:string|null; prepared?:number;accepted?:number;available?:number;queued?:number; id: string; eligible: number; delivered: number; failed: number; deferred?: number; frequencyCapped?: number; suppressionListHits?: number; quietHoursDeferred?: boolean; alreadyLaunched?: boolean; priorityBlock?: PriorityBlock; children?: Array<{ campaignId: string; channel: string; run: LaunchRun }> };
type CampaignLaunchResult = { campaign: CampaignRecord | null; run: LaunchRun };
export async function launchCampaign(id: string, approvedParentId?: string, messageOverride?: CampaignRecord, runtimeUserId?:string, frequencyGroupId?:string, priorityAttempt?:{job:ResourceRecord;at:string},optimizationAttempt?:{jobId:string;at:string},experimentAttempt?:CampaignExperimentDelivery & {jobId:string;at:string},attempt?:ContentAttempt,sourceJob?:string): Promise<CampaignLaunchResult> {
  const conn = db(); const campaign = messageOverride ?? getCampaign(id);
  if (!campaign) throw new Error("Campaign not found");
  if(campaign.config.decisioning&&!runtimeUserId)throw new Error("Decisioning creatives are dispatched by their agent. Use the Decisioning Studio controls.");
  if (campaign.status === "Active") {
    const latest = conn.prepare("SELECT id, eligible_count, delivered_count, failed_count FROM execution_runs WHERE campaign_id = ? ORDER BY created_at DESC LIMIT 1").get(id) as { id: string; eligible_count: number; delivered_count: number; failed_count: number } | undefined;
    return { campaign, run: { id: latest?.id ?? "existing", eligible: latest?.eligible_count ?? 0, delivered: latest?.delivered_count ?? 0, failed: latest?.failed_count ?? 0, alreadyLaunched: true } };
  }
  const issues = [...campaignValidationIssues(campaign, messageShortLinkPlaceholder()), ...(campaign.channel === "email" ? emailVariantSendingIssues(campaign, getEmailPreferences().data) : [])];
  if(!runtimeUserId||campaign.schedule==='API-triggered'&&campaign.config.decisioning)assertWorkspaceApproval("campaign", approvedParentId ?? id);
  if (issues.length) throw new Error(issues.join(" "));
  if(campaign.status==="Archived")throw new Error("Archived Campaigns cannot be launched.");
  assertCampaignSubscriptionCapabilities(campaign);
  if(!messageOverride&&winningVariantEnabled(campaign))return activateWinningVariant(campaign);
  const schedule=objectValue(campaign.config.delivery);
  const channelDrafts = isMultichannelCampaign(campaign.channel) ? validatedMultichannelDrafts(campaign) : null;
  if(!messageOverride&&campaign.channel!=="feature"&&campaign.channel!=="api"&&(campaignUsesPriority(campaign)&&getFrequencyCappingSnapshot(String(campaign.config.workspaceId??"local")).settings.prioritization?.enabled||campaign.schedule==="Action-based"||campaign.schedule==="API-triggered"||schedule.localTime===true||schedule.frequency&&schedule.frequency!=="One time"||schedule.timing&&schedule.timing!=="now"&&nextScheduledTime(campaign).getTime()>Date.now()+1000))return activateCampaignSchedule(campaign);
  if (channelDrafts) return launchMultichannelCampaign(campaign, channelDrafts, runtimeUserId,sourceJob);
  const experimentFlag = campaign.channel === "feature" ? listResources("feature-flags").find(r => r.data.flagId === campaign.subject && r.status !== "Archived") : undefined;
  if (campaign.channel === "feature" && !experimentFlag) throw new Error("Select a saved Feature Flag before launching an experiment.");
  if (experimentFlag && Number(experimentFlag.data.rollout ?? 0) > 0) throw new Error("Set the Feature Flag's Everyone else rollout to 0 before starting an experiment.");
  const timestamp=attempt?.at??experimentAttempt?.at??optimizationAttempt?.at??priorityAttempt?.at??now();
  const optimization=campaignOptimizationForSend(campaign,timestamp);
  const forcedIndex=attempt?attempt.task.variant:experimentAttempt?campaignVariants(campaign).findIndex(variant=>variant.id===experimentAttempt.variantId):undefined;
  if(forcedIndex===-1)throw new Error("The published experiment variant is unavailable.");
  const audienceQuery=configuredAudienceSQL(campaign);
  const whatsAppGroups=campaign.channel==="whatsapp"?whatsAppCampaignGroups(campaign):null;
  const subscriptionGroupId=!whatsAppGroups&&typeof campaign.config.subscriptionGroupId==="string"&&campaign.config.subscriptionGroupId?campaign.config.subscriptionGroupId:null;
  subscriptionGroupForChannel(subscriptionGroupId??undefined,campaign.channel,String(campaign.config.workspaceId??'local'));
  if(["sms","line","kakao"].includes(campaign.channel)&&!subscriptionGroupId)throw new Error("Select an active subscription group for this channel.");
  const allClauses=[audienceQuery.sql],allValues=audienceQuery.values;
  if(runtimeUserId){allClauses.push("u.id = ?");allValues.push(runtimeUserId);}
  const users = conn.prepare(`SELECT u.id, u.reachable, u.subscribed, u.email, u.email_subscription_status${subscriptionGroupId ? ", m.state AS subscription_state" : ""} FROM users u ${subscriptionGroupId ? "LEFT JOIN subscription_group_memberships m ON m.user_id = u.id AND m.group_id = ?" : ""} WHERE ${allClauses.join(" AND ")} ORDER BY u.id`).all(...(subscriptionGroupId ? [subscriptionGroupId] : []), ...allValues) as { id: string; reachable: number; subscribed: number; email: string; email_subscription_status: string; subscription_state?: SubscriptionState }[];
  // Suppression list entries exclude matching emails and whole domains from sends.
  const suppressionEntries = legacySuppressionEntries(String(campaign.config.workspaceId??"local"));
  const isSuppressed = (email: string) => suppressionEntries.some(entry => email.toLowerCase() === entry || email.toLowerCase().endsWith(`@${entry}`));
  const controlGroup = Math.min(100, Math.max(0, Number(campaign.config.controlGroup ?? 20)));
  const configuredMaxUsers = campaign.config.limitVolume ? Math.max(1, Number(campaign.config.maxUsers ?? 100)) : Infinity;
  const maxUsers = campaign.channel === "webhook" ? Math.min(configuredMaxUsers, Math.max(1, Number(process.env.WEBHOOK_MAX_DELIVERIES_PER_RUN ?? 100))) : configuredMaxUsers;
  const assigned = new Map(whatsAppGroups ? users.map(user=>[user.id,forcedIndex??campaignVariantForUser(campaign,user.id,optimization?.snapshot)]) : []);
  const subscribed = (user: {id:string; email_subscription_status: string; subscription_state?: SubscriptionState }) => {
    if (campaign.channel === "email") return Boolean(String((user as {email?:string}).email??'').trim())&&campaignEmailSubscriptionStates(campaign.config.subscribeEligibility).includes(user.email_subscription_status) && (!subscriptionGroupId || user.subscription_state === "subscribed");
    if (whatsAppGroups) return getAudienceUserSubscriptionState(whatsAppGroups[assigned.get(user.id)!],user.id) === "subscribed";
    if (campaign.channel === "sms" || campaign.channel === "line" || campaign.channel === "kakao") {
      return user.subscription_state === "subscribed" && (campaign.channel !== "kakao" || Boolean(kakaoRecipient(getUser(user.id)?.attributes)));
    }
    return true;
  };
  const globalSettings = globalControlSettings(String(campaign.config.workspaceId??"local"));
  const suppressionPreview=audienceSuppressionMatcher({workspaceId:String(campaign.config.workspaceId??"local"),channel:campaign.channel,tags:campaign.config.tags});
  const eligible = users.filter(user => user.reachable && subscribed(user) && !heldByGlobalControl(user.id, globalSettings, campaign.config.tags, campaign.channel)&&!isSuppressed(user.email)&&!suppressionPreview(user.id).length);
  // Quiet hours defer deliveries whose designated send time falls inside the window.
  const delivery = (campaign.config.delivery ?? {}) as Record<string, unknown>;
  const quietActive = delivery.quietHours === true && typeof delivery.quietStart === "string" && typeof delivery.quietEnd === "string";
  let quietDeferred = false;
  if (quietActive) {
    const sendTime = String(delivery.sendTime ?? "10:00");
    const start = String(delivery.quietStart); const end = String(delivery.quietEnd);
    quietDeferred = start <= end ? sendTime >= start && sendTime < end : sendTime >= start || sendTime < end;
  }
  const runId = attempt?.task.run??uid("run");
  const insertEvent = conn.prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)");
  let delivered = 0; let prepared=0,accepted=0,available=0; let failed = 0; let webhookProcessed = 0; let deferredCount = 0; let frequencyCapped = 0; let suppressedCount = 0;
  let priorityBlock: PriorityBlock | undefined;
  const webhookVariants = campaign.channel === "webhook" ? normalizeWebhookVariants(campaign) : [];
  const hasConnectedContent=/\{%\s*connected_content\b|\bcontent_blocks\b|\{%-?\s*renderblock\b/i.test(JSON.stringify(campaign));
  if(!attempt&&hasConnectedContent&&process.env.BRAZE_CC_DURABLE!=='0'&&!['feature','api','iam','banner'].includes(campaign.channel)){
   const workspaceId=String(campaign.config.workspaceId??'local');
   const allowed=new Set(eligible.map(item=>item.id));
   let slots=0;
   const targets=users.flatMap(user=>{
    const control=!experimentAttempt&&createHash("sha256").update(String(campaign.config.holdoutSeed??id)+':'+user.id).digest()[0]/256*100<controlGroup;
    if(allowed.has(user.id)&&!control&&slots++>=maxUsers){
     insertEvent.run(uid('evt'),id,campaign.channel,user.id,'held_back',timestamp,JSON.stringify({workspaceId,runId}));
     return [];
    }
    return [{id:user.id,variant:forcedIndex??assigned.get(user.id)??campaignVariantForUser(campaign,user.id,optimization?.snapshot)}];
   });
   return startContentRun({campaign,frequencyGroupId,priorityAttempt,optimizationAttempt,experimentAttempt,blocks:emailWorkspaceLiquid(workspaceId).contentBlocks},
    runId,targets,eligible.length,timestamp,sourceJob,!messageOverride);
  }
  const renderFor=<T,>(dispatchId:string,render:(personalization:Record<string,unknown>)=>T)=>{
   if(!hasConnectedContent)return render({});
   const allowRetry=!['iam','banner'].includes(campaign.channel);
   return renderWithConnectedContent(conn,String(campaign.config.workspaceId??'local'),timestamp,dispatchId+':'+campaign.channel,
    resolver=>workspaceTransaction(()=>render({__resolveConnectedContent:resolver})),allowRetry,attempt?.ticket.controller);
  };
  for (const user of users) {
    const deliverable = user.reachable && subscribed(user);
    const audienceSuppressions=suppressionPreview(user.id);
    const globalHeld = heldByGlobalControl(user.id, globalSettings, campaign.config.tags, campaign.channel);
    const inControl = !experimentAttempt && deliverable && !globalHeld && createHash("sha256").update(`${campaign.config.holdoutSeed ?? id}:${user.id}`).digest()[0] / 256 * 100 < controlGroup;
    let eventType = !deliverable ? subscribed(user) ? "unreachable" : "suppressed"
      : globalHeld ? "global_control"
      : isSuppressed(user.email)||audienceSuppressions.length ? "suppressed"
      : inControl ? "control"
      : (campaign.channel === "webhook" ? webhookProcessed : delivered+prepared+accepted+available) >= maxUsers ? "held_back"
      : quietDeferred || workspaceRateLimited(timestamp,0,String(campaign.config.workspaceId??'local')) ? "deferred"
      : "delivered";
    const frequencyOptions=frequencyPolicy({...campaign.config,...objectValue(campaign.config.delivery)});
    const frequencyContext:FrequencyDispatch={workspaceId:String(campaign.config.workspaceId??'local'),userId:user.id,entityType:'campaign',entityId:id,channel:campaign.channel,dispatchId:experimentAttempt?.jobId??optimizationAttempt?.jobId??priorityAttempt?.job.id??(campaign.channel==="kakao"&&typeof campaign.config.runtimeDispatchId==="string"?campaign.config.runtimeDispatchId:undefined)??`${frequencyGroupId??runId}:${user.id}`,timestamp,obey:frequencyOptions.frequencyCapping,count:!frequencyOptions.excludeFromFrequencyCount,...(priorityAttempt?{priorityJobId:priorityAttempt.job.id,priorityDueAt:String(priorityAttempt.job.data.dueAt),priorityOrderAt:new Date(Date.parse(String(priorityAttempt.job.data.originalDueAt??priorityAttempt.job.data.dueAt))+Number(objectValue(campaign.config.delivery).priorityRetryDays??0)*86400000).toISOString()}:{})};
    const frequencyAttempt=eventType==='delivered'||eventType==='deferred';
    const frequencyDecision=frequencyAttempt?reserveFrequencyDispatch(frequencyContext):{allowed:true,cappedRuleIds:[]};
    if(frequencyDecision.priority){priorityBlock=frequencyDecision.priority;continue;}
    if(!frequencyDecision.allowed)eventType='frequency_capped';
    if(frequencyAttempt&&eventType!=='delivered')finishFrequencyDispatch(frequencyContext,false);
    if (eventType === "suppressed" && deliverable) suppressedCount += 1;
    if (eventType === "frequency_capped") frequencyCapped += 1;
    if (eventType === "deferred") deferredCount += 1;
    let eventData: Record<string, unknown> = { runId,runtimeDispatchId:campaign.config.runtimeDispatchId,decisioning:campaign.config.decisioning,workspaceId:frequencyContext.workspaceId,frequencyDispatchId:frequencyContext.dispatchId,frequencyCounted:frequencyContext.count,cappedRuleIds:frequencyDecision.cappedRuleIds,...(audienceSuppressions.length?{reason:"audience_suppression_list",suppressionListIds:audienceSuppressions.map(list=>list.id),suppressionListNames:audienceSuppressions.map(list=>list.name)}:{}),globalControlGeneration: globalSettings.enabled ? globalSettings.seed : null, globalControlCohort: userGlobalCohort(user.id, globalSettings) };
    const messageIndex=forcedIndex??assigned.get(user.id)??(eventType==="delivered"?campaignVariantForUser(campaign,user.id,optimization?.snapshot):0);
    const messageDraft=variantDraft(campaign,messageIndex);
    if(attempt){
     messageDraft.config={...messageDraft.config,runtimeDispatchId:frequencyContext.dispatchId,__contentBlocks:attempt.snapshot.blocks};
     eventData.runtimeDispatchId=frequencyContext.dispatchId;
    }
    if(priorityAttempt)messageDraft.config={...messageDraft.config,runtimeDispatchId:priorityAttempt.job.id};
    if(optimization){
      messageDraft.config={...messageDraft.config,runtimeDispatchId:frequencyContext.dispatchId,campaignOptimizationId:optimization.generation};
      eventData={...eventData,runtimeDispatchId:frequencyContext.dispatchId,campaignOptimizationId:optimization.generation,control:eventType==="control"};
    }
    if(experimentAttempt){
      messageDraft.config={...messageDraft.config,runtimeDispatchId:frequencyContext.dispatchId};
      eventData={...eventData,runtimeDispatchId:frequencyContext.dispatchId,campaignExperimentId:experimentAttempt.experimentId,campaignExperimentPhase:experimentAttempt.phase};
    }
    if(campaign.config.decisioning)messageDraft.config={...messageDraft.config,runtimeDispatchId:campaign.config.runtimeDispatchId,decisioning:campaign.config.decisioning,triggerProperties:campaign.config.triggerProperties};
    eventData.variantId=campaignVariants(campaign)[messageIndex].id;
    if (experimentFlag && ["delivered", "control"].includes(eventType)) {
      const rollout = Number((campaign.config.channelValues as Record<string, unknown> | undefined)?.rollout ?? 50);
      const enabled = eventType === "delivered" && stableBucket(`${id}:${user.id}:feature`) < rollout;
      const experiment=objectValue(campaign.config.featureExperiment),definitions=Array.isArray(experiment.variants)?experiment.variants as Array<{id:string;name:string;percentage:number;properties:Record<string,unknown>}>:[];
      let chosen:typeof definitions[number]|undefined=definitions[0];if(definitions.length){let bucket=stableBucket(`${id}:${user.id}:feature-variant`);for(const variant of definitions){bucket-=variant.percentage;if(bucket<0){chosen=variant;break;}}}
      if(eventType==="control")chosen=undefined;
      const properties=eventType==="control"?{}:chosen?objectValue(chosen.properties):objectValue(JSON.parse(campaign.body||"{}"));
      const existing = listResources("feature-assignments").find(r => r.data.flagId === experimentFlag.data.flagId && r.data.userId === user.id && r.data.campaignId === id);
      const data = { flagId: experimentFlag.data.flagId, userId: user.id, campaignId: id, enabled, properties: { ...objectValue(experimentFlag.data.properties), ...properties }, assignedAt: timestamp,...(chosen?{variantId:chosen.id,variantName:chosen.name}:{}) };
      if (existing) updateResource(existing.id, { data }); else createResource({ type: "feature-assignments", name: String(experimentFlag.data.flagId), status: "Active", data });
      eventData = { ...eventData, featureFlag: data.flagId, featureEnabled: enabled,...(chosen?{variantId:chosen.id,variantName:chosen.name}:{}) };
    }
    if (eventType === "delivered" && campaign.channel === "webhook") {
      webhookProcessed += 1;
      const hash = createHash("sha256").update(`${id}:${user.id}:variant`).digest()[0];
      const variant = normalizeWebhookVariants(messageDraft)[0];
      const profile = getUser(user.id);
      const context = webhookContext(profile);
      try {
        const resolved=await renderFor(frequencyContext.dispatchId,personalization=>{
          if(!hasConnectedContent)return variant;
          const variables={...context,...personalization},locale=webhookRenderLocale(context);
          const field=(value:string)=>renderWebhookText(value,variables,locale,variant.translations);
          return {...variant,url:field(variant.url),headers:variant.headers.map(header=>({...header,value:field(header.value)})),
           bodyType:'text' as const,body:renderWebhookBody(variant,variables,locale),translations:{}};
        });
        attempt?.ticket.submit();
        const result = await deliverManagedWebhook(resolved,context,webhookRenderLocale(context),undefined,{workspaceId:frequencyContext.workspaceId});
        eventData = { ...eventData, webhook: recordWebhookResult(id, user.id, variant, result, false) };
        if (!result.delivered) {eventType = result.retryAt?"deferred":"failed";if(result.retryAt)deferredCount++;}
      } catch (cause) {
        const error = cause instanceof Error ? cause.message : "Webhook delivery failed.";
        if(!attempt||attempt.ticket.state==='Rendering')eventData = { ...eventData, webhook: recordBlockedWebhook(id, user.id, variant, error, false, context) };
        eventType = "failed";
      }
    }
    if (eventType === "delivered" && campaign.channel === "email") {
      try { eventData = { ...eventData, simulated: true, message: await renderFor(frequencyContext.dispatchId,personalization=>prepareEmailMessage(messageDraft, user.id, "campaign",{...personalization,dispatch_id:messageDraft.config.runtimeDispatchId??runId,...(campaign.config.decisioning?{decisioning:campaign.config.decisioning,event_properties:objectValue(campaign.config.triggerProperties),api_trigger_properties:objectValue(campaign.config.triggerProperties)}:{})})) }; }
      catch (error) { eventType = "failed"; eventData = { ...eventData, error: error instanceof Error ? error.message : "Email compilation failed" }; }
    }
    if (eventType === "delivered" && campaign.channel === "whatsapp") {
      try {
        const profile=getUser(user.id),variant=normalizeWhatsAppVariants(messageDraft)[0],groupId=whatsAppGroups![messageIndex];
        const eligibility=whatsappConversation(variant,groupId,profile,timestamp);
        if(!eligibility.eligible)throw new Error(eligibility.reason);
        eventData={...eventData,simulated:true,conversationEligibility:eligibility,variantId:variant.id,message:{...await renderFor(frequencyContext.dispatchId,personalization=>prepareWhatsAppMessage(variant,customWhatsAppTemplates(messageDraft),{...profile?.attributes,first_name:profile?.firstName,country:profile?.country,user_id:user.id,...personalization})),subscriptionGroupId:groupId}};
      }
      catch (cause) { eventType = "failed"; eventData = { ...eventData, simulated: true, error: cause instanceof Error ? cause.message : "WhatsApp rendering failed." }; }
    }
    if (eventType === "delivered" && campaign.channel === "line") {
      try { const profile = getUser(user.id); eventData = { ...eventData, simulated: true, messages: await renderFor(frequencyContext.dispatchId,personalization=>compileLineMessages(messageDraft, { ...profile?.attributes, first_name: profile?.firstName, email: profile?.email, user_id: user.id,...personalization })) }; }
      catch (cause) { eventType = "failed"; eventData = { ...eventData, error: cause instanceof Error ? cause.message : "LINE compilation failed." }; }
    }
    if(eventType==="delivered"&&campaign.channel==="sms"){
      try{const userProfile=getUser(user.id),profile={...smsProfile(userProfile),message_name:campaignVariants(campaign)[messageIndex].name,message_api_id:campaignVariants(campaign)[messageIndex].id,dispatch_id:messageDraft.config.runtimeDispatchId??runId,decisioning:campaign.config.decisioning,event_properties:objectValue(messageDraft.config?.triggerProperties),api_trigger_properties:objectValue(messageDraft.config?.triggerProperties)};eventData={...eventData,simulated:true,message:await renderFor(frequencyContext.dispatchId,personalization=>compileSms(messageDraft,{...profile,...personalization},url=>shortenMessageLink(url,id,user.id,undefined,false,String(messageDraft.config.runtimeDispatchId??runId),campaign.config.decisioning?objectValue(campaign.config.decisioning):undefined),smsWorkspaceVariables(String(messageDraft.config?.workspaceId??'local'),profile,id,messageDraft)))};}catch(error){eventType="failed";eventData={...eventData,error:error instanceof Error?error.message:"SMS rendering failed."};}
    }
    if(eventType==="delivered"&&["email","sms","whatsapp","push","line","kakao","banner","content","iam"].includes(campaign.channel)){
      try{
        const profile=getUser(user.id),attributes={event_properties:campaign.config.triggerProperties,api_trigger_properties:campaign.config.triggerProperties,...profile?.attributes,first_name:profile?.firstName,email:profile?.email,user_id:user.id,dispatch_id:messageDraft.config.runtimeDispatchId??runId,decisioning:campaign.config.decisioning};
        const messageVariables=smsWorkspaceVariables(String(campaign.config.workspaceId??'local'),attributes,id,messageDraft);
        const compiled=await renderFor(frequencyContext.dispatchId,personalization=>{
         const profileFields={...attributes,...personalization};
         if(campaign.channel==="kakao")return compileKakaoMessage(messageDraft,source=>renderBrazeLiquid(source,profileFields,messageVariables));
         if(campaign.channel==="push")return compilePush(messageDraft,profileFields,messageVariables);
         if(campaign.channel==="banner")return compileBanner(messageDraft,profileFields,messageVariables);
         if(campaign.channel==="iam")return prepareInAppPreview(inAppVariants(messageDraft)[0],profileFields,messageVariables);
         if(campaign.channel==="content"&&(experimentAttempt||objectValue(messageDraft.config.channelValues).creationMode==="launch"||approvedParentId&&getCampaign(id)?.channel!==campaign.channel))
          return compileContentCard(messageDraft,profileFields);
         return undefined;
        });
        if(compiled!==undefined)eventData.message=compiled;
        if(campaign.channel==="content"){
         eventData.cardSentAt=String(campaign.config.cardSentAt??timestamp);
         eventData.cardTriggerProperties=campaign.config.triggerProperties;
        }
        if(["iam","banner","content"].includes(campaign.channel)&&eventData.message)materializeSdkMessage(messageDraft,user.id,eventData.message,campaign.id,eventData.variantId as string,true,String(eventData.cardSentAt??timestamp));
        if(campaign.config.decisioning)eventData.message={...objectValue(eventData.message),decisioning:campaign.config.decisioning};
        const recipient=campaign.channel==="kakao"?kakaoRecipient(profile?.attributes):campaign.channel==="whatsapp"?String(profile?.attributes.whatsapp_id??profile?.attributes.phone??profile?.attributes.phone_number??""):campaign.channel==="sms"?String(profile?.attributes.phone??profile?.attributes.phone_number??""):campaign.channel==="line"?String(profile?.attributes.native_line_id??""):campaign.channel==="email"?profile?.email??"":user.id;
        attempt?.ticket.submit();
        const delivery=await dispatchForProfile(messageDraft,recipient,user.id,objectValue(eventData.message),frequencyContext.dispatchId);eventData={...eventData,simulated:delivery.mode==="preview"||delivery.test===true,...(delivery.test?{test:true}:{}),delivery};eventType=delivery.status;if(eventType==="prepared")prepared++;if(eventType==="accepted")accepted++;if(eventType==="available")available++;
      }catch(error){eventType="failed";eventData={...eventData,error:error instanceof Error?error.message:"Message preparation failed."};}
    }
    if(attempt){
     const {ticket}=attempt;
     if(['Waiting','Stale','Reconcile'].includes(ticket.state)){
      if(ticket.state!=='Stale'&&frequencyAttempt&&frequencyDecision.allowed)finishFrequencyDispatch(frequencyContext,false);
      continue;
     }
     if(ticket.state==='Submitting'&&eventType==='failed'&&eventData.error){
      ticket.stop('Submission outcome unknown');continue;
     }
     if(ticket.state==='Aborted'||String(eventData.error??'').includes('Message aborted:'))eventType='aborted';
     workspaceTransaction(()=>{
      if(ticket.state!=='Aborted')ticket.finish(eventType,{delivered:Number(eventType==='delivered'),prepared,accepted,available,
       failed:Number(['unreachable','suppressed','failed','aborted'].includes(eventType)),frequencyCapped,suppressionListHits:suppressedCount,deferred:deferredCount});
      insertEvent.run(uid('evt'),id,campaign.channel,user.id,eventData.test===true?'test_'+eventType:eventType,timestamp,JSON.stringify(eventData));
      if(frequencyAttempt&&frequencyDecision.allowed)finishFrequencyDispatch(frequencyContext,['delivered','accepted'].includes(eventType));
     });
     continue;
    }
    insertEvent.run(uid("evt"), id, campaign.channel, user.id, eventData.test===true?"test_"+eventType:eventType, timestamp, JSON.stringify(eventData));
    if(frequencyAttempt&&frequencyDecision.allowed)finishFrequencyDispatch(frequencyContext,["delivered","accepted"].includes(eventType));
    if (eventType === "delivered") {
      delivered += 1;

    } else if (eventType === "unreachable" || eventType === "suppressed" || eventType === "failed") { failed += 1; }
  }
  if(attempt)return {campaign,run:{id:runId,eligible:eligible.length,delivered,failed,priorityBlock}};
  conn.prepare("INSERT INTO execution_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(runId, id, "completed", eligible.length, delivered, failed, timestamp, JSON.stringify({ campaign, prepared,accepted,available,quietHoursDeferred: quietDeferred, deferredCount, frequencyCapped, suppressionListHits: suppressedCount }));
  if(!messageOverride)conn.prepare("UPDATE campaigns SET status = 'Active', sent = sent + ?, edited_at = ? WHERE id = ?").run(delivered, timestamp, id);
  audit("campaign", id, "launched", { runId, eligible: eligible.length, delivered, prepared, accepted, available, failed, deferred: deferredCount, frequencyCapped, suppressionListHits: suppressedCount });
  return { campaign: messageOverride ?? getCampaign(id), run: { id: runId, eligible: eligible.length, delivered, prepared, accepted, available, failed, deferred: deferredCount, frequencyCapped, suppressionListHits: suppressedCount, quietHoursDeferred: quietDeferred, ...(priorityBlock?{priorityBlock}:{}) } };
}

function validatedMultichannelDrafts(parent: CampaignRecord) {
  const values = objectValue(parent.config.channelValues); const labels = values.channels as string[];
  const content = objectValue(values.channelContent); const links = objectValue(values.childCampaignIds);
  const channels: Record<string, Channel> = {...multichannelChannels,SMS:"sms"};
  const messages=objectValue(parent.config.multichannelMessages);
  return labels.map(label => {
    const channel = channels[label]; if (!channel) throw new Error(`Unsupported delivery channel: ${label}.`);
    const source = messages[channel] ? objectValue(messages[channel]) as unknown as CampaignRecord : links[label] ? getCampaign(String(links[label])) : null;
    if (links[label] && (!source || source.channel !== channel)) throw new Error(`Select an existing ${label} Campaign.`);
    const config = { ...(channel === "email" ? emailPreferenceCampaignDefaults(getEmailPreferences().data) : {}), ...source?.config, delivery: parent.config.delivery ?? {}, conversionEvents:parent.config.conversionEvents, controlGroup: parent.config.controlGroup ?? 0, holdoutSeed: parent.id, workspaceId:parent.config.workspaceId??"local", audienceGroups:parent.config.audienceGroups,audienceSegments:parent.config.audienceSegments,audienceSegmentOperator:parent.config.audienceSegmentOperator,audienceCountry: parent.config.audienceCountry, audienceExcludeCountry: parent.config.audienceExcludeCountry, limitVolume: parent.config.limitVolume, maxUsers: parent.config.maxUsers, tags: parent.config.tags };
    const child: CampaignRecord = { id: parent.id, name: `${parent.name} · ${label}`, channel, status: "Draft", schedule: parent.schedule, audience: parent.audience, subject: source?.subject ?? parent.subject ?? parent.name, body: source?.body ?? String(content[label] ?? ""), conversion: parent.conversion, sent: 0, edited: now(), config };
    const count=campaignVariants(child).length,stored=source?.config?.variantSplits,weights=Array.isArray(stored)&&stored.length===count&&stored.every(weight=>Number.isFinite(Number(weight))&&Number(weight)>=0)?stored.map(Number):Array.from({length:count},()=>1),total=weights.reduce((sum,weight)=>sum+weight,0),remaining=100-Number(child.config.controlGroup??0);
    child.config.variantSplits=weights.map(weight=>total?weight/total*remaining:remaining/count);
    assertCampaignSubscriptionCapabilities(child);
    const issues = [...campaignValidationIssues(child, messageShortLinkPlaceholder()), ...(channel === "email" ? emailVariantSendingIssues(child, getEmailPreferences().data) : [])];
    if (["sms", "line", "kakao"].includes(channel)) subscriptionGroupForChannel(String(child.config.subscriptionGroupId ?? ""), channel,String(parent.config.workspaceId??'local'));
    if (["sms", "line", "kakao"].includes(channel) && !child.config.subscriptionGroupId) issues.push(`Select a configured ${label} Campaign with a subscription group.`);
    if (issues.length) throw new Error(`${label}: ${issues.join(" ")}`);
    return child;
  });
}

async function launchMultichannelCampaign(parent: CampaignRecord, children: CampaignRecord[], runtimeUserId?: string,sourceJob?:string): Promise<CampaignLaunchResult> {
  let eligible = 0, delivered = 0, failed = 0, deferred = 0; const childRuns = [];
  const frequencyGroupId=uid("dispatch");
  const durable=children.some(child=>/connected_content|content_blocks|renderblock/i.test(JSON.stringify(child)));
  if(durable&&!runtimeUserId)db().prepare("UPDATE campaigns SET status='Active' WHERE id=?").run(parent.id);
  for (const child of children) {
    const result = await launchCampaign(parent.id, parent.id, child,runtimeUserId,frequencyGroupId,undefined,undefined,undefined,undefined,sourceJob);
    eligible += result.run.eligible; delivered += result.run.delivered; failed += result.run.failed; deferred += "deferred" in result.run ? Number(result.run.deferred) : 0; childRuns.push({ campaignId: child.id, channel: child.channel, run: result.run });
  }
  const id = uid("run"); const timestamp = now();
  const waiting=childRuns.reduce((sum,item)=>sum+(item.run.waiting??0),0);
  const reconciliation=childRuns.reduce((sum,item)=>sum+(item.run.reconciliation??0),0);
  const pending=waiting||reconciliation;
  const direct=childRuns.reduce((sum,item)=>sum+(item.run.waiting===undefined?item.run.delivered:0),0);
  db().prepare("INSERT INTO execution_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, parent.id,pending?'waiting':'completed',eligible,delivered,failed,timestamp,JSON.stringify({children:childRuns}));
  if(!runtimeUserId||durable)db().prepare("UPDATE campaigns SET status = 'Active', sent = sent + ?, edited_at = ? WHERE id = ?").run(direct,timestamp,parent.id);
  createResource({ type: "multichannel-runs", name: parent.name, status: pending?'Waiting':'Completed', data: { campaignId: parent.id,runId:id, children: childRuns, delivered, failed, deferred } });
  audit("campaign", parent.id, "multichannel_launched", { children: children.map(c => c.id), delivered, failed });
  return { campaign: getCampaign(parent.id), run: { id, eligible, delivered, failed, deferred, children: childRuns,...(durable?{waiting,reconciliation}:{}) } };
}

export async function sendTestCampaign(id: string, input: { recipient?: string; mode?: "random" | "existing" | "custom"; customUser?: Record<string, unknown>; variantId?: string; locale?: string; previewUserId?: string; snapshot?:MessageDraft } | string = {}) {
  let campaign = getCampaign(id);
  if (!campaign) throw new Error("Campaign not found");
  const options=typeof input==="string"?{recipient:input}:input;
  if(!options||typeof options!=="object"||Array.isArray(options))throw new Error("Provide valid test options.");
  const parent=campaign,combined=["multichannel","operator"].includes(parent.channel);
  if(options.snapshot){
   const snapshot=options.snapshot;
   if(typeof snapshot!=="object"||Array.isArray(snapshot)||typeof snapshot.channel!=="string"||snapshot.id!==id||snapshot.config!==undefined&&(!snapshot.config||typeof snapshot.config!=="object"||Array.isArray(snapshot.config)))throw new Error("The test snapshot must belong to this Campaign.");
   if(combined){
    const selected=objectValue(parent.config.channelValues).channels,allowed:Record<string,string>={...multichannelChannels,SMS:"sms"};
    if(!Array.isArray(selected)||!selected.some(label=>typeof label==="string"&&allowed[label]===snapshot.channel))throw new Error("Save this channel in the parent Campaign before testing it.");
   }else if(parent.channel!==snapshot.channel)throw new Error("This channel does not belong to the Campaign.");
   campaign={...parent,channel:snapshot.channel as Channel,name:typeof snapshot.name==="string"?snapshot.name:parent.name,subject:snapshot.subject,body:snapshot.body,config:{...snapshot.config,workspaceId:parent.config.workspaceId??'local'}};
  }else if(combined)throw new Error("Select a configured channel snapshot to test.");
  if(!["email","push","iam","content","banner","sms","webhook","whatsapp","line","kakao"].includes(campaign.channel))throw new Error("This Campaign has no testable delivery channel.");
  if(options.customUser!==undefined&&(!options.customUser||typeof options.customUser!=="object"||Array.isArray(options.customUser)))throw new Error("Custom user attributes must be a JSON object.");
  campaign={...campaign,schedule:"One time",config:{...campaign.config,delivery:{schemaVersion:3,timing:"now"}}};
  const index=options.variantId?campaignVariants(campaign).findIndex(v=>v.id===options.variantId):0;if(index<0)throw new Error("Message variant not found.");const selectedVariant=campaignVariants(campaign)[index];campaign=variantDraft(campaign,index);campaign.config={...campaign.config,[variantKey(campaign.channel)]:[selectedVariant],variantSplits:[100],controlGroup:0};
  const workspaceId = String(parent.config.workspaceId ?? "local");
  const requestedRecipient = options.recipient?.trim() ?? "";
  const randomEmailTest = campaign.channel === "email" && options.mode === "random";
  if (randomEmailTest && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedRecipient)) throw new Error("Enter a test email address.");
  if (randomEmailTest && !options.previewUserId?.trim()) throw new Error("Load a preview user from this workspace before testing.");
  const targetUser = randomEmailTest ? null : workspacePreviewUser(workspaceId, requestedRecipient || "user_1");
  const testUser = options.mode === "random"
    ? (options.previewUserId ? workspacePreviewUser(workspaceId, options.previewUserId) : targetUser ?? workspacePreviewUser(workspaceId))
    : targetUser;
  if (options.mode === "random" && !testUser) throw new Error("Load a preview user from this workspace before testing.");
  const recipient = requestedRecipient || testUser?.id || "user_1";
  if(campaign.channel==="sms"&&!/^\+\d{8,15}$/.test(recipient))throw new Error("Enter an E.164 test recipient phone number.");
  assertCampaignSubscriptionCapabilities(campaign);
  subscriptionGroupForChannel(String(campaign.config.subscriptionGroupId??''),campaign.channel,String(parent.config.workspaceId??'local'));
  const timestamp = now();
  if (campaign.channel === "webhook") {
    const issues = campaignComposeIssues(campaign);
    if (issues.length) throw new Error(issues.join(" "));
    const userId = testUser?.id ?? "custom_test_user";
    const context = webhookContext(testUser, options.mode === "custom" ? options.customUser : {});
    const variants = normalizeWebhookVariants(campaign);
    const variant = variants.find(item => item.id === options.variantId) ?? variants[0];
    let result: WebhookDeliveryResult;
    try {
     const locale=options.locale||webhookRenderLocale(context);
     const resolved=await renderWithConnectedContent(db(),workspaceId,timestamp,uid('test'),resolve=>{
      const variables={...context,__resolveConnectedContent:resolve};
      const field=(value:string)=>renderWebhookText(value,variables,locale,variant.translations);
      return {...variant,url:field(variant.url),headers:variant.headers.map(h=>({...h,value:field(h.value)})),
       bodyType:'text' as const,body:renderWebhookBody(variant,variables,locale),translations:{}};
     });
     result=await deliverManagedWebhook(resolved,context,locale,1,{workspaceId});
    }
    catch (cause) { result = recordBlockedWebhook(id, userId, variant, cause instanceof Error ? cause.message : "Webhook delivery failed.", true, context); }
    const safeResult = result.attempts[0]?.outcome === "blocked" ? result : recordWebhookResult(id, userId, variant, result, true);
    db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), id, campaign.channel, userId, result.delivered ? "delivered" : "failed", timestamp, JSON.stringify({ test: true, recipient, webhook: safeResult }));
    audit("campaign", id, "webhook_test_sent", { recipient, delivered: result.delivered, statusCode: result.attempts.at(-1)?.statusCode ?? null });
    return { recipient, campaign: campaign.name, channel: campaign.channel, createdAt: timestamp, webhook: safeResult, capability: webhookDeliveryCapability() };
  }
  if (campaign.channel === "iam") return {...prepareInAppTest({ campaignId: id, variant: inAppVariants(campaign).find(item => item.id === options.variantId) ?? inAppVariants(campaign)[0], recipients: [recipient], profile: options.customUser ?? {}, override: options.mode === "custom" }),channel:campaign.channel,campaign:campaign.name};
  if (campaign.channel === "whatsapp") return {...prepareWhatsAppTest({ campaignId: id, config: campaign.config, recipients: [recipient], variantId: options.variantId, profile: options.customUser ?? {}, override: options.mode === "custom", locale: options.locale }),channel:campaign.channel,campaign:campaign.name};
  const issues=campaignComposeIssues(campaign);if(campaign.channel==="email")issues.push(...emailSendingIssues(campaign,getEmailPreferences().data));if(issues.length)throw new Error(issues.join(" "));
  const previewUser = testUser;
  const profile={...previewUser?.attributes,first_name:previewUser?.firstName,user_id:previewUser?.id,language:options.locale??previewUser?.attributes.language,...options.customUser,...(campaign.channel==="sms"?{message_name:selectedVariant.name,message_api_id:selectedVariant.id,dispatch_id:uid("dispatch")}:{} )};
  const values=objectValue(campaign.config.channelValues);
  const emailOverrides = { ...options.customUser, ...(options.locale ? { language: options.locale } : {}) };
  const compileTest=(profile:Record<string,unknown>,emailOverrides:Record<string,unknown>):Record<string,unknown>=>campaign.channel==="email"?prepareEmailMessage(campaign,previewUser?.id??"","test",emailOverrides,randomEmailTest?"":undefined):campaign.channel==="line"?{messages:compileLineMessages(campaign,profile)}:campaign.channel==="kakao"?compileKakaoMessage(campaign,source=>renderBrazeLiquid(source,profile)):campaign.channel==="sms"?compileSms(campaign,profile,url=>shortenMessageLink(url,id,previewUser?.id??"test_user"),smsWorkspaceVariables(String(campaign.config?.workspaceId??'local'),profile,id)):campaign.channel==="push"?compilePush(campaign,profile):campaign.channel==="content"?compileContentCard(campaign,profile):campaign.channel==="banner"?compileBanner(campaign,profile,smsWorkspaceVariables(String(campaign.config?.workspaceId??"local"),profile,id)):{title:campaign.subject,body:campaign.body,settings:values};
  const message=await renderWithConnectedContent(db(),workspaceId,timestamp,uid('test'),resolve=>
   workspaceTransaction(()=>compileTest({...profile,__resolveConnectedContent:resolve},{...emailOverrides,__resolveConnectedContent:resolve})),campaign.channel!=='banner');
  const actualRecipient = campaign.channel === "email" && targetUser?.email ? targetUser.email : campaign.channel === "line" ? String(previewUser?.attributes.native_line_id ?? recipient) : campaign.channel==="kakao" ? kakaoRecipient({phone:recipient}) || kakaoRecipient(previewUser?.attributes) : recipient;
  if(campaign.channel==="kakao"&&!actualRecipient)throw new Error("Enter an E.164 KakaoTalk test recipient phone number.");
  const delivery=await dispatchForProfile(campaign,actualRecipient,testUser?.id??recipient,message,uid("push_test"),true);
  const simulated=delivery.mode==="preview"||delivery.mode==="test_gateway";
  db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"),id,campaign.channel,previewUser?.id??"test_user",simulated?`test_${delivery.status}`:delivery.status,timestamp,JSON.stringify({test:true,recipient,variantId:campaign.config.previewVariantId,simulated,message,delivery}));
  audit("campaign",id,"test_processed",{recipient,status:delivery.status});
  return{recipient,campaign:campaign.name,channel:campaign.channel,variantId:campaign.config.previewVariantId,createdAt:timestamp,message,capability:delivery};

}

// IAM tests prepare an unsaved snapshot and record evidence; no Braze SDK dispatch is attempted.
export function prepareInAppTest(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid in-app test.");
  const value = input as Record<string, unknown>;
  const campaign = typeof value.campaignId === "string" ? getCampaign(value.campaignId) : null;
  if (!campaign || campaign.channel !== "iam") throw new Error("In-app message campaign not found.");
  if (!Array.isArray(value.recipients) || !value.recipients.length || value.recipients.length > 20 || value.recipients.some(item => typeof item !== "string" || !item.trim() || item.length > 254)) throw new Error("Provide between 1 and 20 test recipients.");
  if (value.profile !== undefined && (!value.profile || typeof value.profile !== "object" || Array.isArray(value.profile) || JSON.stringify(value.profile).length > 20000)) throw new Error("Invalid preview profile.");
  const tests = [...new Set(value.recipients as string[])].map(recipient => {
    const user = workspacePreviewUser(String(campaign.config.workspaceId ?? "local"), recipient);
    const profile = value.override ? value.profile as Record<string, unknown> ?? {} : user ? { ...user.attributes, user_id: user.id, first_name: user.firstName, email: user.email, country: user.country } : {};
    return { recipient, userId: user?.id ?? "custom_test_user", variant: prepareInAppPreview(value.variant, profile) };
  });
  const timestamp = now();
  const record = createResource({ type: "in-app-message-tests", name: `${campaign.name} test`, description: `${tests.length} recipient(s)`, data: { campaignId: campaign.id, tests, simulated: true, delivered: false, createdAt: timestamp } });
  for (const test of tests) db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), campaign.id, "iam", test.userId, "test_prepared", timestamp, JSON.stringify({ test: true, testId: record.id, recipient: test.recipient, simulated: true, variant: test.variant }));
  return { id: record.id, tests, createdAt: timestamp, capability: { mode: "simulation", delivered: false, reason: "Test prepared locally. Device delivery requires a connected Braze SDK." } };
}

// SMS tests use the unsaved editor snapshot and never dispatch to a provider.
export function recordSmsComposerTestEvent(ownerId:string,userId:string,eventType:string,data:Record<string,unknown>){
 const allowed=['test_prepared','accepted','delivered','failed'];if(!allowed.includes(eventType))throw new Error('Invalid SMS test event.');
 db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),ownerId,'sms',userId,eventType,now(),JSON.stringify({...data,test:true}));
 audit('sms-test',ownerId,'test_processed',{eventType,userId,testId:data.testId});
}
export function prepareCanvasSmsTest(canvasId: string, input: unknown) {
  if (!getCanvas(canvasId)) throw new Error("Canvas not found.");
  if (!input || typeof input !== "object") throw new Error("Invalid SMS test.");
  const value = input as Record<string, unknown>;
  if (typeof value.message !== "string" || typeof value.subscriptionGroupId !== "string" || typeof value.nodeId !== "string") throw new Error("Invalid SMS test configuration.");
  const issues = smsIssues(value.message, value.subscriptionGroupId);
  if (issues.length) throw new Error(issues.join(" "));
  subscriptionGroupForChannel(value.subscriptionGroupId, "sms",String(getCanvas(canvasId)?.workspaceId??'local'));
  if (!Array.isArray(value.recipients) || !value.recipients.length || value.recipients.length > 20 || value.recipients.some(recipient => typeof recipient !== "string" || !recipient.trim() || recipient.length > 254)) throw new Error("Provide between 1 and 20 test recipients.");
  if (value.profile !== undefined && (!value.profile || typeof value.profile !== "object" || Array.isArray(value.profile) || JSON.stringify(value.profile).length > 20000)) throw new Error("Invalid preview user attributes.");
  const recipients = [...new Set(value.recipients as string[])];
  // Render all recipients before writing any records so invalid Liquid is atomic.
  const tests = recipients.map(recipient => {
    const workspaceId=String(getCanvas(canvasId)?.workspaceId??'local'),users=configuredAudienceUsers({channel:'push',config:{workspaceId}});
    const user=users.find(item=>item.id===recipient||item.email.toLowerCase()===recipient.toLowerCase()||String(item.attributes.phone??item.attributes.phone_number??'')===recipient);
    if(!user&&!/^\+[1-9]\d{7,14}$/.test(recipient))throw new Error('Test recipient not found in this workspace.');
    const profile=value.override?value.profile as Record<string,unknown>:smsProfile(user);
    const message=smsPreview(value.message as string,profile??{},value.linkShortening!==false);
    if(!message.trim())throw new Error('The rendered SMS message is empty.');
    if(message.length>1600)throw new Error('SMS/MMS message must be 1,600 characters or fewer after personalization.');
    return { recipient, message, ...smsMetrics(message) };
  });
  const timestamp = now();
  const record = createResource({ type: "sms-tests", name: `SMS test · ${value.nodeId}`, data: { canvasId, nodeId: value.nodeId, subscriptionGroupId: value.subscriptionGroupId, tests, simulated: true } });
  for (const test of tests) db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), canvasId, "sms", test.recipient, "test_prepared", timestamp, JSON.stringify({ test: true, simulated: true, nodeId: value.nodeId, testId: record.id, ...test }));
  audit("canvas", canvasId, "sms_test_prepared", { testId: record.id, nodeId: value.nodeId, recipients: tests.length });
  return { id: record.id, tests, capability: { mode: "simulation", delivered: false } };
}

export function prepareWhatsAppTest(input: unknown) {
  if (!input || typeof input !== "object") throw new Error("Invalid WhatsApp test.");
  const value = input as Record<string, unknown>;
  const canvasId = typeof value.canvasId === "string" ? value.canvasId : undefined;
  const campaignId = typeof value.campaignId === "string" ? value.campaignId : undefined;
  if (Boolean(canvasId) === Boolean(campaignId)) throw new Error("Select exactly one Canvas or campaign.");
  if (canvasId && (!getCanvas(canvasId) || typeof value.nodeId !== "string")) throw new Error("Canvas or message step not found.");
  if(campaignId){const parent=getCampaign(campaignId);if(!parent||!["whatsapp","multichannel","operator"].includes(parent.channel))throw new Error("WhatsApp campaign not found.");if(parent.channel!=="whatsapp"&&(!Array.isArray(objectValue(parent.config.channelValues).channels)||!(objectValue(parent.config.channelValues).channels as unknown[]).includes("WhatsApp")))throw new Error("Save WhatsApp in the parent Campaign before testing it.");}
  if (!value.config || typeof value.config !== "object" || Array.isArray(value.config) || JSON.stringify(value.config).length > 200000) throw new Error("Invalid WhatsApp configuration.");
  const config = value.config as Record<string, unknown>;
  const workspaceId = String(canvasId ? getCanvas(canvasId)?.workspaceId ?? "local" : getCampaign(campaignId!)?.config.workspaceId ?? "local");
  if (!Array.isArray(config.whatsappVariants) || !config.whatsappVariants.length) throw new Error("Configure a WhatsApp message variant.");
  const variant = normalizeWhatsAppVariants({ config }).find(item => item.id === value.variantId) ?? (value.variantId === undefined ? normalizeWhatsAppVariants({ config })[0] : undefined);
  if (!variant) throw new Error("Message variant not found.");
  const groupId=canvasId?String(config.subscriptionGroupId??""):whatsAppSubscriptionGroupId(variant,config);
  if(!subscriptionGroupForChannel(groupId,"whatsapp",workspaceId))throw new Error("Select an active WhatsApp subscription group.");
  const issues = validateWhatsAppCampaign({ config: { ...config, whatsappVariants: [variant] } });
  if (issues.length) throw new Error(issues.join(" "));
  if (!Array.isArray(value.recipients) || !value.recipients.length || value.recipients.length > 20 || value.recipients.some(recipient => typeof recipient !== "string" || !recipient.trim() || recipient.length > 254)) throw new Error("Provide between 1 and 20 test recipients.");
  if (value.profile !== undefined && (!value.profile || typeof value.profile !== "object" || Array.isArray(value.profile) || JSON.stringify(value.profile).length > 20000)) throw new Error("Invalid preview user attributes.");
  const timestamp = now();
  const tests = [...new Set(value.recipients as string[])].map(recipient => {
    const user = workspacePreviewUser(workspaceId, recipient);
    const attributes = value.override ? objectValue(value.profile) : user ? { ...user.attributes, first_name: user.firstName, email_address: user.email, country: user.country, user_id: user.id } : {};
    const profile = { ...attributes, ...(typeof value.locale === "string" && value.locale.trim() ? { language: value.locale.trim() } : {}) };
    return { recipient, subscriptionGroupId:groupId, conversationEligibility:whatsappConversation(variant,groupId,user,timestamp), ...prepareWhatsAppMessage(variant, customWhatsAppTemplates({ config }), profile ?? {}) };
  });
  const scopeId = (canvasId ?? campaignId)!;
  const record = createResource({ type: "whatsapp-tests", name: `WhatsApp test · ${variant.name}`, data: { canvasId, campaignId, nodeId: value.nodeId, variantId: variant.id, tests, simulated: true } });
  for (const test of tests) db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), scopeId, "whatsapp", test.recipient, "test_prepared", timestamp, JSON.stringify({ test: true, simulated: true, nodeId: value.nodeId, testId: record.id, ...test }));
  audit(canvasId ? "canvas" : "campaign", scopeId, "whatsapp_test_prepared", { testId: record.id, recipients: tests.length });
  return { id: record.id, tests, capability: { mode: "simulation", delivered: false } };
}

function ingestCanvasMessageFact(input:{id:string;ownerId:string;userId:string;channel:string;event:string;at:string;data?:Record<string,unknown>}){
 const user=getUser(input.userId),canvas=getCanvas(input.ownerId),campaign=getCampaign(input.ownerId);if(!user)return;
 const workspaceId=canvas?.workspaceId??String(campaign?.config.workspaceId??'local');if(workspaceId!==String(userProfileWorkspace(user)))return;
 const event=canvasMessageRuntimeEvent({id:input.id,workspaceId,userId:user.id,campaignId:input.ownerId,channel:input.channel,event:input.event,at:input.at,...(canvas?{canvasId:canvas.id}:{}),nodeId:typeof input.data?.nodeId==='string'?input.data.nodeId:undefined,data:input.data});
 if(!event)return;
 ingestCanvasRuntimeEvent(event);
 if(input.channel==='email'&&input.event==='clicked'&&event.alias&&user.email){
  const peers=db().prepare(`SELECT id FROM users u WHERE lower(email)=lower(?) AND id<>? AND ${audienceProfileWorkspaceSQL('u')}=? ORDER BY id LIMIT 99`).all(user.email,user.id,workspaceId) as {id:string}[];
  for(const peer of peers)ingestCanvasRuntimeEvent({...event,id:`${event.id}:alias:${peer.id}`,userId:peer.id});
 }
}

// Provider and SDK receipts feed attribution and scoped Canvas action triggers.
export function recordExternalEvent(campaignId: string, input: { userId?: string; event?: string; attributes?: Record<string, unknown> }) {
  const campaign = getCampaign(campaignId),canvas=getCanvas(campaignId);
  if (!campaign&&!canvas) throw new Error("Campaign or Canvas not found");
  const allowed = ["sent", "delivered", "impression", "impressed", "opened", "clicked", "read", "dismissed", "replied", "conversion", "failed"];
  const event = allowed.includes(String(input.event)) ? String(input.event) : null;
  if (!event) throw new Error(`event must be one of: ${allowed.join(", ")}`);
  const userId = String(input.userId ?? "").trim() || "external_user";
  const timestamp = now();
  const attributes = input.attributes ?? {};
  const profile=getUser(userId),workspaceId=canvas?.workspaceId??String(campaign!.config.workspaceId??'local');
  if(canvas&&!profile||profile&&String(userProfileWorkspace(profile))!==workspaceId)throw new Error('Choose a user from this message workspace.');
  const node=canvas?canvasGraph(canvasResource(canvas.id)!).nodes.find(node=>node.id===attributes.nodeId&&['message','optimizer'].includes(node.kind)):null;
  if(canvas&&!node)throw new Error('Choose a message step from this Canvas.');
  let channel = campaign?.channel ?? String(node!.config?.channel ?? "email");
  if(node&&typeof attributes.channel==="string"&&canvasMessageConfigs(node.config).some(config=>config.channel===attributes.channel)){
    channel=attributes.channel;
  }
  if (campaign && isMultichannelCampaign(campaign.channel) && attributes.channel !== undefined) {
    if (typeof attributes.channel !== "string" || !multichannelDeliveryChannels(campaign).includes(attributes.channel)) {
      throw new Error("Choose a configured message channel from this Campaign.");
    }
    channel = attributes.channel as Channel;
  }
  const eventId=uid('evt');
  const bot = event === "clicked" && isBotClick(attributes);
  const filtered = bot && getEmailPreferences().data.removeBotClicks;
  const dispatchId=attributes.dispatchId??attributes.runtimeDispatchId,providerId=attributes.providerId;
  const linked=campaign&&(typeof dispatchId==="string"&&dispatchId||typeof providerId==="string"&&providerId)
    ? db().prepare(`SELECT data_json FROM message_events
      WHERE campaign_id=? AND user_id=? AND channel=? AND event_type IN ('accepted','delivered')
        AND json_extract(data_json,'$.runId') IS NOT NULL
        AND CASE WHEN ?<>'' THEN COALESCE(json_extract(data_json,'$.runtimeDispatchId'),json_extract(data_json,'$.frequencyDispatchId'))=?
                 ELSE json_extract(data_json,'$.delivery.providerId')=?
                  OR EXISTS(SELECT 1 FROM json_each(message_events.data_json,'$.delivery.providerIds') WHERE value=?) END
      LIMIT 2`).all(campaignId,userId,channel,String(dispatchId??""),String(dispatchId??""),String(providerId??""),String(providerId??"")) as Array<{data_json:string}> : [];
  const delivery=linked.length===1?parseJson<Record<string,unknown>>(linked[0].data_json,{}):null;
  const data={external:true,bot,filtered,test:attributes.test===true,seed:attributes.seed===true,attributes,workspaceId,
    ...(delivery?{runtimeDispatchId:delivery.runtimeDispatchId??delivery.frequencyDispatchId,campaignOptimizationId:delivery.campaignOptimizationId,variantId:delivery.variantId,
      campaignExperimentId:delivery.campaignExperimentId,campaignExperimentPhase:delivery.campaignExperimentPhase}:{}),
    ...(canvas?{canvasId:canvas.id,nodeId:node!.id}:{})};
  db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(eventId, campaignId, channel, userId, filtered ? "bot_clicked" : event, timestamp, JSON.stringify(data));
  ingestCanvasMessageFact({id:eventId,ownerId:campaignId,userId,channel,event:filtered?'bot_clicked':event,at:timestamp,data});
  if (event === "clicked" && !filtered && typeof attributes.alias === "string") {
    const alias = listResources("link-aliases").find(row => row.name === attributes.alias && row.data.campaignId === campaignId && row.status === "Active");
    const user = getUser(userId); if (alias && user) {
      const clicks = Array.isArray(user.attributes.recentLinkClicks) ? user.attributes.recentLinkClicks : [];
      db().prepare("UPDATE users SET attributes_json = ? WHERE id = ?").run(JSON.stringify({ ...user.attributes, recentLinkClicks: [{ alias: alias.name, url: alias.data.url, clickedAt: timestamp }, ...clicks].slice(0,100) }), userId);
    }
  }
  if(!filtered&&attributes.test!==true&&attributes.seed!==true&&!["conversion","failed","sent","delivered"].includes(event))attributeCampaignConversions(userId,{name:event,properties:{...attributes,campaignId}},eventId,timestamp);
  if(campaign)evaluateCampaignMonitoring(campaignId);
  audit(canvas?'canvas':"campaign", campaignId, "external_event", { userId, event });
  return { recorded: true, campaign: campaign?.name??canvas!.name, event, userId, createdAt: timestamp };
}

export function listWebhookAttempts(campaignId?: string, limit = 100) {
  const rows = campaignId
    ? db().prepare("SELECT * FROM webhook_attempts WHERE campaign_id = ? ORDER BY created_at DESC, attempt DESC LIMIT ?").all(campaignId, Math.min(500, Math.max(1, limit)))
    : db().prepare("SELECT * FROM webhook_attempts ORDER BY created_at DESC, attempt DESC LIMIT ?").all(Math.min(500, Math.max(1, limit)));
  return rows as Record<string, unknown>[];
}

export { webhookDeliveryCapability };

export function listWorkspaceTags(workspaceId="local") { return listTags(db(),workspaceId); }
export function workspaceTagAliases(workspaceId="local") { return listTagAliases(db(),workspaceId); }
export function resolveWorkspaceTags(names:unknown,workspaceId="local") { return assignTags(db(),names,"canvas",workspaceId); }
export function createWorkspaceTag(input:{name:unknown;parentId?:unknown},workspaceId="local") { return createTag(db(),input,workspaceId); }
export function updateWorkspaceTag(id:string,input:{name?:unknown;parentId?:unknown;expectedUpdatedAt?:unknown},workspaceId="local") { return changeTag(db(),id,input,false,workspaceId); }
export function deleteWorkspaceTag(id:string,expectedUpdatedAt:unknown,workspaceId="local") { return changeTag(db(),id,{expectedUpdatedAt},true,workspaceId); }
export function bulkTagCampaigns(ids:unknown,tags:unknown,workspaceId="local",mode:BulkTagMode|"merge"="merge") { return tagCampaigns(db(),ids,tags,workspaceId,mode); }
export function bulkTagResources(type:"canvas"|"segments",ids:unknown,tags:unknown,workspaceId="local",mode?:BulkTagMode) { return tagResources(db(),type,ids,tags,workspaceId,mode); }

export function listResources(type: string, q = ""): ResourceRecord[] {
  const rows = db().prepare("SELECT * FROM resources WHERE type = ? AND lower(name) LIKE lower(?) ORDER BY updated_at DESC").all(type, `%${q}%`) as Record<string, unknown>[];
  return rows.map(row => ({ id: String(row.id), type: String(row.type), name: String(row.name), status: String(row.status), description: String(row.description), updatedAt: String(row.updated_at), data: parseJson(String(row.data_json), {}) }));
}
function extensionRows(workspaceId: string) {
  return listResources("segment-extensions").filter(row=>String(row.data.workspaceId??"local")===workspaceId&&row.status!=="Archived");
}

function extensionView(row: ResourceRecord) {
  return {
    id: row.id, name: row.name, updatedAt: row.updatedAt, definition: row.data.definition ?? null,
    status: String(row.data.refreshStatus??"Not built"), lastRefreshAt: row.data.lastRefreshAt??null,
    nextRefreshAt: row.data.nextRefreshAt??null, members: Number(row.data.memberCount??(Array.isArray(row.data.userIds)?row.data.userIds.length:0)),
    version: Number(row.data.snapshotVersion??0), error: String(row.data.refreshError??""),
  };
}

function extensionBase(workspaceId: string, segmentId: string) {
  const values: (string|number)[]=[workspaceId];
  const predicate=segmentId?audienceSegmentExpression(audienceScopedResource(segmentId,["segments"],workspaceId),values,workspaceId):"1";
  return (db().prepare(`SELECT u.id FROM users u WHERE ${audienceProfileWorkspaceSQL("u") }=? AND (${predicate})=1 ORDER BY u.id`)
    .all(...values) as {id:string}[]).map(row=>row.id);
}

function extensionMembers(workspaceId: string, definition: SegmentExtensionDefinition, at: string) {
  const base = extensionBase(workspaceId,definition.baseSegmentId), until=Date.parse(at);
  const events=db().prepare(`
    SELECT json_extract(data_json,'$.userId') AS userId, data_json AS details FROM resources
    WHERE type='user-events' AND name=? AND COALESCE(json_extract(data_json,'$.workspaceId'),'local')=?
      AND COALESCE(json_extract(data_json,'$.test'),0)!=1
      AND julianday(COALESCE(json_extract(data_json,'$.createdAt'),updated_at)) BETWEEN julianday(?) AND julianday(?)
  `);
  const checks=definition.conditions.map(rule=>{
    const counts=new Map<string,number>();
    const since=new Date(until-rule.days*86_400_000).toISOString();
    for(const row of events.iterate(rule.event,workspaceId,since,at) as Iterable<{userId:string;details:string}>){
      if(rule.property){
        const data=parseJson<Record<string,unknown>>(row.details,{});
        const payload=objectValue(data.properties);
        const value=Object.hasOwn(payload,rule.property)?payload[rule.property]:rule.property.split(".").reduce<unknown>((current,key)=>{
          const parent=objectValue(current);return Object.hasOwn(parent,key)?parent[key]:undefined;
        },payload);
        if(value===undefined||value===null||String(value)!==rule.value)continue;
      }
      counts.set(row.userId,(counts.get(row.userId)??0)+1);
    }
    return (userId: string)=>{
      const count=counts.get(userId)??0;
      return rule.operator==="at_least"?count>=rule.count:count<rule.count;
    };
  });
  return base.filter(userId=>definition.operator==="AND"?checks.every(check=>check(userId)):checks.some(check=>check(userId)));
}

function nextExtensionRefresh(at: string) {
  const next=new Date(at);next.setUTCHours(24,0,0,0);return next.toISOString();
}

export function segmentExtensionsSnapshot(workspaceId: string) {
  const sources=db().prepare(`SELECT DISTINCT event.name, property.key AS property
    FROM resources event LEFT JOIN json_each(event.data_json,'$.properties') property ON typeof(property.key)='text'
    WHERE event.type='user-events' AND COALESCE(json_extract(event.data_json,'$.workspaceId'),'local')=?
      AND COALESCE(json_extract(event.data_json,'$.test'),0)!=1 ORDER BY event.name, property.key`)
    .all(workspaceId) as {name:string;property:string|null}[];
  const eventProperties=new Map<string,string[]>();
  for(const {name,property} of sources){
    if(!eventProperties.has(name))eventProperties.set(name,[]);
    if(property)eventProperties.get(name)!.push(property);
  }
  return { data: extensionRows(workspaceId).map(extensionView), events:[...eventProperties.keys()], eventProperties:Object.fromEntries(eventProperties),
    segments:listResources("segments").filter(row=>row.status!=="Archived"&&String(row.data.workspaceId??"local")===workspaceId).map(({id,name})=>({id,name})) };
}

export function segmentExtensionAction(workspaceId: string, input: Record<string, unknown>, at = now()) {
  if(input.action==="preview") return { members: extensionMembers(workspaceId,validateExtensionDefinition(input.definition),at).length };
  return workspaceTransaction(()=>{
    const id=typeof input.id==="string"?input.id:"";
    const existing=id?extensionRows(workspaceId).find(row=>row.id===id):undefined;
    if(id&&!existing)throw new Error("Choose a Segment Extension from this workspace.");
    if(existing&&input.expectedUpdatedAt!==existing.updatedAt)throw Object.assign(new Error("This Segment Extension changed. Reload before saving."),{status:409});
    if(input.action==="save"){
      const name=typeof input.name==="string"?input.name.trim():"";
      if(!name||name.length>200)throw new Error("Enter a Segment Extension name of up to 200 characters.");
      const definition=validateExtensionDefinition(input.definition);
      if(definition.baseSegmentId)audienceScopedResource(definition.baseSegmentId,["segments"],workspaceId);
      const data={...existing?.data,workspaceId,definition,refreshStatus:"Refresh required",refreshError:null,
        nextRefreshAt:definition.daily?nextExtensionRefresh(at):null};
      const saved=existing?updateResource(existing.id,{name,data},existing.updatedAt):createResource({type:"segment-extensions",name,status:"Active",data});
      return extensionView(saved);
    }
    if(input.action==="refresh"&&existing){
      const definition=validateExtensionDefinition(existing.data.definition);
      return extensionView(refreshExtensionSnapshot(existing,definition,workspaceId,at));
    }
    throw new Error("Choose an available Segment Extension action.");
  });
}

function refreshExtensionSnapshot(row: ResourceRecord, definition: SegmentExtensionDefinition, workspaceId: string, at: string) {
  const nextRefreshAt=definition.daily?nextExtensionRefresh(at):null;
  let members:string[];
  try { members=extensionMembers(workspaceId,definition,at); }
  catch (error) {
    return updateResource(row.id,{data:{...row.data,nextRefreshAt,refreshStatus:"Failed",refreshError:error instanceof Error?error.message:"Unable to refresh members."}},row.updatedAt);
  }
  return updateResource(row.id,{data:{...row.data,userIds:members,memberCount:members.length,lastRefreshAt:at,nextRefreshAt,
    snapshotVersion:Number(row.data.snapshotVersion??0)+1,refreshStatus:"Ready",refreshError:null}},row.updatedAt);
}

function processScheduledSegmentExtensions(at: string, limit: number) {
  const due=listResources("segment-extensions").filter(row=>row.status!=="Archived"&&typeof row.data.nextRefreshAt==="string"&&row.data.nextRefreshAt<=at).slice(0,limit);
  let refreshed=0;
  for(const row of due)workspaceTransaction(()=>{
    const current=getResource(row.id);
    if(!current||current.status==="Archived"||current.updatedAt!==row.updatedAt)return;
    let definition:SegmentExtensionDefinition;
    try{definition=validateExtensionDefinition(current.data.definition);}
    catch(error){updateResource(current.id,{data:{...current.data,nextRefreshAt:null,refreshStatus:"Failed",refreshError:error instanceof Error?error.message:"Invalid extension definition."}},current.updatedAt);return;}
    if(definition.daily){refreshExtensionSnapshot(current,definition,String(current.data.workspaceId??"local"),at);refreshed++;}
  });
  return refreshed;
}
function validateSegmentTagFilters(data:Record<string,unknown>){
 if(data.audienceGroups!==undefined){const values:(string|number)[]=[];segmentGroupClauses(data,values,String(data.workspaceId??'local'));return;}
 segmentOptions(data.segmentOptions);
 const filters=Array.isArray(data.filters)?data.filters:[];
 for(const filter of filters)if(filter&&['event_likelihood_score','event_likelihood_category','churn_risk_score'].includes(filter.field))configuredAudienceRuleSQL(filter,[],String(data.workspaceId??'local'));
 const rules=filters.filter(filter=>filter&&typeof filter.field==='string'&&filter.operator&&!['is','is_not'].includes(filter.operator)).map((filter,index)=>({...filter,id:'segment-tag-'+index})) as AudienceRule[];
 if(!rules.length)return;
 const campaign:MessageDraft={channel:'push',config:{workspaceId:String(data.workspaceId??'local'),audienceGroups:[{id:'tag-validation',operator:'AND',exclude:false,rules}]}};
 const issues=campaignAudienceIssues(campaign);if(issues.length)throw new Error(issues.join(' '));
 for(const rule of rules)configuredAudienceRuleSQL(rule,[],String(data.workspaceId??'local'));
}
export function createResource(input: Pick<ResourceRecord, "type" | "name"> & Partial<ResourceRecord>){ return workspaceTransaction(()=>createResourceRecord(input)); }
function validateAudienceLocationResource(type:string,input:{name:string;status?:string;description?:string;data?:Record<string,unknown>}){
 if(type==='geofence-sets')validateGeofenceSet({name:input.name,status:input.status,data:input.data??{}});
 if(type==='location-settings'){const data=input.data??{};if(!Array.isArray(data.enabledAppIds)||data.enabledAppIds.some(id=>typeof id!=='string'))throw new Error('Choose valid apps for geofences.');for(const id of data.enabledAppIds)audienceScopedResource(id,['app-settings'],String(data.workspaceId??'local'));}
 if(type==='audience-merge-settings')validateAudienceMergeSettings(input.data??{});
 if(type==='audience-suppression-lists')validateAudienceSuppressionList(input);
}
function agentVersionData(agent: ResourceRecord) {
 const {agentVersionId: _draft, publishedAgentVersionId: _published, ...snapshot} = agent.data;
 const version = createResourceRecord({type:"agent-versions",name:agent.name,status:agent.status,data:{
  agentId:agent.id,workspaceId:String(agent.data.workspaceId??"local"),snapshot,description:agent.description,
 }});
 return {...snapshot,agentVersionId:version.id,publishedAgentVersionId:agent.status==="Active"?version.id:_published??null};
}

function agentRuntimeData(agent: ResourceRecord) {
 const version = typeof agent.data.publishedAgentVersionId==="string" ? getResource(agent.data.publishedAgentVersionId) : null;
 if(version?.type==="agent-versions"&&version.data.agentId===agent.id&&version.data.workspaceId===String(agent.data.workspaceId??"local"))
  return {...objectValue(version.data.snapshot),agentVersionId:version.id};
 if(consoleAgentTypes.includes(agent.type)&&agent.data.agentVersionId)throw new Error("Publish this Agent before using it in a Canvas.");
 return agent.data;
}

function createResourceRecord(input: Pick<ResourceRecord, "type" | "name"> & Partial<ResourceRecord>) {
  if(input.type==="canvas")validateFrequencyAssignment(db(),String(input.data?.workspaceId??"local"),objectValue(objectValue(input.data?.wizard).send));
  if(input.type==="frequency-capping-rules")input={...input,data:validateFrequencyResource(db(),input.data??{})};
  validateAudienceLocationResource(input.type,input);
  if (input.type === "tag-management") { const tag = createWorkspaceTag({ name: input.name, parentId: input.data?.parentId },String(input.data?.workspaceId??"local")); return getResource(tag.id)!; }
  if (input.type === "global-control-group") throw new Error("Use the versioned Global Control Group endpoint.");
  if (workspaceModules[input.type]) {
    validateModule(input.type, input);
    if (workspaceModules[input.type].singleton && listResources(input.type).some(row=>input.type!=="approval-workflow" ||
      String(row.data.workspaceId??"local")===String(input.data?.workspaceId??"local"))) throw new Error("Settings already exist. Reload before saving.");
    assertModuleUnique(input.type, input.data ?? {});
  }
  const record: ResourceRecord = { id: input.id && ["sdk-messages","campaign-jobs","webhook-retries","webhook-hosts","canvas-send-time"].includes(input.type)?input.id:uid("res"), type: input.type, name: input.name, status: input.status ?? "Draft", description: input.description ?? "New local resource", updatedAt: now(), data: input.type === "email-templates" ? { ...emailPreferenceCampaignDefaults(getEmailPreferences().data), ...input.data } : input.type === "content-blocks" ? { emailBlockTheme: getEmailPreferences().data.editor, width: getEmailPreferences().data.editor.blockWidthMode === "full" ? "100%" : getEmailPreferences().data.editor.blockWidth, ...input.data } : input.data ?? {} };
  if(record.type==="segments"){validateSegmentTagFilters(record.data);record.data={...record.data,apiIdentifier:randomUUID(),createdAt:record.updatedAt,createdBy:'Local user',lastEditedBy:'Local user'};}
  if(record.type==='audience-suppression-lists')record.data=normalizeAudienceSuppressionData(record.data,record.status);
  if(record.type==='audience-merge-settings')record.data={...record.data,scheduledEnabledAt:record.data.scheduled?record.updatedAt:null};
  if(record.type==="webhook-credentials"){
    record.data=normalizeWebhookCredential(record.data);
    if(listResources("webhook-credentials").some(row=>row.data.workspaceId===record.data.workspaceId&&row.name.trim().toLowerCase()===record.name.trim().toLowerCase()))
      throw new Error("This Webhook credential name is already used.");
  }
  if (consoleAgentTypes.includes(record.type)) {
    delete record.data.agentVersionId;
    delete record.data.publishedAgentVersionId;
    record.data = agentVersionData(record);
  }
  if (record.data.tags !== undefined) record.data = { ...record.data, tags: assignTags(db(),record.data.tags,record.type,String(record.data.workspaceId??"local")) };
  db().prepare("INSERT INTO resources VALUES (?, ?, ?, ?, ?, ?, ?)").run(record.id, record.type, record.name, record.status, record.description, record.updatedAt, JSON.stringify(record.data));
  audit("resource", record.id, "created", { type: record.type }); return record;
}

export function getResource(id: string): ResourceRecord | null {
  const row = db().prepare("SELECT * FROM resources WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? { id: String(row.id), type: String(row.type), name: String(row.name), status: String(row.status), description: String(row.description), updatedAt: String(row.updated_at), data: parseJson(String(row.data_json), {}) } : null;
}

export function updateResource(id: string, input: { name?: string; status?: string; description?: string; data?: Record<string, unknown> }, expectedUpdatedAt?: string){ return workspaceTransaction(()=>updateResourceRecord(id,input,expectedUpdatedAt)); }
function updateResourceRecord(id: string, input: { name?: string; status?: string; description?: string; data?: Record<string, unknown> }, expectedUpdatedAt?: string) {
  const existing = getResource(id);
  if (!existing) throw new Error("Resource not found");
  if(existing.type==="canvas")validateFrequencyAssignment(db(),String(input.data?.workspaceId??existing.data.workspaceId??"local"),objectValue(objectValue((input.data??existing.data).wizard).send));
  if(existing.type==="frequency-capping-rules")input={...input,data:validateFrequencyResource(db(),{...existing.data,...input.data},{id:existing.id,type:existing.type,data_json:JSON.stringify(existing.data),updated_at:existing.updatedAt})};
  if(existing.type==='audience-suppression-lists')input={...input,data:normalizeAudienceSuppressionData(input.data??existing.data,input.status??existing.status)};
  if(existing.type==='audience-merge-settings'&&input.data)input={...input,data:{...input.data,scheduledEnabledAt:input.data.scheduled?(existing.data.scheduled?existing.data.scheduledEnabledAt??existing.updatedAt:now()):null}};
  validateAudienceLocationResource(existing.type,{name:input.name??existing.name,status:input.status??existing.status,description:input.description??existing.description,data:input.data??existing.data});
  if (existing.type === "tag-management") { updateWorkspaceTag(id,{name:input.name,parentId:input.data?.parentId,expectedUpdatedAt},String(existing.data.workspaceId??"local")); return getResource(id)!; }
  if(existing.type==="webhook-credentials"&&input.name!==undefined&&listResources("webhook-credentials").some(row=>row.id!==id&&
    String(row.data.workspaceId??"local")===String(existing.data.workspaceId??"local")&&row.name.trim().toLowerCase()===input.name!.trim().toLowerCase()))
      throw new Error("This Webhook credential name is already used.");
  if(existing.type==="webhook-credentials"&&input.data!==undefined){
    const workspaceId=String(existing.data.workspaceId??"local");
    if(input.data.workspaceId!==undefined&&input.data.workspaceId!==workspaceId)throw new Error("A managed credential cannot move to another workspace.");
    input={...input,data:normalizeWebhookCredential({...input.data,workspaceId})};
  }
  if (existing.type === "global-control-group") throw new Error("Use the versioned Global Control Group endpoint.");
  if (existing.type === "email-preferences") throw new Error("Use the versioned email-preferences endpoint to change workspace settings.");
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== existing.updatedAt) throw new Error("Resource changed in another tab. Reload before saving.");
  if (existing.type === "landing-pages" && existing.status === "Published" && input.data && !objectValue(input.data.published).slug) {
    input = { ...input, data: { ...input.data, published: publishedLandingData(existing) } };
  }
  if (workspaceModules[existing.type]) {
    validateModule(existing.type, { name: input.name ?? existing.name, status: input.status ?? existing.status, data: input.data ?? existing.data }, existing);
    assertModuleUnique(existing.type, input.data ?? existing.data, id);
  }
  if(existing.type==="segments"){
   const data=input.data??existing.data;
   if(data.audienceGroups!==undefined){audienceSegmentStack.add(id);try{validateSegmentTagFilters(data);}finally{audienceSegmentStack.delete(id);}}else validateSegmentTagFilters(data);
   if(input.data)input={...input,data:{...input.data,apiIdentifier:existing.data.apiIdentifier??input.data.apiIdentifier??randomUUID(),createdAt:existing.data.createdAt,createdBy:existing.data.createdBy,lastEditedBy:'Local user'}};
  }
  if (input.data?.tags !== undefined) input = { ...input, data: { ...input.data, tags: assignTags(db(),input.data.tags,existing.type,String(input.data.workspaceId??existing.data.workspaceId??"local")) } };
  const updatedAt = existing.type === "frequency-capping-rules" || consoleAgentTypes.includes(existing.type) ? new Date(Math.max(Date.now(), Date.parse(existing.updatedAt) + 1)).toISOString() : now();
  if (consoleAgentTypes.includes(existing.type)) {
    const data = {...input.data ?? existing.data,workspaceId:String(existing.data.workspaceId??"local"),
      publishedAgentVersionId: existing.data.publishedAgentVersionId};
    input = {...input,data:agentVersionData({...existing,...input, name:input.name??existing.name,
      status:input.status??existing.status,description:input.description??existing.description, data})};
  }
  db().prepare("UPDATE resources SET name = ?, status = ?, description = ?, updated_at = ?, data_json = ? WHERE id = ?")
    .run(input.name ?? existing.name, input.status ?? existing.status, input.description ?? existing.description, updatedAt, JSON.stringify(input.data ?? existing.data), id);
  audit("resource", id, "updated", { type: existing.type });
  return getResource(id)!;
}

export function deleteResource(id: string, expectedUpdatedAt?: string) {
  const existing = getResource(id);
  if (!existing) throw new Error("Resource not found");
  if (expectedUpdatedAt !== undefined && existing.updatedAt !== expectedUpdatedAt) throw new Error("Resource changed in another tab. Reload before deleting.");
  if (existing.type === "tag-management") { deleteWorkspaceTag(id,expectedUpdatedAt,String(existing.data.workspaceId??"local")); return existing; }
  if(existing.type==="frequency-capping-rules"&&!getFrequencyCappingSnapshot(String(existing.data.workspaceId??"local")).capabilities.canEdit)throw Object.assign(new Error("Edit Frequency Capping Rules permission is required."),{status:403});
  if (existing.type === "global-control-group") throw new Error("Disable the Global Control Group using its settings endpoint.");
  if (existing.type === "email-preferences") throw new Error("Use the versioned email-preferences endpoint to change workspace settings.");
  db().prepare("DELETE FROM resources WHERE id = ?").run(id);
  audit("resource", id, "archived", { type: existing.type });
  return existing;
}

export function getEmailPreferences() {
  const existing = listResources("email-preferences")[0];
  return { data: normalizeEmailPreferences(existing?.data), updatedAt: existing?.updatedAt ?? null };
}

export function saveEmailPreferences(data: EmailPreferences, expectedUpdatedAt: string | null) {
  const errors = validateEmailPreferences(data);
  if (errors.length) throw new Error(errors.join("\n"));
  const conn = db();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const existing = listResources("email-preferences")[0];
    if ((existing?.updatedAt ?? null) !== expectedUpdatedAt) throw new Error("Email preferences changed in another tab. Reload before saving.");
    const updatedAt = now();
    if (existing) {
      conn.prepare("UPDATE resources SET data_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(data), updatedAt, existing.id);
    } else {
      conn.prepare("INSERT INTO resources VALUES (?, ?, ?, ?, ?, ?, ?)").run("workspace_email_preferences", "email-preferences", "Email Preferences", "Active", "Workspace email preferences", updatedAt, JSON.stringify(data));
    }
    if (data.removeBotClicks) conn.exec("UPDATE message_events SET event_type = 'bot_clicked' WHERE event_type = 'clicked' AND (json_extract(data_json, '$.bot') = 1 OR json_extract(data_json, '$.attributes.bot') = 1 OR json_extract(data_json, '$.attributes.isBot') = 1)");
    audit("email_preferences", "workspace_email_preferences", "updated", {});
    conn.exec("COMMIT");
    return { data, updatedAt };
  } catch (error) { conn.exec("ROLLBACK"); throw error; }
}

const localCanvasId = "canvas_local_main";
export type CanvasRecord = { workspaceId?: string; id: string; name: string; status: string; description: string; updatedAt: string; createdAt: string; createdBy: string; lastEditedBy: string; tags: string[]; team: string; experience: string; targetSegment: string; alertsConfigured: boolean; expiredInteractionData?:boolean; optimizedWithAI?:boolean; exceedsTargetingComplexity?:boolean; wizard: CanvasWizardConfig };
function canvasResource(id: string) {
  const resource = getResource(id);
  return resource?.type === "canvas" ? resource : null;
}
function canvasGraph(resource: ResourceRecord): CanvasGraph {
  return isCanvasGraph(resource.data) && resource.data.nodes.length ? {nodes:resource.data.nodes,edges:resource.data.edges,...(resource.data.variants?{variants:resource.data.variants}:{})} : structuredClone(initialCanvasGraph);
}
function canvasRecord(resource: ResourceRecord): CanvasRecord {
  const metadata = resource.data;
  return { id: resource.id, workspaceId:String(metadata.workspaceId??"local"), name: resource.name, status: resource.status, description: resource.description,
    updatedAt: resource.updatedAt, createdAt: typeof metadata.createdAt === "string" ? metadata.createdAt : resource.updatedAt,
    createdBy: typeof metadata.createdBy === "string" ? metadata.createdBy : "Local workspace",
    lastEditedBy: typeof metadata.lastEditedBy === "string" ? metadata.lastEditedBy : "Local workspace",
    tags: Array.isArray(metadata.tags) ? metadata.tags.filter((tag): tag is string => typeof tag === "string") : [],
    team: typeof metadata.team === "string" ? metadata.team : "", experience: typeof metadata.experience === "string" ? metadata.experience : "Canvas Flow",
    targetSegment: typeof metadata.targetSegment === "string" ? metadata.targetSegment : "All Users", alertsConfigured: metadata.alertsConfigured === true,
    expiredInteractionData:metadata.expiredInteractionData===true,optimizedWithAI:metadata.optimizedWithAI===true,exceedsTargetingComplexity:metadata.exceedsTargetingComplexity===true,
    wizard: normalizeCanvasWizard(metadata.wizard) };
}
export function listCanvases(workspaceId="local") { return listResources("canvas").filter(resource=>String(resource.data.workspaceId??"local")===workspaceId).map(canvasRecord); }
export function getCanvas(id: string) { const resource = canvasResource(id); return resource ? canvasRecord(resource) : null; }
export function decisioningCanvasChannels(id:string,workspaceId:string){
 const canvas=canvasResource(id);
 if(!canvas||String(canvas.data.workspaceId??'local')!==workspaceId)return [];
 try{
  return resolveCanvasLinkedMessages(canvasGraph(canvas),workspaceId).nodes
   .filter(node=>node.kind==='message'||node.kind==='optimizer')
   .map(node=>({channel:String(node.config?.channel??'email'),subscriptionGroupId:String(node.config?.subscriptionGroupId??'')}));
 }catch{return [];}
}
export function importCanvasBrowserDraft(input:unknown,workspaceId:string){
 const draft=objectValue(input),source=objectValue(draft.canvas);
 if(!workspaceId||String(source.workspaceId??'local')!==workspaceId)throw new Error('Import a browser draft from the selected workspace.');
 if(typeof source.id!=='string'||!source.id||source.id.length>200||typeof source.name!=='string'||!isCanvasGraph(draft.graph)||draft.graph.nodes.length>1000||draft.graph.edges.length>5000)throw new Error('The browser draft is invalid or too large.');
 const graph=draft.graph;
 return workspaceTransaction(()=>{
  const ledger=new CanvasRuntimePersistence(db()),key=[source.id as string],prior=ledger.get('browser_import',workspaceId,'browser-drafts',key),existing=prior?getCanvas(String(prior.data.serverCanvasId)):null;
  if(existing)return existing;
  const names=new Set(listCanvases(workspaceId).filter(canvas=>canvas.status!=='Archived').map(canvas=>canvas.name.toLowerCase()));
  let name=source.name as string,index=1;while(names.has(name.toLowerCase())){const suffix=` (imported${index>1?' '+index:''})`;name=(source.name as string).slice(0,120-suffix.length)+suffix;index++;}
  const imported=createCanvas({workspaceId,name,description:typeof source.description==='string'?source.description:'',tags:Array.isArray(source.tags)?source.tags.filter((tag):tag is string=>typeof tag==='string'):[],wizard:normalizeCanvasWizard(source.wizard),graph:structuredClone(graph)});
  ledger.put('browser_import',workspaceId,'browser-drafts',key,{serverCanvasId:imported.id,sourceId:source.id,importedAt:now()});
  return imported;
 });
}
export function createCanvas(input: { name: string; description?: string; tags?: string[]; graph?: CanvasGraph; wizard?: CanvasWizardConfig; workspaceId?:string }){ return workspaceTransaction(()=>createCanvasRecord(input)); }
function createCanvasRecord(input: { name: string; description?: string; tags?: string[]; graph?: CanvasGraph; wizard?: CanvasWizardConfig; workspaceId?:string }) {
  if(input.graph&&!isCanvasGraph(input.graph))throw new Error("Invalid Canvas graph.");
  if (canvasRateChannelConflict(input.wizard?.send?.channelLimits)) throw new Error("Choose at most one rate limit per channel.");
  validateFrequencyAssignment(db(),input.workspaceId??"local",objectValue(input.wizard?.send));
  const name = input.name.trim();
  if (!name || name.length > 120) throw new Error("Canvas name must be 1–120 characters.");
  if (listCanvases(input.workspaceId??"local").some(item => item.name.toLowerCase() === name.toLowerCase() && item.status !== "Archived")) throw new Error("A Canvas with this name already exists.");
  for(const node of input.graph?.nodes??[]){
    if(node.config?.linkedCampaignId===undefined)continue;
    const campaign=typeof node.config.linkedCampaignId==='string'?getCampaign(node.config.linkedCampaignId):null;
    if(!campaign||String(campaign.config.workspaceId??'local')!==(input.workspaceId??'local')||campaign.channel!==node.config.channel)throw new Error('Choose a linked Campaign from this Canvas workspace with the same message channel.');
  }
  const timestamp = now();
  const resource: ResourceRecord = { id: crypto.randomUUID(), type: "canvas", name, status: "Draft", description: input.description?.trim() ?? "", updatedAt: timestamp,
    data: { ...(input.graph ?? structuredClone(initialCanvasGraph)), workspaceId:input.workspaceId??"local", createdAt: timestamp, createdBy: "Local workspace", lastEditedBy: "Local workspace", tags: assignTags(db(), input.tags, "canvas",input.workspaceId??"local"), experience: "Canvas Flow", targetSegment: "All Users", alertsConfigured: false, wizard: input.wizard ?? structuredClone(defaultCanvasWizard) } };
  db().prepare("INSERT INTO resources VALUES (?, ?, ?, ?, ?, ?, ?)").run(resource.id, resource.type, resource.name, resource.status, resource.description, resource.updatedAt, JSON.stringify(resource.data));
  audit("canvas", resource.id, "created", {});
  return canvasRecord(resource);
}
export function updateCanvas(id: string, input: { name?: string; description?: string; tags?: string[]; status?: string; alertsConfigured?: boolean; wizard?: CanvasWizardConfig }, expectedUpdatedAt?: string) {
  const existing = canvasResource(id);
  if (!existing) throw new Error("Canvas not found.");
  if (canvasRateChannelConflict(input.wizard?.send?.channelLimits)) throw new Error("Choose at most one rate limit per channel.");
  const name = input.name?.trim() ?? existing.name;
  if (!name || name.length > 120) throw new Error("Canvas name must be 1–120 characters.");
  if (input.status && !["Draft", "Active", "Stopped", "Archived", "Idle"].includes(input.status)) throw new Error("Invalid Canvas status.");
  if (input.tags && (!Array.isArray(input.tags) || input.tags.some(tag => typeof tag !== "string"))) throw new Error("Invalid tags.");
  if ((existing.status === "Active"||existing.data.firstLaunchedAt||db().prepare('SELECT 1 FROM canvas_runs WHERE canvas_id=? LIMIT 1').get(id)) && input.wizard && JSON.stringify(normalizeCanvasWizard(input.wizard).conversionEvents) !== JSON.stringify(normalizeCanvasWizard(existing.data.wizard).conversionEvents)) throw new Error("Conversion events cannot be changed after a Canvas has launched.");
  if (listCanvases(String(existing.data.workspaceId??"local")).some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase() && item.status !== "Archived")) throw new Error("A Canvas with this name already exists.");
  return canvasRecord(updateResource(id, { name, description: input.description ?? existing.description, status: input.status ?? existing.status,
    data: { ...existing.data, tags: input.tags ?? existing.data.tags ?? [], alertsConfigured: input.alertsConfigured ?? existing.data.alertsConfigured ?? false,
      wizard: input.wizard ? normalizeCanvasWizard(input.wizard) : existing.data.wizard ?? structuredClone(defaultCanvasWizard),
      ...(input.status==='Active'&&existing.status==='Stopped'?{lastResumedAt:now(),lastStoppedAt:existing.data.lastStoppedAt??existing.updatedAt}:{}),
      ...(input.status==='Stopped'&&existing.status==='Active'?{lastStoppedAt:now(),lastResumedAt:null}:{}), lastEditedBy: "Local workspace" } }, expectedUpdatedAt));
}
export function duplicateCanvas(id: string) {
  const source = canvasResource(id);
  if (!source) throw new Error("Canvas not found.");
  let name = `${source.name} copy`; let suffix = 2;
  while (listCanvases(String(source.data.workspaceId??"local")).some(item => item.name.toLowerCase() === name.toLowerCase() && item.status !== "Archived")) name = `${source.name} copy ${suffix++}`;
  const graph = canvasGraph(source);
  return createCanvas({ name, workspaceId:String(source.data.workspaceId??"local"), description: source.description, tags: canvasRecord(source).tags, wizard: canvasRecord(source).wizard,
    graph: { ...graph, nodes: graph.nodes.map(node => node.config?.linkedCampaignId ? { ...node, config: { ...node.config, linkedCampaignId: undefined } } : node) } });
}
export function copyCanvasToWorkspace(id:string,targetWorkspaceId:string){
 const source=canvasResource(id);if(!source)throw new Error('Canvas not found.');
 const target=listCampaignWorkspaces().find(workspace=>workspace.id===targetWorkspaceId);if(!target)throw new Error('Choose an available workspace.');
 if(target.id===String(source.data.workspaceId??'local'))throw new Error('Choose a different workspace.');
 const wizard=normalizeCanvasWizard(source.data.wizard),graph=structuredClone(canvasGraph(source));
 wizard.audience={...structuredClone(defaultCanvasWizard.audience)};
 wizard.send.frequencyCategoryId="";
 wizard.entry={...wizard.entry,triggers:[]};wizard.conversionEvents=wizard.conversionEvents.map(event=>({...event,appScope:'all'}));
 for(const node of graph.nodes){
  if(!node.config)continue;
  node.config=withoutWebhookCredentialIds(node.config);
  const configs=[node.config,...(Array.isArray(node.config.additionalChannels)?node.config.additionalChannels:[])];
  for(const config of configs)for(const key of ['linkedCampaignId','subscriptionGroupId','appId','canvasId','destinationCanvasId','destinationId','featureFlagId','cohortId','agentId','segmentIds','filterGroups','audienceGroups','surveyId'])delete config[key];
  if(Array.isArray(node.config.paths))node.config.paths=node.config.paths.map(path=>({...path,segmentIds:[],filterGroups:[],triggers:[]}));
 }
 let name=source.name+' (Copy)',suffix=2;const names=new Set(listCanvases(target.id).map(item=>item.name.toLowerCase()));while(names.has(name.toLowerCase()))name=source.name+` (Copy ${suffix++})`;
 const result=createCanvas({name,description:source.description,workspaceId:target.id,graph,wizard,tags:[]});
 audit('canvas',result.id,'copied_to_workspace',{sourceCanvasId:id,sourceWorkspaceId:source.data.workspaceId??'local',targetWorkspaceId:target.id});return result;
}
function resolveCanvasLinkedMessages(graph: CanvasGraph,workspaceId:string): CanvasGraph {
  return { ...graph, nodes: graph.nodes.map(node => {
    if (node.kind !== "message" || !node.config?.linkedCampaignId) return node;
    const campaign = getCampaign(node.config.linkedCampaignId);
    if (!campaign || campaign.channel !== node.config.channel || String(campaign.config.workspaceId??'local')!==workspaceId) return node;
    return { ...node, config: { ...node.config, ...campaign.config, subject: campaign.subject ?? node.config.subject, message: campaign.body ?? node.config.message, linkedCampaignId: campaign.id } };
  }) };
}
export function getCanvasWorkspace(canvasId = localCanvasId) {
  const resource = canvasResource(canvasId);
  const rows = db().prepare("SELECT * FROM canvas_runs WHERE canvas_id = ? ORDER BY created_at DESC LIMIT 8").all(canvasId) as Record<string, unknown>[];
  const runs: CanvasRun[] = rows.map(row => {
    const due = db().prepare(`SELECT min(due_at) AS due_at FROM (
      SELECT due_at FROM canvas_pending_steps WHERE run_id = ?
      UNION ALL SELECT json_extract(data_json,'$.dueAt') FROM resources WHERE status IN ('Pending','Configuration required')
      AND (type='canvas-sms-deliveries' OR type='canvas-runtime-state' AND json_extract(data_json,'$.kind') IN ('message-channel','delivery','connector','connected-content','step-retry'))
      AND json_extract(data_json,'$.runId') = ?
    )`).get(String(row.id),String(row.id)) as { due_at: string | null };
    return { id: String(row.id), createdAt: String(row.created_at), entered: Number(row.entered_count), completed: Number(row.completed_count), messages: Number(row.message_count), traces: parseJson(String(row.traces_json), [] as CanvasTrace[]), nextDueAt: due.due_at };
  });
  return { graph: resource ? resolveCanvasLinkedMessages(canvasGraph(resource),String(resource.data.workspaceId??'local')) : null, updatedAt: resource?.updatedAt ?? null, runs, canvas: resource ? canvasRecord(resource) : null };
}

function activeCanvasOptimizerCount(graph:CanvasGraph){
 const entry=graph.nodes.find(node=>node.kind==='entry');
 if(!entry)return 0;
 const seen=new Set([entry.id]),queue=[entry.id];
 for(let index=0;index<queue.length;index++){
  for(const [from,to] of graph.edges)if(from===queue[index]&&!seen.has(to)){seen.add(to);queue.push(to);}
 }
 return graph.nodes.filter(node=>node.kind==='optimizer'&&seen.has(node.id)).length;
}
function validateCanvasOptimizerLimit(graph:CanvasGraph,workspaceId:string,canvasId:string){
 const limit=messagePrioritizationLimits(db(),workspaceId).optimizerSteps;
 if(!Number.isFinite(limit))return;
 const used=listResources('canvas').filter(row=>row.status==='Active'&&row.data.workspaceId===workspaceId&&row.id!==canvasId)
  .reduce((count,row)=>count+activeCanvasOptimizerCount(canvasGraph(row)),0);
 if(used+activeCanvasOptimizerCount(graph)>limit)throw new Error('This workspace supports one active Content Optimizer step.');
}
function validatePublishedOptimizer(old:CanvasNode,updated:CanvasNode){
 const before=old.config??{},after=updated.config??{};
 const goal=(config:Record<string,unknown>)=>config.optimizationEvent??canvasOptimizerGoals(config)[0];
 if(before.channel!==after.channel||goal(before)!==goal(after)||before.subscriptionGroupId!==after.subscriptionGroupId||
  before.messageType!==after.messageType||objectValue(before.channelValues).messageType!==objectValue(after.channelValues).messageType)
  throw new Error('The channel, optimization event, and subscription settings are locked after launch.');
 const original=canvasOptimizerComponents(before),edited=canvasOptimizerComponents(after);
 if(original.length!==edited.length)throw new Error('Content Optimizer components are locked after launch.');
 for(const component of original){
  const next=edited.find(item=>item.id===component.id&&item.type===component.type);
  if(!next)throw new Error('Content Optimizer components are locked after launch.');
  if(component.variants.some(variant=>!next.variants.some(item=>item.id===variant.id&&item.value===variant.value)))
   throw new Error('Published variant content is locked. Deactivate a variant or add a new one.');
 }
}
function publishOptimizerRevisions(canvas:ResourceRecord,graph:CanvasGraph,publishedAt:string){
 const workspaceId=String(canvas.data.workspaceId??'local'),state=new CanvasRuntimePersistence(db());
 const revisions={...objectValue(canvas.data.optimizerRevisions)};
 for(const node of graph.nodes.filter(item=>item.kind==='optimizer')){
  const previous=typeof revisions[node.id]==='string'?state.get('optimizer-version',workspaceId,canvas.id,[node.id,String(revisions[node.id])]):null;
  const signature=createHash('sha256').update(JSON.stringify(node.config??{})).digest('hex');
  if(previous?.data.signature===signature)continue;
  const version=uid('optimizer');
  state.insertIfAbsent('optimizer-version',workspaceId,canvas.id,[node.id,version],{
   nodeId:node.id,startedAt:publishedAt,version,signature,config:node.config??{},
  },'Learning');
  revisions[node.id]=version;
 }
 return revisions;
}

export function saveCanvasGraph(graph: CanvasGraph, expectedUpdatedAt?: string | null, canvasId = localCanvasId) {
  const existing = canvasResource(canvasId);
  if (existing && expectedUpdatedAt !== undefined && expectedUpdatedAt !== existing.updatedAt) throw new Error("Canvas draft changed in another tab. Reload before saving.");
  if(existing)for(const node of graph.nodes){if(!node.config?.linkedCampaignId)continue;const campaign=getCampaign(node.config.linkedCampaignId);if(!campaign||String(campaign.config.workspaceId??'local')!==String(existing.data.workspaceId??'local'))throw new Error('Choose a linked Campaign from this Canvas workspace.');}
  if(existing?.data.firstLaunchedAt){
  if(existing.status==='Active')validateCanvasOptimizerLimit(graph,String(existing.data.workspaceId??'local'),canvasId);
  for(const old of canvasGraph(existing).nodes.filter(node=>node.kind==='optimizer')){
   const next=graph.nodes.find(node=>node.id===old.id);
   if(next){
    if(next.kind!=='optimizer')throw new Error('A published Content Optimizer cannot change its step type.');
    validatePublishedOptimizer(old,next);
   }
  }
  for(const old of canvasGraph(existing).nodes.filter(node=>node.kind==='action_paths')){
   const updated=graph.nodes.find(node=>node.id===old.id&&node.kind===old.kind);
   if(updated&&Boolean(updated.config?.rankedPaths)!==Boolean(old.config?.rankedPaths))throw new Error('Action Paths ranking is locked after launch.');
  }
  for(const old of canvasGraph(existing).nodes.filter(node=>node.kind==='audience_paths')){
   const updated=graph.nodes.find(node=>node.id===old.id&&node.kind===old.kind);
   if(updated&&JSON.stringify(canvasPaths(old).map(path=>path.id))!==JSON.stringify(canvasPaths(updated).map(path=>path.id)))throw new Error('Audience Paths ordering is locked after launch.');
  }
 }
 if(existing&&JSON.stringify(canvasGraph(existing))!==JSON.stringify(graph))createResource({type:'canvas-versions',name:existing.name,status:'Saved',data:{canvasId,workspaceId:String(existing.data.workspaceId??'local'),savedAt:existing.updatedAt,graph:structuredClone(canvasGraph(existing))}});
  graph=resolveCanvasLinkedMessages({...graph,nodes:graph.nodes.map(node=>{
    if(node.kind!=="message"||!node.config?.channel)return node;
    const defaults=emailPreferenceCampaignDefaults(getEmailPreferences().data);
    const primary=node.config.channel==="email"?{...defaults,...node.config}:node.config;
    const additionalChannels=Array.isArray(node.config.additionalChannels)?node.config.additionalChannels.map(channel=>channel.channel==="email"?{...defaults,...channel}:channel):undefined;
    return {...node,config:{...primary,...(additionalChannels?{additionalChannels}:{})}};
  })},String(existing?.data.workspaceId??'local'));
  const updatedAt = now();
  const optimizerRevisions=existing?.status==='Active'?publishOptimizerRevisions(existing,graph,updatedAt):objectValue(existing?.data.optimizerRevisions);
  if (!existing && canvasId !== localCanvasId) throw new Error("Canvas not found.");
  db().prepare("INSERT INTO resources VALUES (?, 'canvas', ?, 'Draft', ?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at, data_json=excluded.data_json")
    .run(canvasId, existing?.name ?? "Local canvas draft", existing?.description ?? "Saved visual journey graph", updatedAt, JSON.stringify({ ...existing?.data, ...graph, graphRevision:uid("graph"),optimizerRevisions,lastEditedBy: "Local workspace" }));
  audit("canvas", canvasId, existing ? "updated" : "created", { nodeCount: graph.nodes.length, edgeCount: graph.edges.length });
  return { graph, updatedAt };
}
export function listCanvasVersions(canvasId:string,workspaceId:string){const canvas=getCanvas(canvasId);if(!canvas||(canvas.workspaceId??'local')!==workspaceId)throw new Error('Canvas not found.');return listResources('canvas-versions').filter(version=>version.data.canvasId===canvasId&&String(version.data.workspaceId??'local')===workspaceId).map(version=>({id:version.id,savedAt:String(version.data.savedAt??version.updatedAt),graph:version.data.graph})).sort((a,b)=>b.savedAt.localeCompare(a.savedAt)).slice(0,30);}
export function restoreCanvasVersion(canvasId:string,versionId:string,workspaceId:string,updatedAt?:string){const version=listCanvasVersions(canvasId,workspaceId).find(version=>version.id===versionId);if(!version||!isCanvasGraph(version.graph))throw new Error('Choose an available Canvas version.');return saveCanvasGraph(version.graph,updatedAt,canvasId);}

export function canvasWorkspaceQuietHours(workspaceId='local'){const value=getResource(`canvas-quiet-hours:${workspaceId}`);return{start:String(value?.data.start??'00:00'),end:String(value?.data.end??'08:00'),configured:Boolean(value),updatedAt:value?.updatedAt??null};}
export function saveCanvasWorkspaceQuietHours(workspaceId:string,input:{start:string;end:string;updatedAt:string|null}){
 const previous=canvasWorkspaceQuietHours(workspaceId);if(input.updatedAt!==previous.updatedAt)throw new Error('Workspace quiet hours changed. Reload before saving.');
 const minutes=(value:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value)?Number(value.slice(0,2))*60+Number(value.slice(3)):NaN;
 const duration=(minutes(input.end)-minutes(input.start)+1440)%1440;if(!Number.isFinite(duration)||duration===0||duration>1200)throw new Error('Quiet hours must be longer than zero and no more than 20 hours.');
 const timestamp=now();db().prepare("INSERT INTO resources VALUES (?, 'workspace-quiet-hours', 'Workspace quiet hours', 'Active', '', ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,data_json=excluded.data_json").run(`canvas-quiet-hours:${workspaceId}`,timestamp,JSON.stringify({workspaceId,start:input.start,end:input.end}));return canvasWorkspaceQuietHours(workspaceId);
}
function canvasStepAudienceQuery(config:NonNullable<CanvasNode['config']>,workspaceId:string){
 const segments=Array.isArray(config.segmentIds)?config.segmentIds as string[]:[],groups=Array.isArray(config.filterGroups)?config.filterGroups as AudienceGroup[]:[];
 const query=configuredAudienceSQL({channel:'push',config:{workspaceId,audienceGroups:groups.filter(group=>group.rules.length&&!group.rules.some(rule=>rule.field===canvasContextFilter))}}),clauses=[query.sql,...segments.map(id=>canvasSegmentExpression(id,query.values,workspaceId))];
 return{sql:clauses.map(clause=>'('+clause+')').join(' AND '),values:query.values};
}
function canvasStepAudienceMatches(config:NonNullable<CanvasNode['config']>,user:UserRecord,workspaceId:string,context:Record<string,unknown>={}):boolean{
 const query=canvasStepAudienceQuery(config,workspaceId);
 if(!db().prepare(`SELECT 1 FROM users u WHERE u.id=? AND (${query.sql})`).get(user.id,...query.values))return false;
 const groups=Array.isArray(config.filterGroups)?config.filterGroups as AudienceGroup[]:[];
 const profile={...user.attributes,country:user.country,email:user.email};
 return groups.filter(group=>group.rules.some(rule=>rule.field===canvasContextFilter)).every(group=>{
  const results=group.rules.map(rule=>rule.field===canvasContextFilter
   ?canvasContextRuleMatches(rule,context,profile)
   :canvasStepAudienceMatches({filterGroups:[{...group,exclude:false,rules:[rule]}]},user,workspaceId));
  const matches=group.operator==='OR'?results.some(Boolean):results.every(Boolean);
  return group.exclude?!matches:matches;
 });
}
function canvasConnectedContentResolver(
 state:CanvasRuntimePersistence,scope:{workspaceId:string;canvasId:string;runId:string;userId:string;nodeId:string;at:string},
 onWait:()=>void,
){
 const {workspaceId,canvasId,runId,userId,nodeId,at}=scope;
 const version=canvasRunPolicyVersion(state.get('enrollment',workspaceId,canvasId,[runId,userId]));
 const occurrence=new Map<string,number>();
 return (request:ConnectedContentRequest)=>{
  const url=canvasConnectedContentDestination(request.url).href;
  const serialized=JSON.stringify({...request,url});
  const count=(occurrence.get(serialized)??0)+1;
  occurrence.set(serialized,count);
  const separate=version>=3&&(request.noCache||request.method==='POST'&&!request.cacheMaxAge);
  const key=createHash('sha256').update(separate?JSON.stringify([serialized,count]):serialized).digest('hex');
  const keys=[runId,userId,nodeId,key],cached=state.get('connected-content',workspaceId,canvasId,keys);
  if(cached?.status==='Completed')return cached.data.value;
  if(cached?.status==='Unavailable'){if(version>=3)return undefined;throw new Error('Connected Content data is unavailable.');}
  if(cached?.status==='Failed'){
   const error=new Error('Connected Content retry window exhausted.');
   error.name='CanvasConnectedContentExhausted';
   throw error;
  }
  state.insertIfAbsent('connected-content',workspaceId,canvasId,keys,
   {key,runId,userId,nodeId,request:{...request,url},runtimeVersion:version,resumeNodeId:nodeId,dueAt:at,attempts:0},'Pending');
  onWait();
  const error=new Error('Waiting for Connected Content.');
  error.name='CanvasConnectedContentPending';
  throw error;
 };
}
function canvasContentControlError(error:unknown):string|undefined{
 let current=error;
 for(let i=0;i<6&&current&&typeof current==='object';i++){
  const value=current as Error&{originalError?:unknown};
  if(/^CanvasConnectedContent/.test(value.name))return value.name;
  current=value.originalError??value.cause;
 }
}
class CanvasTransientStepError extends Error {
 constructor(readonly errorCode:string){super('A Canvas step dependency is temporarily unavailable.');}
}

function canvasStepFailure(error:unknown){
 let reason=error;
 for(let depth=0;depth<8&&reason&&typeof reason==='object';depth++){
  if(reason instanceof CanvasTransientStepError)return reason.errorCode;
  const nested=reason as Error&{code?:string;errcode?:number;originalError?:unknown};
  if(nested.code==='SQLITE_BUSY'||nested.code==='SQLITE_LOCKED'||nested.errcode===5||nested.errcode===6)return 'storage_busy';
  reason=nested.originalError??nested.cause;
 }
 return null;
}

function canvasAllocatePromotionCode(name:string,workspaceId:string,canvasId:string,runId:string,nodeId:string,userId:string){
 const list=listResources('promotion-codes').find(row=>row.name===name&&row.status!=='Archived'&&String(row.data.workspaceId??'local')===workspaceId);
 if(!list)throw new Error('Choose an active promotion code list in this workspace.');
 const allocations=listResources('promotion-code-allocations').filter(row=>row.data.listId===list.id);
 const state=new CanvasRuntimePersistence(db()),key=[runId,userId,nodeId,list.id];
 const assigned=state.get('promotion-assignment',workspaceId,canvasId,key);
 if(typeof assigned?.data.code==='string')return assigned.data.code;
 const used=new Set(allocations.map(row=>row.data.code));
 const code=(Array.isArray(list.data.codes)?list.data.codes:[]).find(value=>typeof value==='string'&&value&&!used.has(value));
 if(!code)throw new CanvasTransientStepError('promotion_codes_unavailable');
 createResource({type:'promotion-code-allocations',name:list.name,status:'Assigned',data:{listId:list.id,userId,code,campaignId:canvasId,runId,nodeId}});
 state.insertIfAbsent('promotion-assignment',workspaceId,canvasId,key,{runId,userId,nodeId,code},'Assigned');
 return String(code);
}

function scheduleCanvasStepRetry(
 state:CanvasRuntimePersistence,scope:{workspaceId:string;canvasId:string;runId:string;userId:string;nodeId:string},at:string,errorCode:string,
){
 const {workspaceId,canvasId,runId,userId,nodeId}=scope,keys=[runId,userId,nodeId];
 const previous=state.get('step-retry',workspaceId,canvasId,keys);
 const failures=Number(previous?.data.failures??0)+1;
 const retry=failures<=13;
 const dueAt=retry?new Date(Date.parse(at)+Math.min(300,2**failures)*1000).toISOString():null;
 state.put('step-retry',workspaceId,canvasId,keys,{...scope,resumeNodeId:nodeId,failures,errorCode,dueAt,finishedAt:retry?null:at},retry?'Pending':'Exhausted');
 if(!retry){
  const enrollment=state.get('enrollment',workspaceId,canvasId,[runId,userId]);
  if(enrollment)state.put('enrollment',workspaceId,canvasId,[runId,userId],{completionReason:'step_retries_exhausted'},enrollment.status);
 }
 return !retry;
}
function canvasStepContextValues(user:UserRecord,config:NonNullable<CanvasNode['config']>,prior:Record<string,unknown>={},workspaceId=String(userProfileWorkspace(user)),entryProperties:Record<string,unknown>={},resolver?:ReturnType<typeof canvasConnectedContentResolver>,promotion?:((name:string)=>string)){
 const profile={...user.attributes,first_name:user.firstName,user_id:user.id,email:user.email,country:user.country,canvas_entry_properties:entryProperties};
 return evaluateCanvasVariables(
  (Array.isArray(config.contextVariables)?config.contextVariables:[]) as CanvasContextVariable[],
  prior,
  (value,values)=>resolveLiquidPreview(value,{...profile,canvas_context:values,__resolveConnectedContent:resolver,__allocateCanvasPromotionCode:promotion},'en',emailWorkspaceLiquid(workspaceId),true),
  error=>Boolean(canvasContentControlError(error)||canvasStepFailure(error)),
 );
}
function requireActiveDecisioningDestination(id:string,workspaceId:string){
 const agent=requireLocalDecisioningAgent(db(),id,workspaceId);
 if(agent.status!=='Active'||!agent.versionId||localDecisioningVersion(db(),agent.versionId,agent.id,workspaceId).config.mode!=='real')throw new Error('Choose an active published real Decisioning agent from this workspace.');
 return agent;
}
export function previewCanvasStep(node:CanvasNode,lookup:string,workspaceId='local'){
 const issues=canvasStepIssues(node);if(issues.length)throw new Error(issues.join(' '));
 const record=db().prepare('SELECT id FROM users WHERE id=? OR lower(email)=lower(?) LIMIT 1').get(lookup,lookup) as {id:string}|undefined;
 const user=record?getUser(record.id):null;if(!user||String(user.attributes.workspaceId??'local')!==workspaceId)return{found:false};
 if(node.kind==='branch')return{found:true,userId:user.id,matches:canvasStepAudienceMatches(node.config??{},user,workspaceId)};
 if(node.kind==='audience_paths'){const paths=Array.isArray(node.config?.paths)?node.config.paths as Array<{id:string;name:string;exit?:boolean;segmentIds?:string[];filterGroups?:AudienceGroup[]}>:[],path=paths.find(path=>path.id!=='everyone_else'&&canvasStepAudienceMatches(path,user,workspaceId))??paths.find(path=>path.id==='everyone_else');return{found:true,userId:user.id,path:path?.name??'No matching group',exit:path?.exit??false};}
 if(node.kind==='update'){const before={...user.attributes,country:user.country,lifecycle:user.lifecycle,subscribed:user.subscribed};return{found:true,userId:user.id,before,after:canvasUpdatedProfile(before,node.config??{},value=>resolveLiquidPreview(value,{...user.attributes,first_name:user.firstName,email:user.email,user_id:user.id},'en',emailWorkspaceLiquid(workspaceId),true))};}
 if(node.kind==='context')return{found:true,userId:user.id,context:canvasStepContextValues(user,node.config??{}).values};
 if(node.kind==='destination'&&node.config?.destinationType==='agent'&&getResource(String(node.config.destinationId))?.data.engine==='linucb-v1'){const agent=requireActiveDecisioningDestination(String(node.config.destinationId),workspaceId);return{found:true,userId:user.id,destination:agent.name,local:true,willEnroll:true,continuesCanvas:true};}
 throw new Error('Preview is not available until this step has a configured provider.');
}
export function searchCanvasTestUsers(workspaceId:string,q=''){
 const query=`%${q.trim().slice(0,200)}%`;
 return db().prepare(`SELECT id,email,first_name AS firstName FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=? AND (id LIKE ? OR email LIKE ? OR first_name LIKE ?) ORDER BY id LIMIT 50`).all(workspaceId,query,query,query) as Array<{id:string;email:string;firstName:string}>;
}
function withCanvasPreviewProfile<T>(canvasId:string,userId:string,profile:Record<string,unknown>,action:(user:UserRecord,canvas:CanvasRecord)=>T):T{
 const canvas=getCanvas(canvasId),user=getUser(userId);if(!canvas||!user||String(userProfileWorkspace(user))!==(canvas.workspaceId??'local'))throw new Error('Choose a test user from this Canvas workspace.');
 const conn=db(),savepoint=uid('canvas_preview'),attributes={...user.attributes,...profile,workspaceId:canvas.workspaceId??'local'};
 conn.exec(`SAVEPOINT ${savepoint}`);
 try{
  conn.prepare('UPDATE users SET country=?,lifecycle=?,email=?,subscribed=?,reachable=?,email_subscription_status=?,attributes_json=? WHERE id=?').run(String(profile.country??user.country),String(profile.lifecycle??user.lifecycle),String(profile.email??user.email),typeof profile.subscribed==='boolean'?Number(profile.subscribed):Number(user.subscribed),typeof profile.reachable==='boolean'?Number(profile.reachable):Number(user.reachable),['opted_in','subscribed','unsubscribed'].includes(String(profile.emailSubscriptionStatus))?String(profile.emailSubscriptionStatus):user.emailSubscriptionStatus,JSON.stringify(attributes),userId);
  return action(getUser(userId)!,canvas);
 }finally{conn.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);}
}
export function previewCanvasConditionsOnProfile(canvasId:string,userId:string,config:Record<string,unknown>,profile:Record<string,unknown>,context:Record<string,unknown>={}){return withCanvasPreviewProfile(canvasId,userId,profile,(user,canvas)=>canvasStepAudienceMatches(config,user,canvas.workspaceId??'local',context));}
export function canvasTestMessageEligibility(canvasId:string,userId:string,node:CanvasNode,profile:Record<string,unknown>,at:string){
 const canvas=getCanvas(canvasId),user=getUser(userId);if(!canvas||!user||String(userProfileWorkspace(user))!==(canvas.workspaceId??'local'))throw new Error('Choose a test user from this Canvas workspace.');
 const workspaceId=canvas.workspaceId??'local',channel=String(node.config?.channel??'email'),policy=frequencyPolicy(canvas.wizard.send),ctx:FrequencyDispatch={workspaceId,userId,entityType:'canvas',entityId:canvasId,channel,dispatchId:uid('preview'),timestamp:at,obey:policy.frequencyCapping,count:false};
 // Initialize the quota ledger outside the rolled-back profile snapshot; no slot is reserved.
 reserveFrequencyDispatch(ctx);
 return withCanvasPreviewProfile(canvasId,userId,profile,(current,record)=>{
  const reasons:string[]=[],send=record.wizard.send,groupId=String(node.config?.subscriptionGroupId??''),group=groupId?getSubscriptionGroup(groupId):null,expected:Record<string,string>={email:'Email',sms:'SMS',whatsapp:'WhatsApp',line:'LINE',kakao:'KakaoTalk'};
  if(!current.reachable)reasons.push('The user is not reachable.');
  if(heldByGlobalControl(userId,globalControlSettings(workspaceId),record.tags,channel))reasons.push('The user is in the workspace control group.');
  if(channel==='email'&&(!current.email||send.subscriptionMode!=='all'&&(send.subscriptionMode==='opted_in_only'?current.emailSubscriptionStatus!=='opted_in':current.emailSubscriptionStatus==='unsubscribed')))reasons.push('The user does not meet email subscription eligibility.');
  if(channel==='kakao'&&!kakaoRecipient(current.attributes))reasons.push('The user has no KakaoTalk recipient phone number.');
  if(['sms','whatsapp','line','kakao'].includes(channel)&&!groupId)reasons.push('Choose a subscription group for this channel.');
  if(groupId&&(!group||group.status!=='Active'||group.channel!==expected[channel]||audienceSubscriptionGroupWorkspace(groupId)!==workspaceId||getAudienceUserSubscriptionState(groupId,userId)!=='subscribed'))reasons.push('The user is not subscribed to this channel group.');
  if(legacySuppressionEntries(workspaceId).some(entry=>current.email.toLowerCase()===entry||current.email.toLowerCase().endsWith('@'+entry))||audienceSuppressionMatches(userId,{workspaceId,channel,tags:record.tags}).length)reasons.push('The user matches a suppression list.');
  if(!reserveFrequencyDispatch(ctx).allowed)reasons.push('The user has reached a workspace frequency cap.');
  const quiet=send.quietMode==='workspace'?canvasWorkspaceQuietHours(workspaceId):{start:send.quietStart,end:send.quietEnd},settings={quietHours:send.quietEnabled&&node.config?.messageQuietHours!==false,quietStart:quiet.start,quietEnd:quiet.end};
  if(send.quietFallback==='abort'&&inQuietHours(new Date(at),settings,String(current.attributes.timezone??current.attributes.time_zone??'UTC')))reasons.push('This message is skipped during quiet hours.');
  return{eligible:reasons.length===0,reasons};
 });
}
function compileCanvasRuntimeMessage(draft:MessageDraft,user:UserRecord,profile:Record<string,unknown>,test=false):Record<string,unknown>{
 if(draft.channel==='email')return prepareEmailMessage(draft,user.id,test?'test':'campaign',profile);
 const workspaceVariables=()=>smsWorkspaceVariables(String(draft.config?.workspaceId??'local'),profile,String(draft.id),draft);
 if(draft.channel==='sms')return compileSms(draft,profile,url=>shortenMessageLink(url,String(draft.id),user.id,typeof draft.config?.nodeId==='string'?draft.config.nodeId:undefined,test),workspaceVariables());
 if(draft.channel==='push')return compilePush(draft,profile,workspaceVariables());
 if(draft.channel==='webhook')return {body:renderWebhookBody(normalizeWebhookVariants(draft)[0],webhookContext(user,profile),webhookRenderLocale(profile))};
 if(draft.channel==='line')return{messages:compileLineMessages(draft,profile)};
 if(draft.channel==='kakao')return compileKakaoMessage(draft,source=>renderBrazeLiquid(source,profile,workspaceVariables()));
 if(draft.channel==='content')return compileContentCard(draft,profile);
 if(draft.channel==='iam')return prepareInAppPreview(inAppVariants(draft)[0],profile,workspaceVariables());
 if(draft.channel==='whatsapp'){
  const variant=normalizeWhatsAppVariants(draft)[0],subscriptionGroupId=String(draft.config?.subscriptionGroupId??'');
  return {...prepareWhatsAppMessage(variant,customWhatsAppTemplates(draft),profile),subscriptionGroupId};
 }
 if(draft.channel==='banner')return compileBanner(draft,profile,workspaceVariables());
 return {subject:renderBrazeLiquid(draft.subject??'',profile),body:renderBrazeLiquid(draft.body??'',profile)};
}

async function sendCanvasWebhookTest(canvasId:string,workspaceId:string,nodeId:string,variant:WebhookVariant,user:UserRecord|null,profile:Record<string,unknown>,locale?:string){
 const userId=user?.id??"custom_test_user",context=webhookContext(user,profile);
 let webhook:ReturnType<typeof recordWebhookResult>|ReturnType<typeof recordBlockedWebhook>;
 try {
  const result=await deliverManagedWebhook(variant,context,locale||webhookRenderLocale(context),1,{workspaceId});
  webhook=recordWebhookResult(canvasId,userId,variant,result,true,true);
 }catch(error){
  const message=error instanceof Error?error.message:"Webhook test failed.";
  webhook=recordBlockedWebhook(canvasId,userId,variant,message,true,context);
 }
 const status=webhook.delivered?"delivered":"failed";
 db().prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)").run(uid("evt"),canvasId,"webhook",userId,`test_${status}`,now(),
  JSON.stringify({test:true,workspaceId,nodeId,variantId:variant.id,webhook,frequencyCounted:false}));
 return { mode:"provider" as const,status,delivered:webhook.delivered,webhook };
}

export async function testCanvasWebhookStep(canvasId:string,input:Record<string,unknown>){
 const canvas=getCanvas(canvasId),workspaceId=input.workspaceId,nodeId=input.nodeId,mode=input.mode;
 if(!canvas||typeof workspaceId!=="string"||canvas.workspaceId!==workspaceId)throw Object.assign(new Error("Canvas not found in this workspace."),{status:404});
 if(typeof nodeId!=="string"||!nodeId.trim()||nodeId.length>200||!["random","specific","custom"].includes(String(mode)))throw new Error("Choose a Webhook step and test profile mode.");
 const node=getCanvasWorkspace(canvasId).graph?.nodes.find(row=>row.id===nodeId);
 if(node&&node.kind!=="message")throw new Error("Choose a Webhook message step.");
 if(!input.variant||typeof input.variant!=="object"||Array.isArray(input.variant))throw new Error("Provide a Webhook variant to test.");
 const variant=normalizeWebhookVariants({config:{channelValues:{webhookVariants:[input.variant]}}})[0];
 let user:UserRecord|null=null;
 if(mode!=="custom"){
  const lookup=typeof input.user==="string"?input.user.trim():"";
  if(mode==="specific"&&!lookup)throw new Error("Enter an external ID or email.");
  user=workspacePreviewUser(workspaceId,mode==="specific"?lookup:undefined);
  if(!user)throw Object.assign(new Error("Choose a test user from this workspace."),{status:404});
 }
 if(mode==="custom"&&input.profile!==undefined&&(!input.profile||typeof input.profile!=="object"||Array.isArray(input.profile)))throw new Error("Enter a JSON object for the test profile.");
 const profile=mode==="custom"?objectValue(input.profile):{};
 return sendCanvasWebhookTest(canvasId,workspaceId,nodeId,variant,user,profile,typeof input.locale==="string"?input.locale:undefined);
}

export async function sendCanvasTestMessages(canvasId:string,preview:import('./canvas-preview').CanvasPreviewResult,recipients:Record<string,string>, options?:{users:UserRecord[];override:boolean;retry?:Set<string>}){

 const canvas=getCanvas(canvasId),user=getUser(preview.userId);if(!canvas||!user||preview.canvasId!==canvasId||preview.workspaceId!==(canvas.workspaceId??'local')||String(userProfileWorkspace(user))!==preview.workspaceId)throw new Error('Choose a test user from this Canvas workspace.');
 const graph=canvasGraph(canvasResource(canvasId)!),steps=preview.steps.filter(step=>step.status==='passed').flatMap(step=>canvasPreviewMessages(step).filter(message=>message.eligibility?.eligible??step.eligibility.eligible).map(message=>({...step,message})));
 for(const step of steps){const node=graph.nodes.find(node=>node.id===step.nodeId);if(!node||!['message','optimizer'].includes(node.kind)||!step.message||!canvasMessageConfigs(node.config).some(config=>config.channel===step.message.channel))throw new Error('Save the current message configuration before sending a Canvas test.');if(!options&&step.message.channel!=='webhook'&&(typeof recipients[step.message.channel]!=='string'||!recipients[step.message.channel].trim()))throw new Error(`Choose a test recipient for ${step.message.channel}.`);}
 for(const step of steps){const channel=step.message!.channel;if(!options&&['iam','banner','content'].includes(channel)){const recipient=getUser(recipients[channel].trim());if(!recipient||String(userProfileWorkspace(recipient))!==preview.workspaceId)throw new Error(`Choose a ${channel} test recipient user ID from this workspace.`);}}
 const results:Array<{nodeId:string;channel:string;recipient:string;targetKey?:string;status:string;mode:string;delivered:boolean;providerId?:string;messageId?:string;reason?:string;error?:string;webhook?:ReturnType<typeof recordWebhookResult>}>=[];
 for(const step of steps){
  const message=step.message!;
  const targets=message.channel==='webhook'?[user]:options?.users??[user];
  for(const target of targets){
  const recipient=message.channel==='webhook'?user.id:options?canvasRuntimeRecipient(message.channel,target):recipients[message.channel].trim();
  const targetKey=JSON.stringify([step.nodeId,message.channel,target.id]);
  if(options?.retry&&!options.retry.has(targetKey))continue;
  if(!recipient){results.push({nodeId:step.nodeId,channel:message.channel,recipient:target.id,targetKey,status:"skipped",mode:"preview",delivered:false,reason:"This tester has no destination for the channel."});continue;}
  const node=graph.nodes.find(item=>item.id===step.nodeId)!,profile={...user.attributes,user_id:user.id,first_name:user.firstName,email:user.email,country:user.country,...preview.profileBefore,...objectValue(message.profile),canvas_context:step.context??{}};
  const config=canvasMessageConfigs(node.config).find(item=>item.channel===message.channel);
  const authored=node.kind==='optimizer'?canvasOptimizerPreviewDraft(node,message.optimizerSelections??{}):{channel:message.channel,subject:config?.subject,body:config?.message,config};
  const savedDraft:MessageDraft={...authored,id:canvasId,config:{...authored.config,nodeId:node.id,workspaceId:preview.workspaceId}};
  const variantIndex=message.variantId?campaignVariants(savedDraft).findIndex(variant=>variant.id===message.variantId):0;
  if(variantIndex<0)throw new Error('The selected message variant no longer exists. Run the Canvas test again.');
  // Preview text is already rendered. Compile the saved source exactly once with the profile at this step.
  if(options&&!options.override&&message.channel!=="webhook"){
   Object.keys(profile).forEach(key=>{if(!["canvas_context","canvas_entry_properties","event_properties","canvas","__connectedContent"].includes(key))delete (profile as Record<string,unknown>)[key];});
   Object.assign(profile,target.attributes,{user_id:target.id,first_name:target.firstName,email:target.email,country:target.country,external_id:target.id});
  }
  const draft=variantDraft(savedDraft,variantIndex);
  if(draft.channel==='webhook'){
   const result=await sendCanvasWebhookTest(canvasId,preview.workspaceId,node.id,normalizeWebhookVariants(draft)[0],user,profile);
   results.push({nodeId:node.id,channel:draft.channel,recipient,targetKey,...result});continue;
  }
  try{const prepared=compileCanvasRuntimeMessage(draft,options&&!options.override?target:user,profile,true),delivery=await dispatchForProfile(draft,recipient,target.id,prepared,uid("push_test"),true),sdk=delivery.mode==='sdk'?materializeSdkMessage({...draft,config:{...draft.config,test:true,canvasRunId:uid('canvas_test'),canvasNodeId:node.id}},recipient,prepared,canvasId,String(draft.config?.previewVariantId??'test'),true):null;db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,draft.channel,user.id,`test_${delivery.status}`,now(),JSON.stringify({test:true,nodeId:step.nodeId,message:prepared,delivery,workspaceId:preview.workspaceId,...(sdk?{sdkMessageId:sdk.id}:{})}));results.push({nodeId:step.nodeId,channel:draft.channel,recipient,targetKey,...delivery,...(sdk?{messageId:sdk.id}:{})});}
  catch(error){results.push({nodeId:step.nodeId,channel:draft.channel,recipient,targetKey,status:'failed',mode:'provider',delivered:false,error:error instanceof Error?error.message:'Canvas test delivery failed.'});}
 }
 }
 return results;
}
const canvasEventDrains=new Set<string>();
function canvasStoredEvents(workspaceId:string,userId:string):CanvasRuntimeEvent[]{return new CanvasRuntimePersistence(db()).list('event',{workspaceId,canvasId:'',userId}).map(row=>row.data.event as CanvasRuntimeEvent).filter(Boolean);}
function canvasRunPolicyVersion(enrollment?:{data:Record<string,unknown>}|null){
 const version=Number(enrollment?.data.runtimeVersion??1);
 return version===3?3:version===2?2:1;
}

function canvasNewRunPolicyVersion(){
 return process.env.BRAZE_CANVAS_RUNTIME_VERSION==='2'?2:3;
}

function canvasPublishedMessageStep(
 saved:ResourceRecord,node:CanvasNode,state:CanvasRuntimePersistence,workspaceId:string,runId:string,userId:string,
){
 if(node.kind!=='message'&&node.kind!=='optimizer')return {node,version:''};
 const key=[runId,userId,node.id];
 const assigned=state.get('step-definition',workspaceId,saved.id,key);
 if(assigned?.data.node)return {node:assigned.data.node as CanvasNode,version:String(assigned.data.contentVersion??'')};
 const graph=canvasGraph(saved),latest=graph.nodes.find(item=>item.id===node.id&&item.kind===node.kind);
 const published=latest?.config?.linkedCampaignId
  ?resolveCanvasLinkedMessages({...graph,nodes:[latest]},workspaceId).nodes[0]
  :latest??node;
 const contentVersion=node.kind==='optimizer'?String(objectValue(saved.data.optimizerRevisions)[node.id]??''):'';
 state.insertIfAbsent('step-definition',workspaceId,saved.id,key,{
  runId,userId,nodeId:node.id,node:published,revision:String(saved.data.graphRevision??saved.updatedAt),contentVersion,
 },'Assigned');
 return {node:published,version:contentVersion};
}

function canvasEnrollmentWizard(canvas:ResourceRecord|undefined,enrollment?:{data:Record<string,unknown>}){
 if(enrollment?.data.wizard)return normalizeCanvasWizard(enrollment.data.wizard);
 if(canvas&&enrollment?.data.runId){
  const row=db().prepare('SELECT snapshot_json FROM canvas_runs WHERE id=? AND canvas_id=?').get(String(enrollment.data.runId),canvas.id) as {snapshot_json:string}|undefined;
  const snapshot=row?parseJson<Record<string,unknown>>(row.snapshot_json,{}):null;
  if(snapshot?.wizard)return normalizeCanvasWizard(snapshot.wizard);
 }
 return normalizeCanvasWizard(canvas?.data.wizard);
}
function canvasRuntimeExitReason(canvas:ResourceRecord,user:UserRecord,event?:CanvasRuntimeEvent,previousStepId?:string,enrollment?:{data:Record<string,unknown>}):'exception'|'segment'|'filter'|null{
 const workspaceId=String(canvas.data.workspaceId??'local');if(userProfileWorkspace(user)!==workspaceId||event&&(event.workspaceId!==workspaceId||event.userId!==user.id))return null;
 const audience=canvasEnrollmentWizard(canvas,enrollment).audience,details=(audience as typeof audience&{exceptionDetails?:NonNullable<CanvasWizardConfig['entry']['triggerDetails']>}).exceptionDetails??[];
 if(event){const triggers=audience.exceptions.flatMap((type,index)=>details.some(trigger=>trigger.type===type)?details.filter(trigger=>trigger.type===type):[{id:'exit-'+index,type}]);if(triggers.some(trigger=>canvasTriggerMatches(trigger,event,{workspaceId,userId:user.id,canvasId:canvas.id,previousStepId,profile:{...user.attributes,email:user.email,country:user.country},
  context:{...objectValue(enrollment?.data.entryProperties),...objectValue(getResource(`canvas-context:${enrollment?.data.runId}:${user.id}`)?.data.values)}})))return'exception';}
 if(audience.exitSegmentIds.some(id=>canvasSegmentMatches(id,user,workspaceId)))return'segment';
 if(audience.exitFilters.some(filter=>canvasFilterMatches(filter,user,workspaceId)))return'filter';return null;
}
function canvasRuntimeDelay(canvasId:string,workspaceId:string,runId:string,userId:string):{dueAt:string;nodeId:string;resumeNodeId:string}|null{
 const pending=db().prepare('SELECT next_node_id,due_at FROM canvas_pending_steps WHERE run_id=? AND user_id=?').get(runId,userId) as {next_node_id:string;due_at:string}|undefined;if(!pending)return null;
 const window=new CanvasRuntimePersistence(db()).get('delay-window',workspaceId,canvasId,[runId,userId]);
 if(window?.status==='Waiting'&&window.data.dueAt===pending.due_at&&window.data.resumeNodeId===pending.next_node_id)return{dueAt:pending.due_at,nodeId:String(window.data.nodeId),resumeNodeId:pending.next_node_id};
 // Older persisted runs predate delay-window records. A final Delay trace plus its pending
 // continuation identifies that wait without treating Action Paths or delivery deferrals as Delay.
 if(window)return null;
 const row=db().prepare('SELECT traces_json FROM canvas_runs WHERE id=? AND canvas_id=?').get(runId,canvasId) as {traces_json:string}|undefined,last=row?parseJson(row.traces_json,[] as CanvasTrace[]).find(trace=>trace.userId===userId)?.steps.at(-1):undefined;
 return last?.kind==='delay'?{dueAt:pending.due_at,nodeId:last.nodeId,resumeNodeId:pending.next_node_id}:null;
}
function canvasExitRuntimeEnrollment(canvasId:string,workspaceId:string,runId:string,userId:string,timestamp:string,reason:string,eventId?:string){
 return canvasRuntimeAtomic(()=>{
  const state=new CanvasRuntimePersistence(db()),old=state.get('enrollment',workspaceId,canvasId,[runId,userId]);if(!old)return false;
  db().prepare('UPDATE resources SET status=status WHERE id=?').run(old.id);
  const current=state.get('enrollment',workspaceId,canvasId,[runId,userId])!;
  const delay=canvasRuntimeDelay(canvasId,workspaceId,runId,userId),exitReason=String(current.data.exitReason??reason),exitEventId=current.data.exitEventId as string|undefined??eventId,markedAt=String(current.data.exitMarkedAt??timestamp),pendingUntil=typeof current.data.exitPendingUntil==='string'?current.data.exitPendingUntil:reason==='exception'&&delay&&Date.parse(timestamp)<Date.parse(delay.dueAt)?delay.dueAt:undefined,deferred=Boolean(pendingUntil&&Date.parse(timestamp)<Date.parse(pendingUntil));
  const resources=db().prepare("SELECT id,type,status,data_json FROM resources WHERE json_extract(data_json,'$.workspaceId')=? AND json_extract(data_json,'$.canvasId')=? AND json_extract(data_json,'$.userId')=? AND (json_extract(data_json,'$.runId')=? OR json_extract(data_json,'$.canvasRunId')=?) AND (type='canvas-runtime-state' AND json_extract(data_json,'$.kind') IN ('delivery','connector','message-channel','connected-content','step-retry') OR type IN ('canvas-sms-deliveries','sdk-messages'))").all(workspaceId,canvasId,userId,runId,runId) as Array<{id:string;type:string;status:string;data_json:string}>;
  for(const row of resources){const data=parseJson(row.data_json,{} as Record<string,unknown>),sdk=row.type==='sdk-messages',connector=row.type==='canvas-runtime-state'&&data.kind==='connector',cancel=sdk?row.status==='Available':['Pending','Configuration required','Queued'].includes(row.status)||connector&&row.status==='Accepted';if(!cancel)continue;
   if(data.frequencyContext)finishFrequencyDispatch(data.frequencyContext as FrequencyDispatch,false);
   db().prepare('UPDATE resources SET status=?,updated_at=?,data_json=json_set(data_json,\'$.exitedAt\',?,\'$.exitReason\',?,\'$.exitEventId\',?) WHERE id=? AND status=?').run(sdk?'Removed':'Cancelled',timestamp,timestamp,exitReason,exitEventId??null,row.id,row.status);
  }
  if(deferred){if(!current.data.exitMarkedAt){state.put('enrollment',workspaceId,canvasId,[runId,userId],{exitMarkedAt:markedAt,exitPendingUntil:pendingUntil,exitReason,exitEventId:exitEventId??null,completionReason:'Marked to exit after the current Delay ends.'},'Waiting');audit('canvas',canvasId,'user_exit_marked',{runId,userId,workspaceId,reason:exitReason,eventId:exitEventId,deadline:pendingUntil});}return true;}
  db().prepare('DELETE FROM canvas_pending_steps WHERE run_id=? AND user_id=?').run(runId,userId);
  const completedAt=pendingUntil??timestamp;
  if(!current.data.exitedAt)state.put('enrollment',workspaceId,canvasId,[runId,userId],{exitMarkedAt:markedAt,exitedAt:completedAt,exitReason,exitEventId:exitEventId??null,completedAt,completionReason:'Exited by Canvas exit criteria.'},'Completed');
  if(delay)state.put('delay-window',workspaceId,canvasId,[runId,userId],{completedAt,exitReason},'Completed');
  if(current.status!=='Completed'){db().prepare('UPDATE canvas_runs SET completed_count=completed_count+1 WHERE id=? AND canvas_id=?').run(runId,canvasId);audit('canvas',canvasId,'user_exited',{runId,userId,workspaceId,reason:exitReason,eventId:exitEventId});}
  return true;
 });
}
/** Scoped exit guard for live dispatch and SDK reads; entry-audience predicates are deliberately separate. */
export function canvasRuntimeUserExited(canvasId:string,userId:string,runId?:string,at=now()):boolean{
 const canvas=canvasResource(canvasId),user=getUser(userId);if(!canvas||!user||String(canvas.data.workspaceId??'local')!==userProfileWorkspace(user))return true;
 const workspaceId=String(canvas.data.workspaceId??'local'),state=new CanvasRuntimePersistence(db()),records=state.list('enrollment',{workspaceId,canvasId,userId,...(runId?{runId}:{})});let exited=false;
 for(const record of records){if(!runId&&record.status==='Completed'&&!db().prepare("SELECT 1 FROM resources WHERE type='sdk-messages' AND status='Available' AND json_extract(data_json,'$.workspaceId')=? AND json_extract(data_json,'$.canvasId')=? AND json_extract(data_json,'$.userId')=? AND json_extract(data_json,'$.canvasRunId')=? LIMIT 1").get(workspaceId,canvasId,userId,String(record.data.runId)))continue;if(record.data.exitedAt){exited=true;continue;}
  if(record.data.exitMarkedAt){if(!record.data.exitPendingUntil||Date.parse(at)>=Date.parse(String(record.data.exitPendingUntil)))canvasExitRuntimeEnrollment(canvasId,workspaceId,String(record.data.runId),userId,at,String(record.data.exitReason??'exception'),typeof record.data.exitEventId==='string'?record.data.exitEventId:undefined);exited=true;continue;}
  const delay=canvasRuntimeDelay(canvasId,workspaceId,String(record.data.runId),userId);if(delay&&Date.parse(at)<Date.parse(delay.dueAt))continue;
  const reason=canvasRuntimeExitReason(canvas,user,undefined,undefined,record);if(reason){canvasExitRuntimeEnrollment(canvasId,workspaceId,String(record.data.runId),userId,at,reason);exited=true;}}
 return exited;
}
function processCanvasRuntimeExits(timestamp:string,limit:number){
 const rows=db().prepare("SELECT data_json FROM resources e WHERE e.type='canvas-runtime-state' AND json_extract(e.data_json,'$.kind')='enrollment' AND json_extract(e.data_json,'$.exitedAt') IS NULL AND (e.status IN ('Processing','Waiting','Pending') OR EXISTS(SELECT 1 FROM resources s WHERE s.type='sdk-messages' AND s.status='Available' AND json_extract(s.data_json,'$.workspaceId')=json_extract(e.data_json,'$.workspaceId') AND json_extract(s.data_json,'$.canvasId')=json_extract(e.data_json,'$.canvasId') AND json_extract(s.data_json,'$.userId')=json_extract(e.data_json,'$.userId') AND json_extract(s.data_json,'$.canvasRunId')=json_extract(e.data_json,'$.runId'))) ORDER BY e.id").all() as {data_json:string}[];let exited=0;
 for(const row of rows){if(exited>=limit)break;const data=parseJson(row.data_json,{} as Record<string,unknown>);if(data.exitMarkedAt&&data.exitPendingUntil&&Date.parse(timestamp)<Date.parse(String(data.exitPendingUntil)))continue;const canvas=canvasResource(String(data.canvasId));if(canvas?.status==='Active'&&String(canvas.data.workspaceId??'local')===data.workspaceId&&canvasRuntimeUserExited(canvas.id,String(data.userId),String(data.runId),timestamp))exited++;}return exited;
}
function canvasActionEntryOpen(entry:CanvasWizardConfig['entry'],at:string){
 const instant=(date:string,time:string)=>canvasNextEntryAt({...entry,type:'scheduled',timing:'designated',frequency:'Once',startDate:date,startTime:time,localTimeZone:false,endEnabled:false},new Date(Date.parse(date+'T00:00:00Z')-172800000).toISOString());
 const start=entry.startDate?instant(entry.startDate,entry.startTime):null,end=entry.endEnabled&&entry.endDate?instant(entry.endDate,entry.endTime):null;
 return Boolean(start&&at>=start&&(!entry.endEnabled||end&&at<=end));
}
function canvasResumePending(job:{run_id:string;user_id:string;next_node_id:string;due_at:string},at:string){
 return canvasRuntimeAtomic(()=>{
  const row=db().prepare('SELECT * FROM canvas_runs WHERE id=?').get(job.run_id) as Record<string,unknown>|undefined;if(!row)return false;
  const canvas=canvasResource(String(row.canvas_id)),user=getUser(job.user_id);if(!canvas||canvas.status!=='Active'||!user||userProfileWorkspace(user)!==String(canvas.data.workspaceId??'local'))return false;
  const workspaceId=String(canvas.data.workspaceId??'local'),delay=canvasRuntimeDelay(canvas.id,workspaceId,job.run_id,job.user_id);if(delay&&Date.parse(at)<Date.parse(delay.dueAt))return false;
  if(delay&&typeof canvas.data.lastStoppedAt==='string'&&typeof canvas.data.lastResumedAt==='string'&&
   job.due_at>=canvas.data.lastStoppedAt&&job.due_at<=canvas.data.lastResumedAt)
   return canvasExitRuntimeEnrollment(canvas.id,workspaceId,job.run_id,job.user_id,at,'expired_while_stopped');
  if(canvasRuntimeUserExited(canvas.id,job.user_id,job.run_id,at))return true;
  const claimed=db().prepare('DELETE FROM canvas_pending_steps WHERE run_id=? AND user_id=? AND next_node_id=? AND due_at=?').run(job.run_id,job.user_id,job.next_node_id,job.due_at);if(!claimed.changes)return false;
  const graph=parseJson(String(row.snapshot_json),{nodes:[],edges:[]} as CanvasGraph),traces=parseJson(String(row.traces_json),[] as CanvasTrace[]),trace=traces.find(item=>item.userId===job.user_id);
  if(delay)new CanvasRuntimePersistence(db()).put('delay-window',workspaceId,canvas.id,[job.run_id,job.user_id],{nodeId:delay.nodeId,dueAt:delay.dueAt,resumeNodeId:delay.resumeNodeId,completedAt:at},'Completed');
  const result=advanceCanvasUser(graph,canvas.id,job.run_id,job.user_id,job.next_node_id,at,trace?.steps??[]),state=new CanvasRuntimePersistence(db());
  const alreadyCompleted=state.get('enrollment',String(canvas.data.workspaceId??'local'),canvas.id,[job.run_id,job.user_id])?.status==='Completed';
  if(!alreadyCompleted)state.put('enrollment',String(canvas.data.workspaceId??'local'),canvas.id,[job.run_id,job.user_id],{...(result.completed?{completedAt:at}:{})},result.completed?'Completed':'Waiting');
  db().prepare('UPDATE canvas_runs SET completed_count=completed_count+?,message_count=message_count+?,traces_json=? WHERE id=?').run(result.completed&&!alreadyCompleted?1:0,result.messages,JSON.stringify(traces),job.run_id);return true;
 });
}
function drainCanvasRuntimeEvents(workspaceId:string,limit=256){
 if(canvasEventDrains.has(workspaceId))return{entered:0,resumed:0,processed:0};
 canvasEventDrains.add(workspaceId);const state=new CanvasRuntimePersistence(db());let entered=0,resumed=0,processed=0;
 try{while(processed<limit){
  const pendingEvent=db().prepare("SELECT id,data_json FROM resources WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='event' AND json_extract(data_json,'$.workspaceId')=? AND status='Recorded' ORDER BY json_extract(data_json,'$.event.at'),id LIMIT 1").get(workspaceId) as {id:string;data_json:string}|undefined;
  const record=pendingEvent?{id:pendingEvent.id,data:parseJson(pendingEvent.data_json,{} as Record<string,unknown>)}:null;if(!record)break;
  canvasRuntimeAtomic(()=>{
   if(!db().prepare("UPDATE resources SET status='Processing' WHERE id=? AND status='Recorded'").run(record.id).changes)return;
   const event=record.data.event as CanvasRuntimeEvent;
   const exitedCanvases=new Set<string>(),user=getUser(event.userId!);
   if(user&&userProfileWorkspace(user)===workspaceId)for(const enrollment of state.list('enrollment',{workspaceId,userId:user.id})){
    const canvas=canvasResource(String(enrollment.data.canvasId));if(!canvas||canvas.status!=='Active'||String(canvas.data.workspaceId??'local')!==workspaceId||event.at<String(enrollment.data.enteredAt))continue;
    const available=Boolean(db().prepare("SELECT 1 FROM resources WHERE type='sdk-messages' AND status='Available' AND json_extract(data_json,'$.workspaceId')=? AND json_extract(data_json,'$.canvasId')=? AND json_extract(data_json,'$.userId')=? AND json_extract(data_json,'$.canvasRunId')=? LIMIT 1").get(workspaceId,canvas.id,user.id,String(enrollment.data.runId)));
    if(enrollment.status==='Completed'&&!available)continue;
    const run=db().prepare('SELECT traces_json FROM canvas_runs WHERE id=? AND canvas_id=?').get(String(enrollment.data.runId),canvas.id) as {traces_json:string}|undefined,trace=run?parseJson(run.traces_json,[] as CanvasTrace[]).find(trace=>trace.userId===user.id):undefined,previous=trace?.steps.slice().reverse().find(step=>['message','optimizer'].includes(step.kind))?.nodeId,reason=canvasRuntimeExitReason(canvas,user,event,previous,enrollment);
    const delay=canvasRuntimeDelay(canvas.id,workspaceId,String(enrollment.data.runId),user.id);
    if(reason&&(reason==='exception'||!delay||Date.parse(event.at)>=Date.parse(delay.dueAt))){canvasExitRuntimeEnrollment(canvas.id,workspaceId,String(enrollment.data.runId),user.id,event.at,reason,event.id);exitedCanvases.add(canvas.id);}
   }
   for(const canvas of listResources('canvas').filter(row=>row.status==='Active'&&String(row.data.workspaceId??'local')===workspaceId)){
    const wizard=normalizeCanvasWizard(canvas.data.wizard),activation=state.get('activation',workspaceId,canvas.id);
    if(exitedCanvases.has(canvas.id)||wizard.entry.type!=='action'||activation&&event.at<String(activation.data.activatedAt)||!canvasActionEntryOpen(wizard.entry,event.at))continue;
    const details=wizard.entry.triggerDetails??[],triggers=wizard.entry.triggers.flatMap((type,index)=>details.some(trigger=>trigger.type===type)?details.filter(trigger=>trigger.type===type):[{id:'entry-'+index,type}]);
    if(triggers.some(trigger=>canvasTriggerMatches(trigger,event,{workspaceId,userId:event.userId,canvasId:canvas.id})))entered+=enterCanvasUsers(canvas.id,{userIds:[event.userId!],at:event.at,properties:event.properties??{},sourceKey:'event:'+event.id}).entered;
   }
   const pending=db().prepare(`SELECT p.*,r.canvas_id,r.created_at,r.snapshot_json,r.traces_json FROM canvas_pending_steps p
    JOIN canvas_runs r ON r.id=p.run_id JOIN resources c ON c.id=r.canvas_id
    WHERE p.user_id=? AND c.status='Active' AND json_extract(c.data_json,'$.workspaceId')=?
    ORDER BY r.created_at,p.run_id`).all(event.userId!,workspaceId) as Array<{
     run_id:string;user_id:string;next_node_id:string;due_at:string;canvas_id:string;created_at:string;snapshot_json:string;traces_json:string;
    }>;
   const handled=new Set<string>();
   for(const job of pending){
    const graph=parseJson<CanvasGraph>(job.snapshot_json,{nodes:[],edges:[]});
    const node=graph.nodes.find(node=>node.id===job.next_node_id);
    if(!node||node.kind!=='action_paths')continue;
    const config=node.config??{},keys=[job.run_id,job.user_id];
    const window=state.get('action-window',workspaceId,job.canvas_id,[...keys,node.id]);
    if(!window||event.at<String(window.data.enteredAt)||event.at>job.due_at||!event.id||(window.data.baselineEventIds as string[]|undefined)?.includes(event.id))continue;
    if(!config.rankedPaths){
     const run=state.get('enrollment',workspaceId,job.canvas_id,keys);
     const trace=parseJson<CanvasTrace[]>(job.traces_json,[]).find(item=>item.userId===job.user_id);
     const context={...objectValue(run?.data.entryProperties),...objectValue(getResource(`canvas-context:${job.run_id}:${job.user_id}`)?.data.values)};
     const previousStepId=trace?.steps.slice().reverse().find(step=>['message','optimizer'].includes(step.kind))?.nodeId;
     if(!canvasPaths(node).some(path=>path.id!=='everyone_else'&&(path.triggers??[]).some(trigger=>canvasTriggerMatches(trigger,event,{
      workspaceId,userId:job.user_id,canvasId:job.canvas_id,previousStepId,context,profile:user?.attributes,
     }))))continue;
     const key=JSON.stringify([job.canvas_id,node.id]);
     if(handled.has(key)){
      canvasExitRuntimeEnrollment(job.canvas_id,workspaceId,job.run_id,job.user_id,event.at,'duplicate_action',event.id);
      continue;
     }
     handled.add(key);
    }
    if(canvasResumePending(job,event.at))resumed++;
   }
   state.put('event',workspaceId,'',[String(event.id)],{processedAt:event.at},'Processed');processed++;
  });
 }}finally{canvasEventDrains.delete(workspaceId);}
 return{entered,resumed,processed};
}
export function ingestCanvasRuntimeEvent(event:CanvasRuntimeEvent){
 const workspaceId=event.workspaceId,userId=event.userId,user=userId?getUser(userId):null;
 if(!workspaceId||!userId||!user||userProfileWorkspace(user)!==workspaceId||!Number.isFinite(Date.parse(event.at)))throw new Error('Canvas events require an existing user from the selected workspace and a valid timestamp.');
 if(event.canvasId){const canvas=canvasResource(event.canvasId);if(!canvas||String(canvas.data.workspaceId??'local')!==workspaceId)throw new Error('Choose an event Canvas from the user workspace.');}
 const id=event.id??createHash('sha256').update(JSON.stringify(event)).digest('hex'),state=new CanvasRuntimePersistence(db());
 const recorded=state.insertIfAbsent('event',workspaceId,'',[id],{userId,event:{...event,id,profileAtEvent:{...user.attributes,email:user.email,country:user.country}}},'Recorded');
 const result=recorded?drainCanvasRuntimeEvents(workspaceId):{entered:0,resumed:0};return{recorded,entered:result.entered,resumed:result.resumed};
}

function canvasRuntimeMessageFacts(canvasId:string){
 const rows=db().prepare('SELECT e.id,e.user_id,e.channel,e.event_type,e.created_at,e.data_json,o.original FROM message_events e LEFT JOIN message_origins o ON e.id=o.event WHERE e.campaign_id=? ORDER BY e.created_at,e.id').all(canvasId) as Array<{id:string;user_id:string;channel:string;event_type:string;created_at:string;data_json:string;original?:string}>;
 return rows.flatMap(row=>{const data=parseJson(row.data_json,{} as Record<string,unknown>),attributes=objectValue(data.attributes),marked=(value:unknown)=>value===true||value===1||value==='true';if([data,attributes].some(record=>['test','seed','simulated','filtered','bot'].some(key=>marked(record[key]))))return[];return[{...row,data:{...attributes,...data},nodeId:String(data.nodeId??data.canvasNodeId??attributes.nodeId??''),runId:String(data.canvasRunId??data.runId??attributes.canvasRunId??attributes.runId??'')}];});
}
function canvasFirstMessageNode(graph:CanvasGraph,start:string|undefined):string|null{
 const node=graph.nodes.find(node=>node.id===start);return node&&['message','optimizer'].includes(node.kind)?node.id:null;
}
function canvasWinningDecision(graph:CanvasGraph,node:CanvasGraph['nodes'][number],workspaceId:string,canvasId:string,timestamp:string){
 const state=new CanvasRuntimePersistence(db()),existing=state.get('experiment',workspaceId,canvasId,[node.id]);
 if(existing?.status==='Assigned')return existing.data.decision as ReturnType<typeof canvasWinningPathDecision>;
 const startedAt=String(existing?.data.startedAt??timestamp),records=state.list('experiment-exposure',{workspaceId,canvasId}).filter(row=>row.data.nodeId===node.id),facts=canvasRuntimeMessageFacts(canvasId),wizard=normalizeCanvasWizard(canvasResource(canvasId)?.data.wizard),legacy=node.config?.conversionEvent,selectedEvent=node.config?.winningPathConversionEventId??(legacy&&!['opens','clicks'].includes(String(legacy))?legacy:undefined),index=selectedEvent?wizard.conversionEvents.findIndex(event=>event.id===selectedEvent):0,metric=String(node.config?.winningPathMetric??(['opens','clicks'].includes(String(legacy))?legacy:'conversion'));
 const exposures=records.map(row=>({id:row.id,userId:String(row.data.userId),pathId:String(row.data.pathId),at:String(row.data.enteredAt)})),conversions=records.flatMap(row=>facts.filter(fact=>fact.user_id===row.data.userId&&fact.created_at>=String(row.data.enteredAt)&&(!fact.runId||fact.runId===row.data.runId)&&(metric==='conversion'?fact.event_type==='conversion'&&Number(fact.data.conversionIndex??-1)===index:fact.nodeId===row.data.firstMessageNodeId&&(metric==='opens'?['opened','open'].includes(fact.event_type):['clicked','click'].includes(fact.event_type)))).map(fact=>({exposureId:row.id,at:fact.created_at})));
 const decision=canvasWinningPathDecision(node.config??{},{startedAt,now:timestamp,exposures,conversions});
 state.put('experiment',workspaceId,canvasId,[node.id],{nodeId:node.id,startedAt,metric,conversionEventId:wizard.conversionEvents[index]?.id??null,decision,graph},decision.status==='assigned'?'Assigned':'Running');return decision;
}
function processCanvasWinningPaths(timestamp:string,limit:number){
 const rows=db().prepare("SELECT data_json FROM resources WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='experiment' AND status='Running' AND json_extract(data_json,'$.decision.deadline')<=? ORDER BY json_extract(data_json,'$.decision.deadline'),id LIMIT ?").all(timestamp,limit) as {data_json:string}[];let processed=0;
 for(const row of rows){const data=parseJson(row.data_json,{} as Record<string,unknown>),canvas=canvasResource(String(data.canvasId));if(!canvas||canvas.status!=='Active'||String(canvas.data.workspaceId??'local')!==data.workspaceId)continue;const graph=data.graph as CanvasGraph,node=graph?.nodes?.find(node=>node.id===data.nodeId);if(!node)continue;canvasRuntimeAtomic(()=>{db().prepare('UPDATE resources SET status=status WHERE id=?').run(canvas.id);canvasWinningDecision(graph,node,String(data.workspaceId),canvas.id,timestamp);});processed++;}return processed;
}
function legacyCanvasOptimizerOutcomes(workspaceId:string,canvasId:string,nodeId:string,version:string,at:string){
 const selections=new CanvasRuntimePersistence(db()).list('optimizer-selection',{workspaceId,canvasId})
  .filter(row=>row.data.nodeId===nodeId&&row.data.version===version&&String(row.data.enteredAt)<=at);
 const facts=canvasRuntimeMessageFacts(canvasId);
 return selections.map(row=>{
  const later=selections.filter(other=>other.data.userId===row.data.userId&&String(other.data.enteredAt)>String(row.data.enteredAt)).map(other=>String(other.data.enteredAt)).sort()[0];
  const events=facts.filter(fact=>fact.user_id===row.data.userId&&fact.nodeId===nodeId&&fact.created_at>=String(row.data.enteredAt)&&fact.created_at<=at&&(fact.runId?fact.runId===row.data.runId:!later||fact.created_at<later));
  const sent=events.find(fact=>['accepted','delivered','impression','impressed'].includes(fact.event_type));
  const deadline=sent?Date.parse(sent.created_at)+7*86400000:0;
  const engaged=(types:string[])=>Number(Boolean(sent&&events.some(fact=>fact.created_at>=sent.created_at&&Date.parse(fact.created_at)<=deadline&&types.includes(fact.event_type))));
  return {selections:objectValue(row.data.selections) as Record<string,string>,exposures:Number(Boolean(sent)),opens:engaged(['opened','open']),clicks:engaged(['clicked','click']),reads:engaged(['read'])};
 });
}
export function canvasOptimizerObservations(workspaceId:string,canvasId:string,nodeId:string,at:string,allFacts=canvasRuntimeMessageFacts(canvasId)){
 const assignments=db().prepare('SELECT * FROM optimizer_assignments WHERE workspace=? AND canvas=? AND node=?').all(workspaceId,canvasId,nodeId)
  .map(row=>({id:String(row.id),userId:String(row.original),runId:String(row.run),version:String(row.version??'historical'),
   enteredAt:String(row.entered),channel:String(row.channel??'').toLowerCase(),selections:JSON.parse(String(row.selections??'{}')) as Record<string,string>}));
 const facts=allFacts.filter(fact=>fact.nodeId===nodeId&&String(fact.data.workspaceId??workspaceId)===workspaceId)
  .map(fact=>({...fact,user_id:fact.original??fact.user_id}));
 const known=new Set(assignments.map(a=>JSON.stringify([a.userId,a.runId])));
 const missing=new Set<string>();
 const unknown=facts.flatMap(f=>{
  if(!['accepted','delivered','sent'].includes(f.event_type)||f.created_at>at)return [];
  const key=JSON.stringify([f.user_id,f.runId||f.data.runtimeDispatchId||f.data.frequencyDispatchId||f.data.providerId||f.id]);
  if(known.has(key)||missing.has(key))return [];
  missing.add(key);
  return [{id:f.id,userId:f.user_id,runId:f.runId,version:'unknown',channel:f.channel,enteredAt:f.created_at,sentAt:f.created_at,
   selections:{unknown:'unknown'},exposures:1,opens:0,clicks:0,reads:0}];
 });
 return [...optimizerObservations(assignments,facts,at),...unknown];
}
export function optimizerSources(workspaceId:string){
 return listResources('canvas').filter(r=>String(r.data.workspaceId??'local')===workspaceId).flatMap(r=>
  canvasGraph(r).nodes.filter(n=>n.kind==='optimizer').map(n=>({
   canvasId:r.id,canvasName:r.name,nodeId:n.id,label:n.label,channel:String(n.config?.messageType??n.config?.channel??'').toLowerCase(),
   teams:(Array.isArray(r.data.teamIds)?r.data.teamIds:[r.data.teamId]).filter(Boolean).map(String)
  })));
}
export function optimizerBatch(workspace:string,sources:{canvasId:string;nodeId:string}[],at=now()){
 const facts=new Map<string,ReturnType<typeof canvasRuntimeMessageFacts>>();
 return sources.map(s=>{
  if(!facts.has(s.canvasId))facts.set(s.canvasId,canvasRuntimeMessageFacts(s.canvasId));
  return canvasOptimizerObservations(workspace,s.canvasId,s.nodeId,at,facts.get(s.canvasId));
 });
}

export function getCanvasOptimizerAnalytics(canvasId:string,nodeId:string,workspaceId:string,filters:{from?:string;to?:string;version?:string}={},at=now()){
 const saved=canvasResource(canvasId);
 if(!saved||String(saved.data.workspaceId??'local')!==workspaceId)return null;
 const graph=canvasGraph(saved),node=graph.nodes.find(item=>item.id===nodeId&&item.kind==='optimizer');
 if(!node)return null;
 const model=new CanvasRuntimePersistence(db()),config=node.config??{};
 const observations=canvasOptimizerObservations(workspaceId,canvasId,nodeId,at);
 const zone=process.env.BRAZE_COMPANY_TIMEZONE??'UTC';
 const local=observations.map(o=>({...o,sentAt:o.sentAt?localReportDate(Date.parse(o.sentAt),zone):null}));
 const selectedVersion=String(objectValue(saved.data.optimizerRevisions)[nodeId]??createHash('sha256').update(JSON.stringify(config)).digest('hex'));
 const versions=model.list('optimizer-version',{workspaceId,canvasId}).filter(row=>row.data.nodeId===nodeId).map(row=>({
  id:String(row.data.version),publishedAt:String(row.data.startedAt),
  components:canvasOptimizerComponents(objectValue(row.data.config??config)),
 }));
 const known=new Set(versions.map(row=>row.id));
 for(const id of new Set(observations.map(row=>row.version))){
  if(!known.has(id))versions.push({id,publishedAt:observations.find(row=>row.version===id)!.enteredAt,components:[]});
 }
 const startedAt=versions.find(item=>item.id===selectedVersion)?.publishedAt??String(saved.data.firstLaunchedAt??at);
 const reached=new Set(graph.nodes.filter(item=>item.kind==='entry').map(item=>item.id));
 for(const id of reached)for(const [from,to] of graph.edges)if(from===id)reached.add(to);
 const decision=canvasOptimizerDecision(config,`${canvasId}:${nodeId}`,'analytics',observations.filter(row=>row.version===selectedVersion),{startedAt,now:at});
 const status=!reached.has(nodeId)?'disconnected':!saved.data.firstLaunchedAt?'draft':decision.status;
 return {nodeId,label:node.label,channel:String(config.channel??''),goal:String(config.optimizationEvent??canvasOptimizerGoals(config)[0]),
  status,activeVersion:selectedVersion,versions:versions.sort((a,b)=>a.publishedAt.localeCompare(b.publishedAt)),
  unknownSends:aggregateOptimizerAnalytics(local,filters.from,filters.to,'unknown').totals.sends,
  ...aggregateOptimizerAnalytics(local,filters.from,filters.to,filters.version)};
}
function canvasMessageRateLimited(canvasId:string,channel:string,timestamp:string,excludeJobId?:string){
 const send=normalizeCanvasWizard(canvasResource(canvasId)?.data.wizard).send;if(!send.rateEnabled)return false;
 const limit = send.rateMode === 'shared' ? send.ratePerMinute : send.channelLimits.find(item => canvasRateChannel(item.channel) === channel)?.perMinute;
 if(!limit)return false;
 const start=new Date(timestamp);start.setUTCSeconds(0,0);
 const minuteStart=start.toISOString(),minuteEnd=new Date(start.getTime()+60000).toISOString();
 const dispatches=new Set<string>();
 let count=0;
 for(const fact of canvasRuntimeMessageFacts(canvasId)){
  if(fact.created_at>=minuteEnd)break;
  if(send.rateMode==='channel'&&fact.channel!==channel||!['accepted','delivered','impression','impressed'].includes(fact.event_type))continue;
  const dispatchId=String(fact.runId&&fact.nodeId?JSON.stringify([fact.runId,fact.nodeId,fact.user_id]):fact.data.jobId??fact.data.frequencyDispatchId??fact.data.sdkMessageId??fact.id);
  if(dispatches.has(dispatchId))continue;
  dispatches.add(dispatchId);
  if(fact.created_at>=minuteStart&&++count>=limit)return true;
 }
 const processing=db().prepare("SELECT id,data_json FROM resources WHERE ((type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='delivery') OR type='canvas-sms-deliveries') AND json_extract(data_json,'$.canvasId')=? AND status='Processing' AND json_extract(data_json,'$.startedAt')>=? AND json_extract(data_json,'$.startedAt')<? AND id!=?").all(canvasId,minuteStart,minuteEnd,excludeJobId??'') as Array<{id:string;data_json:string}>;
 return count+processing.filter(row=>send.rateMode!=='channel'||String(parseJson(row.data_json,{} as Record<string,unknown>).channel??'sms')===channel).length>=limit;
}
function canvasExperimentAssignment(canvasId:string,workspaceId:string,node:CanvasGraph['nodes'][number],runId:string,userId:string,allocations:Array<{id:string;weight:number}>){
 const state=new CanvasRuntimePersistence(db()),previous=state.get('path-assignment',workspaceId,canvasId,[node.id,userId]),randomized=node.config?.randomizedPaths===true,old=String(previous?.data.pathId??'');
 if(!randomized&&allocations.some(path=>path.id===old&&path.weight>0))return old;
 const assigned=canvasAssignedVariant(`${canvasId}:${node.id}`,randomized?JSON.stringify([userId,runId]):userId,allocations.map(path=>({...path,name:path.id})));
 if(assigned&&!randomized)state.put('path-assignment',workspaceId,canvasId,[node.id,userId],{nodeId:node.id,userId,pathId:assigned.id},'Assigned');return assigned?.id;
}

type CanvasChannelPreparation={status:"deferred"|"exit"|"queued"|"ready"|"skipped";messages:number};
// Channels scheduled for the same step delivery share quota while retaining separate provider jobs.
function canvasFrequencyGroupId(runId:string,nodeId:string,userId:string,dueAt:string){
 return `canvas-message:${JSON.stringify([runId,nodeId,userId,dueAt])}`;
}
function queuedCanvasFrequencyId(data:Record<string,unknown>,fallback:string){
 if(data.parallelMessage!==true)return fallback;
 return canvasFrequencyGroupId(String(data.runId),String(data.nodeId),String(data.userId),String(data.frequencyDueAt??data.dueAt));
}
function prepareCanvasMessageChannel(current:CanvasNode,canvasId:string,runId:string,userId:string,timestamp:string,runtimeContext:Record<string,unknown>,
 entryProperties:Record<string,unknown>,resumeNodeId:string|null,parallel:boolean,prioritizationEligible:boolean,defer:(dueAt:string,reschedule?:boolean)=>void,parallelDueAt?:string):CanvasChannelPreparation{
 const state=new CanvasRuntimePersistence(db());
 const enrollment=state.get("enrollment",String(canvasResource(canvasId)?.data.workspaceId??"local"),canvasId,[runId,userId]);
 const canvasTags=canvasResource(canvasId)?.data.tags;
 const globalSettings=globalControlSettings(String(canvasResource(canvasId)?.data.workspaceId??"local"));
  const channel = (current.config?.channel ?? "email") as Channel;
  const warehouseContext=entryProperties.warehouseEventRef!==undefined;
 const eventProperties=enrollment?.data.eventPropertiesNodeId===current.id?objectValue(enrollment.data.eventProperties):{};
 const sdkWithoutRetry=channel==='iam'||channel==='banner';
 const resolveContent=canvasConnectedContentResolver(state,{
  workspaceId:String(canvasResource(canvasId)?.data.workspaceId??'local'),canvasId,runId,userId,nodeId:current.id,at:timestamp,
 },()=>{});
 const contentResolver=sdkWithoutRetry?(canvasRunPolicyVersion(enrollment)>=3?(request:ConnectedContentRequest)=>resolveContent({...request,retry:false}):undefined):resolveContent;
 const onContentWait=(error:unknown)=>{
  if(canvasContentControlError(error)!=='CanvasConnectedContentPending')return false;
  if(parallel)defer(new Date(Date.parse(timestamp)+10000).toISOString());
  return true;
 };
  const groupId = typeof current.config?.subscriptionGroupId === "string" ? current.config.subscriptionGroupId : undefined;
  const group = groupId ? getSubscriptionGroup(groupId) : null;
  const user = getUser(userId);
  const expectedChannel = channel === "email" ? "Email" : channel === "sms" ? "SMS" : channel === "whatsapp" ? "WhatsApp" :channel==='line'?'LINE':channel==='kakao'?'KakaoTalk':null;
  const member = group ? db().prepare("SELECT state FROM subscription_group_memberships WHERE group_id = ? AND user_id = ?").get(group.id, userId) as { state: SubscriptionState } | undefined : undefined;
  const sendMode = normalizeCanvasWizard(canvasResource(canvasId)?.data.wizard).send.subscriptionMode;
  const emailEligible = sendMode === "all" || (sendMode === "opted_in_only" ? user?.emailSubscriptionStatus === "opted_in" : user?.emailSubscriptionStatus !== "unsubscribed");
  const audienceSuppressions=audienceSuppressionMatches(userId,{workspaceId:String(canvasResource(canvasId)?.data.workspaceId??'local'),channel,tags:canvasTags}),legacyHeld=legacySuppressionEntries(String(canvasResource(canvasId)?.data.workspaceId??'local')).some(entry=>user?.email.toLowerCase()===entry||user?.email.toLowerCase().endsWith('@'+entry)),listHeld=audienceSuppressions.length>0||legacyHeld;
  const workspaceId=String(canvasResource(canvasId)?.data.workspaceId??'local'),wizard=normalizeCanvasWizard(canvasResource(canvasId)?.data.wizard);
  const audienceValid=!current.config?.deliveryValidation||Boolean(user&&canvasAudienceMatches(wizard.audience,user,workspaceId));
  const eligible = audienceValid&&(!parallel||!heldByGlobalControl(userId,globalSettings,canvasTags,channel))&&!listHeld&&Boolean(user?.reachable) && (channel !== "email" || emailEligible&&Boolean(user?.email.trim()))
    && (!["sms","whatsapp","kakao"].includes(channel) || Boolean(groupId))
    && (channel !== "kakao" || Boolean(kakaoRecipient(user?.attributes)))
    && (!groupId || group?.status === "Active" && group.channel === expectedChannel && member?.state === "subscribed"&&audienceSubscriptionGroupWorkspace(groupId)===String(canvasResource(canvasId)?.data.workspaceId??'local'));
  const messageWorkspace=String(canvasResource(canvasId)?.data.workspaceId??'local'),delivery=canvasDeliverySettings(current.config??{});
  if(eligible&&channel==='iam'&&delivery.deliveryValidationEnabled&&user&&!canvasStepAudienceMatches({segmentIds:delivery.deliverySegmentIds,filterGroups:delivery.deliveryFilterGroups},user,messageWorkspace)){
    db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,'suppressed',timestamp,JSON.stringify({canvasRunId:runId,nodeId:current.id,reason:'delivery_validation',behavior:delivery.deliveryFailure,simulated:true}));
    return {status:delivery.deliveryFailure==='exit'?'exit':'skipped',messages:0};
  }
  if(eligible&&channel==='sms'&&current.config?.intelligentTiming){
    const timing=listResources('canvas-message-timing').find(row=>row.data.runId===runId&&row.data.userId===userId&&row.data.nodeId===current.id&&(!parallel||row.data.channel===channel));
    if(!timing){const profiles=configuredAudienceUsers({channel:'push',config:{workspaceId}}),popular=popularCanvasSmsTime(profiles,listResources('user-events').filter(row=>['session_start','Start Session'].includes(row.name)&&String(row.data.workspaceId??'local')===workspaceId).map(row=>({userId:String(row.data.userId),at:String(row.data.createdAt??row.updatedAt)}))),dueAt=canvasSmsDeliveryTime(current.config,timestamp,user?.attributes??{},popular);
      createResource({type:'canvas-message-timing',name:'Intelligent Timing',status:'Scheduled',data:{workspaceId,canvasId,runId,userId,nodeId:current.id,channel,dueAt}});
      if(dueAt>timestamp){defer(dueAt,true);db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,'deferred',timestamp,JSON.stringify({canvasRunId:runId,nodeId:current.id,reason:'intelligent_timing',dueAt,simulated:true}));return {status:'deferred',messages:0};}
    }
  }

  if(eligible&&delivery.intelligentTiming&&channel!=='iam'&&channel!=='sms'&&user){
    const timingId=`canvas-send-time:${runId}:${userId}:${current.id}`+(parallel?':'+channel:'');let timing=getResource(timingId);
    if(!timing){const scopedProfiles=(db().prepare(`SELECT id,attributes_json FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=?`).all(messageWorkspace) as Array<{id:string;attributes_json:string}>).map(row=>({id:row.id,attributes:parseJson<Record<string,unknown>>(row.attributes_json,{})})),byId=new Map(scopedProfiles.map(profile=>[profile.id,profile.attributes])),hours=new Map<number,number>();
      for(const event of listResources('user-events').filter(event=>byId.has(String(event.data.userId))&&(event.data.workspaceId===undefined||String(event.data.workspaceId)===messageWorkspace)&&['session_start','Start Session'].includes(event.name))){try{const attrs=byId.get(String(event.data.userId))!,hour=Number(new Intl.DateTimeFormat('en-US',{timeZone:String(attrs.time_zone??attrs.timezone??'UTC'),hour:'2-digit',hourCycle:'h23'}).format(new Date(String(event.data.createdAt??event.updatedAt))));hours.set(hour,(hours.get(hour)??0)+1);}catch{}}
      if(!hours.size)for(const profile of scopedProfiles){const hour=profile.attributes.best_send_hour;if(hour!==undefined&&Number.isFinite(Number(hour))&&Number(hour)>=0&&Number(hour)<=23)hours.set(Math.floor(Number(hour)),(hours.get(Math.floor(Number(hour)))??0)+1);}
      const popular=[...hours].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]?.[0],fallback=popular===undefined?'17:00':`${String(popular).padStart(2,'0')}:00`,dueAt=nextScheduledTime({channel,config:{delivery:{timing:'intelligent',intelligentFallback:delivery.intelligentFallback,intelligentFallbackTime:delivery.intelligentFallbackTime,intelligentPopularTime:fallback}}},new Date(timestamp),{...user.attributes}).toISOString();
      timing=createResource({id:timingId,type:'canvas-send-time',name:current.label,status:'Scheduled',data:{canvasId,runId,userId,nodeId:current.id,workspaceId:messageWorkspace,dueAt}});
    }
    if(String(timing.data.dueAt)>timestamp){const dueAt=String(timing.data.dueAt);defer(dueAt,true);db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,'deferred',timestamp,JSON.stringify({canvasRunId:runId,nodeId:current.id,reason:'intelligent_timing',dueAt,simulated:true}));return {status:'deferred',messages:0};}
  }
  if (eligible && workspaceRateLimited(timestamp,0,workspaceId)) {
    const dueAt = new Date(new Date(timestamp).getTime() + 60000).toISOString();
    defer(dueAt);
    db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), canvasId, channel, userId, "deferred", timestamp, JSON.stringify({ canvasRunId: runId, nodeId: current.id, reason: "workspace_rate_limit", dueAt }));
    return {status:'deferred',messages:0};
  }
  const send=canvasEnrollmentWizard(canvasResource(canvasId)??undefined,enrollment??undefined).send;
  const frequencyOptions=frequencyPolicy(send);
  const deliveryDispatchId=`${runId}:${current.id}:${userId}`+(parallel?':'+channel:'');
  const frequencyContext:FrequencyDispatch={workspaceId,userId,entityType:'canvas',entityId:canvasId,channel,
   dispatchId:parallel?canvasFrequencyGroupId(runId,current.id,userId,parallelDueAt??timestamp):deliveryDispatchId,
   timestamp,obey:frequencyOptions.frequencyCapping,count:!frequencyOptions.excludeFromFrequencyCount};
  const queueOwnsAdmission=!parallel&&frequencyOptions.prioritizeMessages&&prioritizedChannels.has(channel)&&frequencySnapshot(db(),workspaceId).settings.prioritization?.enabled;
  const frequencyDecision=eligible?reserveFrequencyDispatch(queueOwnsAdmission?{...frequencyContext,count:false}:frequencyContext):{allowed:true,cappedRuleIds:[]};
  const frequencyHeld=eligible&&!frequencyDecision.allowed;
  const workspaceQuiet=send.quietMode==='workspace'?canvasWorkspaceQuietHours(String(canvasResource(canvasId)?.data.workspaceId??'local')):null;
  const quiet={quietHours:send.quietEnabled&&current.config?.messageQuietHours!==false,quietStart:workspaceQuiet?.start??send.quietStart,quietEnd:workspaceQuiet?.end??send.quietEnd};
  const quietActive=eligible&&!frequencyHeld&&inQuietHours(new Date(timestamp),quiet,canvasUserTimeZone(user?.attributes??{},frequencyWorkspaceTimeZone(db(),workspaceId)));
  if(quietActive&&send.quietFallback==='next_available'){
   finishFrequencyDispatch(frequencyContext,false);
   const dueAt=nextAllowedDeliveryTime(new Date(timestamp),quiet,canvasUserTimeZone(user?.attributes??{},frequencyWorkspaceTimeZone(db(),workspaceId))).toISOString();defer(dueAt,true);
   db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,'deferred',timestamp,JSON.stringify({canvasRunId:runId,nodeId:current.id,reason:'quiet_hours',dueAt,simulated:true}));return {status:'deferred',messages:0};
  }
  if(eligible&&!frequencyHeld&&!quietActive&&canvasMessageRateLimited(canvasId,channel,timestamp)){
   const start=new Date(timestamp);start.setUTCSeconds(0,0);const dueAt=new Date(start.getTime()+60000).toISOString();finishFrequencyDispatch(frequencyContext,false);defer(dueAt);return {status:'deferred',messages:0};
  }
  if(eligible&&channel!=='iam'&&!frequencyHeld&&!quietActive&&delivery.deliveryValidationEnabled&&user&&!canvasStepAudienceMatches({segmentIds:delivery.deliverySegmentIds,filterGroups:delivery.deliveryFilterGroups},user,messageWorkspace)){
    db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,'suppressed',timestamp,JSON.stringify({canvasRunId:runId,nodeId:current.id,reason:'delivery_validation',behavior:delivery.deliveryFailure,simulated:true}));
    finishFrequencyDispatch(frequencyContext,false);return {status:delivery.deliveryFailure==='exit'?'exit':'skipped',messages:0};
  }
  const decisioningFact=canvasDecisioningFact(workspaceId,canvasId,runId,userId,channel);
  let eventData: Record<string, unknown> = { ...decisioningFact,canvasRunId: runId, nodeId: current.id, simulated: true, reason: listHeld?'audience_suppression_list':eligible ? undefined : "subscription_or_reachability",...(audienceSuppressions.length?{suppressionListIds:audienceSuppressions.map(list=>list.id),suppressionListNames:audienceSuppressions.map(list=>list.name)}:{}) };
  let eventType = eligible ? frequencyHeld ? "frequency_capped" : quietActive?'quiet_hours_aborted':"delivered" : "suppressed";
  if(quietActive)eventData={...eventData,reason:'quiet_hours',simulated:true};
  eventData = { ...eventData,workspaceId:frequencyContext.workspaceId,frequencyDispatchId:frequencyContext.dispatchId,frequencyCounted:frequencyContext.count,cappedRuleIds:frequencyDecision.cappedRuleIds, globalControlGeneration: globalSettings.enabled ? globalSettings.seed : null, globalControlCohort: userGlobalCohort(userId, globalSettings) };
  if(eventType==='delivered'&&channel==='sms'){
    try{
      const snapshot=normalizeSmsSnapshot({message:current.config?.message??'',subscriptionGroupId:groupId??'',values:{appendStop:false,...objectValue(current.config?.channelValues)}}),issues=[...smsCapabilityIssues(snapshot,group),...channelConfigurationIssues(smsSnapshotDraft(snapshot,workspaceId,canvasId),messageShortLinkPlaceholder())];if(issues.length)throw new Error(issues.join(' '));
      const profile:Record<string,unknown>={...smsProfile(user),dispatch_id:deliveryDispatchId,canvas_context:runtimeContext,canvas_entry_properties:entryProperties,event_properties:eventProperties,__resolveConnectedContent:contentResolver},message=warehouseContext?null:compileSmsSnapshot(snapshot,profile,url=>shortenMessageLink(url,canvasId,userId,current!.id,false,decisioningFact.runtimeDispatchId,decisioningFact.decisioning,runId),smsWorkspaceVariables(workspaceId,profile,canvasId));
      const capability=messageDeliveryCapability('sms');
      if(warehouseContext||capability.enabled&&capability.configured){const to=String(profile.phone??profile.phone_number??'').replace(/[ ()-]/g,'');if(!/^\+[1-9]\d{7,14}$/.test(to))throw new Error('The user does not have a valid SMS phone number.');const job=createResource({type:'canvas-sms-deliveries',name:current.label,status:'Pending',data:{workspaceId,canvasId,runId,nodeId:current.id,userId,to,snapshot,frequencyContext,priorityRetryDays:Number(current.config?.priorityRetryDays??0),validateAudience:delivery.deliveryValidationEnabled,validateEntryAudience:Boolean(current.config?.deliveryValidation),deliverySettings:delivery,resumeNodeId,context:runtimeContext,entryProperties,eventProperties,message,runtimeVersion:canvasRunPolicyVersion(enrollment),dueAt:timestamp,...(parallel?{parallelMessage:true,channel,frequencyDueAt:parallelDueAt??timestamp}:{} )}});eventType='queued';eventData={...eventData,message,jobId:job.id,simulated:false};}
      else{eventType='prepared';eventData={...eventData,message,simulated:true,delivery:{mode:'preview',status:'prepared',delivered:false,reason:capability.configured?'Live delivery is disabled.':'Connect an SMS provider to deliver messages.'}};}
    }catch(error){if(onContentWait(error)){finishFrequencyDispatch(frequencyContext,false);return {status:'deferred',messages:0};}eventType='failed';eventData={...eventData,error:error instanceof Error?error.message:'SMS rendering failed.'};}
  }
  if(eventType==='delivered'&&channel!=='sms'&&user){
   try{
    const config:Record<string,unknown>={...current.config,workspaceId,canvasRunId:runId,canvasNodeId:current.id,nodeId:current.id},draft:MessageDraft={id:canvasId,name:current.label,channel,subject:current.config?.subject,body:current.config?.message,config},profile={...user.attributes,user_id:user.id,first_name:user.firstName,email:user.email,country:user.country,dispatch_id:deliveryDispatchId,canvas_context:runtimeContext,canvas_entry_properties:entryProperties,event_properties:eventProperties,__resolveConnectedContent:contentResolver};
    const selected=pickVariant(draft,createHash('sha256').update(JSON.stringify([canvasId,current.id,userId])).digest().readUInt32BE(0)/4294967296),messageDraft=variantDraft(draft,selected);
    messageDraft.config={...messageDraft.config,canvasRunId:runId,canvasNodeId:current.id,runtimeDispatchId:decisioningFact.runtimeDispatchId,decisioning:decisioningFact.decisioning};
    if(['iam','banner'].includes(channel)&&typeof config.expirationExpression==='string'&&config.expirationExpression.trim()){
     const rendered=renderBrazeLiquid(config.expirationExpression,profile);
     const duration=canvasDurationMs(rendered,config.expirationUnit??'Days');
     if(!Number.isFinite(duration)||duration<=0)throw new Error('The message expiration must be a positive duration.');
     messageDraft.config.canvasExpiresAt=new Date(Date.parse(timestamp)+duration).toISOString();
    }
    if(channel==='whatsapp'){
     const conversation=whatsappConversation(normalizeWhatsAppVariants(messageDraft)[0],String(groupId??''),user,timestamp);
     if(!conversation.eligible)throw new Error(conversation.reason);
     eventData={...eventData,conversationEligibility:conversation};
    }
    const message=warehouseContext?undefined:compileCanvasRuntimeMessage(messageDraft,user,profile),variantId=campaignVariants(draft)[selected]?.id??String(enrollment?.data.variantId??'');
    if(!warehouseContext&&['iam','content','banner'].includes(channel)){
     const sdk=materializeSdkMessage(messageDraft,userId,message,canvasId,variantId,true,timestamp);if(!sdk)throw new Error('This SDK message could not be materialized.');updateResource(sdk.id,{data:{...sdk.data,frequencyContext}});eventType='available';eventData={...eventData,message,sdkMessageId:sdk.id,variantId,simulated:false,delivery:{mode:'sdk',status:'available',delivered:false}};
    }else{
     const capability=messageDeliveryCapability(channel,workspaceId),webhook=channel==='webhook'&&webhookDeliveryCapability().enabled&&webhookDeliveryCapability().allowedHosts.length>0;
     if(warehouseContext||webhook||capability.enabled&&capability.configured){const keys=[runId,userId,current.id,...(parallel?[channel]:[])];state.insertIfAbsent('delivery',workspaceId,canvasId,keys,{runId,userId,nodeId:current.id,channel,draft:messageDraft,context:runtimeContext,entryProperties,eventProperties,frequencyContext,resumeNodeId,dueAt:timestamp,frequencyDueAt:parallel?parallelDueAt??timestamp:undefined,variantId,message,runtimeVersion:canvasRunPolicyVersion(enrollment),parallelMessage:parallel,prioritizationEligible:!parallel&&prioritizationEligible},'Pending');const job=state.get('delivery',workspaceId,canvasId,keys)!;eventType='queued';eventData={...eventData,message,variantId,jobId:job.id,simulated:false};}
     else{eventType='prepared';eventData={...eventData,message,variantId,simulated:true,delivery:{mode:'preview',status:'prepared',delivered:false,reason:capability.configured?'Live delivery is disabled.':`Configure a ${channel} delivery provider to send this message.`}};}
    }
   }catch(error){if(onContentWait(error)){finishFrequencyDispatch(frequencyContext,false);return {status:'deferred',messages:0};}eventType='failed';eventData={...eventData,error:error instanceof Error?error.message:'Message compilation failed.'};}
  }
  db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), canvasId, channel, userId, eventType, timestamp, JSON.stringify(eventData));
  if(eventType!=="queued")finishFrequencyDispatch(frequencyContext,["delivered","accepted"].includes(eventType));
  const messages=Number(["delivered","accepted","available","prepared","queued"].includes(eventType));
  return {status:eventType==='queued'?'queued':eventType==='available'?'ready':'skipped',messages};
}

function advanceCanvasUser(graph: CanvasGraph, canvasId: string, runId: string, userId: string, startNodeId: string, timestamp: string, steps: CanvasTrace["steps"]) {
  const saved=canvasResource(canvasId),workspaceId=String(saved?.data.workspaceId??'local'),userScope=getUser(userId);
  if(!saved||saved.status!=='Active'||!userScope||userProfileWorkspace(userScope)!==workspaceId)return{completed:true,messages:0};
  const state=new CanvasRuntimePersistence(db()),enrollment=state.get('enrollment',workspaceId,canvasId,[runId,userId]),entryProperties=objectValue(enrollment?.data.entryProperties);
  const policyVersion=canvasRunPolicyVersion(enrollment);
  if(canvasRuntimeUserExited(canvasId,userId,runId,timestamp))return{completed:state.get('enrollment',workspaceId,canvasId,[runId,userId])?.status==='Completed',messages:0};
  const globalSettings = globalControlSettings(String(canvasResource(canvasId)?.data.workspaceId??"local"));
  const canvasTags = canvasResource(canvasId)?.data.tags;
  // Also recheck resumed users: enabling holdout must stop pending sends.
  if (heldByGlobalControl(userId, globalSettings, canvasTags)) return { completed: true, messages: 0 };
  let current = graph.nodes.find(node => node.id === startNodeId);
  let messages = 0;
  const contextId=`canvas-context:${runId}:${userId}`;
  let runtimeContext=(getResource(contextId)?.data.values??{}) as Record<string,unknown>;
  let visits=0;
  while (current) {
    if(canvasRuntimeUserExited(canvasId,userId,runId,timestamp))return{completed:state.get('enrollment',workspaceId,canvasId,[runId,userId])?.status==='Completed',messages};
    if(++visits>1000)throw new Error('This Canvas exceeded the safe number of consecutive steps. Remove a cycle or add a wait.');
    if(current.config?.variantId&&current.config.variantId!==enrollment?.data.variantId)throw new Error('A Canvas variant is connected to a step owned by another variant.');
    if(steps.at(-1)?.nodeId!==current.id)steps.push({ nodeId: current.id, label: current.label, kind: current.kind, at: timestamp });
    const routes = graph.edges.filter(([from]) => from === current!.id);
    if(current.kind==='entry'&&graph.variants?.length){const targets=objectValue(current.config?.variantTargets),variantId=String(enrollment?.data.variantId??''),next=current.config?.variantTargets!==undefined?targets[variantId]:routes.length===1?routes[0][1]:undefined;if(typeof next!=='string')throw new Error('Connect the assigned Canvas variant to its entry step.');current=graph.nodes.find(node=>node.id===next);continue;}
    if(current.kind==='action_paths'){
      const keys=[runId,userId,current.id],old=state.get('action-window',workspaceId,canvasId,keys),events=canvasStoredEvents(workspaceId,userId);
      const enteredAt=String(old?.data.enteredAt??timestamp),baseline=old?.data.baselineEventIds as string[]|undefined??events.map(event=>event.id!).filter(Boolean);
      let duration:number;
      try{duration=old?.data.deadline?Date.parse(String(old.data.deadline))-Date.parse(enteredAt):canvasActionEvaluationMs(current.config??{},
       value=>resolveLiquidPreview(value,{...getUser(userId)?.attributes,canvas_context:runtimeContext,canvas_entry_properties:entryProperties},'en',emailWorkspaceLiquid(workspaceId),true));}
      catch{ return {completed:true,messages}; }
      const decision=canvasActionPathDecision(current.config??{},enteredAt,timestamp,events.filter(event=>!baseline.includes(event.id??'')),{workspaceId,userId,canvasId,context:{...entryProperties,...runtimeContext},profile:{...getUser(userId)?.attributes},previousStepId:steps.slice(0,-1).reverse().find(step=>['message','optimizer'].includes(step.kind))?.nodeId},duration);
      state.put('action-window',workspaceId,canvasId,keys,{runId,userId,nodeId:current.id,enteredAt,baselineEventIds:baseline,deadline:decision.deadline,pathId:decision.nextPath?.id??null,eventId:decision.eventId??null},decision.status==='waiting'?'Waiting':'Completed');
      if(decision.status==='waiting'){db().prepare('INSERT INTO canvas_pending_steps VALUES(?,?,?,?) ON CONFLICT(run_id,user_id) DO UPDATE SET next_node_id=excluded.next_node_id,due_at=excluded.due_at').run(runId,userId,current.id,decision.deadline);return{completed:false,messages};}
      const matched=events.find(event=>event.id===decision.eventId&&decision.eventId);
      state.put('enrollment',workspaceId,canvasId,[runId,userId],{
       eventProperties:matched&&['custom','purchase'].includes(matched.kind)?matched.properties??{}:{},
       eventPropertiesNodeId:null,
      },state.get('enrollment',workspaceId,canvasId,[runId,userId])?.status);
      if(!decision.nextPath||decision.nextPath.exit)return{completed:true,messages};
      const paths=Array.isArray(current.config?.paths)?current.config.paths as Array<{id:string}>:[],index=paths.findIndex(path=>path.id===decision.nextPath!.id);timestamp=decision.at??timestamp;current=graph.nodes.find(node=>node.id===(decision.nextPath?.nextNodeId??routes[index]?.[1]));continue;
    }
    if(current.kind==='experiment_paths'&&current.config?.winningPath){
     const decision=canvasWinningDecision(graph,current,workspaceId,canvasId,timestamp),paths=Array.isArray(current.config.paths)?current.config.paths as Array<{id:string;weight?:number;nextNodeId?:string;exit?:boolean}>:[],keys=[runId,userId,current.id],old=state.get('experiment-exposure',workspaceId,canvasId,keys),delay=Number(current.config.winningPathDelayWeight??0),delayId='\u0000canvas-delay-group';
     const allocations=decision.status==='assigned'?decision.allocations.map(path=>({id:path.pathId,weight:path.weight})):[...paths.map(path=>({id:path.id,weight:Number(path.weight??0)})),...(delay>0?[{id:delayId,weight:delay}]:[])];
     const pathId=decision.winnerPathId??(old?.data.pathId as string|undefined)??canvasExperimentAssignment(canvasId,workspaceId,current,runId,userId,allocations);
     if(pathId===delayId&&decision.status==='waiting'){state.put('experiment-delay',workspaceId,canvasId,keys,{runId,userId,nodeId:current.id,enteredAt:timestamp,deadline:decision.deadline},'Waiting');db().prepare('INSERT INTO canvas_pending_steps VALUES(?,?,?,?) ON CONFLICT(run_id,user_id) DO UPDATE SET next_node_id=excluded.next_node_id,due_at=excluded.due_at').run(runId,userId,current.id,decision.deadline);return{completed:false,messages};}
     const index=paths.findIndex(path=>path.id===pathId),path=paths[index];if(!path)return{completed:true,messages};const next=path.nextNodeId??routes[index]?.[1];
     state.insertIfAbsent('experiment-exposure',workspaceId,canvasId,keys,{runId,userId,nodeId:current.id,pathId:path.id,enteredAt:timestamp,firstMessageNodeId:canvasFirstMessageNode(graph,next)},'Exposed');
     if(state.get('experiment-delay',workspaceId,canvasId,keys))state.put('experiment-delay',workspaceId,canvasId,keys,{pathId:path.id,completedAt:timestamp},'Completed');
     if(path.id==='control')db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),canvasId,'canvas',userId,'control',timestamp,JSON.stringify({workspaceId,canvasRunId:runId,nodeId:current.id,pathId:path.id,simulated:false}));
     if(path.exit)return{completed:true,messages};current=graph.nodes.find(node=>node.id===next);continue;
    }
    const published=policyVersion>=3?canvasPublishedMessageStep(saved,current,state,workspaceId,runId,userId):{node:current,version:''};
    current=published.node;
    if(current.kind==='optimizer'){
     const keys=[runId,userId,current.id],old=state.get('optimizer-selection',workspaceId,canvasId,keys);
     const version=published.version||createHash('sha256').update(JSON.stringify(current.config??{})).digest('hex');
     const versionState=state.get('optimizer-version',workspaceId,canvasId,[current.id,version]);
     const startedAt=String(versionState?.data.startedAt??saved.data.firstLaunchedAt??timestamp);
     state.insertIfAbsent('optimizer-version',workspaceId,canvasId,[current.id,version],{nodeId:current.id,startedAt,version},'Learning');
     const decision=canvasOptimizerDecision(current.config??{},`${canvasId}:${current.id}`,userId,
      (policyVersion>=3?canvasOptimizerObservations(workspaceId,canvasId,current.id,timestamp).filter(row=>row.version===version):legacyCanvasOptimizerOutcomes(workspaceId,canvasId,current.id,version,timestamp)),{startedAt,now:timestamp});
     if(decision.status==='unavailable')throw new Error(decision.reason??'Configure authored Optimizer components.');
     const selections=old?objectValue(old.data.selections) as Record<string,string>:decision.selections,draft=canvasOptimizerPreviewDraft(current,selections);
     if(!old)state.put('optimizer-selection',workspaceId,canvasId,keys,{runId,userId,nodeId:current.id,enteredAt:timestamp,selections,version,
      channel:current.config?.messageType??current.config?.channel,
      labels:Object.fromEntries(canvasOptimizerComponents(current.config??{}).map(c=>[c.id,c.type])),status:decision.status,exposures:decision.exposures,outcomes:decision.outcomes,rate:decision.rate},'Selected');
     current={...current,kind:'message',config:{...draft.config,subject:draft.subject,message:draft.body,priorityRetryDays:0}};
    }
    if(current.kind==='feature_flag'){
     const flag=listResources('feature-flags').find(row=>row.status!=='Archived'&&String(row.data.workspaceId??'local')===workspaceId&&(row.data.flagId===current!.config?.featureFlagId||row.id===current!.config?.featureFlagId));
     if(!flag)throw new Error('Choose a Feature Flag from this Canvas workspace.');
     const decision=evaluateFlag(flag.data,getUser(userId)!),id='canvas-flag:'+createHash('sha256').update(JSON.stringify([canvasId,runId,current.id,userId])).digest('hex'),data={workspaceId,canvasId,campaignId:canvasId,runId,nodeId:current.id,userId,flagId:flag.data.flagId,enabled:decision.enabled,properties:decision.properties,assignedAt:timestamp};
     if(!getResource(id))createResource({id,type:'feature-assignments',name:String(flag.data.flagId),status:'Active',data});
     state.put('step-result',workspaceId,canvasId,[runId,userId,current.id],{runId,userId,nodeId:current.id,output:decision},'Completed');
    }
    if(current.kind==='destination'&&current.config?.destinationType==='canvas'){
     const target=canvasResource(String(current.config.destinationId)),ancestors=Array.isArray(enrollment?.data.ancestors)?enrollment.data.ancestors as string[]:[];
     if(!target||target.status!=='Active'||String(target.data.workspaceId??'local')!==workspaceId)throw new Error('Choose an active destination Canvas from this workspace.');
     if(target.id===canvasId||ancestors.includes(target.id))throw new Error('The destination would create a Canvas enrollment cycle.');
     const result=enterCanvasUsers(target.id,{at:timestamp,userIds:[userId],properties:entryProperties,sourceKey:`destination:${runId}:${current.id}:${userId}`,ancestors:[...ancestors,canvasId]});
     state.put('step-result',workspaceId,canvasId,[runId,userId,current.id],{runId,userId,nodeId:current.id,output:{canvasId:target.id,runId:result.id,entered:result.entered}},'Completed');
    }else if(current.kind==='destination'&&current.config?.destinationType==='agent'&&getResource(String(current.config.destinationId))?.data.engine==='linucb-v1'){
     const target=requireActiveDecisioningDestination(String(current.config.destinationId),workspaceId);
     const result=enrollDecisioningMember(db(),workspaceId,target.id,userId,`canvas:${canvasId}:${runId}:${current.id}:${userId}`,timestamp);
     state.put('step-result',workspaceId,canvasId,[runId,userId,current.id],{runId,userId,nodeId:current.id,output:result},'Completed');
    }else if(['agent','audience_sync','destination'].includes(current.kind)){
     const config={...current.config},kind=current.kind as 'agent'|'audience_sync'|'destination';
     if(kind==='agent'){
      const agent=getResource(String(config.agentId));if(!agent||!['canvas-step-agents','data-agents','catalog-agents','ai-decisioning'].includes(agent.type)||agent.status==='Archived'||String(agent.data.workspaceId??'local')!==workspaceId)throw new Error('Choose an agent from this Canvas workspace.');
      const version=agentRuntimeData(agent);
      config.agentVersionId=version.agentVersionId;
      if(typeof version.instructions==='string')config.agentInstructions=version.instructions;
      else if(typeof version.objective==='string')config.agentInstructions=version.objective;
      validateCanvasAgentFallback(version.fallbackOutput,String(config.outputType),true);
      delete config.fallbackOutput;
      if(version.fallbackOutput!=null)config.fallbackOutput=structuredClone(version.fallbackOutput);
     }
     if(kind==='destination'){
      const agent=getResource(String(config.destinationId));if(!agent||!['ai-decisioning','cohorts'].includes(agent.type)||agent.type==='cohorts'&&agent.data.provider!=='decisioning_studio_agent'||agent.status==='Archived'||String(agent.data.workspaceId??'local')!==workspaceId)throw new Error('Choose a Decisioning Studio destination from this Canvas workspace.');
     }
     for(const key of ['accountId','audienceId'])if(config[key]){const resource=getResource(String(config[key]));if(resource&&String(resource.data.workspaceId??'local')!==workspaceId)throw new Error('Choose audience connector resources from this Canvas workspace.');}
     state.insertIfAbsent('connector',workspaceId,canvasId,[runId,userId,current.id],{runId,userId,nodeId:current.id,connectorKind:kind,config,context:runtimeContext,entryProperties,resumeNodeId:routes[0]?.[1]??null,dueAt:timestamp,attempts:0},'Pending');
     return{completed:false,messages};
    }
    const stepScope={workspaceId,canvasId,runId,userId,nodeId:current.id};
    const contentResolver=canvasConnectedContentResolver(state,{...stepScope,at:timestamp},()=>{});
    const promotion=policyVersion>=3?(name:string)=>canvasAllocatePromotionCode(name,workspaceId,canvasId,runId,stepScope.nodeId,userId):undefined;
    const retryStep=(error:unknown)=>{
     const failure=policyVersion>=3?canvasStepFailure(error):null;
     return failure?{completed:scheduleCanvasStepRetry(state,stepScope,timestamp,failure),messages}:null;
    };
    const completeRetry=()=>{
     for(const key of state.list('connected-content',{workspaceId,canvasId,runId,userId})){
      if(key.data.nodeId===stepScope.nodeId&&['Completed','Failed','Unavailable'].includes(key.status))
       db().prepare("UPDATE resources SET data_json=json_remove(data_json,'$.request','$.value') WHERE id=?").run(key.id);
     }
     const key=[runId,userId,stepScope.nodeId];
     const retry=state.get('step-retry',workspaceId,canvasId,key);
     if(retry&&['Processing','Pending'].includes(retry.status))state.put('step-retry',workspaceId,canvasId,key,{dueAt:null,finishedAt:timestamp},'Completed');
    };
    if(current.kind==='context'){const user=getUser(userId);if(user){
     let computed:ReturnType<typeof canvasStepContextValues>;
     try{computed=canvasStepContextValues(user,current.config??{},runtimeContext,workspaceId,entryProperties,contentResolver,promotion);}
     catch(error){
      const retry=retryStep(error);
      if(retry)return retry;
      const reason=canvasContentControlError(error);
      if(!reason)throw error;
      if(reason==='CanvasConnectedContentExhausted')completeRetry();
      return {completed:reason==='CanvasConnectedContentExhausted',messages};
     }
     completeRetry();
     runtimeContext=computed.values;
     state.put('step-result',workspaceId,canvasId,[runId,userId,current.id],{runId,userId,nodeId:current.id,notUpdated:computed.notUpdated},'Completed');
     db().prepare("INSERT INTO resources VALUES (?, 'canvas-context', ?, 'Active', '', ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,data_json=excluded.data_json").run(contextId,current.label,timestamp,JSON.stringify({canvasId,runId,userId,workspaceId,values:runtimeContext}));}}
    if (current.kind === "delay" && routes[0]) {
      const user=getUser(userId);
      let dueAt:string;
      try {
       dueAt=canvasResolvedDelay(current.config??{},timestamp,canvasUserTimeZone(user?.attributes??{},frequencyWorkspaceTimeZone(db(),workspaceId)),frequencyWorkspaceTimeZone(db(),workspaceId,'America/New_York'),
        value=>resolveLiquidPreview(value,{...user?.attributes,first_name:user?.firstName,user_id:userId,canvas_context:runtimeContext,canvas_entry_properties:entryProperties},'en',emailWorkspaceLiquid(workspaceId),true));
      } catch {
       state.put('enrollment',workspaceId,canvasId,[runId,userId],{completionReason:'Invalid personalized delay.'},'Completed');
       return {completed:true,messages};
      }
      if(dueAt<timestamp){
       state.put('enrollment',workspaceId,canvasId,[runId,userId],{completionReason:'The scheduled delay date has passed.'},'Completed');
       return {completed:true,messages};
      }
      if(dueAt>timestamp){state.put('delay-window',workspaceId,canvasId,[runId,userId],{runId,userId,nodeId:current.id,enteredAt:timestamp,dueAt,resumeNodeId:routes[0][1]},'Waiting');db().prepare("INSERT INTO canvas_pending_steps VALUES (?, ?, ?, ?) ON CONFLICT(run_id,user_id) DO UPDATE SET next_node_id=excluded.next_node_id, due_at=excluded.due_at").run(runId, userId, routes[0][1], dueAt);return { completed: false, messages };}
    }
    if(current.kind==='update'){
      const user=getUser(userId);if(user){
       const before={...user.attributes,first_name:user.firstName,email:user.email,country:user.country,lifecycle:user.lifecycle,subscribed:user.subscribed,email_subscription_status:user.emailSubscriptionStatus};
       let after:Record<string,unknown>;
       try{after=canvasUpdatedProfile(before,current.config??{},value=>resolveLiquidPreview(value,{...before,user_id:user.id,canvas_context:runtimeContext,canvas_entry_properties:entryProperties,__resolveConnectedContent:contentResolver,__allocateCanvasPromotionCode:promotion},'en',emailWorkspaceLiquid(workspaceId),true));}
       catch(error){const retry=retryStep(error);if(retry)return retry;const reason=canvasContentControlError(error);if(!reason)throw error;return {completed:reason==='CanvasConnectedContentExhausted',messages};}
       if(after.subscribed!==undefined&&typeof after.subscribed!=='boolean')throw new Error('Set subscribed to true or false.');
       let status=String(after.emailSubscriptionStatus??after.email_subscription_status??user.emailSubscriptionStatus);
       if(after.subscribed!==undefined&&after.subscribed!==user.subscribed&&status===user.emailSubscriptionStatus)status=after.subscribed?'subscribed':'unsubscribed';
       if(!['opted_in','subscribed','unsubscribed'].includes(status))throw new Error('Choose a valid email subscription state.');
       const {country,lifecycle,email,first_name,subscribed:ignored,email_subscription_status:ignoredStatus,emailSubscriptionStatus:ignoredCamel,...attributes}=after;
       db().prepare('UPDATE users SET country=?,lifecycle=?,email=?,first_name=?,subscribed=?,email_subscription_status=?,attributes_json=? WHERE id=?').run(String(country??''),String(lifecycle??''),String(email??''),String(first_name??''),status==='unsubscribed'?0:1,status,JSON.stringify(attributes),userId);
       completeRetry();
       const changed=getUser(userId)!;for(const event of canvasProfileRuntimeChanges(user as unknown as Record<string,unknown>,changed as unknown as Record<string,unknown>,{id:`canvas-update:${runId}:${current.id}:${userId}`,workspaceId,userId,at:timestamp,updateSource:'Canvas User Update Step'}))ingestCanvasRuntimeEvent(event);
      }
    }
    if (current.kind === "message") {
      const latest=state.get('enrollment',workspaceId,canvasId,[runId,userId]);
      if(latest?.data.eventProperties&&!latest.data.eventPropertiesNodeId)
       state.put('enrollment',workspaceId,canvasId,[runId,userId],{eventPropertiesNodeId:current.id},latest.status);
      const configs=canvasMessageConfigs(current.config),resumeNodeId=routes[0]?.[1]??null;
      if(configs.length>1){
        for(const config of configs)state.insertIfAbsent("message-channel",workspaceId,canvasId,[runId,userId,current.id,config.channel],{
          runId,userId,nodeId:current.id,channel:config.channel,config,label:current.label,dueAt:timestamp,
          resumeNodeId,context:runtimeContext,entryProperties,parallelMessage:true,
        },"Pending");
        return {completed:false,messages};
      }
      const result=prepareCanvasMessageChannel(current,canvasId,runId,userId,timestamp,runtimeContext,entryProperties,resumeNodeId,false,
        true,dueAt=>{
          db().prepare("INSERT INTO canvas_pending_steps VALUES (?,?,?,?) ON CONFLICT(run_id,user_id) DO UPDATE SET next_node_id=excluded.next_node_id,due_at=excluded.due_at").run(runId,userId,current!.id,dueAt);
        });
      messages+=result.messages;
      if(result.status==="exit")return {completed:true,messages};
      if(result.status==="deferred"||result.status==="queued")return {completed:false,messages};
    }
    const user = getUser(userId);
    const condition = current.kind === "branch" && (Array.isArray(current.config?.filterGroups)||Array.isArray(current.config?.segmentIds))&&user?canvasStepAudienceMatches(current.config??{},user,workspaceId,{...entryProperties,...runtimeContext}):current.kind === "branch" && current.config?.attribute
      ? String(current.config.attribute === "subscribed" ? user?.subscribed : current.config.attribute === "country" ? user?.country : user?.lifecycle) === current.config.value : true;
    let nextId = current.kind==='branch'&&current.config?.branchTargets?(current.config.branchTargets as {yes?:string;no?:string})[condition?'yes':'no']:routes[current.kind === "branch" && !condition ? 1 : 0]?.[1];
    if(['audience_paths','experiment_paths'].includes(current.kind)){
      const paths=Array.isArray(current.config?.paths)?current.config.paths as Array<{id:string;weight?:number;exit?:boolean;segmentIds?:string[];filterGroups?:AudienceGroup[];nextNodeId?:string}>:[];
      let index=-1;
      if(current.kind==='audience_paths'&&user){index=paths.findIndex(path=>path.id!=='everyone_else'&&canvasStepAudienceMatches(path,user,workspaceId,{...entryProperties,...runtimeContext}));if(index<0)index=paths.findIndex(path=>path.id==='everyone_else');}
      else{const assigned=canvasExperimentAssignment(canvasId,workspaceId,current,runId,userId,paths.map(path=>({id:path.id,weight:Number(path.weight??0)})));index=paths.findIndex(path=>path.id===assigned);if(paths[index]?.id==='control')db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),canvasId,'canvas',userId,'control',timestamp,JSON.stringify({workspaceId,canvasRunId:runId,nodeId:current.id,pathId:'control',simulated:false}));}
      if(index<0||paths[index].exit)return{completed:true,messages};nextId=paths.some(path=>path.nextNodeId)?paths[index].nextNodeId:routes[index]?.[1];
    }
    current = graph.nodes.find(node => node.id === nextId);
  }
  return { completed: true, messages };
}

function canvasFilterMatches(filter: CanvasFilter, user: UserRecord,workspaceId="local") {
  if(['event_likelihood_score','event_likelihood_category','churn_risk_score'].includes(filter.field))return configuredAudienceRuleMatches(user.id,filter,workspaceId);
  if(!['is','is_not'].includes(filter.operator))return configuredAudienceRuleMatches(user.id,filter,workspaceId);
  const actual = filter.field === "emailSubscriptionStatus" ? user.emailSubscriptionStatus : user[filter.field as 'country'|'lifecycle'];
  const matches = String(actual).toLowerCase() === filter.value.trim().toLowerCase();
  return filter.operator === "is_not" ? !matches : matches;
}

function canvasSegmentExpression(id:string,values:(string|number)[],workspaceId:string){
 const segment=getResource(id);if(!segment||segment.type!=='segments'||String(segment.data.workspaceId??'local')!==workspaceId)throw new Error('Choose a Segment from this Canvas workspace.');
 if(segment.status==='Archived')throw new Error('Choose an active Segment from this Canvas workspace.');
 return `(${audienceSegmentExpression(segment,values,workspaceId)})=1`;
}
export function workspaceSegmentReportMembers(workspaceId:string,id:string,userIds:string[]) {
  const values:(string|number)[]=[];
  const expression=canvasSegmentExpression(id,values,workspaceId);
  const rows=db().prepare(`SELECT u.id FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=?
    AND u.id IN (SELECT value FROM json_each(?)) AND (${expression})`)
    .all(workspaceId,JSON.stringify(userIds),...values) as {id:string}[];
  return new Set(rows.map(row=>row.id));
}

function canvasSegmentMatches(id:string,user:UserRecord,workspaceId:string){
 const values:(string|number)[]=[],expression=canvasSegmentExpression(id,values,workspaceId);
 return Boolean(db().prepare(`SELECT 1 FROM users u WHERE u.id=? AND (${expression})`).get(user.id,...values));
}
function canvasAudienceQuery(config:CanvasWizardConfig['audience'],workspaceId:string){
 const values:(string|number)[]=[workspaceId],clauses=[audienceProfileWorkspaceSQL('u')+'=?'];
 const filterSQL=(filter:CanvasFilter)=>{
  const columns:Record<string,string>={country:'u.country',lifecycle:'u.lifecycle',emailSubscriptionStatus:'u.email_subscription_status'};
  if(['is','is_not'].includes(filter.operator)&&columns[filter.field]){values.push(filter.value.trim());return `lower(${columns[filter.field]}) ${filter.operator==='is_not'?'<>':'='} lower(?)`;}
  return configuredAudienceRuleSQL(filter,values,workspaceId);
 };
 clauses.push(...config.segmentIds.map(id=>canvasSegmentExpression(id,values,workspaceId)));
 clauses.push(...audienceGroupClauses(canvasAudienceGroups(config),config.groupOperator,filterSQL));
 clauses.push(...config.exitSegmentIds.map(id=>'NOT ('+canvasSegmentExpression(id,values,workspaceId)+')'));
 if(config.exitFilters.length)clauses.push('NOT ('+config.exitFilters.map(filterSQL).join(' OR ')+')');
 return{sql:clauses.map(clause=>'('+clause+')').join(' AND '),values};
}
function canvasAudienceMatches(config: CanvasWizardConfig["audience"], user: UserRecord,workspaceId="local") {
 const query=canvasAudienceQuery(config,workspaceId);
 return Boolean(db().prepare(`SELECT 1 FROM users u WHERE u.id=? AND (${query.sql})`).get(user.id,...query.values));
}
export function previewCanvasAudience(audience:CanvasWizardConfig['audience'],workspaceId='local',lookup?:string){
 const config=normalizeCanvasWizard({audience}).audience;
 // Validate every rule even for an empty population or short-circuited OR group.
 for(const list of [...canvasAudienceGroups(config).map(group => group.rules),config.exitFilters])validateSegmentTagFilters({filters:list,workspaceId});
 const query=canvasAudienceQuery(config,workspaceId),matchedIds=new Set((db().prepare(`SELECT id FROM users u WHERE ${query.sql}`).all(...query.values) as {id:string}[]).map(row=>row.id));
 const users=(db().prepare(`SELECT id FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=? ORDER BY id`).all(workspaceId) as {id:string}[]).map(row=>getUser(row.id)!).filter(Boolean),matched=users.filter(user=>matchedIds.has(user.id));
 const found=lookup?users.find(user=>user.id===lookup||user.email.toLowerCase()===lookup.toLowerCase()):undefined;
 return {total:users.length,matching:matched.length,reachable:matched.filter(user=>user.reachable).length,...(lookup?{lookup:{found:Boolean(found),userId:found?.id,matchesFilters:Boolean(found&&matched.some(user=>user.id===found.id))}}:{})};
}

function canvasEntryCapacity(canvasId:string,wizard:CanvasWizardConfig|null,timestamp:string){
 if(!wizard?.audience.volumeEnabled)return Infinity;
 if(wizard.audience.cadence==='Hourly'){const start=new Date(timestamp);start.setUTCMinutes(0,0,0);const end=new Date(start.getTime()+3600000).toISOString(),used=db().prepare('SELECT COALESCE(sum(entered_count),0) AS n FROM canvas_runs WHERE canvas_id=? AND created_at>=? AND created_at<?').get(canvasId,start.toISOString(),end) as {n:number};return Math.max(0,wizard.audience.maxEntries-used.n);}
 const window=wizard.audience.cadence==='Daily'?86400000:null;
 const used=db().prepare(`SELECT COALESCE(sum(entered_count),0) AS n FROM canvas_runs WHERE canvas_id=?${window?' AND created_at>?':''}`).get(canvasId,...(window?[new Date(Date.parse(timestamp)-window).toISOString()]:[])) as {n:number};
 return Math.max(0,wizard.audience.maxEntries-used.n);
}
let canvasTransactionSerial=0;
function canvasRuntimeAtomic<T>(action:()=>T):T{
 const conn=db();
 // A SAVEPOINT is deferred. Acquire the writer before action() reads any rows, otherwise
 // another process can commit in between and SQLite cannot upgrade the old WAL snapshot.
 // Repeat initialization because an enclosing transaction can roll this table back.
 conn.exec('CREATE TABLE IF NOT EXISTS canvas_runtime_write_lock(id INTEGER PRIMARY KEY,version INTEGER NOT NULL); INSERT OR IGNORE INTO canvas_runtime_write_lock VALUES(1,0)');
 const name='canvas_runtime_'+(++canvasTransactionSerial);conn.exec('SAVEPOINT '+name);
 try{conn.exec('UPDATE canvas_runtime_write_lock SET version=version WHERE id=1');const result=action();conn.exec('RELEASE '+name);return result;}catch(error){conn.exec('ROLLBACK TO '+name+'; RELEASE '+name);throw error;}
}
type BoundDecisioningCanvas={workspaceId:string;agentId:string;decisionId:string;dispatchId:string;userId:string;channel:string;metadata:Record<string,unknown>};
type CanvasEntryOptions={onUserFailure?:(userId:string)=>void;at?:string;userIds?:string[];properties?:Record<string,unknown>;recipientContext?:Map<string,Record<string,unknown>>;sourceKey?:string;activate?:boolean;ancestors?:string[];decisioning?:BoundDecisioningCanvas};
function canvasDecisioningFact(workspaceId:string,canvasId:string,runId:string,userId:string,channel:string){
 const row=db().prepare('SELECT dispatch_id,metadata_json FROM decisioning_canvas_runs WHERE run_id=? AND workspace_id=? AND canvas_id=? AND user_id=? AND channel=?')
  .get(runId,workspaceId,canvasId,userId,channel);
 return row?{runtimeDispatchId:String(row.dispatch_id),decisioning:parseJson<Record<string,unknown>>(String(row.metadata_json),{})}:{};
}
export function decisioningCanvasRun(dispatchId:string,workspaceId:string,agentId:string,decisionId:string,canvasId:string,userId:string){
 return db().prepare(`SELECT r.id,r.entered_count AS entered,r.completed_count AS completed
  FROM decisioning_canvas_runs b JOIN canvas_runs r ON r.id=b.run_id AND r.canvas_id=b.canvas_id
  WHERE b.dispatch_id=? AND b.workspace_id=? AND b.agent_id=? AND b.decision_id=? AND b.canvas_id=? AND b.user_id=?`)
  .get(dispatchId,workspaceId,agentId,decisionId,canvasId,userId) as {id:string;entered:number;completed:number}|undefined;
}
function enterCanvasUsers(canvasId:string,options:CanvasEntryOptions={}):CanvasRun{
 const saved=canvasResource(canvasId);if(!saved)throw new Error('Save the Canvas draft before launching.');
 if(saved.status==='Archived')throw new Error('Archived Canvases cannot be launched.');
 if(!options.activate&&saved.status!=='Active')throw new Error('Choose an active Canvas.');
 assertWorkspaceApproval('canvas',canvasId);
  const graph=resolveCanvasLinkedMessages(canvasGraph(saved),String(saved.data.workspaceId??'local')),wizard=saved.data.wizard?normalizeCanvasWizard(saved.data.wizard):null,workspaceId=String(saved.data.workspaceId??'local');
 const issues=[...(wizard?canvasWizardIssues(wizard,graph).map(issue=>issue.detail):validateCanvasGraph(graph)),...graph.nodes.filter(node=>node.kind==='message').flatMap(node=>canvasMessageConfigs(node.config)).filter(config=>config.channel==='email').flatMap(config=>emailSendingIssues({config},getEmailPreferences().data))];
 for(const node of graph.nodes.filter(node=>node.kind==="agent")){
  const agent=getResource(String(node.config?.agentId));
  if(!agent||!["canvas-step-agents","data-agents","catalog-agents","ai-decisioning"].includes(agent.type)||agent.status==="Archived"||String(agent.data.workspaceId??"local")!==workspaceId)issues.push(`${node.label}: Choose an agent from this workspace.`);
  else try{validateCanvasAgentFallback(agentRuntimeData(agent).fallbackOutput,String(node.config?.outputType),true);}
  catch(error){issues.push(`${node.label}: ${error instanceof Error?error.message:"Invalid agent fallback."}`);}
 }
 const retryLimit=messagePrioritizationLimits(db(),workspaceId).retryDays;
 for(const node of graph.nodes.filter(node=>node.kind==='message'||node.kind==='optimizer')){
  const retry=Number(node.config?.priorityRetryDays??0);
  if(retry>retryLimit)issues.push(`Priority retries are limited to ${retryLimit} days in this workspace.`);
  if(retry>0&&node.kind==='optimizer')issues.push('Content Optimizer steps cannot retry for message priority.');
 }
 if(wizard?.send.quietEnabled&&wizard.send.quietMode==='workspace'&&!canvasWorkspaceQuietHours(workspaceId).configured)issues.push('Configure workspace quiet hours or choose custom quiet hours before launching.');
 for(const node of graph.nodes)if(node.kind==='message')for(const config of canvasMessageConfigs(node.config))if(typeof config.subscriptionGroupId==='string'&&config.subscriptionGroupId)subscriptionGroupForChannel(config.subscriptionGroupId,config.channel as Channel,workspaceId);
 const entry=graph.nodes.find(node=>node.kind==='entry');if(!entry)throw new Error('Add an Audience entry step.');
 const targets=objectValue(entry.config?.variantTargets);
 for(const node of graph.nodes.filter(node=>node.kind==='experiment_paths'&&node.config?.winningPath)){
  const paths=Array.isArray(node.config?.paths)?node.config.paths:[],once=wizard?.entry.type==='scheduled'&&(wizard.entry.timing==='immediate'||wizard.entry.frequency==='Once');
  if(once&&paths.length>3)issues.push('One-time Winning Path supports up to three experiment paths.');
  if(Number(node.config?.winningPathDelayWeight??0)>0&&!once)issues.push('The Winning Path Delay Group requires one-time scheduled Canvas entry.');
  if(node.config?.winningPathFallback==='mix'&&!(paths as Array<{weight?:number}>).some(path=>Number(path.weight)>0))issues.push('Keeping the path distribution requires a positive experiment path percentage.');
  if(node.config?.winningPathConversionEventId&&!wizard?.conversionEvents.some(event=>event.id===node.config?.winningPathConversionEventId))issues.push('Choose a current Canvas conversion event for Winning Path.');
 }
 if(graph.variants?.length&&entry.config?.variantTargets!==undefined)for(const variant of graph.variants.filter(variant=>variant.weight>0))if(typeof targets[variant.id]!=='string'||!graph.nodes.some(node=>node.id===targets[variant.id])||!graph.edges.some(([from,to])=>from===entry.id&&to===targets[variant.id]))issues.push('Connect every positive-weight Canvas variant to its entry step.');
 if(issues.length)throw new Error(issues.join(' '));
 if(wizard)previewCanvasAudience(wizard.audience,workspaceId);
 // Compile every branch before activation, including paths with no current users.
 for(const node of graph.nodes){
  if(node.kind==='destination'&&node.config?.destinationType==='agent'){
   const target=getResource(String(node.config.destinationId));
   if(!target||!['ai-decisioning','cohorts'].includes(target.type)||target.type==='cohorts'&&target.data.provider!=='decisioning_studio_agent'||target.status==='Archived'||String(target.data.workspaceId??'local')!==workspaceId)throw new Error('Choose a Decisioning destination from this workspace.');
   if(target.data.engine==='linucb-v1')requireActiveDecisioningDestination(target.id,workspaceId);
  }
  if(node.kind==='branch'&&node.config)canvasStepAudienceQuery(node.config,workspaceId);
  if(node.kind==='audience_paths'&&Array.isArray(node.config?.paths))for(const path of node.config.paths)canvasStepAudienceQuery(path,workspaceId);
 }
 const timestamp=new Date(options.at??now()).toISOString(),runId=uid('canvasrun'),state=new CanvasRuntimePersistence(db());
 return canvasRuntimeAtomic(()=>{
  db().prepare('UPDATE resources SET status=status WHERE id=?').run(canvasId);
  const priorActivation=state.get('activation',workspaceId,canvasId);
  if(options.activate){
   validateCanvasOptimizerLimit(graph,workspaceId,canvasId);
   if(wizard?.send.prioritizeMessages&&wizard.entry.type!=='api')assertPrioritySlots(workspaceId,canvasId,'canvas',wizard.entry.type==='action');
   db().prepare("UPDATE resources SET status='Active',data_json=json_set(data_json,'$.firstLaunchedAt',COALESCE(json_extract(data_json,'$.firstLaunchedAt'),?),'$.optimizerRevisions',json(?)) WHERE id=?").run(timestamp,JSON.stringify(publishOptimizerRevisions(saved,graph,timestamp)),canvasId);if(saved.status!=='Active'||!priorActivation)state.put('activation',workspaceId,canvasId,[],{activatedAt:timestamp,generation:uid('activation')},'Active');}
  const shouldEnter=!options.activate||!wizard||wizard.entry.type==='scheduled'&&wizard.entry.timing==='immediate';
  const sourceKey=options.sourceKey??'launch:'+runId;
  if(!state.insertIfAbsent('entry-request',workspaceId,canvasId,[sourceKey],{runId,sourceKey,at:timestamp},'Processing'))return{id:String(state.get('entry-request',workspaceId,canvasId,[sourceKey])?.data.runId??runId),createdAt:timestamp,entered:0,completed:0,messages:0,traces:[]};
  const reEntry=wizard?wizard.audience.reentryEnabled?wizard.audience.reentryMode:'none':entry.config?.reEntry??'none';
  const cutoff=wizard&&reEntry==='window'?canvasDurationMs(wizard.audience.reentryValue,wizard.audience.reentryUnit)
   :reEntry==='after1d'?86400000:reEntry==='after7d'?7*86400000:0;
  const candidates=options.userIds?[...new Set(options.userIds)].map(id=>({id})):(db().prepare(`SELECT id FROM users u WHERE reachable=1 AND ${audienceProfileWorkspaceSQL('u')}=? ORDER BY id`).all(workspaceId) as {id:string}[]),globalSettings=globalControlSettings(workspaceId);
  if(options.userIds)for(const candidate of candidates){const profile=getUser(candidate.id);if(!profile||userProfileWorkspace(profile)!==workspaceId)throw new Error('Choose users from this Canvas workspace.');}
  const users=shouldEnter?candidates.filter(candidate=>{
   const profile=getUser(candidate.id);if(!profile||userProfileWorkspace(profile)!==workspaceId||!profile.reachable||heldByGlobalControl(profile.id,globalSettings,saved.data.tags)||wizard&&!canvasAudienceMatches(wizard.audience,profile,workspaceId))return false;
   const history=db().prepare('SELECT last_entered_at FROM canvas_entry_history WHERE canvas_id=? AND user_id=?').get(canvasId,profile.id) as {last_entered_at:string}|undefined;
   if(canvasValueBytes({...options.properties,...options.recipientContext?.get(profile.id)})>canvasContextByteLimit)return false;
   if(!history)return true;
   const previous=Date.parse(history.last_entered_at);
   const interval=reEntry==='duration'?canvasLongestDuration(graph,new Date(previous)).seconds*1000:cutoff;
   return reEntry!=='none'&&Date.parse(timestamp)-previous>=interval;
  }).slice(0,canvasEntryCapacity(canvasId,wizard,timestamp)):[];
  const traces:Array<CanvasTrace&{variantId?:string}>=users.map(user=>{const variant=graph.variants?.length?canvasAssignedVariant(canvasId,user.id,graph.variants):null;if(graph.variants?.length&&!variant)throw new Error('Configure a valid Canvas variant distribution.');return{userId:user.id,steps:[],...(variant?{variantId:variant.id}:{})};});
  db().prepare('INSERT INTO canvas_runs VALUES(?,?,?,?,?,?,?,?)').run(runId,canvasId,timestamp,users.length,0,0,JSON.stringify({...graph,wizard,runtimeVersion:canvasNewRunPolicyVersion(),graphRevision:saved.data.graphRevision??saved.updatedAt}),JSON.stringify(traces));
  if(options.decisioning){
   const decision=options.decisioning;
   db().prepare('INSERT INTO decisioning_canvas_runs VALUES(?,?,?,?,?,?,?,?,?)')
    .run(decision.dispatchId,decision.decisionId,decision.workspaceId,decision.agentId,canvasId,runId,decision.userId,decision.channel,JSON.stringify(decision.metadata));
  }
  let messages=0,completed=0;
  for(const trace of traces){
   try{
    const result=canvasRuntimeAtomic(()=>{
     state.insertIfAbsent('enrollment',workspaceId,canvasId,[runId,trace.userId],{runId,userId:trace.userId,variantId:trace.variantId,entryProperties:{...options.properties,...options.recipientContext?.get(trace.userId)},runtimeVersion:canvasNewRunPolicyVersion(),wizard,ancestors:options.ancestors??[],enteredAt:timestamp,sourceKey},'Processing');
     db().prepare('INSERT INTO canvas_entry_history VALUES(?,?,?) ON CONFLICT(canvas_id,user_id) DO UPDATE SET last_entered_at=max(canvas_entry_history.last_entered_at,excluded.last_entered_at)').run(canvasId,trace.userId,timestamp);
     return advanceCanvasUser(graph,canvasId,runId,trace.userId,entry.id,timestamp,trace.steps);
    });
    messages+=result.messages;
    if(result.completed)completed++;
    state.put('enrollment',workspaceId,canvasId,[runId,trace.userId],result.completed?{completedAt:timestamp}:{},result.completed?'Completed':'Waiting');
   }catch(error){
    if(!options.onUserFailure)throw error;
    options.onUserFailure(trace.userId);
   }
  }
  const accepted=traces.filter(trace=>Boolean(state.get('enrollment',workspaceId,canvasId,[runId,trace.userId])));
  db().prepare('UPDATE canvas_runs SET entered_count=?,completed_count=?,message_count=?,traces_json=? WHERE id=?').run(accepted.length,completed,messages,JSON.stringify(accepted),runId);

  state.put('entry-request',workspaceId,canvasId,[sourceKey],{runId,entered:accepted.length},'Completed');
  audit('canvas',canvasId,options.activate?'launched':'entered',{runId,entered:accepted.length,completed,messages,sourceKey});
  return{id:runId,createdAt:timestamp,entered:accepted.length,completed,messages,traces:accepted};
 });
}
export function launchCanvasGraph(canvasId=localCanvasId,options:{at?:string}={}):CanvasRun{return enterCanvasUsers(canvasId,{at:options.at,activate:true});}
export function triggerCanvas(canvasId:string,userIds:string[],properties:Record<string,unknown>={},requestId=uid('trigger'),at?:string):CanvasRun{
 const canvas=canvasResource(canvasId);if(!canvas||canvas.status!=='Active'||normalizeCanvasWizard(canvas.data.wizard).entry.type!=='api')throw new Error('Choose an active API-triggered Canvas.');
 if(!Array.isArray(userIds)||!userIds.length||userIds.some(id=>typeof id!=='string'||!id))throw new Error('Provide at least one valid user ID.');
 if(!properties||typeof properties!=='object'||Array.isArray(properties))throw new Error('Entry properties must be a JSON object.');
 return enterCanvasUsers(canvasId,{userIds,properties,sourceKey:'api:'+requestId,at});
}
export type CanvasApiRecipient={userId:string;context?:Record<string,unknown>};
export function triggerCanvasRecipients(canvasId:string,recipients:CanvasApiRecipient[],properties:Record<string,unknown>={},requestId=uid('trigger'),at=now(),legacyResponse=false){
 return canvasRuntimeAtomic(()=>{
  const canvas=getCanvas(canvasId);
  if(!canvas||canvas.status!=='Active'||canvas.wizard.entry.type!=='api')throw new Error('Choose an active API-triggered Canvas.');
  const workspaceId=canvas.workspaceId??'local',state=new CanvasRuntimePersistence(db()),sourceKey='api:'+requestId;
  const duplicate=state.get('entry-request',workspaceId,canvasId,[sourceKey]);
  if(duplicate?.data.apiResult){
   const previous=objectValue(duplicate.data.apiResult);
   return legacyResponse?{...previous,entered:0,completed:0,messages:0,traces:[],duplicate:true}:previous;
  }
  const admitted=new Map<string,Record<string,unknown>>();
  const statuses=[...new Map(recipients.map(recipient=>[recipient.userId,recipient])).values()].map(recipient=>{
   const profile=getUser(recipient.userId),values={...properties,...recipient.context};
   if(canvasValueBytes(values)>canvasContextByteLimit)return {userId:recipient.userId,status:'rejected',reason:'entry_properties_exceed_50kb'};
   if(profile&&userProfileWorkspace(profile)!==workspaceId){
    if(recipients.length===1)throw new Error('Choose users from this Canvas workspace.');
    return {userId:recipient.userId,status:'rejected',reason:'user_not_found'};
   }
   if(!profile){
    if(recipients.length!==1)return {userId:recipient.userId,status:'rejected',reason:'user_not_found'};
    const dueAt=new Date(Date.parse(at)+90_000).toISOString();
    state.insertIfAbsent('api-user-retry',workspaceId,canvasId,[requestId,recipient.userId],{
     userId:recipient.userId,requestId,properties:values,dueAt,expiresAt:new Date(Date.parse(at)+3600000).toISOString(),attempts:0,
    },'Pending');
    return {userId:recipient.userId,status:'pending',reason:'user_not_found'};
   }
   admitted.set(recipient.userId,values);
   return {userId:recipient.userId,status:'ineligible'};
  });
  const failed=new Set<string>();
  const run=enterCanvasUsers(canvasId,{at,userIds:[...admitted.keys()],recipientContext:admitted,sourceKey,onUserFailure:userId=>failed.add(userId)});
  const entered=new Set(run.traces.map(trace=>trace.userId));
  const result={...run,recipients:statuses.map(item=>entered.has(item.userId)?{userId:item.userId,status:'entered'}:failed.has(item.userId)?{userId:item.userId,status:'rejected',reason:'entry_failed'}:item)};
  state.put('entry-request',workspaceId,canvasId,[sourceKey],{apiResult:result},'Completed');
  return result;
 });
}

function processCanvasApiUserRetries(timestamp:string,limit:number){
 const state=new CanvasRuntimePersistence(db());
 const rows=db().prepare(`SELECT data_json FROM resources WHERE type='canvas-runtime-state' AND status='Pending'
  AND json_extract(data_json,'$.kind')='api-user-retry' AND json_extract(data_json,'$.dueAt')<=? ORDER BY json_extract(data_json,'$.dueAt'),id LIMIT ?`).all(timestamp,limit) as {data_json:string}[];
 for(const row of rows)canvasRuntimeAtomic(()=>{
  const data=parseJson<Record<string,unknown>>(row.data_json,{});
  const {canvasId,userId,workspaceId,requestId}=data as Record<string,string>,keys=[requestId,userId];
  const current=state.get('api-user-retry',workspaceId,canvasId,keys);
  if(current?.status!=='Pending'||String(current.data.dueAt)>timestamp)return;
  const profile=getUser(userId),canvas=getCanvas(canvasId),attempts=Number(data.attempts??0)+1;
  if(timestamp<=String(data.expiresAt)&&canvas?.status==='Active'&&canvas.workspaceId===workspaceId&&profile&&userProfileWorkspace(profile)===workspaceId){
   const run=triggerCanvas(canvasId,[userId],objectValue(data.properties),'profile-retry:'+requestId,timestamp);
   state.put('api-user-retry',workspaceId,canvasId,keys,{runId:run.id,attempts},'Completed');
   const entry=state.get('entry-request',workspaceId,canvasId,['api:'+requestId]);
   state.put('entry-request',workspaceId,canvasId,['api:'+requestId],{apiResult:{
    ...objectValue(entry?.data.apiResult),...run,recipients:[{userId,status:run.entered?'entered':'ineligible'}],
   }},'Completed');
   return;
  }
  const expired=timestamp>=String(data.expiresAt)||attempts>=40||Boolean(profile)||canvas?.status!=='Active';
  state.put('api-user-retry',workspaceId,canvasId,keys,{attempts,dueAt:new Date(Date.parse(timestamp)+90_000).toISOString()},expired?'Expired':'Pending');
  if(expired){
   const entry=state.get('entry-request',workspaceId,canvasId,['api:'+requestId]);
   state.put('entry-request',workspaceId,canvasId,['api:'+requestId],{apiResult:{
    ...objectValue(entry?.data.apiResult),recipients:[{userId,status:'rejected',reason:'user_not_found'}],
   }},'Completed');
  }
 });
 return rows.length;
}

/** Only a claimed Pro decision can attach attribution to a native Canvas run. */
export function triggerDecisioningCanvas(canvasId:string,decision:BoundDecisioningCanvas,properties:Record<string,unknown>){
 return canvasRuntimeAtomic(()=>{
  const conn=db(),canvas=getCanvas(canvasId);
  if(canvas?.workspaceId!==decision.workspaceId||canvas.status!=='Active'||canvas.wizard.entry.type!=='api')
   throw new Error('Choose an active API-triggered Canvas in this workspace.');
  const prior=decisioningCanvasRun(decision.dispatchId,decision.workspaceId,decision.agentId,decision.decisionId,canvasId,decision.userId);
  if(prior)return prior;
  const row=conn.prepare(`SELECT d.action_json,v.config_json FROM decisioning_decisions d
   JOIN decisioning_versions v ON v.id=d.version_id AND v.workspace_id=d.workspace_id AND v.agent_id=d.agent_id
   JOIN resources a ON a.id=d.agent_id AND a.status='Active' AND json_extract(a.data_json,'$.versionId')=d.version_id
   WHERE d.state='sending' AND d.lease_until>? AND d.id=? AND d.workspace_id=? AND d.agent_id=? AND d.user_id=? AND d.dispatch_id=? AND d.expected_campaign_id=?`)
   .get(now(),decision.decisionId,decision.workspaceId,decision.agentId,decision.userId,decision.dispatchId,canvasId);
  const action=parseJson<{channel?:string;destination?:{kind?:string;id?:string}}>(row?String(row.action_json):null,{});
  const config=parseJson<{tier?:string;mode?:string}>(row?String(row.config_json):null,{});
  if(config.tier!=='pro'||config.mode!=='real'||action.channel!==decision.channel||action.destination?.kind!=='canvas'||action.destination.id!==canvasId)
   throw new Error('A claimed Pro decision is required to trigger this Canvas.');
  const run=enterCanvasUsers(canvasId,{userIds:[decision.userId],properties,sourceKey:'decisioning:'+decision.dispatchId,decisioning:decision});
  return {id:run.id,entered:run.entered,completed:run.completed};
 });
}
function processCanvasSchedules(timestamp:string,limit:number){
 const state=new CanvasRuntimePersistence(db());let processed=0,entered=0;
 for(const canvas of listResources('canvas').filter(row=>row.status==='Active')){
  if(processed>=limit)break;
  const wizard=normalizeCanvasWizard(canvas.data.wizard);if(wizard.entry.type!=='scheduled'||wizard.entry.timing!=='designated')continue;
  const workspaceId=String(canvas.data.workspaceId??'local'),activation=state.get('activation',workspaceId,canvas.id);if(!activation)continue;
  const generation=String(activation.data.generation),users=(db().prepare(`SELECT id FROM users u WHERE ${audienceProfileWorkspaceSQL('u')}=? ORDER BY id`).all(workspaceId) as {id:string}[]),groups=new Map<string,string[]>();
  for(const {id} of users){
   const previous=state.get('schedule',workspaceId,canvas.id,[generation,id]),user=getUser(id)!;
   const cursor=String(activation.data.lastSweepAt??new Date(Date.parse(String(activation.data.activatedAt))-1).toISOString());
   const next=previous&&Object.hasOwn(previous.data,'nextDueAt')?previous.data.nextDueAt as string|null:canvasNextEntryAt(wizard.entry,cursor,String(user.attributes.timezone??user.attributes.time_zone??'UTC'));
   if(!previous)state.put('schedule',workspaceId,canvas.id,[generation,id],{userId:id,nextDueAt:next},next?'Scheduled':'Completed');
   if(!next)continue;
   let qualified=previous?.data.qualificationOccurrence!==next||previous.data.qualifiedAtStart!==false;
   if(wizard.entry.localTimeZone&&previous?.data.qualificationOccurrence!==next){
    // A UTC+13 wall-clock check precedes the local dispatch by at most 25 hours.
    const zone=canvasUserTimeZone(user.attributes);
    const wall=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(next));
    const eligibilityAt=new Date(Date.parse(wall+'T'+wizard.entry.startTime+':00+13:00')).toISOString();
    if(timestamp<eligibilityAt&&timestamp<next)continue;
    qualified=canvasAudienceMatches(wizard.audience,user,workspaceId)&&user.reachable;
    state.put('schedule',workspaceId,canvas.id,[generation,id],{userId:id,nextDueAt:next,qualificationOccurrence:next,qualifiedAtStart:qualified},'Scheduled');
   }
   if(next<=timestamp){
    if(qualified)groups.set(next,[...(groups.get(next)??[]),id]);
    else{
     const nextDueAt=canvasNextEntryAt(wizard.entry,next,canvasUserTimeZone(user.attributes));
     state.put('schedule',workspaceId,canvas.id,[generation,id],{userId:id,lastOccurrenceAt:next,nextDueAt,qualifiedAtStart:true},nextDueAt?'Scheduled':'Completed');
    }
   }
  }
  for(const [dueAt,userIds] of [...groups].sort(([one],[two])=>one.localeCompare(two)).slice(0,Math.max(0,limit-processed))){
   canvasRuntimeAtomic(()=>{
    const result=enterCanvasUsers(canvas.id,{userIds,at:dueAt,sourceKey:'scheduled:'+generation+':'+dueAt});entered+=result.entered;
    for(const userId of userIds){const user=getUser(userId)!,next=canvasNextEntryAt(wizard.entry,dueAt,String(user.attributes.timezone??user.attributes.time_zone??'UTC'));state.put('schedule',workspaceId,canvas.id,[generation,userId],{userId,lastOccurrenceAt:dueAt,nextDueAt:next},next?'Scheduled':'Completed');}
   });processed++;
  }
  state.put('activation',workspaceId,canvas.id,[],{lastSweepAt:timestamp},'Active');
 }
 return{processed,entered};
}
function resumeCanvasRuntimeJob(data:Record<string,unknown>,timestamp:string,exit=false,completionReason?:string){
 return canvasRuntimeAtomic(()=>{
  const canvasId=String(data.canvasId),workspaceId=String(data.workspaceId),runId=String(data.runId),userId=String(data.userId),state=new CanvasRuntimePersistence(db()),enrollment=state.get('enrollment',workspaceId,canvasId,[runId,userId]);
  if(!enrollment||enrollment.status==='Completed')return;
  if(canvasRuntimeUserExited(canvasId,userId,runId,timestamp))return;
  const row=db().prepare('SELECT * FROM canvas_runs WHERE id=? AND canvas_id=?').get(runId,canvasId) as Record<string,unknown>|undefined;if(!row)return;
  const traces=parseJson(String(row.traces_json),[] as CanvasTrace[]),trace=traces.find(item=>item.userId===userId),graph=parseJson(String(row.snapshot_json),{nodes:[],edges:[]} as CanvasGraph),next=typeof data.resumeNodeId==='string'?data.resumeNodeId:null;
  const result=exit||!next?{completed:true,messages:0}:advanceCanvasUser(graph,canvasId,runId,userId,next,timestamp,trace?.steps??[]);
  const alreadyCompleted=state.get('enrollment',workspaceId,canvasId,[runId,userId])?.status==='Completed';
  if(!alreadyCompleted)state.put('enrollment',workspaceId,canvasId,[runId,userId],{...(result.completed?{completedAt:timestamp,...(completionReason?{completionReason}:{})}:{})},result.completed?'Completed':'Waiting');
  db().prepare('UPDATE canvas_runs SET completed_count=completed_count+?,message_count=message_count+?,traces_json=? WHERE id=?').run(result.completed&&!alreadyCompleted?1:0,result.messages,JSON.stringify(traces),runId);
 });
}
function canvasRuntimeRecipient(channel:string,user:UserRecord):string{
 if(channel==='email')return user.email;
 if(channel==='kakao')return kakaoRecipient(user.attributes);
 if(channel==='push'&&(pushTestGatewayEnabled()||nativePushConfigured(String(userProfileWorkspace(user)))))return user.id;
 const attrs=user.attributes;return String(channel==='push'?attrs.push_token??attrs.pushToken??attrs.device_token??'':channel==='line'?attrs.native_line_id??attrs.line_user_id??'':channel==='whatsapp'?attrs.whatsapp_id??attrs.phone??attrs.phone_number??'':attrs.phone??attrs.phone_number??user.id);
}
export function registerSdkPushTestDevice(app: ResourceRecord, userId: string, device: Record<string, unknown>) {
  const workspaceId=String(app.data.workspaceId??"local"), user=getUser(userId);
  if (!user || userProfileWorkspace(user)!==workspaceId) throw new Error("Choose a user in this app's workspace.");
  return workspaceTransaction(()=>savePushTestDevice(db(),workspaceId,app.id,userId,device));
}
export function pushTestGatewaySnapshot(workspaceId: string) {
  return { enabled: pushTestGatewayEnabled(), deliveries: listPushTestAttempts(db(),workspaceId) };
}
export function pushTestGatewayReceipt(workspaceId: string, attemptId: string, eventId: string, type: string) {
  return workspaceTransaction(()=>applyPushTestReceipt(db(),workspaceId,attemptId,eventId,type));
}
function dispatchForProfile(campaign: MessageDraft, recipient: string, userId: string, message: Record<string, unknown>, dispatchId: string, test = false) {
  const config = campaign.config ?? {}, workspaceId = String(config.workspaceId ?? "local");
  if (campaign.channel !== "push" || !pushTestGatewayEnabled() || !test && nativePushConfigured(workspaceId)) {
    return dispatchPreparedMessage(campaign,recipient,message,test,{
      database:db(),userId,dispatchId,
      writeFact:({ownerId,userId,event,attributes})=>{ recordExternalEvent(ownerId,{userId,event,attributes}); },
    });
  }
  const fields = objectValue(config.channelValues), selected = fields.appIds ?? config.appIds;
  const appIds = Array.isArray(selected) ? selected.filter((id): id is string => typeof id === "string") : [];
  return workspaceTransaction(() => acceptPushTestDispatch(db(),{
    workspaceId,ownerId:String(campaign.id??"push-test"),userId,dispatchId,message,appIds,
    context:{canvasRunId:config.canvasRunId,nodeId:config.canvasNodeId??config.nodeId,explicitTest:test},
  }));
}

async function canvasDeliveryEntryProperties(workspaceId: string, canvasId: string, userId: string, stored: unknown) {
  const properties = objectValue(stored);
  if (properties.warehouseEventRef === undefined) return properties;
  return resolveWarehouseCanvasEvent(db(),workspaceId,userId,properties.warehouseEventRef,canvasId);
}

function resumeCanvasMessageJob(data:Record<string,unknown>,timestamp:string,exit=false,reason?:string,attempted=false,terminal=true){
 if(data.parallelMessage!==true){if(terminal)resumeCanvasRuntimeJob(data,timestamp,exit,reason);return;}
 canvasRuntimeAtomic(()=>{
  const workspaceId=String(data.workspaceId),canvasId=String(data.canvasId),runId=String(data.runId),userId=String(data.userId),nodeId=String(data.nodeId),channel=String(data.channel);
  const state=new CanvasRuntimePersistence(db()),stepKey=[runId,userId,nodeId],channelKey=[...stepKey,channel];
  const ticket=state.get('message-channel',workspaceId,canvasId,channelKey);
  if(!ticket||ticket.status==='Cancelled')return;
  if(terminal)state.put('message-channel',workspaceId,canvasId,channelKey,{completedAt:timestamp},'Completed');
  if(exit){
   if(!state.get('message-advance',workspaceId,canvasId,stepKey))canvasExitRuntimeEnrollment(canvasId,workspaceId,runId,userId,timestamp,reason??'message_delivery_validation');
   return;
  }
  if(!attempted&&state.list('message-channel',{workspaceId,canvasId,runId,userId}).some(row=>row.data.nodeId===nodeId&&['Pending','Queued'].includes(row.status)))return;
  if(state.insertIfAbsent('message-advance',workspaceId,canvasId,stepKey,{runId,userId,nodeId,at:timestamp},'Completed'))resumeCanvasRuntimeJob(ticket.data,timestamp,false,reason);
 });
}

function processCanvasMessageChannels(timestamp:string,limit:number){
 const rows=db().prepare(`SELECT data_json FROM resources WHERE type='canvas-runtime-state'
  AND json_extract(data_json,'$.kind')='message-channel' AND status='Pending'
  AND json_extract(data_json,'$.dueAt')<=? ORDER BY json_extract(data_json,'$.dueAt'),id LIMIT ?`).all(timestamp,limit) as {data_json:string}[];
 let processed=0;
 for(const row of rows)canvasRuntimeAtomic(()=>{
  const data=parseJson(row.data_json,{} as Record<string,unknown>),workspaceId=String(data.workspaceId),canvasId=String(data.canvasId),runId=String(data.runId),userId=String(data.userId),nodeId=String(data.nodeId),channel=String(data.channel),keys=[runId,userId,nodeId,channel];
  const state=new CanvasRuntimePersistence(db()),ticket=state.get('message-channel',workspaceId,canvasId,keys);
  if(!ticket||ticket.status!=='Pending'||String(ticket.data.dueAt)>timestamp)return;
  processed++;
  if(canvasResource(canvasId)?.status!=='Active'||canvasRuntimeUserExited(canvasId,userId,runId,timestamp)){
   state.put('message-channel',workspaceId,canvasId,keys,{completedAt:timestamp},'Cancelled');
   return;
  }
  const node:CanvasNode={id:nodeId,kind:'message',label:String(data.label),x:0,y:0,config:objectValue(data.config)};
  const frequencyDueAt=String(ticket.data.frequencyDueAt??ticket.data.dueAt);
  const result=prepareCanvasMessageChannel(node,canvasId,runId,userId,timestamp,objectValue(data.context),objectValue(data.entryProperties),
   typeof data.resumeNodeId==='string'?data.resumeNodeId:null,true,false,(dueAt,reschedule)=>{state.put('message-channel',workspaceId,canvasId,keys,{dueAt,frequencyDueAt:reschedule?dueAt:frequencyDueAt},'Pending');},frequencyDueAt);
  if(result.messages)db().prepare('UPDATE canvas_runs SET message_count=message_count+? WHERE id=?').run(result.messages,runId);
  if(result.status==='queued')state.put('message-channel',workspaceId,canvasId,keys,{},'Queued');
  else if(result.status!=='deferred')resumeCanvasMessageJob(data,timestamp,result.status==='exit',undefined,result.status==='ready');
 });
 return{processed};
}

async function processCanvasDeliveryJobs(timestamp:string,limit:number){
 const state=new CanvasRuntimePersistence(db()),rows=db().prepare("SELECT id,data_json FROM resources WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='delivery' AND status IN ('Pending','Configuration required') AND json_extract(data_json,'$.dueAt')<=? ORDER BY json_extract(data_json,'$.dueAt'),id LIMIT ?").all(timestamp,limit) as {id:string;data_json:string}[],results:Array<{id:string;status:string;error?:string}>=[];
 for(const row of rows){
  const claimed=db().prepare("UPDATE resources SET status='Processing',updated_at=?,data_json=json_set(data_json,'$.startedAt',?) WHERE id=? AND status IN ('Pending','Configuration required') AND json_extract(data_json,'$.dueAt')<=? RETURNING data_json").get(timestamp,timestamp,row.id,timestamp) as {data_json:string}|undefined;
  if(!claimed)continue;
  const data=parseJson(claimed.data_json,{} as Record<string,unknown>),workspaceId=String(data.workspaceId),canvasId=String(data.canvasId),userId=String(data.userId),keys=[String(data.runId),userId,String(data.nodeId),...(data.parallelMessage?[String(data.channel)]:[])],frequency=data.frequencyContext as FrequencyDispatch;
  let reservedFrequency:FrequencyDispatch|undefined;
  let attempted=false;
  try{
   const canvas=canvasResource(canvasId),user=getUser(userId),channel=String(data.channel),draft=data.draft as MessageDraft,validation=canvasDeliverySettings(draft.config??{});
   if(!canvas||canvas.status!=='Active'||String(canvas.data.workspaceId??'local')!==workspaceId||!user||userProfileWorkspace(user)!==workspaceId){state.put('delivery',workspaceId,canvasId,keys,{error:'The Canvas or user is no longer active in this workspace.'},'Cancelled');if(frequency)finishFrequencyDispatch(frequency,false);resumeCanvasMessageJob(data,timestamp,true,'Message cancelled because its Canvas or user is no longer active in this workspace.');results.push({id:row.id,status:'Cancelled'});continue;}
   if(canvasRuntimeUserExited(canvasId,userId,String(data.runId),timestamp)){if(frequency)finishFrequencyDispatch(frequency,false);state.put('delivery',workspaceId,canvasId,keys,{exitedAt:timestamp,reason:'exit_criteria'},'Cancelled');results.push({id:row.id,status:'Cancelled'});continue;}
   const savedPolicy=canvasEnrollmentWizard(canvas,state.get('enrollment',workspaceId,canvasId,[String(data.runId),userId])??undefined);
   const send=savedPolicy.send,groupId=String(draft.config?.subscriptionGroupId??''),group=groupId?getSubscriptionGroup(groupId):null,expected:Record<string,string>={email:'Email',sms:'SMS',whatsapp:'WhatsApp',line:'LINE',kakao:'KakaoTalk'};
   const eligible=user.reachable&&(channel!=='kakao'||Boolean(kakaoRecipient(user.attributes)))&&!heldByGlobalControl(userId,globalControlSettings(workspaceId),canvas.data.tags,channel as Channel)&&!legacySuppressionEntries(workspaceId).some(entry=>user.email.toLowerCase()===entry||user.email.toLowerCase().endsWith('@'+entry))&&!audienceSuppressionMatches(userId,{workspaceId,channel,tags:canvas.data.tags}).length&&(channel!=='email'||Boolean(user.email)&& (send.subscriptionMode==='all'||(send.subscriptionMode==='opted_in_only'?user.emailSubscriptionStatus==='opted_in':user.emailSubscriptionStatus!=='unsubscribed')))&&(!['sms','whatsapp','line','kakao'].includes(channel)||Boolean(groupId))&&(!groupId||group?.status==='Active'&&group.channel===expected[channel]&&audienceSubscriptionGroupWorkspace(groupId)===workspaceId&&getAudienceUserSubscriptionState(groupId,userId)==='subscribed')&&(!draft.config?.deliveryValidation||canvasAudienceMatches(savedPolicy.audience,user,workspaceId))&&(!validation.deliveryValidationEnabled||canvasStepAudienceMatches({segmentIds:validation.deliverySegmentIds,filterGroups:validation.deliveryFilterGroups},user,workspaceId));
   if(!eligible){if(frequency)finishFrequencyDispatch(frequency,false);state.put('delivery',workspaceId,canvasId,keys,{completedAt:timestamp,reason:'delivery_validation'},'Suppressed');db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,'suppressed',timestamp,JSON.stringify({workspaceId,canvasRunId:data.runId,nodeId:data.nodeId,jobId:row.id,reason:'delivery_validation',simulated:false}));resumeCanvasMessageJob(data,timestamp,validation.deliveryValidationEnabled&&validation.deliveryFailure==='exit');results.push({id:row.id,status:'Suppressed'});continue;}
   const capability=messageDeliveryCapability(channel,workspaceId),webhook=channel==='webhook'&&webhookDeliveryCapability().enabled&&webhookDeliveryCapability().allowedHosts.length>0;
   if(!webhook&&!['iam','content','banner'].includes(channel)&&(!capability.enabled||!capability.configured)){if(frequency)finishFrequencyDispatch(frequency,false);const error=capability.configured?'Enable live message delivery before retrying this queued job.':`Configure a ${channel} message provider before retrying this queued job.`;state.put('delivery',workspaceId,canvasId,keys,{error},'Configuration required');results.push({id:row.id,status:'Configuration required',error});continue;}
   const zone=String(user.attributes.timezone??user.attributes.time_zone??'UTC'),workspaceQuiet=send.quietMode==='workspace'?canvasWorkspaceQuietHours(workspaceId):null,quiet={quietHours:send.quietEnabled&&draft.config?.messageQuietHours!==false,quietStart:workspaceQuiet?.start??send.quietStart,quietEnd:workspaceQuiet?.end??send.quietEnd};
   const processing=db().prepare("SELECT count(*) AS n FROM resources WHERE id!=? AND (type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='delivery' OR type='canvas-sms-deliveries') AND json_extract(data_json,'$.workspaceId')=? AND status='Processing' AND json_extract(data_json,'$.startedAt')>=?").get(row.id,workspaceId,new Date(Date.parse(timestamp)-60000).toISOString()) as {n:number};
   const quietNow=inQuietHours(new Date(timestamp),quiet,zone);
   if(workspaceRateLimited(timestamp,processing.n,workspaceId)||canvasMessageRateLimited(canvasId,channel,timestamp,row.id)||quietNow&&send.quietFallback==='next_available'){
    if(frequency)finishFrequencyDispatch(frequency,false);const minute=new Date(timestamp);minute.setUTCSeconds(0,0);const dueAt=quietNow?nextAllowedDeliveryTime(new Date(timestamp),quiet,zone).toISOString():new Date(minute.getTime()+60000).toISOString();state.put('delivery',workspaceId,canvasId,keys,{dueAt,...(data.parallelMessage&&quietNow?{frequencyDueAt:dueAt}:{}),error:quietNow?'Deferred for quiet hours.':'Deferred for a message rate limit.'},'Pending');results.push({id:row.id,status:'Deferred'});continue;
   }
   if(quietNow){if(frequency)finishFrequencyDispatch(frequency,false);state.put('delivery',workspaceId,canvasId,keys,{completedAt:timestamp,reason:'quiet_hours'},'Skipped');resumeCanvasMessageJob(data,timestamp);results.push({id:row.id,status:'Skipped'});continue;}
   if(frequency)finishFrequencyDispatch(frequency,false);
   const policy=frequencyPolicy(send),currentFrequency:FrequencyDispatch={...frequency,workspaceId,userId,entityType:'canvas',entityId:canvasId,channel,dispatchId:queuedCanvasFrequencyId(data,frequency?.dispatchId??row.id),timestamp,obey:policy.frequencyCapping,count:!policy.excludeFromFrequencyCount,...(data.prioritizationEligible===false?{}:{priorityJobId:row.id,priorityDueAt:String(data.dueAt)})};
   const admission=reserveFrequencyDispatch(currentFrequency);
   if(admission.priority){
    const originalDueAt=String(data.originalDueAt??data.dueAt),retryAt=nextPriorityRetry(originalDueAt,timestamp,Number(draft.config?.priorityRetryDays??0),zone);
    workspaceTransaction(()=>{
      recordPriorityDecision({...currentFrequency,at:timestamp,jobId:row.id,block:admission.priority!,retryAt,runId:String(data.runId),nodeId:String(data.nodeId)});
      state.put('delivery',workspaceId,canvasId,keys,{originalDueAt,...(retryAt?{dueAt:retryAt}:{completedAt:timestamp})},retryAt?'Pending':'Priority skipped');
      if(!retryAt)resumeCanvasMessageJob(data,timestamp);
    });
    results.push({id:row.id,status:retryAt?'Priority retry':'Priority skipped'});continue;
   }
   if(!admission.allowed){
    state.put('delivery',workspaceId,canvasId,keys,{completedAt:timestamp,cappedRuleIds:admission.cappedRuleIds},'Frequency capped');
    db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,'frequency_capped',timestamp,JSON.stringify({workspaceId,canvasRunId:data.runId,nodeId:data.nodeId,jobId:row.id,frequencyDispatchId:currentFrequency.dispatchId,cappedRuleIds:admission.cappedRuleIds}));
    resumeCanvasMessageJob(data,timestamp);results.push({id:row.id,status:'Frequency capped'});continue;
   }
   reservedFrequency=currentFrequency;
   const deliveryDispatchId=data.parallelMessage?`${data.runId}:${data.nodeId}:${userId}:${channel}`:currentFrequency.dispatchId;
   const decisioningFact=canvasDecisioningFact(workspaceId,canvasId,String(data.runId),userId,channel);
   const trackedDraft={...draft,config:{...draft.config,canvasRunId:String(data.runId),canvasNodeId:String(data.nodeId),runtimeDispatchId:decisioningFact.runtimeDispatchId,decisioning:decisioningFact.decisioning}};
   if(channel==='whatsapp'){
    const conversation=whatsappConversation(normalizeWhatsAppVariants(trackedDraft)[0],groupId,user,timestamp);
    if(!conversation.eligible)throw new Error(conversation.reason);
   }
   const entryProperties=await canvasDeliveryEntryProperties(workspaceId,canvasId,userId,data.entryProperties);
   const profile={...user.attributes,first_name:user.firstName,email:user.email,user_id:user.id,country:user.country,dispatch_id:deliveryDispatchId,canvas_context:objectValue(data.context),canvas_entry_properties:entryProperties,event_properties:objectValue(data.eventProperties),__resolveConnectedContent:canvasConnectedContentResolver(state,{workspaceId,canvasId,runId:String(data.runId),userId,nodeId:String(data.nodeId),at:timestamp},()=>{})};
   // Email creates delivery-specific tracking tokens from the pinned draft.
   const usePreparedMessage=Number(data.runtimeVersion)>=3&&data.message&&channel!=='webhook'&&channel!=='email';
   const message=usePreparedMessage?objectValue(data.message):compileCanvasRuntimeMessage(trackedDraft,user,profile),recipient=canvasRuntimeRecipient(channel,user);
   if(channel!=='webhook'&&!recipient)throw new Error(`The user has no ${channel} delivery address or device token.`);
   let webhookResult: ReturnType<typeof recordWebhookResult> | undefined;
   if(channel==='webhook'){
    const variant=normalizeWebhookVariants(draft)[0], attemptOffset=Number(data.webhookAttempts??0);
    const firstAttemptAt=String(data.webhookFirstAttemptAt??timestamp);
    const expiresAt=new Date(Date.parse(firstAttemptAt)+86_400_000).toISOString();
    if(attemptOffset&&timestamp>=expiresAt)throw new Error('The webhook retry window expired.');
    const result=await deliverManagedWebhook(variant,webhookContext(user,profile),webhookRenderLocale(profile),1,{attemptOffset,at:timestamp,workspaceId});
    webhookResult=recordWebhookResult(canvasId,userId,variant,result,false,true);
    if(!result.delivered){
     const last=result.attempts.at(-1),attempts=attemptOffset+result.attempts.length;
     const retryAt=result.retryAt&&attempts<webhookDeliveryCapability().maxAttempts&&result.retryAt<expiresAt
       ?new Date(Math.max(Date.parse(timestamp)+1000,Date.parse(result.retryAt))).toISOString():null;
     const error=last?.statusCode?`Webhook returned HTTP ${last.statusCode}.`:last?.error||'The configured webhook did not accept this request.';
     workspaceTransaction(()=>{
      finishFrequencyDispatch(currentFrequency,false);
      state.put('delivery',workspaceId,canvasId,keys,{webhookAttempts:attempts,webhookFirstAttemptAt:firstAttemptAt,
        error,...(retryAt?{dueAt:retryAt}:{failedAt:timestamp})},retryAt?'Pending':'Failed');
      db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),canvasId,channel,userId,retryAt?'webhook_retry_scheduled':'failed',timestamp,JSON.stringify({
       workspaceId,canvasRunId:data.runId,nodeId:data.nodeId,jobId:row.id,error,webhook:webhookResult,retryAt,delivered:false,frequencyCounted:false,
      }));
      resumeCanvasMessageJob(data,timestamp,false,'Continued after the message failed.',true,!retryAt);
     });
     results.push({id:row.id,status:retryAt?'Webhook retry':'Failed',error});continue;
    }
   }
   attempted=true;
   const delivery=webhookResult?{mode:'provider' as const,status:'delivered' as const,delivered:true}:await dispatchForProfile({...trackedDraft,config:{...trackedDraft.config,runtimeDispatchId:row.id}},recipient,userId,decisioningFact.decisioning?{...objectValue(message),decisioning:decisioningFact.decisioning}:message,deliveryDispatchId);
   const sdk=delivery.status==='available'?materializeSdkMessage({...trackedDraft,config:{...trackedDraft.config,runtimeDispatchId:row.id}},userId,message,canvasId,String(data.variantId??''),true,timestamp):null;
   if(sdk)updateResource(sdk.id,{data:{...sdk.data,frequencyContext:currentFrequency}});
   finishFrequencyDispatch(currentFrequency,['accepted','delivered'].includes(delivery.status));
   canvasRuntimeUserExited(canvasId,userId,String(data.runId),timestamp);
   state.put('delivery',workspaceId,canvasId,keys,{delivery,message,completedAt:timestamp,error:null,
    ...(webhookResult?{webhookAttempts:webhookResult.attempts.at(-1)?.attempt}:{}),
   },delivery.status==='accepted'?'Accepted':['delivered','available'].includes(delivery.status)?'Completed':'Prepared');
   const eventId=uid('evt'),eventData={...decisioningFact,workspaceId,canvasRunId:data.runId,nodeId:data.nodeId,jobId:row.id,frequencyDispatchId:currentFrequency.dispatchId,frequencyCounted:currentFrequency.count,variantId:data.variantId,message,delivery,...(sdk?{sdkMessageId:sdk.id}:{}),...(webhookResult?{webhook:webhookResult}:{}),simulated:delivery.mode==='preview'||delivery.mode==='test_gateway',...(delivery.mode==='test_gateway'?{test:true}:{})};
   db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(eventId,canvasId,channel,userId,delivery.mode==='test_gateway'?'test_'+delivery.status:delivery.status,timestamp,JSON.stringify(eventData));
   resumeCanvasMessageJob(data,timestamp,false,undefined,true);if(delivery.mode!=='test_gateway')ingestCanvasMessageFact({id:eventId,ownerId:canvasId,userId,channel,event:delivery.status,at:timestamp,data:eventData});results.push({id:row.id,status:delivery.status});
  }catch(error){const reservation=reservedFrequency??frequency;if(reservation)finishFrequencyDispatch(reservation,false);const detail=error instanceof Error?error.message:'Canvas delivery failed.';state.put('delivery',workspaceId,canvasId,keys,{error:detail,failedAt:timestamp},'Failed');db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),canvasId,String(data.channel),userId,'failed',timestamp,JSON.stringify({workspaceId,canvasRunId:data.runId,nodeId:data.nodeId,jobId:row.id,error:detail,delivered:false,simulated:false}));resumeCanvasMessageJob(data,timestamp,false,'Continued after the message failed.',attempted);results.push({id:row.id,status:'Failed',error:detail});}
 }
 return{processed:results.length,results};
}
function writeCanvasAgentOutput(data:Record<string,unknown>,value:unknown,timestamp:string){
 const {workspaceId,canvasId,runId,userId}=data,id=`canvas-context:${runId}:${userId}`,existing=getResource(id),config=objectValue(data.config);
 const values={...objectValue(existing?.data.values),[String(config.outputVariable)]:value};
 db().prepare("INSERT INTO resources(id,type,name,status,description,updated_at,data_json) VALUES(?,'canvas-context',?,'Active','',?,?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at,data_json=excluded.data_json").run(id,'Canvas context',timestamp,JSON.stringify({workspaceId,canvasId,runId,userId,values}));
}
function recordCanvasAgentRun(data: Record<string, unknown>, status: string, elapsed: number, output: unknown, error?: string) {
 const config=objectValue(data.config), agent=getResource(String(config.agentId??""));
 if(!agent||!consoleAgentTypes.includes(agent.type)||String(agent.data.workspaceId??"local")!==data.workspaceId)return;
 createResource({type:"agent-runs",name:agent.name,status,data:{
  workspaceId:data.workspaceId,agentId:agent.id,versionId:config.agentVersionId??null,teamIds:agentTeamIds(agent.data),
  source:"Canvas step",durationMs:elapsed,
  input:{canvasId:data.canvasId,nodeId:data.nodeId,outputType:config.outputType},
  output:output===undefined?null:{type:Array.isArray(output)?"array":typeof output},
  error:error?redactAgentSample(error):null,
 }});
}

async function processCanvasConnectorJobs(timestamp:string,limit:number){
 const state=new CanvasRuntimePersistence(db()),rows=db().prepare("SELECT id,data_json FROM resources WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='connector' AND status IN ('Pending','Configuration required','Accepted') AND json_extract(data_json,'$.dueAt')<=? ORDER BY json_extract(data_json,'$.dueAt'),id LIMIT ?").all(timestamp,limit) as {id:string;data_json:string}[],results:Array<{id:string;status:string;error?:string}>=[];
 for(const row of rows){
  if(!db().prepare("UPDATE resources SET status='Processing',updated_at=? WHERE id=? AND status IN ('Pending','Configuration required','Accepted')").run(timestamp,row.id).changes)continue;
  const data=parseJson(row.data_json,{} as Record<string,unknown>),workspaceId=String(data.workspaceId),canvasId=String(data.canvasId),userId=String(data.userId),nodeId=String(data.nodeId),keys=[String(data.runId),userId,nodeId],kind=data.connectorKind as 'agent'|'audience_sync'|'destination';
  const started=Date.now();
  try{
   const canvas=canvasResource(canvasId),user=getUser(userId);if(!canvas||canvas.status!=='Active'||String(canvas.data.workspaceId??'local')!==workspaceId||!user||userProfileWorkspace(user)!==workspaceId){state.put('connector',workspaceId,canvasId,keys,{error:'The Canvas or user is no longer active in this workspace.'},'Cancelled');resumeCanvasRuntimeJob(data,timestamp,true,'Connector cancelled because its Canvas or user is no longer active in this workspace.');results.push({id:row.id,status:'Cancelled'});continue;}
   if(canvasRuntimeUserExited(canvasId,userId,String(data.runId),timestamp)){state.put('connector',workspaceId,canvasId,keys,{exitedAt:timestamp,reason:'exit_criteria'},'Cancelled');results.push({id:row.id,status:'Cancelled'});continue;}
   const config=objectValue(data.config),reference=kind==='agent'?config.agentId:kind==='destination'?config.destinationId:undefined;
   if(reference){const resource=getResource(String(reference));if(!resource||resource.status==='Archived'||String(resource.data.workspaceId??'local')!==workspaceId)throw new Error('The connector resource no longer belongs to this workspace.');}
   const capability=canvasConnectorCapability(kind);if(!capability.configured){const error=capability.reason??'Configure the Canvas connector before retrying this step.';state.put('connector',workspaceId,canvasId,keys,{error},'Configuration required');results.push({id:row.id,status:'Configuration required',error});continue;}
   if(kind==="agent"&&data.acceptedAt&&Date.parse(timestamp)-Date.parse(String(data.acceptedAt))>=120_000)throw new CanvasConnectorError(kind,"timeout","The agent did not complete its accepted job in time.");
   const result=await executeCanvasConnector({kind,jobId:row.id,workspaceId,canvasId,nodeId,userId,config,profile:{...user.attributes,id:user.id,user_id:user.id,first_name:user.firstName,email:user.email,country:user.country,lifecycle:user.lifecycle},context:objectValue(data.context),entryProperties:objectValue(data.entryProperties)});
   const waiting=result.status==='accepted'&&kind==='agent';
   const exited=canvasRuntimeUserExited(canvasId,userId,String(data.runId),timestamp);
   workspaceTransaction(()=>{
    state.put('connector',workspaceId,canvasId,keys,{providerId:result.providerId,output:result.output,details:result.details,error:null,
      ...(waiting?{acceptedAt:data.acceptedAt??timestamp,dueAt:new Date(Date.parse(timestamp)+10000).toISOString()}:{dueAt:null,completedAt:timestamp,...(kind==="agent"?{outputSource:"provider"}:{})})},result.status==='accepted'?'Accepted':'Completed');
    if(!waiting&&kind==='agent')recordCanvasAgentRun(data,"Completed",Date.now()-started,result.output);
    if(!waiting&&!exited){
      if(kind==='agent')writeCanvasAgentOutput(data,result.output,timestamp);
      resumeCanvasRuntimeJob(data,timestamp);
    }
   });
   results.push({id:row.id,status:result.status});
  }catch(error){
   const detail=error instanceof Error?error.message:'The Canvas connector failed.',retryable=Boolean(error&&typeof error==='object'&&(error as {retryable?:boolean}).retryable),attempts=Number(data.attempts??0)+1,retry=retryable&&attempts<3;
   const config=objectValue(data.config);
   let fallback:unknown,fallbackError="";
   if(kind==="agent"&&!retry&&error instanceof CanvasConnectorError
     && ["timeout","provider_rejected","provider_unavailable","invalid_response"].includes(error.code)&&config.fallbackOutput!=null
     && !canvasRuntimeUserExited(canvasId,userId,String(data.runId),timestamp)){
    const user=getUser(userId);
    if(user)try{fallback=renderCanvasAgentFallback(config.fallbackOutput,String(config.outputType),webhookContext(user),objectValue(data.context),objectValue(data.entryProperties));}
    catch{fallbackError=" The configured Agent fallback could not render a value of the step's output type.";}
   }
   if(fallback!==undefined){
    workspaceTransaction(()=>{
      writeCanvasAgentOutput(data,fallback,timestamp);
      recordCanvasAgentRun(data,"Fallback applied",Date.now()-started,fallback,error instanceof CanvasConnectorError?error.code:"agent_failure");
      state.put('connector',workspaceId,canvasId,keys,{output:fallback,outputSource:"fallback",error:detail,attempts,completedAt:timestamp,dueAt:null},'Completed');
      db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),canvasId,kind,userId,'agent_fallback',timestamp,JSON.stringify({
        workspaceId,canvasRunId:data.runId,nodeId,jobId:row.id,reason:error instanceof CanvasConnectorError?error.code:"agent_failure",outputSource:"fallback",frequencyCounted:false,
      }));
      resumeCanvasRuntimeJob(data,timestamp);
    });
    results.push({id:row.id,status:'Fallback applied'});continue;
   }
   state.put('connector',workspaceId,canvasId,keys,{error:detail+fallbackError,attempts,retryable,...(retry?{dueAt:new Date(Date.parse(timestamp)+1000*2**attempts).toISOString()}:{failedAt:timestamp})},retry?'Pending':'Failed');results.push({id:row.id,status:retry?'Retry scheduled':'Failed',error:detail+fallbackError});
   if(!retry&&kind==="agent")recordCanvasAgentRun(data,"Failed",Date.now()-started,undefined,error instanceof CanvasConnectorError?error.code:"agent_failure");
   if(!retry){db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(uid('evt'),canvasId,kind,userId,'failed',timestamp,JSON.stringify({workspaceId,canvasRunId:data.runId,nodeId,jobId:row.id,error:detail,delivered:false,simulated:false}));resumeCanvasRuntimeJob(data,timestamp,true,'The connector failed without a valid output.');}
  }
 }
 return{processed:results.length,results};
}
async function processCanvasConnectedContent(timestamp:string,limit:number){
 const liveClock=Math.abs(Date.parse(timestamp)-Date.now())<60000;
 const state=new CanvasRuntimePersistence(db());
 const jobs=db().prepare(`SELECT j.id,j.data_json FROM resources j JOIN resources c ON c.id=json_extract(j.data_json,'$.canvasId')
  WHERE j.type='canvas-runtime-state' AND json_extract(j.data_json,'$.kind')='connected-content' AND c.status='Active'
   AND ((j.status='Pending' AND json_extract(j.data_json,'$.dueAt')<=?) OR (j.status='Processing' AND json_extract(j.data_json,'$.leaseUntil')<=?))
  ORDER BY json_extract(j.data_json,'$.dueAt'),j.id LIMIT ?`).all(timestamp,timestamp,limit) as {id:string;data_json:string}[];
 let processed=0;
 for(const job of jobs){
  const data=parseJson<Record<string,unknown>>(job.data_json,{});
  const {workspaceId,canvasId,runId,userId,nodeId,key} = data as Record<string,string>;
  const keys=[runId,userId,nodeId,key];
  const attempt=Number(data.attempts??0)+1;
  const leaseUntil=new Date(Date.parse(timestamp)+30_000).toISOString();
  const lease=uid('content');
  const claimed=db().prepare(`UPDATE resources SET status='Processing',data_json=json_set(data_json,'$.leaseUntil',?,'$.lease',?) WHERE id=?
   AND (status='Pending' AND json_extract(data_json,'$.dueAt')<=? OR status='Processing' AND json_extract(data_json,'$.leaseUntil')<=?)`).run(leaseUntil,lease,job.id,timestamp,timestamp);
  if(!claimed.changes)continue;
  const request=data.request as ConnectedContentRequest;
  const started=Date.now();
  const result=Number(data.runtimeVersion)>=3?await readConnectedContent(db(),workspaceId,request,liveClock?now():timestamp,job.id):await fetchCanvasConnectedContent(request,job.id);
  canvasRuntimeAtomic(()=>{
   const claimedJob=state.get('connected-content',workspaceId,canvasId,keys);
   if(claimedJob?.data.lease!==lease||claimedJob.status!=='Processing')return;
   if(canvasRuntimeUserExited(canvasId,userId,runId,timestamp)){state.put('connected-content',workspaceId,canvasId,keys,{lease:null},'Cancelled');return;}
   const retry=request.retry&&result.status==='Retryable'&&attempt<=5;
   const status=result.status==='Completed'?'Completed':retry?'Pending':request.retry&&result.status==='Retryable'?'Failed':'Unavailable';
   state.put('connected-content',workspaceId,canvasId,keys,{
    attempts:attempt,lease:null,leaseUntil:null,value:result.status==='Completed'?result.value:null,
    ...('cache' in result?{cache:result.cache,layer:objectValue(result).layer,reason:objectValue(result).reason,waitMs:objectValue(result).waitMs,method:request.method??'GET',httpStatus:result.httpStatus??null,finishedAt:timestamp,durationMs:result.cache==='hit'?null:Date.now()-started}:{}),
    dueAt:retry?new Date(Date.parse(timestamp)+1000*2**attempt).toISOString():null,
   },status);
   if(!retry&&state.list('message-channel',{workspaceId,canvasId,runId,userId}).every(row=>row.data.nodeId!==nodeId))
    resumeCanvasRuntimeJob(data,timestamp);
  });
  processed++;
 }
 return processed;
}
function processCanvasStepRetries(timestamp:string,limit:number){
 const rows=db().prepare(`SELECT j.data_json FROM resources j JOIN resources c ON c.id=json_extract(j.data_json,'$.canvasId')
  WHERE j.type='canvas-runtime-state' AND json_extract(j.data_json,'$.kind')='step-retry' AND j.status='Pending'
    AND c.status='Active' AND json_extract(j.data_json,'$.dueAt')<=?
  ORDER BY json_extract(j.data_json,'$.dueAt'),j.id LIMIT ?`).all(timestamp,limit) as {data_json:string}[];
 const state=new CanvasRuntimePersistence(db());
 let processed=0;
 for(const row of rows)canvasRuntimeAtomic(()=>{
  const data=parseJson<Record<string,unknown>>(row.data_json,{});
  const {workspaceId,canvasId,runId,userId,nodeId}=data as Record<string,string>;
  const keys=[runId,userId,nodeId];
  const job=state.get('step-retry',workspaceId,canvasId,keys);
  if(job?.status!=='Pending'||String(job.data.dueAt)>timestamp)return;
  if(canvasRuntimeUserExited(canvasId,userId,runId,timestamp)){
   state.put('step-retry',workspaceId,canvasId,keys,{dueAt:null,finishedAt:timestamp},'Cancelled');
   return;
  }
  state.put('step-retry',workspaceId,canvasId,keys,{claimedAt:timestamp,dueAt:null},'Processing');
  resumeCanvasRuntimeJob(job.data,timestamp);
  processed++;
 });
 return processed;
}

export function canvasConnectedContentDiagnostics(canvasId:string,workspaceId:string,nodeId?:string){
 const canvas=canvasResource(canvasId);
 if(!canvas||String(canvas.data.workspaceId??'local')!==workspaceId)return null;
 const state=new CanvasRuntimePersistence(db());
 return state.list('connected-content',{workspaceId,canvasId}).filter(row=>!nodeId||row.data.nodeId===nodeId).slice(0,100).map(({id,status,data})=>({
  id,status,nodeId:String(data.nodeId??''),method:String(data.method??objectValue(data.request).method??'GET'),
  layer:data.layer,reason:data.reason,waitMs:data.waitMs,cache:typeof data.cache==='string'?data.cache:null,httpStatus:typeof data.httpStatus==='number'?data.httpStatus:null,
  durationMs:typeof data.durationMs==='number'?data.durationMs:null,attempts:Number(data.attempts??0),
  at:typeof data.finishedAt==='string'?data.finishedAt:null,
 }));
}

export async function processCanvasRuntime(at=now(),limit=100){
 db();if(!Number.isFinite(limit)||limit<1)throw new Error('Choose a positive Canvas processing limit.');const timestamp=new Date(at).toISOString(),maximum=Math.max(1,Math.min(10000,Math.floor(limit)));

 pruneConnectedContentCache(db(),timestamp);
 // Keep request metadata for diagnostics and release rendered inputs after the enrollment settles.
 db().prepare(`UPDATE resources AS job SET data_json=json_remove(data_json,'$.request','$.value')
  WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='connected-content'
    AND status IN ('Completed','Failed','Unavailable','Cancelled') AND json_type(data_json,'$.request') IS NOT NULL
    AND EXISTS(SELECT 1 FROM resources e WHERE e.type='canvas-runtime-state'
     AND json_valid(e.data_json) AND json_extract(e.data_json,'$.kind')='enrollment' AND e.status='Completed'
     AND json_extract(e.data_json,'$.canvasId')=json_extract(job.data_json,'$.canvasId')
     AND json_extract(e.data_json,'$.runId')=json_extract(job.data_json,'$.runId')
     AND json_extract(e.data_json,'$.userId')=json_extract(job.data_json,'$.userId')
     AND json_extract(e.data_json,'$.workspaceId')=json_extract(job.data_json,'$.workspaceId'))`).run();
 db().prepare(`DELETE FROM resources WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='connected-content'
   AND json_extract(data_json,'$.finishedAt')<? AND json_type(data_json,'$.request') IS NULL`)
  .run(new Date(Date.parse(timestamp)-30*86400000).toISOString());
 const stepRetries=processCanvasStepRetries(timestamp,maximum),apiUserRetries=processCanvasApiUserRetries(timestamp,maximum),exited=processCanvasRuntimeExits(timestamp,maximum),extensionsRefreshed=processScheduledSegmentExtensions(timestamp,maximum);
 const scheduled=processCanvasSchedules(timestamp,maximum),workspaces=db().prepare("SELECT DISTINCT json_extract(data_json,'$.workspaceId') AS workspaceId FROM resources WHERE type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='event' AND status='Recorded'").all() as {workspaceId:string}[];
 let eventEntered=0,eventResumed=0;for(const workspace of workspaces){const result=drainCanvasRuntimeEvents(workspace.workspaceId,maximum);eventEntered+=result.entered;eventResumed+=result.resumed;}
 const experiments=processCanvasWinningPaths(timestamp,maximum),resumed=processDueCanvasSteps(timestamp,maximum),connectors=await processCanvasConnectorJobs(timestamp,maximum),connectedContent=await processCanvasConnectedContent(timestamp,maximum),messageChannels=processCanvasMessageChannels(timestamp,maximum),campaigns=await processPendingCampaignJobs(maximum,timestamp,true),delivery=await processCanvasDeliveryJobs(timestamp,maximum),sms=await processCanvasSmsDeliveries(maximum,timestamp);
 return{at:timestamp,extensionsRefreshed,processed:stepRetries+apiUserRetries+extensionsRefreshed+exited+scheduled.processed+experiments+resumed+eventResumed+connectors.processed+connectedContent+messageChannels.processed+campaigns.processed+delivery.processed+sms.processed,entered:scheduled.entered+eventEntered,resumed:resumed+eventResumed,exited,experiments,connectors,connectedContent,stepRetries,messageChannels,campaigns,delivery,sms};
}

function resumeCanvasSmsDelivery(job:ResourceRecord,exit=false,timestamp=now(),attempted=false){
 resumeCanvasMessageJob(job.data,timestamp,exit,undefined,attempted);
}
export async function processCanvasSmsDeliveries(limit=100,at=now()){
 const timestamp=new Date(at).toISOString(),capability=messageDeliveryCapability('sms');
 const results:Array<{id:string;status:string}>=[];
 for(const job of listResources('canvas-sms-deliveries').filter(row=>['Pending','Configuration required'].includes(row.status)&&String(row.data.dueAt??'')<=timestamp).slice(0,Math.max(1,Math.min(limit,10000)))){
  // Claim synchronously before the first network await. Failed/processing jobs are never retried implicitly.
  if(!db().prepare("UPDATE resources SET status='Processing',updated_at=?,data_json=json_set(data_json,'$.startedAt',?) WHERE id=? AND status IN ('Pending','Configuration required')").run(timestamp,timestamp,job.id).changes)continue;
  const canvasId=String(job.data.canvasId),workspaceId=String(job.data.workspaceId??'local'),userId=String(job.data.userId),user=getUser(userId),canvas=canvasResource(canvasId);
  if(job.data.frequencyContext)finishFrequencyDispatch(job.data.frequencyContext as FrequencyDispatch,false);
  const storedWizard=canvasEnrollmentWizard(canvas??undefined,new CanvasRuntimePersistence(db()).get('enrollment',workspaceId,canvasId,[String(job.data.runId),userId])??undefined);
  const policy=frequencyPolicy(storedWizard.send);
  const deliveryDispatchId=`${job.data.runId}:${job.data.nodeId}:${userId}`+(job.data.parallelMessage?':sms':'');
  const frequencyContext:FrequencyDispatch={workspaceId,userId,entityType:'canvas',entityId:canvasId,channel:'sms',dispatchId:queuedCanvasFrequencyId(job.data,deliveryDispatchId),timestamp,obey:policy.frequencyCapping,count:!policy.excludeFromFrequencyCount,...(job.data.parallelMessage?{}:{priorityJobId:job.id,priorityDueAt:String(job.data.dueAt)})};
  try{
   if(canvasRuntimeUserExited(canvasId,userId,String(job.data.runId),timestamp)){updateResource(job.id,{status:'Cancelled',data:{...job.data,exitedAt:timestamp,reason:'exit_criteria'}});results.push({id:job.id,status:'Cancelled'});continue;}
   if(!capability.enabled||!capability.configured){updateResource(job.id,{status:'Configuration required',data:{...job.data,error:'Configure and enable an SMS provider before retrying this queued message.'}});results.push({id:job.id,status:'Configuration required'});continue;}
   const groupId=String(objectValue(job.data.snapshot).subscriptionGroupId??''),group=getSubscriptionGroup(groupId),member=db().prepare('SELECT state FROM subscription_group_memberships WHERE group_id=? AND user_id=?').get(groupId,userId) as {state:string}|undefined;
   const validation=canvasDeliverySettings(objectValue(job.data.deliverySettings)),audienceOk=(!job.data.validateEntryAudience||Boolean(user&&canvasAudienceMatches(storedWizard.audience,user,workspaceId)))&&(!job.data.validateAudience||Boolean(user&&canvasStepAudienceMatches({segmentIds:validation.deliverySegmentIds,filterGroups:validation.deliveryFilterGroups},user,workspaceId)));
   if(!canvas||canvas.status!=='Active'||String(canvas.data.workspaceId??'local')!==workspaceId||!user||String(user.attributes.workspaceId??user.attributes.workspace_id??'local')!==workspaceId||!user.reachable||!audienceOk||legacySuppressionEntries(workspaceId).some(entry=>user.email.toLowerCase()===entry||user.email.toLowerCase().endsWith('@'+entry))||group?.status!=='Active'||group.channel!=='SMS'||audienceSubscriptionGroupWorkspace(groupId)!==workspaceId||member?.state!=='subscribed'||heldByGlobalControl(userId,globalControlSettings(workspaceId),canvas.data.tags)||audienceSuppressionMatches(userId,{workspaceId,channel:'sms',tags:canvas.data.tags}).length){updateResource(job.id,{status:'Suppressed',data:{...job.data,completedAt:timestamp}});db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,'sms',userId,'suppressed',timestamp,JSON.stringify({jobId:job.id,nodeId:job.data.nodeId,reason:'delivery_validation',simulated:false}));resumeCanvasSmsDelivery(job,validation.deliveryFailure==='exit',timestamp);results.push({id:job.id,status:'Suppressed'});continue;}
   const send=canvasEnrollmentWizard(canvas,new CanvasRuntimePersistence(db()).get('enrollment',workspaceId,canvasId,[String(job.data.runId),userId])??undefined).send,workspaceQuiet=send.quietMode==='workspace'?canvasWorkspaceQuietHours(workspaceId):null,quiet={quietHours:send.quietEnabled,quietStart:workspaceQuiet?.start??send.quietStart,quietEnd:workspaceQuiet?.end??send.quietEnd},zone=String(user.attributes.timezone??user.attributes.time_zone??'UTC'),quietNow=inQuietHours(new Date(timestamp),quiet,zone),otherProcessing=db().prepare("SELECT count(*) AS n FROM resources WHERE id!=? AND status='Processing' AND json_extract(data_json,'$.workspaceId')=? AND (type='canvas-sms-deliveries' OR type='canvas-runtime-state' AND json_extract(data_json,'$.kind')='delivery') AND json_extract(data_json,'$.startedAt')>=?").get(job.id,workspaceId,new Date(Date.parse(timestamp)-60000).toISOString()) as {n:number};
   if(workspaceRateLimited(timestamp,otherProcessing.n,workspaceId)||canvasMessageRateLimited(canvasId,'sms',timestamp,job.id)||quietNow&&send.quietFallback==='next_available'){const minute=new Date(timestamp);minute.setUTCSeconds(0,0);const dueAt=quietNow?nextAllowedDeliveryTime(new Date(timestamp),quiet,zone).toISOString():new Date(minute.getTime()+60000).toISOString();updateResource(job.id,{status:'Pending',data:{...job.data,dueAt,...(job.data.parallelMessage&&quietNow?{frequencyDueAt:dueAt}:{})}});results.push({id:job.id,status:'Deferred'});continue;}
   if(quietNow){updateResource(job.id,{status:'Skipped',data:{...job.data,completedAt:timestamp,reason:'quiet_hours'}});resumeCanvasSmsDelivery(job,false,timestamp);results.push({id:job.id,status:'Skipped'});continue;}
   const entryProperties=await canvasDeliveryEntryProperties(workspaceId,canvasId,userId,job.data.entryProperties);
   const snapshot=normalizeSmsSnapshot(job.data.snapshot),profile:Record<string,unknown>={...smsProfile(user),dispatch_id:deliveryDispatchId,canvas_context:objectValue(job.data.context),canvas_entry_properties:entryProperties,event_properties:objectValue(job.data.eventProperties),__resolveConnectedContent:canvasConnectedContentResolver(new CanvasRuntimePersistence(db()),{workspaceId,canvasId,runId:String(job.data.runId),userId,nodeId:String(job.data.nodeId),at:timestamp},()=>{})},issues=smsCapabilityIssues(snapshot,group);if(issues.length)throw new Error(issues.join(' '));
   const runId=String(job.data.runId),decisioningFact=canvasDecisioningFact(workspaceId,canvasId,runId,userId,'sms');
   const message=Number(job.data.runtimeVersion)>=3&&job.data.message?objectValue(job.data.message):compileSmsSnapshot(snapshot,profile,url=>shortenMessageLink(url,canvasId,userId,String(job.data.nodeId),false,decisioningFact.runtimeDispatchId,decisioningFact.decisioning,runId),smsWorkspaceVariables(workspaceId,profile,canvasId)),to=String(profile.phone??profile.phone_number??'').replace(/[ ()-]/g,'');
   if(!/^\+[1-9]\d{7,14}$/.test(to))throw new Error('The user does not have a valid SMS phone number.');
   const decision=reserveFrequencyDispatch(frequencyContext);
   if(decision.priority){
    const originalDueAt=String(job.data.originalDueAt??job.data.dueAt),retryAt=nextPriorityRetry(originalDueAt,timestamp,Number(job.data.priorityRetryDays??0),zone);
    workspaceTransaction(()=>{
      recordPriorityDecision({...frequencyContext,at:timestamp,jobId:job.id,block:decision.priority!,retryAt,runId,nodeId:String(job.data.nodeId)});
      updateResource(job.id,{status:retryAt?'Pending':'Priority skipped',data:{...job.data,originalDueAt,...(retryAt?{dueAt:retryAt}:{completedAt:timestamp})}});
      if(!retryAt)resumeCanvasSmsDelivery(job,false,timestamp);
    });
    results.push({id:job.id,status:retryAt?'Priority retry':'Priority skipped'});continue;
   }
   if(!decision.allowed){updateResource(job.id,{status:'Frequency capped',data:{...job.data,completedAt:timestamp,cappedRuleIds:decision.cappedRuleIds}});db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,'sms',userId,'frequency_capped',timestamp,JSON.stringify({workspaceId,frequencyDispatchId:frequencyContext.dispatchId,canvasRunId:job.data.runId,nodeId:job.data.nodeId,cappedRuleIds:decision.cappedRuleIds}));resumeCanvasSmsDelivery(job,false,timestamp);results.push({id:job.id,status:'frequency_capped'});continue;}
   const raw=smsSnapshotDraft(snapshot,workspaceId,canvasId),delivery=await dispatchPreparedMessage({...raw,config:{...raw.config,runtimeDispatchId:job.id,nodeId:String(job.data.nodeId),canvasNodeId:String(job.data.nodeId),canvasRunId:runId}},to,decisioningFact.decisioning?{...message,decisioning:decisioningFact.decisioning}:message);
   finishFrequencyDispatch(frequencyContext,["accepted","delivered"].includes(delivery.status));
   canvasRuntimeUserExited(canvasId,userId,String(job.data.runId),timestamp);
   updateResource(job.id,{status:delivery.status==='accepted'?'Accepted':delivery.mode==='preview'?'Prepared':'Completed',data:{...job.data,completedAt:timestamp,message,delivery}});
   const eventId=uid('evt'),eventData={...decisioningFact,workspaceId,frequencyDispatchId:frequencyContext.dispatchId,frequencyCounted:frequencyContext.count,jobId:job.id,canvasRunId:runId,nodeId:job.data.nodeId,message,delivery,simulated:delivery.mode==='preview'};db().prepare('INSERT INTO message_events VALUES(?,?,?,?,?,?,?)').run(eventId,canvasId,'sms',userId,delivery.status,timestamp,JSON.stringify(eventData));resumeCanvasSmsDelivery(job,false,timestamp,true);ingestCanvasMessageFact({id:eventId,ownerId:canvasId,userId,channel:'sms',event:delivery.status,at:timestamp,data:eventData});results.push({id:job.id,status:delivery.status});
  }catch(error){finishFrequencyDispatch(frequencyContext,false);const detail=error instanceof Error?error.message:'SMS delivery failed.';updateResource(job.id,{status:'Failed',data:{...job.data,error:detail,completedAt:timestamp}});db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(uid('evt'),canvasId,'sms',userId,'failed',timestamp,JSON.stringify({workspaceId,canvasRunId:job.data.runId,jobId:job.id,nodeId:job.data.nodeId,error:detail,delivered:false,simulated:false}));resumeCanvasSmsDelivery(job,false,timestamp);results.push({id:job.id,status:'Failed'});}
 }
 return{processed:results.length,results};
}
function processDueCanvasSteps(timestamp:string,limit=10000){
 const expired=db().prepare("SELECT p.*,r.canvas_id,c.data_json FROM canvas_pending_steps p JOIN canvas_runs r ON r.id=p.run_id JOIN resources c ON c.id=r.canvas_id WHERE p.due_at<=? AND c.status IN ('Stopped','Idle','Archived') ORDER BY p.due_at LIMIT ?").all(timestamp,limit) as Array<{run_id:string;user_id:string;next_node_id:string;due_at:string;canvas_id:string;data_json:string}>;
 for(const job of expired){
  const workspaceId=String(parseJson<Record<string,unknown>>(job.data_json,{}).workspaceId??'local');
  if(canvasRuntimeDelay(job.canvas_id,workspaceId,job.run_id,job.user_id))canvasExitRuntimeEnrollment(job.canvas_id,workspaceId,job.run_id,job.user_id,timestamp,'expired_while_stopped');
 }
 const pending=db().prepare("SELECT p.* FROM canvas_pending_steps p JOIN canvas_runs r ON r.id=p.run_id JOIN resources c ON c.id=r.canvas_id WHERE p.due_at<=? AND c.status='Active'  ORDER BY p.due_at,p.run_id,p.user_id LIMIT ?").all(timestamp,limit) as Array<{run_id:string;user_id:string;next_node_id:string;due_at:string}>;
 let resumed=0;for(const job of pending)if(canvasResumePending(job,job.due_at))resumed++;return resumed;
}

export function listCatalogs() {
  const catalogs = listResources("catalogs"); const conn = db();
  return catalogs.map(catalog => ({ ...catalog, itemCount: (conn.prepare("SELECT count(*) AS count FROM catalog_items WHERE catalog_id = ?").get(catalog.id) as { count: number }).count }));
}
export function createCatalog(input: string | { id?: string; name: string; description?: string; data?: Record<string, unknown> }) {
  const value = typeof input === "string" ? { name: input } : input;
  validateCatalogName(value.name);
  validateFields(catalogFields(value.data ?? {}), "api");
  const duplicate = listResources("catalogs").find(record => record.name.toLowerCase() === value.name.toLowerCase());
  if (duplicate && duplicate.id !== value.id) throw new CatalogValidationError("Catalog names must be unique.", "duplicate_catalog_name");
  if (value.id) {
    const timestamp = now();
    const record: ResourceRecord = { id: value.id, type: "catalogs", name: value.name, status: "Draft", description: value.description ?? "", updatedAt: timestamp, data: value.data ?? { fields: [], fieldTypes: {}, source: "Braze", size: "1KB" } };
    db().prepare("INSERT INTO resources VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, updated_at=excluded.updated_at, data_json=excluded.data_json").run(record.id, record.type, record.name, record.status, record.description, record.updatedAt, JSON.stringify(record.data));
    audit("catalog", record.id, "created", {});
    return record;
  }
  return createResource({
    type: "catalogs",
    name: value.name,
    description: value.description ?? "",
    data: value.data ?? { fields: [], fieldTypes: {}, source: "Braze", size: "1KB" },
  });
}

export function createCatalogWithItems(input: { id?: string; name: string; description?: string; fields: CatalogField[]; items: Array<{ id: string; name: string; fields?: Record<string, unknown> }>; source: "browser" | "csv" }) {
  validateCatalogName(input.name); validateFields(input.fields, input.source);
  const seen = new Set<string>();
  for (const item of input.items) {
    if (seen.has(item.id)) throw new CatalogValidationError(`Duplicate item id: ${item.id}.`, "duplicate_item_id");
    seen.add(item.id); validateCatalogItem(item, input.fields);
  }
  const conn = db(); conn.exec("BEGIN");
  try {
    const record = createCatalog({ id: input.id, name: input.name, description: input.description, data: { fields: input.fields.map(field => field.name), fieldTypes: Object.fromEntries(input.fields.map(field => [field.name, field.type])), source: input.source === "csv" ? "CSV upload" : "Braze", size: `${Math.max(1, Math.ceil(JSON.stringify(input.items).length / 1024))}KB` } });
    const insert = conn.prepare("INSERT INTO catalog_items VALUES (?, ?, ?, ?, ?)"); const timestamp = now();
    for (const item of input.items) insert.run(item.id, record.id, item.name || item.id, JSON.stringify(item.fields ?? {}), timestamp);
    conn.exec("COMMIT"); return { ...record, itemCount: input.items.length };
  } catch (error) { conn.exec("ROLLBACK"); throw error; }
}

export function addCatalogFields(catalogId: string, fields: CatalogField[]) {
  const catalog = getResource(catalogId); if (!catalog || catalog.type !== "catalogs") throw new CatalogValidationError("Catalog not found.", "catalog_not_found");
  validateFields(fields, "browser");
  const current = catalogFields(catalog.data); validateFields([...current, ...fields], "api");
  const data = { ...catalog.data, fields: [...current, ...fields].map(field => field.name), fieldTypes: Object.fromEntries([...current, ...fields].map(field => [field.name, field.type])) };
  return updateCatalog(catalogId, { data });
}

export function applyCatalogItemCsvUpdate(catalogId: string, mode: "merge" | "delete", items: Array<{ id: string; name?: string; fields?: Record<string, unknown> }>) {
  const catalog = getResource(catalogId); if (!catalog || catalog.type !== "catalogs") throw new CatalogValidationError("Catalog not found.", "catalog_not_found");
  const fields = catalogFields(catalog.data); const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) throw new CatalogValidationError(`Duplicate item id: ${item.id}.`, "duplicate_item_id");
    ids.add(item.id);
    if (mode === "delete") { if (!item.id?.trim()) throw new CatalogValidationError("Each CSV row requires an id.", "invalid_item_id"); }
    else validateCatalogItem({ ...item, name: item.name ?? item.id }, fields);
  }
  const conn = db(); conn.exec("BEGIN");
  try {
    if (mode === "delete") { const remove = conn.prepare("DELETE FROM catalog_items WHERE catalog_id = ? AND id = ?"); for (const item of items) remove.run(catalogId, item.id); }
    else { const upsert = conn.prepare("INSERT INTO catalog_items VALUES (?, ?, ?, ?, ?) ON CONFLICT(catalog_id,id) DO UPDATE SET name=excluded.name, fields_json=excluded.fields_json, updated_at=excluded.updated_at"); const timestamp = now(); for (const item of items) upsert.run(item.id, catalogId, item.name || item.id, JSON.stringify(item.fields ?? {}), timestamp); }
    audit("catalog_item", catalogId, mode === "delete" ? "csv_deleted" : "csv_merged", { items: items.length }); conn.exec("COMMIT"); return listCatalogItems(catalogId);
  } catch (error) { conn.exec("ROLLBACK"); throw error; }
}
export function updateCatalog(id: string, patch: Partial<Pick<ResourceRecord, "name" | "description" | "data" | "status">>) {
  const current = getResource(id); if (!current || current.type !== "catalogs") return null;
  if (patch.name && patch.name !== current.name) throw new CatalogValidationError("Catalog names cannot be changed after creation.", "catalog_name_immutable");
  if (patch.data) {
    const currentFields = catalogFields(current.data); const nextFields = catalogFields(patch.data); validateFields(nextFields, "api");
    for (const field of currentFields) {
      const next = nextFields.find(candidate => candidate.name === field.name);
      if (!next || next.type !== field.type) throw new CatalogValidationError("Existing catalog fields and field types cannot be changed.", "catalog_schema_immutable");
    }
  }
  const next = { ...current, ...patch, data: patch.data ?? current.data, updatedAt: now() };
  db().prepare("UPDATE resources SET name = ?, status = ?, description = ?, updated_at = ?, data_json = ? WHERE id = ?").run(next.name, next.status, next.description, next.updatedAt, JSON.stringify(next.data), id);
  audit("catalog", id, "updated", { fields: (next.data as { fields?: unknown }).fields }); return next;
}
export function removeCatalog(id: string) {
  const conn = db();
  conn.exec("BEGIN");
  try {
    conn.prepare("DELETE FROM catalog_subscriptions WHERE catalog_id = ?").run(id);
    conn.prepare("DELETE FROM catalog_selections WHERE catalog_id = ?").run(id);
    conn.prepare("DELETE FROM catalog_items WHERE catalog_id = ?").run(id);
    conn.prepare("DELETE FROM resources WHERE id = ? AND type = 'catalogs'").run(id);
    audit("catalog", id, "deleted", {});
    conn.exec("COMMIT");
  } catch (error) { conn.exec("ROLLBACK"); throw error; }
}
export function subscribeCatalogItem(catalogId: string, input: { userId?: string; itemId?: string; subscriptionType?: string }) {
  const userId = String(input.userId ?? "").trim();
  const itemId = String(input.itemId ?? "").trim();
  if (!userId || !itemId) throw new Error("userId and itemId are required");
  const subscriptionType = String(input.subscriptionType ?? "back_in_stock");
  db().prepare("INSERT OR IGNORE INTO catalog_subscriptions VALUES (?, ?, ?, ?, ?)").run(catalogId, userId, itemId, subscriptionType, now());
  audit("catalog", catalogId, "subscribed", { userId, itemId, subscriptionType });
  return listCatalogSubscriptions(catalogId, 10);
}

// Runs the back-in-stock / price-drop rules for a catalog: queues a push
// notification per matching subscription and expires it after sending.
export function runCatalogNotifications(catalogId: string) {
  const catalog = getResource(catalogId);
  if (!catalog) throw new Error("Catalog not found");
  const catalogData = (catalog.data ?? {}) as Record<string, unknown>;
  const settings = (catalogData.settings ?? {}) as { backInStock?: boolean; priceDrop?: boolean; inventoryField?: string; priceField?: string };
  if (!settings.backInStock && !settings.priceDrop) throw new Error("Enable the back-in-stock or price-drop rule first.");
  const items = listCatalogItems(catalogId);
  const subs = db().prepare("SELECT user_id, item_id FROM catalog_subscriptions WHERE catalog_id = ?").all(catalogId) as Array<{ user_id: string; item_id: string }>;
  const insertEvent = db().prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)");
  const timestamp = now();
  let queued = 0; let skipped = 0;
  for (const sub of subs) {
    if (queued >= 50) { skipped += 1; continue; }
    const item = items.find(candidate => candidate.id === sub.item_id);
    if (!item) { skipped += 1; continue; }
    const fields = item.fields ?? {};
    const inStock = settings.backInStock && settings.inventoryField ? Number(fields[settings.inventoryField] ?? 0) > 0 : false;
    const priceDropped = settings.priceDrop && settings.priceField ? Number(fields[settings.priceField] ?? 0) > 0 : false;
    if (!inStock && !priceDropped) { skipped += 1; continue; }
    const kind = inStock ? "back_in_stock" : "price_drop";
    insertEvent.run(uid("evt"), catalogId, "push", sub.user_id, "delivered", timestamp, JSON.stringify({ catalogNotification: { kind, item: item.id, name: item.name } }));
    db().prepare("DELETE FROM catalog_subscriptions WHERE catalog_id = ? AND user_id = ? AND item_id = ?").run(catalogId, sub.user_id, sub.item_id);
    queued += 1;
  }
  audit("catalog", catalogId, "notification_check", { queued, skipped });
  return { queued, skipped, remaining: Math.max(0, subs.length - queued - skipped) };
}

export function listCatalogItems(catalogId: string, q = ""): Array<{ id: string; name: string; fields: Record<string, unknown>; updatedAt: string }> {
  const rows = db().prepare("SELECT * FROM catalog_items WHERE catalog_id = ? AND (lower(name) LIKE lower(?) OR lower(id) LIKE lower(?)) ORDER BY updated_at DESC").all(catalogId, `%${q}%`, `%${q}%`) as Record<string, unknown>[];
  return rows.map(row => ({ id: String(row.id), name: String(row.name), fields: parseJson<Record<string, unknown>>(String(row.fields_json), {}), updatedAt: String(row.updated_at) }));
}
export function upsertCatalogItem(catalogId: string, input: { id: string; name: string; fields?: Record<string, unknown> }) {
  const catalog = getResource(catalogId); if (!catalog || catalog.type !== "catalogs") throw new CatalogValidationError("Catalog not found.", "catalog_not_found");
  validateCatalogItem(input, catalogFields(catalog.data)); const updatedAt = now();
  db().prepare("INSERT INTO catalog_items VALUES (?, ?, ?, ?, ?) ON CONFLICT(catalog_id,id) DO UPDATE SET name=excluded.name, fields_json=excluded.fields_json, updated_at=excluded.updated_at").run(input.id, catalogId, input.name, JSON.stringify(input.fields ?? {}), updatedAt);
  audit("catalog_item", `${catalogId}:${input.id}`, "upserted", {}); return { ...input, fields: input.fields ?? {}, updatedAt };
}
export function removeCatalogItem(catalogId: string, id: string) { db().prepare("DELETE FROM catalog_items WHERE catalog_id = ? AND id = ?").run(catalogId, id); audit("catalog_item", `${catalogId}:${id}`, "deleted", {}); }

function mapCatalogSelection(row: Record<string, unknown>): CatalogSelectionRecord {
  return {
    catalogId: String(row.catalog_id),
    name: String(row.name),
    description: String(row.description),
    filters: parseJson(String(row.filters_json), []),
    randomSort: Boolean(row.random_sort),
    sortField: String(row.sort_field),
    sortDirection: String(row.sort_direction),
    resultLimit: Number(row.result_limit),
    updatedAt: String(row.updated_at),
  };
}

export function listCatalogSelections(catalogId: string, query = "") {
  const term = `%${query.trim()}%`;
  const rows = db().prepare("SELECT * FROM catalog_selections WHERE catalog_id = ? AND lower(name) LIKE lower(?) ORDER BY updated_at DESC, name COLLATE NOCASE ASC").all(catalogId, term) as Record<string, unknown>[];
  return rows.map(mapCatalogSelection);
}

export function getCatalogSelection(catalogId: string, name: string) {
  const row = db().prepare("SELECT * FROM catalog_selections WHERE catalog_id = ? AND name = ?").get(catalogId, name) as Record<string, unknown> | undefined;
  return row ? mapCatalogSelection(row) : null;
}

export function upsertCatalogSelection(catalogId: string, input: Omit<CatalogSelectionRecord, "catalogId" | "updatedAt">, originalName?: string) {
  const catalog = getResource(catalogId); if (!catalog || catalog.type !== "catalogs") throw new CatalogValidationError("Catalog not found.", "catalog_not_found");
  const current = getCatalogSelection(catalogId, originalName ?? input.name);
  validateSelection(input as CatalogSelectionInput, catalogFields(catalog.data), listCatalogSelections(catalogId).length, Boolean(current));
  if (originalName && originalName !== input.name) throw new CatalogValidationError("Selection names cannot be changed after creation.", "selection_name_immutable");
  if (!originalName && current) throw new CatalogValidationError("A selection with this name already exists.", "duplicate_selection_name");
  const timestamp = now();
  if (originalName && originalName !== input.name) db().prepare("DELETE FROM catalog_selections WHERE catalog_id = ? AND name = ?").run(catalogId, originalName);
  db().prepare(`INSERT INTO catalog_selections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(catalog_id,name) DO UPDATE SET description=excluded.description, filters_json=excluded.filters_json,
    random_sort=excluded.random_sort, sort_field=excluded.sort_field, sort_direction=excluded.sort_direction,
    result_limit=excluded.result_limit, updated_at=excluded.updated_at`).run(
      catalogId, input.name, input.description, JSON.stringify(input.filters), input.randomSort ? 1 : 0,
      input.sortField, input.sortDirection, Math.max(1, Math.min(50, input.resultLimit)), timestamp,
    );
  audit("catalog_selection", `${catalogId}:${input.name}`, originalName ? "updated" : "created", {});
  return getCatalogSelection(catalogId, input.name)!;
}

export function removeCatalogSelection(catalogId: string, name: string) {
  db().prepare("DELETE FROM catalog_selections WHERE catalog_id = ? AND name = ?").run(catalogId, name);
  audit("catalog_selection", `${catalogId}:${name}`, "deleted", {});
}

export function getUser(id: string) {
  const row = db().prepare("SELECT * FROM users WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if(!row)return null;
  const user=mapUser(row);
  return {...user,globalControlGroup:userGlobalCohort(id,globalControlSettings(String(userProfileWorkspace(user))))==='control'};
}

export function randomCatalogPreviewUser() {
  const row = db().prepare("SELECT * FROM users WHERE reachable = 1 ORDER BY id LIMIT 1 OFFSET ?").get((new Date().getUTCMinutes() * 17 + new Date().getUTCSeconds()) % 900) as Record<string, unknown> | undefined;
  return row ? mapUser(row) : getUser("user_1");
}

export function previewCatalogSelection(catalogId: string, name: string, userId?: string) {
  const selection = getCatalogSelection(catalogId, name);
  if (!selection) return null;
  const user = userId ? getUser(userId) : randomCatalogPreviewUser();
  if (!user) return null;
  const profile = {
    ...user.attributes,
    user_id: user.id,
    email: user.email,
    email_address: user.email,
    first_name: user.firstName,
    country: user.country,
  };
  const catalog = getResource(catalogId);
  const items = selectCatalogRows(listCatalogItems(catalogId), selection, profile, `${catalog?.name.toLowerCase() ?? catalogId}:${name}`);
  return { selection, user, items };
}

export function listCatalogSubscriptions(catalogId: string, limit = 10) {
  return db().prepare("SELECT user_id AS userId, item_id AS itemId, subscription_type AS subscriptionType, created_at AS createdAt FROM catalog_subscriptions WHERE catalog_id = ? ORDER BY created_at DESC LIMIT ?").all(catalogId, Math.max(1, Math.min(limit, 100))) as Array<{ userId: string; itemId: string; subscriptionType: string; createdAt: string }>;
}

function mapRecommendation(resource: ResourceRecord): RecommendationRecord {
  return resource as RecommendationRecord;
}

export function createRecommendation() {
  const timestamp = new Date();
  const name = `New Recommendation - ${timestamp.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}, ${timestamp.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
  const record = createResource({ type: "recommendations", name, description: "", data: { catalogId: "", selectionName: "", recommendationType: "", trackingType: "purchase_object", propertyName: "product_id" } });
  audit("recommendation", record.id, "created", {});
  return mapRecommendation(record);
}

export function getRecommendation(id: string) {
  const record = getResource(id);
  return record?.type === "recommendations" ? mapRecommendation(record) : null;
}

export function updateRecommendation(id: string, patch: Partial<Pick<RecommendationRecord, "name" | "description" | "data">>, persisted?: RecommendationRecord | null) {
  const current = getRecommendation(id) ?? persisted ?? {
    id,
    type: "recommendations",
    name: patch.name?.trim() || "New Recommendation",
    status: "Draft",
    description: patch.description ?? "",
    updatedAt: now(),
    data: patch.data ?? { trackingType: "purchase_object", propertyName: "product_id" },
  };
  const next: RecommendationRecord = { ...current, ...patch, data: { ...current.data, ...patch.data }, updatedAt: now() };
  db().prepare(`INSERT INTO resources (id, type, name, status, description, updated_at, data_json)
    VALUES (?, 'recommendations', ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status,
      description = excluded.description, updated_at = excluded.updated_at, data_json = excluded.data_json`)
    .run(id, next.name, next.status || "Draft", next.description, next.updatedAt, JSON.stringify(next.data));
  audit("recommendation", id, "updated", { configured: Boolean(next.data.catalogId && next.data.recommendationType) });
  return next;
}

export function reportOverview(range = "30") {
  const since = new Date(Date.now() - Number(range) * 86_400_000).toISOString();
  const rows = db().prepare("SELECT event_type, count(*) AS count FROM message_events WHERE created_at >= ? GROUP BY event_type").all(since) as { event_type: string; count: number }[];
  const counts = Object.fromEntries(rows.map(row => [row.event_type, row.count]));
  // Per-channel breakdown so the channel performance reports show distinct data.
  const channelRows = db().prepare("SELECT channel, event_type, count(*) AS count FROM message_events WHERE created_at >= ? GROUP BY channel, event_type").all(since) as { channel: string; event_type: string; count: number }[];
  const channels: Record<string, Record<string, number>> = {};
  for (const row of channelRows) {
    channels[row.channel] = channels[row.channel] ?? {};
    channels[row.channel][row.event_type] = row.count;
  }
  // Per-campaign breakdown for dimension tables.
  const campaignRows = db().prepare(`SELECT e.campaign_id, COALESCE(c.name, r.name) AS name, e.channel, sum(CASE WHEN e.event_type = 'delivered' THEN 1 ELSE 0 END) AS delivered, sum(CASE WHEN e.event_type = 'opened' THEN 1 ELSE 0 END) AS opened, sum(CASE WHEN e.event_type = 'clicked' THEN 1 ELSE 0 END) AS clicked, sum(CASE WHEN e.event_type = 'failed' THEN 1 ELSE 0 END) AS failed FROM message_events e LEFT JOIN campaigns c ON c.id = e.campaign_id LEFT JOIN resources r ON r.id = e.campaign_id WHERE e.created_at >= ? GROUP BY e.campaign_id ORDER BY delivered DESC LIMIT 12`).all(since) as Array<{ campaign_id: string; name: string; channel: string; delivered: number; opened: number; clicked: number; failed: number }>;
  const runs = db().prepare("SELECT created_at, delivered_count FROM execution_runs WHERE created_at >= ? UNION ALL SELECT created_at, message_count AS delivered_count FROM canvas_runs WHERE created_at >= ? ORDER BY created_at DESC LIMIT 12").all(since, since) as { created_at: string; delivered_count: number }[];
  return { delivered: counts.delivered ?? 0, opened: counts.opened ?? 0, clicked: counts.clicked ?? 0, suppressed: counts.suppressed ?? 0, unreachable: counts.unreachable ?? 0, deferred: counts.deferred ?? 0, frequency_capped: counts.frequency_capped ?? 0, channels, campaigns: campaignRows, series: runs.reverse().map(run => ({ date: run.created_at, delivered: run.delivered_count })) };
}

const messageEventSource = "CASE WHEN r.type = 'canvas' THEN 'canvas' WHEN r.type = 'banners' THEN 'banner' WHEN c.id IS NOT NULL THEN 'campaign' END";
const messageEventFrom = "FROM message_events e LEFT JOIN campaigns c ON c.id = e.campaign_id LEFT JOIN resources r ON r.id = e.campaign_id";
const messageEventScope = "COALESCE(json_extract(c.config_json,'$.workspaceId'),json_extract(r.data_json,'$.workspaceId'),json_extract(e.data_json,'$.workspaceId'),'local') = ?";
const messageEventSelect = `SELECT e.*, COALESCE(c.name, r.name) AS campaign_name, ${messageEventSource} AS source ${messageEventFrom}`;
const messageEventOutcome = "CASE WHEN substr(e.event_type,1,5) = 'test_' THEN substr(e.event_type,6) ELSE e.event_type END";

export function workspacePerformanceOverview(workspaceId: string, params: URLSearchParams, at = Date.now()) {
  const query = readPerformanceQuery(params, at);
  const conn = db();
  const scopedOptions = (type: string) => listResources(type).filter(row =>
    row.status !== "Archived" && String(row.data.workspaceId ?? "local") === workspaceId)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const apps = scopedOptions("app-settings").map(({ id, name, data }) => ({ id, name, platform: String(data.platform ?? "") }));
  if (query.appId && !apps.some(app => app.id === query.appId)) throw new Error("Choose an available app from this workspace.");
  const segments = scopedOptions("segments").map(({ id, name }) => ({ id, name }));
  const groups = query.breakdown === "segment" ? query.segmentIds.map(id => {
    const segment = segments.find(row => row.id === id);
    if (!segment) throw new Error("Choose available segments from this workspace.");
    const args: (string | number)[] = [workspaceId];
    const predicate = decisioningSegmentPredicate(id, args, workspaceId);
    const rows = conn.prepare(`SELECT u.id FROM users u WHERE ${audienceProfileWorkspaceSQL("u")} = ? AND (${predicate}) = 1`)
      .all(...args) as { id: string }[];
    return { ...segment, members: new Set(rows.map(row => row.id)) };
  }) : [];

  const activity = (conn.prepare(`
    SELECT json_extract(r.data_json,'$.userId') AS userId,
      COALESCE(json_extract(r.data_json,'$.createdAt'),r.updated_at) AS at,
      COALESCE(NULLIF(json_extract(r.data_json,'$.properties.appId'),''),NULLIF(json_extract(r.data_json,'$.properties.app_id'),'')) AS appId,
      COALESCE(NULLIF(trim(json_extract(r.data_json,'$.properties.appVersion')),''),
        NULLIF(trim(json_extract(r.data_json,'$.properties.app_version')),'')) AS version,
      CASE WHEN u.id IS NULL THEN 0 ELSE 1 END AS currentProfile,
      CASE WHEN json_extract(r.data_json,'$.source') = 'uninstall'
        OR (json_extract(r.data_json,'$.source') IS NULL AND r.name IN ('app_uninstalled','app_uninstall','uninstall','Uninstall'))
        THEN 'uninstall' ELSE 'session' END AS kind
    FROM resources r LEFT JOIN users u ON u.id = json_extract(r.data_json,'$.userId') AND ${audienceProfileWorkspaceSQL("u")} = ?
    WHERE r.type = 'user-events' AND COALESCE(json_extract(r.data_json,'$.workspaceId'),'local') = ?
      AND json_type(r.data_json,'$.userId') = 'text' AND json_extract(r.data_json,'$.userId') != ''
      AND json_extract(r.data_json,'$.productId') IS NULL
      AND (json_extract(r.data_json,'$.source') IN ('session','uninstall')
        OR (json_extract(r.data_json,'$.source') IS NULL AND r.name IN ('session_start','Start Session','Starts Session','app_uninstalled','app_uninstall','uninstall','Uninstall')))
  `).all(workspaceId, workspaceId) as Array<Omit<PerformanceActivity, "currentProfile"> & { currentProfile: number }>)
    .map(row => ({ ...row, currentProfile: row.currentProfile === 1 }));
  const totalUsers = (conn.prepare(`SELECT count(*) AS count FROM users u WHERE ${audienceProfileWorkspaceSQL("u")} = ?`)
    .get(workspaceId) as { count: number }).count;
  const profileCreations = query.statistic === "users" && !query.appId ? conn.prepare(`
    WITH audits AS (
      SELECT entity_id, min(created_at) AS at FROM audit_log
      WHERE entity_type = 'user' AND action IN ('created','imported') GROUP BY entity_id
    ), profiles AS (
      SELECT COALESCE(date(json_extract(u.attributes_json,'$.created_at')),date(a.at)) AS day
      FROM users u LEFT JOIN audits a ON a.entity_id = u.id WHERE ${audienceProfileWorkspaceSQL("u")} = ?
    )
    SELECT day, count(*) AS count FROM profiles WHERE day <= ? GROUP BY day
  `).all(workspaceId, query.to) as Array<{ day: string; count: number }> : [];

  function getMessages(channel: ChannelStatistic, segmentId?: string): PerformanceMessageCount[] {
    const group = groups.find(row => row.id === segmentId);
    if (group && !group.members.size) return [];
    const clauses = [
      messageEventScope, "e.channel = ?", "e.created_at >= ?", "e.created_at <= ?",
      "substr(e.event_type,1,5) != 'test_'", "COALESCE(json_extract(e.data_json,'$.test'),0) != 1",
      "COALESCE(json_extract(e.data_json,'$.filtered'),0) != 1", "COALESCE(json_extract(e.data_json,'$.bot'),0) != 1",
    ];
    const inclusiveEnd = new Date(Math.min(at, Date.parse(query.to) + 86_400_000 - 1)).toISOString();
    const args: string[] = [workspaceId, channel, `${query.from}T00:00:00.000Z`, inclusiveEnd];
    if (query.appId) {
      clauses.push("COALESCE(json_extract(e.data_json,'$.appId'),json_extract(e.data_json,'$.app_id')) = ?");
      args.push(query.appId);
    }
    if (group) {
      clauses.push("e.user_id IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify([...group.members]));
    }
    return conn.prepare(`
      SELECT substr(e.created_at,1,10) AS day,
        CASE e.event_type WHEN 'impressed' THEN 'impression' ELSE e.event_type END AS outcome, count(*) AS count
      ${messageEventFrom} WHERE ${clauses.join(" AND ")} GROUP BY 1,2
    `).all(...args) as PerformanceMessageCount[];
  }

  return buildPerformanceOverview(query, { apps, segments, groups, totalUsers, activity, profileCreations, getMessages }, at);
}

export function activityLog(limit = 50, workspaceId?: string) {
  const scope = workspaceId === undefined ? "" : `WHERE ${messageEventScope}`;
  const args = workspaceId === undefined ? [limit] : [workspaceId, limit];
  return db().prepare(`${messageEventSelect} ${scope} ORDER BY e.created_at DESC, e.id DESC LIMIT ?`).all(...args) as Record<string, unknown>[];
}

export function queryWorkspaceMessageEvents(workspaceId: string, params: URLSearchParams) {
  const conn = db();
  const clauses = [messageEventScope];
  const args: Array<string | number> = [workspaceId];
  const rowsOnly = params.get("view") === "rows";
  let snapshot: number | null = null;
  if (rowsOnly) {
    const requested = Number(params.get("snapshot") ?? NaN);
    snapshot = Number.isSafeInteger(requested) && requested >= 0 ? requested
      : (conn.prepare("SELECT COALESCE(max(rowid), 0) AS id FROM message_events").get() as { id: number }).id;
    clauses.push("e.rowid <= ?");
    args.push(snapshot);
  }
  const mode = "CASE WHEN substr(e.event_type,1,5) = 'test_' OR json_type(e.data_json,'$.test') = 'true' THEN 'Test' WHEN json_type(e.data_json,'$.simulated') = 'true' THEN 'Simulated' ELSE 'Live' END";
  const filters = {
    source: `${messageEventSource} = ?`, channel: "e.channel = ?", environment: `${mode} = ?`,
    from: "e.created_at >= ?", before: "e.created_at < ?", ownerId: "e.campaign_id = ?", userId: "e.user_id = ?",
    runId: "json_extract(e.data_json,'$.canvasRunId') = ?",
  };
  for (const [name, condition] of Object.entries(filters)) {
    const value = params.get(name);
    if (!value || ((name === "source" || name === "channel") && value === "All") || (name === "environment" && value === "All activity")) continue;
    clauses.push(condition);
    args.push(value);
  }
  const query = params.get("q")?.trim().toLowerCase();
  if (query) {
    clauses.push(`instr(lower(concat_ws(' ', COALESCE(c.name,r.name), e.campaign_id, e.user_id, e.id, json_extract(e.data_json,'$.nodeId'), json_extract(e.data_json,'$.canvasRunId'))), ?) > 0`);
    args.push(query);
  }
  const where = `WHERE ${clauses.join(" AND ")}`;
  const type = params.get("type");
  const hasType = Boolean(type && type !== "All");
  const rowWhere = hasType ? `${where} AND ${messageEventOutcome} = ?` : where;
  const rowArgs = hasType ? [...args, type!] : args;
  const pagination = (name: string, fallback: number, min: number, max: number) => {
    const value = Number(params.get(name) ?? fallback);
    return Number.isSafeInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  const limit = pagination("limit", 50, 1, 500);
  const offset = pagination("offset", 0, 0, Number.MAX_SAFE_INTEGER);
  const items = conn.prepare(`${messageEventSelect} ${rowWhere} ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`)
    .all(...rowArgs, limit + 1, offset);
  const page = { data: items.slice(0, limit), nextOffset: items.length > limit ? offset + limit : null, snapshot };
  if (rowsOnly) return { ...page, counts: {}, types: [], channels: [] };
  const counts = conn.prepare(`SELECT ${messageEventOutcome} AS outcome, count(*) AS total ${messageEventFrom} ${where} GROUP BY outcome`)
    .all(...args) as Array<{ outcome: string; total: number }>;
  const facets = conn.prepare(`SELECT DISTINCT e.channel, ${messageEventOutcome} AS outcome ${messageEventFrom} WHERE ${messageEventScope}`)
    .all(workspaceId) as Array<{ channel: string; outcome: string }>;
  return {
    ...page,
    counts: Object.fromEntries(counts.map(row => [row.outcome, row.total])),
    types: [...new Set(facets.map(row => row.outcome))].sort(),
    channels: [...new Set(facets.map(row => row.channel))].sort(),
  };
}

// Operational diagnostics include simulated, suppressed and accepted states and
// may be ahead of wall time when a demo clock is advanced.
export function audienceUserMessageHistory(userId:string,workspaceId='local') {
 return db().prepare(`SELECT e.*,coalesce(c.name,r.name) AS campaign_name FROM message_origins o JOIN message_events e ON e.id=o.event
  LEFT JOIN campaigns c ON c.id=e.campaign_id LEFT JOIN resources r ON r.id=e.campaign_id
  WHERE o.original=? AND (c.id IS NOT NULL OR r.id IS NOT NULL)
   AND coalesce(c.config_json->>'$.workspaceId',r.data_json->>'$.workspaceId','local')=? AND coalesce(e.data_json->>'$.workspaceId',?)=?
  ORDER BY e.created_at DESC,e.id DESC`).all(userId,workspaceId,workspaceId,workspaceId) as Record<string,unknown>[];
}
export function profileMessageHistory(userId:string,workspaceId='local'){
  return userMessageHistory(db(),userId,workspaceId);
}

export function getAudienceUserSubscriptionState(groupId:string,userId:string) {
  return (db().prepare("SELECT state FROM subscription_group_memberships WHERE group_id=? AND user_id=?").get(groupId,userId) as {state:'subscribed'|'unsubscribed'}|undefined)?.state??null;
}

export function getDemoState() {
  const saved = db().prepare("SELECT value FROM demo_state WHERE key = 'simulated_time'").get() as { value: string } | undefined;
  const pending = db().prepare("SELECT count(*) AS count FROM message_events e LEFT JOIN demo_receipts d ON d.delivery_id = e.id WHERE e.event_type = 'delivered' AND d.delivery_id IS NULL").get() as { count: number };
  const canvasPending = db().prepare("SELECT count(*) AS count FROM canvas_pending_steps").get() as { count: number };
  return { simulatedTime: saved?.value ?? now(), pendingReceipts: pending.count, pendingCanvasSteps: canvasPending.count };
}

export function demoAction(action: string) {
  const conn = db();
  if (action === "reset") { conn.exec("DELETE FROM webhook_attempts; DELETE FROM message_events; DELETE FROM execution_runs; DELETE FROM canvas_pending_steps; DELETE FROM canvas_entry_history; DELETE FROM canvas_runs; DELETE FROM demo_receipts; DELETE FROM demo_state; DELETE FROM audit_log; DELETE FROM campaign_variant_optimization; DELETE FROM campaigns; DELETE FROM users; DELETE FROM catalog_subscriptions; DELETE FROM catalog_selections; DELETE FROM catalog_items; DELETE FROM resources; DELETE FROM subscription_group_memberships; DELETE FROM subscription_groups; DELETE FROM preference_center_events; DELETE FROM preference_center_versions; DELETE FROM preference_centers;"); seed(conn); seedSampleCatalog(conn); return { message: "Sample data reset", state: getDemoState() }; }
  if (action === "advance") {
    const current = getDemoState().simulatedTime;
    const next = new Date(new Date(current).getTime() + 86_400_000).toISOString();
    conn.prepare("INSERT INTO demo_state VALUES ('simulated_time', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(next);
    const resumed = processDueCanvasSteps(next);
    audit("demo", "simulated_time", "advanced", { from: current, to: next, resumedCanvasSteps: resumed });
    return { message: `Demo clock advanced to ${next}. ${resumed} Canvas steps resumed.`, state: getDemoState() };
  }
  if (action === "failure") { const active = conn.prepare("SELECT id, channel FROM campaigns WHERE status = 'Active' LIMIT 1").get() as { id: string; channel: string } | undefined; if (!active) return { message: "No active campaign is available for failure injection.", state: getDemoState() }; conn.prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)").run(uid("evt"), active.id, active.channel, "user_1", "failed", getDemoState().simulatedTime, JSON.stringify({ reason: "rate_limit", simulated: true })); return { message: "Rate-limit failure recorded in Message Activity Log.", state: getDemoState() }; }
  if (action === "receipts") {
    const rows = conn.prepare("SELECT e.id, e.campaign_id, e.channel, e.user_id FROM message_events e LEFT JOIN demo_receipts d ON d.delivery_id = e.id WHERE e.event_type = 'delivered' AND d.delivery_id IS NULL ORDER BY e.created_at, e.id LIMIT 100").all() as { id: string; campaign_id: string; channel: string; user_id: string }[];
    const timestamp = getDemoState().simulatedTime;
    const insertEvent = conn.prepare("INSERT INTO message_events VALUES (?, ?, ?, ?, ?, ?, ?)");
    const mark = conn.prepare("INSERT INTO demo_receipts VALUES (?, ?)");
    let generated = 0;
    conn.exec("BEGIN");
    try {
      for (const [index, row] of rows.entries()) {
        const supportsOpen = ["email", "push", "whatsapp", "line"].includes(row.channel);
        const supportsClick = ["email", "push", "sms", "whatsapp", "line", "iam", "content", "banner"].includes(row.channel);
        if (supportsOpen && index % 2 === 0) { insertEvent.run(uid("evt"), row.campaign_id, row.channel, row.user_id, "opened", timestamp, JSON.stringify({ deliveryId: row.id, simulated: true })); generated += 1; }
        if (supportsClick && index % 4 === 0) { insertEvent.run(uid("evt"), row.campaign_id, row.channel, row.user_id, "clicked", timestamp, JSON.stringify({ deliveryId: row.id, simulated: true })); generated += 1; }
        mark.run(row.id, timestamp);
      }
      audit("demo", "receipts", "generated", { processed: rows.length, events: generated });
      conn.exec("COMMIT");
    } catch (error) { conn.exec("ROLLBACK"); throw error; }
    return { message: `${generated} receipt events generated from ${rows.length} deliveries.`, state: getDemoState() };
  }
  throw new Error(`Unsupported demo action: ${action}`);
}

function audit(entityType: string, entityId: string, action: string, detail: Record<string, unknown>) { db().prepare("INSERT INTO audit_log VALUES (?, ?, ?, ?, ?, ?)").run(uid("audit"), entityType, entityId, action, now(), JSON.stringify(detail)); }

export function updateUserEmail(id: string, email: string) {
  const user = getUser(id); if (!user) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  const suppressed = db().prepare("SELECT id FROM users WHERE lower(email) = lower(?) AND subscribed = 0 AND id != ? LIMIT 1").get(email, id);
  const changed = user.email.toLowerCase() !== email.toLowerCase();
  const subscribed = changed && getEmailPreferences().data.sending.resubscribe && !suppressed ? true : user.subscribed;
  const emailStatus = subscribed ? changed && !user.subscribed ? "subscribed" : user.emailSubscriptionStatus : "unsubscribed";
  db().prepare("UPDATE users SET email = ?, subscribed = ?, email_subscription_status = ? WHERE id = ?").run(email, subscribed ? 1 : 0, emailStatus, id);
  const after=getUser(id)!;
  audit("user", id, "email_updated", { changed, subscribed });
  for(const event of canvasProfileRuntimeChanges(user,after,{id:uid('email_change'),workspaceId:String(userProfileWorkspace(after)),userId:id,at:now(),updateSource:'api'}))ingestCanvasRuntimeEvent(event);
  return getUser(id);
}
export function syncEmailLinkAliases(campaign: CampaignRecord) {
  const explicit = Array.isArray(campaign.config.emailLinkAliases) ? campaign.config.emailLinkAliases as Array<{ alias: string; url: string; tracking: boolean }> : [];
  const links = [...extractEmailLinks(campaign.body ?? ""), ...explicit];
  for (const link of links) {
    if (!link.alias.trim() || !/^https?:\/\//i.test(link.url)) continue;
    const existing = listResources("link-aliases").find(row => row.name === link.alias && row.data.campaignId === campaign.id);
    const data = { campaignId: campaign.id, campaignName: campaign.name, url: link.url, editorTracking: link.tracking };
    if (existing) updateResource(existing.id, { data, ...(link.tracking === false ? { status: "Inactive" } : existing.data.editorTracking === false ? { status: "Active" } : {}) });
    else createResource({ type: "link-aliases", name: link.alias, status: link.tracking === false ? "Inactive" : "Active", data });
  }
}
export function smsWorkspaceVariables(workspaceId:string,profile:Record<string,unknown>,ownerId='',draft?:MessageDraft){
 // Static content never uses catalog lookups, subscription aggregation, or profile links.
 if(draft&&!/{{|{%/.test(JSON.stringify(draft)))return {};
 const scoped=(type:string)=>listResources(type).filter(row=>row.status!=='Archived'&&String(row.data.workspaceId??'local')===workspaceId);
 const catalogs=listCatalogs().filter(row=>row.status!=='Archived'&&String(row.data.workspaceId??'local')===workspaceId),campaign=getCampaign(ownerId),canvas=getCanvas(ownerId);
 const catalogItems=Object.fromEntries(catalogs.map(row=>[row.name,listCatalogItems(row.id).map(item=>({id:item.id,name:item.name,...item.fields}))]));
 const selections:Record<string,Array<Record<string,unknown>>>={};
 for(const catalog of catalogs)for(const selection of listCatalogSelections(catalog.id))selections[`${catalog.name} ${selection.name}`]=selectCatalogRows(listCatalogItems(catalog.id),selection,profile,`${catalog.id}:${selection.name}`).map(row=>({id:row.id,name:row.name,...row.fields}));
 const preferenceLinks:Record<string,string>={},preferenceUser=getUser(String(profile.user_id??''));
 if(preferenceUser&&String(preferenceUser.attributes.workspaceId??preferenceUser.attributes.workspace_id??'local')===workspaceId)for(const center of listPreferenceCenters(workspaceId).filter(row=>row.status==='Active'&&row.publishedVersion!==null)){const link=createPreferenceCenterLink(center.id,preferenceUser.id);if(link)preferenceLinks[center.id]=`${messagePublicOrigin()}/preferences/${center.id}?${new URLSearchParams({user:preferenceUser.id,token:link.token})}`;}
 const sms={...objectValue(profile.sms),subscribed_state:Object.fromEntries(scopedSubscriptionIds(workspaceId).map(id=>[id,getAudienceUserSubscriptionState(id,preferenceUser&&String(preferenceUser.attributes.workspaceId??preferenceUser.attributes.workspace_id??'local')===workspaceId?preferenceUser.id:'')]))};
 const landingPages = scoped("landing-pages").flatMap(row => {
   const published = publishedLandingData(row);
   return typeof published?.slug === "string" ? [[row.id, typeof published.url === "string" && /^https:\/\//i.test(published.url) ? published.url : `${messagePublicOrigin()}/pages/${encodeURIComponent(published.slug)}`]] : [];
 });
 return{product_recommendation:recommendationLiquidObject(reference=>resolveRecommendationItems(db(),workspaceId,reference,String(profile.user_id??''),{dispatchId:typeof profile.dispatch_id==='string'?profile.dispatch_id:undefined,mode:'real'}).items),content_blocks:draft?.config?.__contentBlocks??Object.fromEntries(scoped('content-blocks').map(row=>[row.name,String(row.data.content??'')])),__catalogs:catalogItems,__catalogSelections:selections,campaign:campaign&&String(campaign.config.workspaceId??'local')===workspaceId?{name:campaign.name,api_id:campaign.id,message_name:profile.message_name??profile.variant_name,message_api_id:profile.message_api_id??profile.variant_api_id,dispatch_id:profile.dispatch_id}:{},canvas:canvas&&canvas.workspaceId===workspaceId?{name:canvas.name,api_id:canvas.id}:{},canvas_entry_properties:objectValue(profile.canvas_entry_properties),canvas_context:objectValue(profile.canvas_context),sms,whats_app:objectValue(profile.whats_app??profile.whatsapp),whatsapp:objectValue(profile.whats_app??profile.whatsapp),event_properties:objectValue(profile.event_properties),api_trigger_properties:objectValue(profile.api_trigger_properties),most_recently_used_device:objectValue(profile.most_recently_used_device),preference_center:preferenceLinks,landing_page:Object.fromEntries(landingPages)};
}
function scopedSubscriptionIds(workspaceId:string){
 const groups=db().prepare("SELECT id FROM subscription_groups WHERE status!='Archived' AND channel='SMS'").all() as {id:string}[];
 return groups.filter(group=>audienceSubscriptionGroupWorkspace(group.id)===workspaceId).map(group=>group.id);
}
export function emailWorkspaceLiquid(workspaceId?:string): WorkspaceLiquid {
  const scoped=(type:string)=>listResources(type).filter(row=>row.status!=='Archived'&&(workspaceId===undefined||String(row.data.workspaceId??'local')===workspaceId));
  const catalogs = scoped("catalogs");
  return { resolveRecommendation:(reference,profile)=>resolveRecommendationItems(db(),workspaceId??'local',reference,String(profile.user_id??''),{dispatchId:typeof profile.dispatch_id==='string'?profile.dispatch_id:undefined,mode:'real'}).items,footer: getEmailPreferences().data.pages.footer.enabled ? getEmailPreferences().data.pages.footer.html : "", contentBlocks: Object.fromEntries(scoped("content-blocks").map(row => [row.name,workspaceContentBlockHtml(String(row.data.content ?? ""), row.data.width)])), promotionCodes: Object.fromEntries(scoped("promotion-codes").map(row => [row.name, Array.isArray(row.data.codes) ? row.data.codes as string[] : []])), catalogItems: Object.fromEntries(catalogs.map(catalog => [catalog.name.toLowerCase(), listCatalogItems(catalog.id)])), catalogSelections: Object.fromEntries(catalogs.map(catalog => [catalog.name.toLowerCase(), listCatalogSelections(catalog.id)])) };
}

function assertModuleUnique(type: string, data: Record<string, unknown>, id?: string) {
  const key = ({ "feature-flags": "flagId", "landing-pages": "slug", "localization-settings": "code", "banner-placements": "placementId", "user-management": "email", products: "productId" } as Record<string, string>)[type];
  const workspaceScoped = type === "feature-flags" || type === "banner-placements";
  if (key && listResources(type).some(row => row.id !== id && (!workspaceScoped || String(row.data.workspaceId ?? "local") === String(data.workspaceId ?? "local")) && (String(row.data[key]).toLowerCase() === String(data[key]).toLowerCase() || type === "landing-pages" && publishedLandingData(row)?.slug === data.slug))) throw new Error(`${key} must be unique in this workspace.`);
}

/** User-data operations used by ingestion, transformations and public forms. */
export function applyProfileRows(rows: Array<Record<string, unknown>>,workspaceId?:string) {
 return workspaceTransaction(()=>applyProfileRowRecords(rows,workspaceId));
}
export function changeWorkspaceUserLabels(workspaceId: string, ids: unknown, labels: unknown, mode: unknown) {
  if (!Array.isArray(ids)||!ids.length||ids.length>1000||!ids.every(id=>typeof id==="string"&&id.trim())||
      !Array.isArray(labels)||!labels.length||labels.length>100||!labels.every(label=>typeof label==="string"&&label.trim()&&label.trim().length<=100)||
      (mode!=="add"&&mode!=="remove")) throw new Error("Choose users, labels of up to 100 characters and an add or remove action.");
  const normalized=new Map<string,string>(labels.map(label=>[label.trim().toLowerCase(),label.trim()]));
  return workspaceTransaction(()=>{
    const profiles=[...new Set<string>(ids)].map(id=>{
      const user=getUser(id);
      if(!user||userProfileWorkspace(user)!==workspaceId)throw new Error("Every selected user must belong to this workspace.");
      const previous=Array.isArray(user.attributes.user_labels)?user.attributes.user_labels.filter((label):label is string=>typeof label==="string"):[];
      const next=new Map(previous.map(label=>[label.toLowerCase(),label]));
      for(const [key,label] of normalized)if(mode==="remove")next.delete(key);else if(!next.has(key))next.set(key,label);
      return {external_id:id,attributes:{user_labels:[...next.values()]}};
    });
    applyProfileRowRecords(profiles,workspaceId);
    audit("workspace",workspaceId,"user_labels_changed",{mode,users:profiles.length,labels:[...normalized.values()]});
    return { updated:profiles.map(row=>({id:row.external_id,labels:row.attributes.user_labels})) };
  });
}
function applyProfileRowRecords(rows:Array<Record<string,unknown>>,workspaceId?:string){
  if (!Array.isArray(rows) || !rows.length || rows.length > 1000) throw new Error("Provide between 1 and 1,000 rows.");
  for (const row of rows) {
    const id = row.external_id ?? row.id;
    if (typeof id !== "string" || !id.trim() || id.length > 200) throw new Error("Every row needs a valid external_id.");
    if (row.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(row.email))) throw new Error(`Invalid email for ${id}.`);
    if (row.email_subscription_status !== undefined && !["opted_in", "subscribed", "unsubscribed"].includes(String(row.email_subscription_status))) throw new Error("Invalid email subscription status.");
    const attributes=objectValue(row.attributes),declared=attributes.workspaceId??attributes.workspace_id??row.workspaceId??row.workspace_id,scope=workspaceId??declared??'local';
    if(typeof scope!=='string'||!scope||scope.length>200||declared!==undefined&&declared!==scope)throw new Error('Profile rows must belong to the selected workspace.');
    const existing=getUser(id);if(existing&&userProfileWorkspace(existing)!==scope)throw new Error('This user ID belongs to another workspace; use a distinct user ID instead of overwriting the profile.');
  }
  const conn = db(); let created = 0; let updated = 0;
    for (const row of rows) {
      const id = String(row.external_id ?? row.id); const existing = getUser(id);
      const { external_id: _external, id: _id, email, first_name, country, lifecycle, email_subscription_status, attributes, ...custom } = row;
      const profileAttributes=objectValue(attributes),scope=workspaceId??profileAttributes.workspaceId??profileAttributes.workspace_id??row.workspaceId??row.workspace_id??'local';
      const status = String(email_subscription_status ?? existing?.emailSubscriptionStatus ?? "subscribed");
      conn.prepare(`INSERT INTO users (id,email,first_name,country,lifecycle,subscribed,reachable,attributes_json,email_subscription_status) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email,first_name=excluded.first_name,country=excluded.country,lifecycle=excluded.lifecycle,subscribed=excluded.subscribed,attributes_json=excluded.attributes_json,email_subscription_status=excluded.email_subscription_status`).run(id, String(email ?? existing?.email ?? ''), String(first_name ?? existing?.firstName ?? ""), String(country ?? existing?.country ?? ""), String(lifecycle ?? existing?.lifecycle ?? "New"), status === "unsubscribed" ? 0 : 1, existing?.reachable === false ? 0 : 1, JSON.stringify({ ...existing?.attributes, ...custom, ...profileAttributes,...(scope!=='local'?{workspaceId:scope}:{}) }), status);
      existing ? updated++ : created++;
      audit("user", id, existing ? "profile_updated" : "created", { fields: Object.keys(row) });
      const after=getUser(id)!;
      for(const event of canvasProfileRuntimeChanges(existing??{},after,{id:uid('profile_sync'),workspaceId:String(scope),userId:id,at:now(),updateSource:'api'}))ingestCanvasRuntimeEvent(event);
    }
    return { created, updated, processed: rows.length };
}

function runtimeActiveCampaigns(){return (db().prepare("SELECT * FROM campaigns WHERE status='Active' AND archived_at IS NULL").all() as Record<string,unknown>[]).map(mapCampaign);}
function attributeCampaignConversions(userId: string, event: { name: string; properties?: Record<string, unknown>; productId?: string; price?: number; quantity?: number; currency?: string }, sourceEventId: string, timestamp: string) {
  const conn = db();
  const exposures = conn.prepare(`
    SELECT e.id, e.campaign_id, e.channel, e.created_at, e.data_json
    FROM message_events e
    WHERE e.user_id = ? AND e.event_type IN ('delivered','sent','impression','impressed','control')
      AND e.created_at <= ? AND ${audienceRealEventSQL()}
    ORDER BY e.created_at DESC, e.id DESC
  `).all(userId, timestamp) as Array<{ id: string; campaign_id: string; channel: string; created_at: string; data_json: string }>;
  if (!exposures.length) return;

  const properties = event.properties ?? {};
  const revenue = event.productId ? Number(event.price ?? 0) * Number(event.quantity ?? 1) : Number(properties.revenue ?? properties.total_price ?? properties.value ?? 0);
  const conversionsAt = Date.parse(timestamp);
  const conversionUnitMs: Partial<Record<string, number>> = { Days: 86400000, Hours: 3600000, Minutes: 60000 };
  const campaigns = new Map<string, CampaignRecord | null>();
  const campaignsWithChannelExposure = new Set(exposures.filter(exposure => !isMultichannelCampaign(exposure.channel)).map(exposure => exposure.campaign_id));
  const seen = new Set<string>();

  workspaceTransaction(() => {
    const byExposure = conn.prepare(`
      SELECT 1 FROM message_events
      WHERE campaign_id = ? AND user_id = ? AND event_type = 'conversion'
        AND json_extract(data_json, '$.conversionIndex') = ? AND json_extract(data_json, '$.entryEventId') = ?
      LIMIT 1
    `);
    const byChannel = conn.prepare(`
      SELECT 1 FROM message_events conversion
      LEFT JOIN message_events entry ON entry.id = json_extract(conversion.data_json, '$.entryEventId')
        AND entry.campaign_id = conversion.campaign_id AND entry.user_id = conversion.user_id
      WHERE conversion.campaign_id = ? AND conversion.user_id = ? AND conversion.event_type = 'conversion'
        AND json_extract(conversion.data_json, '$.conversionIndex') = ?
        AND COALESCE(entry.channel, conversion.channel) = ?
        AND (? = 0 OR COALESCE(
          json_extract(entry.data_json, '$.runtimeDispatchId'),
          json_extract(entry.data_json, '$.frequencyDispatchId'),
          json_extract(entry.data_json, '$.attributes.dispatchId'),
          json_extract(entry.data_json, '$.runId'),
          entry.id
        ) = ?)
      LIMIT 1
    `);
    const insert = conn.prepare("INSERT INTO message_events VALUES (?,?,?,?,?,?,?)");

    for (const exposure of exposures) {
      if (!campaigns.has(exposure.campaign_id)) campaigns.set(exposure.campaign_id, getCampaign(exposure.campaign_id));
      const campaign = campaigns.get(exposure.campaign_id);
      if (!campaign) continue;

      const multichannel = isMultichannelCampaign(campaign.channel);
      // Older receipts can identify only the parent. Use them when there is no known channel.
      if (multichannel && isMultichannelCampaign(exposure.channel) && campaignsWithChannelExposure.has(campaign.id)) continue;

      const exposureData = parseJson<Record<string, unknown>>(exposure.data_json, {});
      const attributes = objectValue(exposureData.attributes);
      const optimized=Boolean(exposureData.campaignOptimizationId);
      const marked=(value:unknown)=>value===true||value===1||value==="1"||String(value).toLowerCase()==="true";
      if(campaignOptimizationEnabled(campaign)&&exposureData.external===true&&!optimized)continue;
      if(optimized&&[exposureData.seed,attributes.seed,properties.test,properties.seed,properties.simulated].some(marked))continue;
      const channel = multichannel ? exposure.channel : campaign.channel;
      const key = JSON.stringify([campaign.id, channel]);
      if (seen.has(key)) continue;
      seen.add(key);
      const dispatch = String(exposureData.runtimeDispatchId ?? exposureData.frequencyDispatchId ?? attributes.dispatchId ?? exposureData.runId ?? exposure.id);
      const reeligible = objectValue(campaign.config.delivery).reeligible === true ? 1 : 0;
      for (const [conversionIndex, definition] of resolveConversionEvents(campaign).entries()) {
        const named = conversionCatalog.find(entry => entry.type === definition.type);
        const relatedCampaign = !definition.campaignId || properties.campaignId === definition.campaignId;
        const legacy = definition.type === "Makes Purchase" ? Boolean(event.productId) || event.name === "purchase"
          : definition.type === "Opens Email" ? event.name === "opened" && relatedCampaign
          : definition.type === "Clicks Email" ? event.name === "clicked" && relatedCampaign : false;
        const matches = definition.type === "Performs Custom Event" ? event.name === definition.eventName
          : legacy || Boolean(named && [named.event, definition.type].includes(event.name));
        if (!matches || definition.app && String(properties.appId ?? properties.app_id ?? "") !== definition.app ||
            definition.properties?.some(property => String(properties[property.key] ?? "") !== property.value)) continue;

        const windowMs = definition.deadline * (conversionUnitMs[definition.unit] ?? NaN);
        if (!Number.isFinite(windowMs) || conversionsAt - Date.parse(exposure.created_at) > windowMs) continue;

        const alreadyConverted = multichannel || optimized
          ? byChannel.get(campaign.id, userId, conversionIndex, channel, optimized?1:reeligible, dispatch)
          : byExposure.get(campaign.id, userId, conversionIndex, exposure.id);
        if (alreadyConverted) continue;
        insert.run(uid("evt"), campaign.id, channel, userId, "conversion", timestamp, JSON.stringify({
          conversionIndex, conversionType: definition.type, sourceEventId, entryEventId: exposure.id,
          variantId: exposureData.variantId ?? attributes.variantId, control: exposureData.control === true,
          revenue: Number.isFinite(revenue) ? revenue : 0, currency: event.currency ?? properties.currency ?? "USD",
        }));
      }
    }
  });
}
function attributeCanvasConversions(userId:string,event:{name:string;properties?:Record<string,unknown>;productId?:string;price?:number;quantity?:number;currency?:string},sourceEventId:string,timestamp:string){
 const profile=getUser(userId);if(!profile)return;
 const workspaceId=String(userProfileWorkspace(profile)),seen=new Set<string>(),properties=event.properties??{};
 const runs=db().prepare("SELECT id,canvas_id,created_at,snapshot_json,traces_json FROM canvas_runs WHERE created_at<=? AND EXISTS(SELECT 1 FROM json_each(traces_json) trace WHERE json_extract(trace.value,'$.userId')=?) ORDER BY created_at DESC,id DESC").all(timestamp,userId) as Array<{id:string;canvas_id:string;created_at:string;snapshot_json:string;traces_json:string}>;
 for(const run of runs){
  const canvas=getCanvas(run.canvas_id);if(!canvas||(canvas.workspaceId??'local')!==workspaceId)continue;
  const snapshot=objectValue(parseJson(run.snapshot_json,{})),pathSeconds=Number(snapshot.runtimeVersion)>=2&&isCanvasGraph(snapshot)?canvasLongestDuration(snapshot,new Date(run.created_at)).seconds:0,wizard=normalizeCanvasWizard(snapshot.wizard??canvas.wizard),trace=parseJson<CanvasTrace[]>(run.traces_json,[]).find(item=>item.userId===userId);
  for(const [conversionIndex,definition] of wizard.conversionEvents.entries()){
   const key=`${run.canvas_id}:${conversionIndex}`;if(seen.has(key)||!canvasConversionMatches(definition,{name:event.name,at:timestamp,properties,appId:String(properties.appId??properties.app_id??properties.landingPageId??properties.landing_page_id??'')},run.created_at,pathSeconds))continue;seen.add(key);
   if(db().prepare("SELECT 1 FROM message_events WHERE campaign_id=? AND user_id=? AND event_type='conversion' AND json_extract(data_json,'$.canvasRunId')=? AND json_extract(data_json,'$.conversionIndex')=?").get(run.canvas_id,userId,run.id,conversionIndex))continue;
   const revenue=event.productId?Number(event.price??0)*Number(event.quantity??1):Number(properties.revenue??properties.total_price??properties.value??0);
   const eventId=uid('evt'),data={workspaceId,canvasRunId:run.id,conversionIndex,conversionType:definition.type,sourceEventId,variantId:(trace as CanvasTrace&{variantId?:string}|undefined)?.variantId,revenue:Number.isFinite(revenue)?revenue:0,currency:event.currency??properties.currency??'USD'};
   db().prepare('INSERT INTO message_events VALUES (?,?,?,?,?,?,?)').run(eventId,run.canvas_id,'canvas',userId,'conversion',timestamp,JSON.stringify(data));
   ingestCanvasMessageFact({id:eventId,ownerId:run.canvas_id,userId,channel:'canvas',event:'conversion',at:timestamp,data});
  }
 }
}
export function trackProfileEvent(input: { userId: string; name: string; source?: "session" | "custom" | "order" | "uninstall" | "purchase"; properties?: Record<string, unknown>; productId?: string; price?: number; quantity?: number; currency?: string; createdAt?: string }) {
  const profile=getUser(input.userId);if(!profile)throw new Error('User not found.');const workspaceId=String(userProfileWorkspace(profile));
  if (!input.name.trim()) throw new Error("Event name is required.");
  if (!input.productId && listResources("event-blocklist").some(row => row.name === input.name && row.status === "Blocked")) throw new Error("Tracking is blocked for this custom event.");
  if (input.productId && (!Number.isFinite(input.price) || Number(input.price) < 0 || !Number.isFinite(input.quantity ?? 1) || Number(input.quantity ?? 1) <= 0 || !/^[A-Z]{3}$/.test(input.currency ?? "USD"))) throw new Error("Purchases require a nonnegative price, a positive quantity and a three-letter currency.");
  if (input.productId) {
    const product = listResources("products").find(row => row.data.productId === input.productId);
    if (product?.data.trackingEnabled === false) throw new Error("Purchase tracking is disabled for this product.");
  }
  if(input.source!==undefined&&!["session","custom","order","uninstall","purchase"].includes(input.source))throw new Error("Choose a valid event source.");
  if(input.source==="purchase"&&!input.productId||input.productId&&input.source!==undefined&&input.source!=="purchase")throw new Error("A purchase source requires a matching purchase object.");
  if(input.createdAt!==undefined&&(typeof input.createdAt!=="string"||!Number.isFinite(Date.parse(input.createdAt))))throw new Error("Choose a valid event timestamp.");
  const timestamp=input.createdAt===undefined?now():new Date(input.createdAt).toISOString();
  const event = createResource({ type: "user-events", name: input.name, status: "Recorded", data: { ...input, workspaceId,createdAt: timestamp } });
  attributeCampaignConversions(input.userId,input,event.id,timestamp);
  attributeCanvasConversions(input.userId,input,event.id,timestamp);
  ingestCanvasRuntimeEvent(canvasProfileRuntimeEvent({id:event.id,workspaceId,userId:input.userId,name:input.name,at:timestamp,properties:input.properties,productId:input.productId,price:input.price,quantity:input.quantity,currency:input.currency}));
  for(const card of listResources("sdk-messages").filter(r=>r.data.userId===input.userId&&r.data.channel==="content"&&r.status==="Available")){
    if(timestamp<String(card.data.createdAt??""))continue;
    const matching=contentCardRemovalRules(card.data).some(rule=>
      (rule.type==="purchase"?Boolean(input.productId)||input.name==="purchase":input.name===rule.name)
      &&rule.properties.every(filter=>Object.hasOwn(input.properties??{},filter.key)&&String(input.properties?.[filter.key])===filter.value));
    if(matching)updateResource(card.id,{status:"Removed",data:{...card.data,removedAt:now(),removalEventId:event.id}});
  }
  for(const campaign of runtimeActiveCampaigns().filter(c=>c.schedule==="Action-based"&&String(c.config.workspaceId??'local')===workspaceId)){
    if(!campaignTriggeredBy(campaign,input)||!isCampaignUserEligible(campaign,input.userId)||!isWithinCampaignDuration(campaign))continue;const delivery=objectValue(campaign.config.delivery),previous=listResources("campaign-jobs").filter(r=>r.data.campaignId===campaign.id&&r.data.userId===input.userId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    if(!campaignOptimizationEnabled(campaign)&&previous.length&&(!delivery.reeligible||new Date(previous[0].updatedAt).getTime()+Number(delivery.reentryDays??1)*86400000>Date.now()))continue;
    const due=new Date(Date.now()+Number(delivery.delayMinutes??0)*60000).toISOString();enqueueCampaignTrigger(campaign,input.userId,due,input.properties??{},event.id,timestamp);
  }
  audit("user", input.userId, input.productId ? "purchase" : "custom_event", { eventId: event.id, name: input.name });
  return event;
}

let workspaceTransactionSerial=0;
export function workspaceTransaction<T>(action: () => T): T {
 const conn=db(),name='workspace_action_'+(++workspaceTransactionSerial);
 conn.exec('SAVEPOINT '+name);
 try{
  // Acquire the SQLite writer before callback reads establish a WAL snapshot.
  // A deferred read cannot upgrade after another process has committed (517).
  conn.exec('UPDATE workspace_write_lock SET version=version WHERE id=1');
  const result=action();conn.exec('RELEASE '+name);return result;
 }catch(error){conn.exec('ROLLBACK TO '+name+'; RELEASE '+name);throw error;}
}

export function workspaceAudit(limit = 100) { return db().prepare("SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?").all(Math.min(10000, Math.max(1, limit))) as Array<{ id: string; entity_type: string; entity_id: string; action: string; created_at: string; detail_json: string }>; }
export function workspaceEventRows(limit = 10000, workspaceId?: string) { return activityLog(Math.min(10000, limit), workspaceId); }
export function calendarMessageMetrics() {
  const rows = db().prepare(`SELECT campaign_id, event_type, count(*) AS count FROM message_events
    WHERE event_type IN ('delivered','failed','conversion') AND COALESCE(json_extract(data_json,'$.test'),0) != 1
    GROUP BY campaign_id,event_type`).all() as Array<{ campaign_id: string; event_type: string; count: number }>;
  const metrics = new Map<string, { delivered: number; failed: number; conversions: number }>();
  for (const row of rows) {
    const totals = metrics.get(row.campaign_id) ?? { delivered: 0, failed: 0, conversions: 0 };
    const metric = row.event_type === "conversion" ? "conversions" : row.event_type === "failed" ? "failed" : "delivered";
    totals[metric] = row.count;
    metrics.set(row.campaign_id, totals);
  }
  return metrics;
}
export function workspaceUsage() { const conn = db(); const count = (table: string) => (conn.prepare(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }).count; return { users: count("users"), campaigns: count("campaigns"), events: count("message_events"), resources: count("resources"), canvasRuns: count("canvas_runs"), customEvents: listResources("user-events").length }; }
export function canvasStorageHealth(){
 const result=db().prepare('PRAGMA quick_check(1)').get() as Record<string,unknown>;
 if(Object.values(result)[0]!=='ok')throw new Error('SQLite health check failed.');
 let worker:{configured:boolean;ready?:boolean}={configured:false};
 if(process.env.CANVAS_WORKER_HEALTH_FILE){
  const heartbeat=objectValue(JSON.parse(readFileSync(process.env.CANVAS_WORKER_HEALTH_FILE,'utf8'))),age=Date.now()-Date.parse(String(heartbeat.heartbeatAt)),maxAge=Number(process.env.CANVAS_WORKER_HEALTH_STALE_MS??45000);
  if(heartbeat.schemaVersion!==1||!['running','idle'].includes(String(heartbeat.status))||heartbeat.consecutiveFailures!==0||!Number.isFinite(age)||age<0||!Number.isFinite(maxAge)||maxAge<=0||age>maxAge)throw new Error('Canvas worker is not ready.');
  worker={configured:true,ready:true};
 }
 return{available:true,engine:'sqlite',persistenceConfigured:Boolean(process.env.BRAZE_DATABASE_PATH)&&!process.env.VERCEL,worker};
}
export function userFeatureFlags(userId: string) {
  const user = getUser(userId); if (!user) throw new Error("User not found.");
  const workspaceId=String(userProfileWorkspace(user));
  const assignments = listResources("feature-assignments").filter(r => {
   if(r.data.userId!==userId||r.status==='Archived')return false;
   const canvas=getCanvas(String(r.data.canvasId??r.data.campaignId));if(canvas)return canvas.status==='Active'&&canvas.workspaceId===workspaceId&&String(r.data.workspaceId??canvas.workspaceId)===workspaceId;
   const campaign=getCampaign(String(r.data.campaignId));return campaign?.status==='Active'&&String(campaign.config.workspaceId??'local')===workspaceId&&String(r.data.workspaceId??campaign.config.workspaceId??'local')===workspaceId;
  });
  return listResources("feature-flags").filter(r => r.status !== "Archived"&&String(r.data.workspaceId??'local')===workspaceId).map(r => { const assignment = assignments.find(a => a.data.flagId === r.data.flagId); return { name: r.name, ...evaluateFlag(r.data, user), ...(assignment ? { enabled: Boolean(assignment.data.enabled), properties: objectValue(assignment.data.properties), matchedRule: assignment.data.canvasId?'Canvas step':"Campaign experiment", campaignId: assignment.data.campaignId,...(assignment.data.canvasId?{canvasId:assignment.data.canvasId}:{}) } : {}) }; });
}

function canonical(value: unknown): unknown { if (Array.isArray(value)) return value.map(canonical); if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => [key, canonical(v)])); return value; }
export function approvalFingerprint(entity: "campaign" | "canvas", id: string) {
  const record = entity === "campaign" ? getCampaign(id) : canvasResource(id);
  if (!record) throw new Error("Message not found.");
  const snapshot = entity === "campaign" ? (() => { const c = record as CampaignRecord; return { name: c.name, subject: c.subject, body: c.body, audience: c.audience, conversion: c.conversion, schedule: c.schedule, channel: c.channel, config: c.config }; })() : { name: record.name, data: (record as ResourceRecord).data };
  return createHash("sha256").update(JSON.stringify(canonical(snapshot))).digest("hex");
}
export function messageApprovalContext(entity: ApprovalEntity, id: string) {
  const record = entity === "campaign" ? getCampaign(id) : canvasResource(id);
  if (!record) return null;
  const data = "config" in record ? record.config : record.data;
  const workspaceId = String(data.workspaceId ?? "local");
  const teamIds = Array.isArray(data.teamIds) ? data.teamIds.filter((id): id is string => typeof id === "string") : [];
  const settings = listResources("approval-workflow").find(row => String(row.data.workspaceId ?? "local") === workspaceId)?.data;
  const exempt = entity === "campaign" && "channel" in record && ["api", "transactional"].includes(record.channel);
  const required = !exempt && settings?.[entity === "campaign" ? "campaignApproval" : "canvasApproval"] === true;
  const fingerprint = approvalFingerprint(entity, id);
  const current = listResources("approval-requests").find(row => row.data.entity === entity &&
    row.data.entityId === id && row.data.fingerprint === fingerprint && row.data.sections !== undefined);
  return {required, workspaceId, teamIds, name: record.name, fingerprint, current};
}

function assertWorkspaceApproval(entity: ApprovalEntity, id: string) {
  const context = messageApprovalContext(entity, id);
  if (!context?.required) return;
  if (!context.current || approvalStatus(entity, objectValue(context.current.data.sections) as SectionDecisions) !== "Approved")
    throw new Error("Approve every section of the current version in Summary before launching.");
}

function workspaceRateLimited(timestamp:string,pending=0,workspaceId='local') {
  return canvasWorkspaceRateLimited(db(),workspaceId,timestamp,pending);
}

function frequencyCappingSnapshotWithLabels(snapshot: ReturnType<typeof frequencySnapshot>) {
  const mmsEnabled = listSubscriptionGroups({ channel: "SMS", status: "Active" }).some(group =>
    group.capabilities?.mms && audienceSubscriptionGroupWorkspace(group.id) === snapshot.workspaceId);
  return { ...snapshot, capabilities: { ...snapshot.capabilities, smsChannelLabel: mmsEnabled ? "SMS/MMS/RCS" as const : "SMS" as const } };
}
export function getFrequencyCappingSnapshot(workspaceId='local'){
  return frequencyCappingSnapshotWithLabels(frequencySnapshot(db(),workspaceId));
}
export function saveFrequencyCapping(input:unknown,expectedUpdatedAt:unknown,workspaceId='local'){
  return workspaceTransaction(()=>{
    const result=saveFrequencySettings(db(),input,expectedUpdatedAt,workspaceId);
    audit('workspace',workspaceId,'frequency_capping_updated',{rules:result.settings.rules.length});
    return frequencyCappingSnapshotWithLabels(result);
  });
}
export function reserveFrequencyDispatch(context:FrequencyDispatch){
 const priorityOrderAt=context.priorityJobId&&context.entityType==='canvas'
  ?canvasPriorityEnteredAt(context.entityId,context.userId,context.dispatchId.split(':')[0])
  :context.priorityOrderAt;
 const request={...context,priorityOrderAt};
 return reserveDispatch(db(),request,request.priorityJobId?until=>priorityCandidateRows(request,until):undefined);
}
export function finishFrequencyDispatch(context:FrequencyDispatch,sent:boolean){return finishDispatch(db(),context,sent);}
export function prepareEmailMessage(message: { id?: string; subject?: string; body?: string; config?: Record<string, unknown> }, userId: string, kind: "campaign" | "test" | "seed", custom?: Record<string, unknown>, linkUserId = userId) {
  const user = getUser(userId); const profile = { ...user?.attributes, user_id: user?.id, subscribed: user?.subscribed, first_name: user?.firstName, email: user?.email, country: user?.country, ...custom };
  const deploymentHost = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  const base = (process.env.BRAZE_PUBLIC_URL ?? (deploymentHost ? `https://${deploymentHost}` : "http://localhost:3100")).replace(/\/$/, "");
  const trackingScope={nodeId:message.config?.canvasNodeId??message.config?.nodeId,canvasRunId:message.config?.canvasRunId,test:kind==='test',seed:kind==='seed',runtimeDispatchId:message.config?.runtimeDispatchId,decisioning:message.config?.decisioning};
  const subscriptionIdentity = { userId: linkUserId, previewOnly: kind === "test" && !linkUserId, expiresAt: Date.now() + 30 * 86400000 };
  const unsubscribe = createResource({ type: "email-subscription-token", name: "Email subscription link", data: { ...subscriptionIdentity, campaignId: message.id, ...trackingScope, action: "unsubscribe" } });
  const optIn = createResource({ type: "email-subscription-token", name: "Email opt-in link", data: { ...subscriptionIdentity, action: "optIn" } });
  const unsubscribeUrl = `${base}/email/subscription/${unsubscribe.id}`, optInUrl = `${base}/email/subscription/${optIn.id}`;
  const preferences = getEmailPreferences().data;
  const workspaceId=String(message.config?.workspaceId??(user?userProfileWorkspace(user):'local'));
  const workspace = emailWorkspaceLiquid(workspaceId);
  if(message.config?.__contentBlocks)workspace.contentBlocks=message.config.__contentBlocks as typeof workspace.contentBlocks;
  if (kind === "campaign") {
    const names = [...new Set([...JSON.stringify(message).matchAll(/\{%\s*promotion_code\s+['"]([^'"]+)['"]/g)].map(match => match[1]))];
    for (const name of names) {
      const list = listResources("promotion-codes").find(r => r.name === name && r.status !== "Archived"&&String(r.data.workspaceId??'local')===workspaceId);
      if (!list) throw new Error(`Promotion code list ${name} was not found.`);
      const allocations = listResources("promotion-code-allocations").filter(r => r.data.listId === list.id);
      const existing = allocations.find(r => r.data.userId === userId);
      const code = existing?.data.code ?? (list.data.codes as string[] ?? []).find(code => !allocations.some(r => r.data.code === code));
      if (!code) throw new Error(`Promotion code list ${name} is exhausted.`);
      if (!existing) createResource({ type: "promotion-code-allocations", name, status: "Assigned", data: { listId: list.id, userId, code, campaignId: message.id } });
      workspace.promotionCodes = { ...workspace.promotionCodes, [name]: [String(code)] };
    }
  }
  const attachments=((message.config?.emailAttachments??[]) as Array<{name:string;url:string;mime?:string;content?:string;size?:number}>).map(file=>{const id=/^\/api\/message-assets\/([^/?]+)$/.exec(file.url)?.[1],asset=id?getResource(id):null;return asset?.type==="message-assets"?{...file,mime:String(asset.data.mime),size:Number(asset.data.size),content:String(asset.data.base64)}:file;});
  if(String(message.body).includes("nps_url")){const token=createResource({type:"nps-token",name:"NPS response",data:{campaignId:message.id,userId:linkUserId,expiresAt:Date.now()+30*86400000}});Object.assign(profile,{nps_url:`${base}/api/messages/nps?token=${token.id}`});}
  return compileWorkspaceEmail(message, preferences, { profile, kind, attachments, unsubscribeUrl, optInUrl, pixelUrl: `${base}/api/email-tracking/${unsubscribe.id}?event=opened`, render: source => resolveLiquidPreview(source, { ...profile, unsubscribe_url: unsubscribeUrl, unsubscribe_link: unsubscribeUrl, optin_url: optInUrl, opt_in_url: optInUrl }, "en", workspace, true), trackLink: (url, alias) => {
    const existing = listResources("link-aliases").find(row => row.name === alias && row.data.campaignId === message.id);
    const nodeTracking=kind==='campaign'&&typeof message.id==='string'&&typeof trackingScope.canvasRunId==='string'&&
      typeof trackingScope.runtimeDispatchId==='string'&&canvasDecisioningFact(workspaceId,message.id,trackingScope.canvasRunId,userId,'email').runtimeDispatchId===trackingScope.runtimeDispatchId;
    if(existing?existing.status!=='Active':!nodeTracking)return url;
    const token = createResource({ type: "email-tracking-token", name: alias, data: { userId: linkUserId, campaignId: message.id,...trackingScope, alias, url, expiresAt: Date.now() + 30 * 86400000 } });
    return `${base}/api/email-tracking/${token.id}?event=clicked`;
  } });
}


export function listCampaignWorkspaces():Array<{id:string;name:string;current:boolean}>{
 return [{id:"local",name:"Local workspace",current:true},...listResources("workspaces").filter(row=>row.status!=="Archived"&&row.id!=="local").map(row=>({id:row.id,name:row.name,current:false}))];
}
export function copyCampaignToWorkspace(id:string,targetWorkspaceId:string){
 const campaign=getCampaign(id);if(!campaign)throw new Error("Campaign not found.");
 const target=listCampaignWorkspaces().find(workspace=>workspace.id===targetWorkspaceId);if(!target)throw new Error("Choose an existing local workspace.");
 const config=withoutWebhookCredentialIds(campaign.config);for(const key of ["apiIdentifier","publicId","createdAt","createdBy","lastEditedBy","conversionsLocked","monitoring","approval","approvalFingerprint"])delete config[key];
 config.workspaceId=target.id;config.copiedFrom={campaignId:id,workspaceId:campaign.config.workspaceId??"local"};
 config.frequencyCategoryId="";if(config.delivery)config.delivery={...objectValue(config.delivery),frequencyCategoryId:""};
 const copy=upsertCampaign({...campaign,id:uid("cmp"),name:`${campaign.name} (Copy)`,status:"Draft",sent:0,config});
 audit("campaign",copy.id,"copied_to_workspace",{user:"Local user",category:"Workspace",before:{sourceCampaignId:id},after:{workspaceId:target.id}});
 return copy;
}
export function getCampaignMonitoring(id:string):CampaignMonitoring{
 if(!getCampaign(id))throw new Error("Campaign not found.");
 const record=getResource(`campaign-monitor:${id}`),alerts=listResources("campaign-monitor-alerts").filter(row=>row.data.campaignId===id);
 return {...defaultCampaignMonitoring(),...record?.data,configured:Boolean(record),localOnly:true,alerts:alerts.map(row=>({id:row.id,createdAt:row.updatedAt,...row.data}))} as CampaignMonitoring;
}
export function saveCampaignMonitoring(id:string,input:unknown){
 if(!getCampaign(id))throw new Error("Campaign not found.");
 if(!input||typeof input!=="object"||Array.isArray(input))throw new Error("Provide Campaign monitoring settings.");
 const value=input as Record<string,unknown>;
 if(typeof value.lowerEnabled!=="boolean"||typeof value.upperEnabled!=="boolean"||!Array.isArray(value.channels)||["lowerDuration","lowerThreshold","upperDuration","upperThreshold"].some(key=>typeof value[key]!=="number"||!Number.isFinite(value[key])))throw new Error("Provide booleans, numeric durations and thresholds, and notification channels.");
 const monitor:CampaignMonitoring={lowerEnabled:value.lowerEnabled,lowerDuration:Number(value.lowerDuration),lowerThreshold:Number(value.lowerThreshold),upperEnabled:value.upperEnabled,upperDuration:Number(value.upperDuration),upperThreshold:Number(value.upperThreshold),channels:[...new Set(value.channels)] as CampaignMonitoring["channels"]};
 monitor.emptyFields=Array.isArray(value.emptyFields)?value.emptyFields.filter((field):field is NonNullable<CampaignMonitoring['emptyFields']>[number]=>typeof field==='string'&&['lowerDuration','lowerThreshold','upperDuration','upperThreshold'].includes(field)&&!monitor[field.startsWith('lower')?'lowerEnabled':'upperEnabled']):[];
 const issues=campaignMonitoringIssues(monitor);if(issues.length)throw new Error(issues.join(" "));
 const before=getCampaignMonitoring(id),timestamp=now();
 db().prepare("INSERT INTO resources VALUES (?, 'campaign-monitoring', ?, 'Active', 'Local Campaign volume monitoring', ?, ?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json,updated_at=excluded.updated_at").run(`campaign-monitor:${id}`,id,timestamp,JSON.stringify({...monitor,localOnly:true}));
 audit("campaign",id,"monitoring_updated",{user:"Local user",category:"Monitoring",before:{lowerEnabled:before.lowerEnabled,upperEnabled:before.upperEnabled,channels:before.channels},after:monitor});
 return evaluateCampaignMonitoring(id);
}
export function evaluateCampaignMonitoring(id:string,at:Date|string=new Date()){
 const campaign=getCampaign(id);if(!campaign)throw new Error("Campaign not found.");
 const monitor=getCampaignMonitoring(id),time=at instanceof Date?at:new Date(at);if(!Number.isFinite(time.getTime()))throw new Error("Choose a valid monitoring evaluation time.");
 if(!monitor.lowerEnabled&&!monitor.upperEnabled)return monitor;
 for(const side of ["lower","upper"] as const){
  if(!monitor[`${side}Enabled`])continue;const duration=monitor[`${side}Duration`],threshold=monitor[`${side}Threshold`],since=new Date(time.getTime()-duration*60000).toISOString();
  const rows=db().prepare("SELECT id,user_id,event_type,created_at,data_json FROM message_events WHERE campaign_id=? AND created_at>=? AND created_at<=? AND event_type IN ('sent','delivered','impression','impressed')").all(id,since,time.toISOString()) as Array<{id:string;user_id:string;event_type:string;created_at:string;data_json:string}>;
  const count=realCampaignEvents(rows.map(row=>({...row,data:parseJson<Record<string,unknown>>(row.data_json,{})}))).filter(row=>row.event_type==="delivered"||row.event_type==="impression"||row.event_type==="impressed").length;
  const breached=side==="lower"?count<threshold:count>threshold,key=`campaign-monitor-alert:${id}:${side}:${Math.floor(time.getTime()/(duration*60000))}`;
  if(breached&&!getResource(key))db().prepare("INSERT INTO resources VALUES (?, 'campaign-monitor-alerts', ?, 'Recorded', 'Local alert; no external notification dispatched', ?, ?)").run(key,`${campaign.name} ${side} volume`,time.toISOString(),JSON.stringify({campaignId:id,condition:side,count,threshold,duration,channels:monitor.channels,localOnly:true,notificationStatus:"recorded_locally",evaluatedAt:time.toISOString()}));
 }
 const record=getResource(`campaign-monitor:${id}`);if(record)db().prepare("UPDATE resources SET data_json=? WHERE id=?").run(JSON.stringify({...record.data,evaluatedAt:time.toISOString()}),record.id);
 return getCampaignMonitoring(id);
}
export function getCampaignAnalytics(id:string,input:{from?:string;to?:string}={}){
 const campaign=getCampaign(id);if(!campaign)return null;
 const end=input.to??now().slice(0,10),start=input.from??new Date(Date.now()-29*86400000).toISOString().slice(0,10);
 if(!analyticsDateRange(start,end).length)throw new Error("Choose a valid date range of at most 366 days.");
 const rows = db().prepare(`
   SELECT e.id, e.user_id, e.event_type, e.created_at, e.data_json, COALESCE(entry.channel, e.channel) AS channel
   FROM message_events e
   LEFT JOIN message_events entry ON e.event_type = 'conversion' AND e.channel IN ('multichannel','operator')
     AND entry.id = json_extract(e.data_json, '$.entryEventId') AND entry.campaign_id = e.campaign_id AND entry.user_id = e.user_id
   WHERE e.campaign_id = ? AND e.created_at >= ? AND e.created_at < ?
   ORDER BY e.created_at, e.id
 `).all(id, `${start}T00:00:00.000Z`, new Date(new Date(`${end}T00:00:00.000Z`).getTime() + 86400000).toISOString()) as Array<{
   id: string; user_id: string; event_type: string; created_at: string; data_json: string; channel: string;
 }>;
 const logs=db().prepare("SELECT id,action,created_at,detail_json FROM audit_log WHERE entity_type='campaign' AND entity_id=? ORDER BY created_at DESC,id DESC").all(id) as Array<{id:string;action:string;created_at:string;detail_json:string}>;
 const changes=logs.map(row=>{const detail=parseJson<Record<string,unknown>>(row.detail_json,{});return{id:row.id,createdAt:row.created_at,user:String(detail.user??"Local user"),category:String(detail.category??"Campaign activity"),action:row.action,before:detail.before??null,after:detail.after??(Object.keys(detail).length?detail:null)};});
 const audience=estimateConfiguredAudience(campaign);
 const stored=campaignOptimizationEnabled(campaign)?savedCampaignOptimization(id):undefined;
 const optimization=stored&&stored.signature===campaignOptimizationSignature(campaign)
   ? JSON.parse(stored.snapshot_json) as CampaignOptimizationSnapshot : undefined;
 const experiment=getCampaignExperiment(db(),id);
 const winningVariant=experiment?campaignExperimentView(db(),experiment,JSON.parse(experiment.draft_json) as CampaignRecord,now()):undefined;
 return {campaign,optimization,winningVariant,events:rows.map(({data_json,...row})=>({...row,data:parseJson<Record<string,unknown>>(data_json,{})})),changes,audience:{...audience,channelBreakdown:[{channel:campaign.channel,reachable:audience.reachable,ltv:audience.ltv}]},monitor:evaluateCampaignMonitoring(id)};
}
