import type { DatabaseSync } from "node:sqlite";
import { emptyExperimentVariants, winningVariantSettings, type ExperimentVariant, type WinningVariantResult } from "./campaign-experiment.ts";
import type { MessageDraft } from "./campaign-shared.ts";

export type CampaignExperiment = {
  id: string;
  campaign_id: string;
  started_at: string;
  scheduled_close_at: string;
  closed_at: string | null;
  state: "Testing" | "Rolling out" | "Completed" | "Paused" | "Cancelled";
  draft_json: string;
  result_json: string | null;
};
export type CampaignExperimentDelivery = { experimentId: string; phase: "sample" | "rollout"; variantId: string };
export type ExperimentMember = { user_id: string; group_name: "sample" | "holdout" | "reserve"; variant_id: string | null };

export function initializeCampaignExperiments(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS campaign_experiments (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL UNIQUE, started_at TEXT NOT NULL,
      scheduled_close_at TEXT NOT NULL, closed_at TEXT, state TEXT NOT NULL,
      draft_json TEXT NOT NULL, result_json TEXT
    );
    CREATE TABLE IF NOT EXISTS campaign_experiment_members (
      experiment_id TEXT NOT NULL, user_id TEXT NOT NULL, group_name TEXT NOT NULL,
      variant_id TEXT, released INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (experiment_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS campaign_experiment_release
      ON campaign_experiment_members(experiment_id, group_name, released, user_id);
    CREATE INDEX IF NOT EXISTS campaign_experiment_jobs
      ON resources(json_extract(data_json,'$.experimentId'), status, json_extract(data_json,'$.phase'))
      WHERE type='campaign-jobs' AND json_extract(data_json,'$.experimentId') IS NOT NULL;
  `);
}

export function getCampaignExperiment(db: DatabaseSync, id: string) {
  return db.prepare("SELECT * FROM campaign_experiments WHERE campaign_id=?").get(id) as CampaignExperiment | undefined;
}

export function experimentFacts(db: DatabaseSync, experiment: CampaignExperiment, draft: MessageDraft, until: string) {
  const metric = winningVariantSettings(draft).metric;
  const variants = emptyExperimentVariants(draft);
  const rows = db.prepare(`
    WITH facts AS (
      SELECT id, user_id, event_type, created_at,
        COALESCE(json_extract(data_json,'$.runtimeDispatchId'), json_extract(data_json,'$.attributes.dispatchId'), json_extract(data_json,'$.attributes.runtimeDispatchId')) AS dispatch_id,
        json_extract(data_json,'$.entryEventId') AS entry_id, json_extract(data_json,'$.conversionIndex') AS conversion_index
      FROM message_events WHERE campaign_id=? AND channel=? AND created_at>=? AND created_at<=?
        AND event_type IN ('accepted','delivered','sent','impression','impressed','opened','clicked','conversion')
        AND COALESCE(json_extract(data_json,'$.simulated'),0)=0 AND COALESCE(json_extract(data_json,'$.test'),0)=0
        AND COALESCE(json_extract(data_json,'$.seed'),0)=0 AND COALESCE(json_extract(data_json,'$.bot'),0)=0
        AND COALESCE(json_extract(data_json,'$.filtered'),0)=0 AND COALESCE(json_extract(data_json,'$.attributes.machine'),0)=0
    ), exposures AS (
      SELECT f.id,f.user_id,f.created_at,f.dispatch_id,j.data_json
      FROM facts f JOIN resources j ON j.id=f.dispatch_id AND j.type='campaign-jobs'
      WHERE json_extract(j.data_json,'$.experimentId')=? AND json_extract(j.data_json,'$.phase')='sample'
        AND f.event_type IN ('accepted','delivered','sent','impression','impressed')
    )
    SELECT m.variant_id AS variantId, COUNT(*) AS assigned,
      SUM(EXISTS(SELECT 1 FROM exposures e WHERE e.user_id=m.user_id)) AS sent,
      SUM(EXISTS(
        SELECT 1 FROM exposures e JOIN facts f ON f.user_id=e.user_id AND f.created_at>=e.created_at
        WHERE e.user_id=m.user_id AND f.event_type=?
          AND ((f.event_type='conversion' AND f.conversion_index=0 AND f.entry_id=e.id)
            OR (f.event_type<>'conversion' AND f.dispatch_id=e.dispatch_id))
      )) AS responded
    FROM campaign_experiment_members m WHERE m.experiment_id=? AND m.group_name='sample'
    GROUP BY m.variant_id
  `).all(experiment.campaign_id, draft.channel, experiment.started_at, until, experiment.id, metric, experiment.id) as
    Array<{variantId:string;assigned:number;sent:number;responded:number}>;
  return variants.map(row => {
    const facts = rows.find(item => item.variantId === row.id);
    return facts ? { ...row, assigned: facts.assigned, sent: facts.sent, responded: facts.responded } : row;
  });
}

export function campaignExperimentView(db: DatabaseSync, experiment: CampaignExperiment, draft: MessageDraft, at: string) {
  const closed = experiment.result_json ? JSON.parse(experiment.result_json) as { result: WinningVariantResult; variants: ExperimentVariant[] } : null;
  const groups = db.prepare(`SELECT group_name,COUNT(*) AS count FROM campaign_experiment_members WHERE experiment_id=? GROUP BY group_name`)
    .all(experiment.id) as Array<{group_name:string;count:number}>;
  const delivery = db.prepare(`SELECT e.event_type AS event,COUNT(DISTINCT e.user_id) AS count FROM message_events e
    WHERE e.campaign_id=? AND json_extract(e.data_json,'$.campaignExperimentId')=?
       AND json_extract(e.data_json,'$.campaignExperimentPhase')='rollout'
    GROUP BY e.event_type`).all(experiment.campaign_id, experiment.id) as Array<{event:string;count:number}>;
  return {
    id: experiment.id, state: experiment.state, settings: winningVariantSettings(draft), startedAt: experiment.started_at,
    closeAt: experiment.closed_at ?? experiment.scheduled_close_at, result: closed?.result ?? null,
    variants: closed?.variants ?? experimentFacts(db, experiment, draft, at),
    groups: Object.fromEntries(groups.map(row => [row.group_name, row.count])),
    delivery: Object.fromEntries(delivery.map(row => [row.event, row.count])),
  };
}
