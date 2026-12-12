import "server-only";
import { eventCursor, readEventBatch } from "./event-feed";
import { DataPlatformError, type DataPlatformConfig } from "./model";
import type { Warehouse } from "./snowflake";
import { shareSuffix, type DataJob } from "./store";
import type { PreparedBatch } from "./warehouse-sync";

type ShareConfig = Extract<DataPlatformConfig, { kind: "sharing" }>;

export async function prepareShare(job: DataJob, config: ShareConfig, warehouse: Warehouse): Promise<PreparedBatch> {
  if (!warehouse.namespace) throw new DataPlatformError("Configure a Snowflake database and schema for this workspace share.", 503);
  const { database, schema } = warehouse.namespace;
  const namespace = `${database}.${schema}`;
  const suffix = shareSuffix(job.workspace_id, job.id);
  const share = `WORKSPACE_SHARE_${suffix}`, storage = `${namespace}.EVENTS_${suffix}`;
  if (job.request_action === "revoke") {
    await warehouse.execute(`DROP SHARE IF EXISTS ${share}`);
    return { rows: 0, shareState: "Revoked" };
  }
  if (!warehouse.shareAccounts?.includes(config.account)) {
    throw new DataPlatformError("The Snowflake recipient is not on this workspace's same-region account allowlist.", 403);
  }
  const provision = job.request_action === "provision" && job.share_state !== "Provisioned";
  if (provision) {
    await warehouse.execute(`CREATE TABLE IF NOT EXISTS ${storage} (
      DATASET VARCHAR NOT NULL, EVENT_ID VARCHAR NOT NULL, EVENT_TYPE VARCHAR NOT NULL,
      USER_ID VARCHAR NOT NULL, OCCURRED_AT VARCHAR NOT NULL, OWNER_ID VARCHAR, CHANNEL VARCHAR, DETAILS VARIANT,
      PRIMARY KEY (DATASET,EVENT_ID))`);
    await warehouse.execute(`CREATE SHARE IF NOT EXISTS ${share}`);
    await warehouse.execute(`GRANT USAGE ON DATABASE ${database} TO SHARE ${share}`);
    await warehouse.execute(`GRANT USAGE ON SCHEMA ${namespace} TO SHARE ${share}`);
    for (const dataset of config.datasets) {
      const view = `${namespace}.${dataset.toUpperCase()}_${suffix}`;
      await warehouse.execute(`CREATE SECURE VIEW IF NOT EXISTS ${view} AS
        SELECT EVENT_ID,EVENT_TYPE,USER_ID,OCCURRED_AT,OWNER_ID,CHANNEL,DETAILS FROM ${storage} WHERE DATASET='${dataset}'`);
      await warehouse.execute(`GRANT SELECT ON VIEW ${view} TO SHARE ${share}`);
    }
    await warehouse.execute(`ALTER SHARE ${share} SET ACCOUNTS = ${config.account}`);
    // Mark provisioned separately so recovery only replays the idempotent batch merge.
    return { rows: 0, more: true, shareState: "Provisioned" };
  }

  const prior = eventCursor(job.cursor), page = readEventBatch(job.workspace_id, prior);
  const events = page.slice(0, 100).filter(event => config.datasets.includes(event.dataset));
  if (events.length) {
    await warehouse.execute(`MERGE INTO ${storage} target
      USING (SELECT value:dataset::VARCHAR AS DATASET, value:event_id::VARCHAR AS EVENT_ID,
        value:event_type::VARCHAR AS EVENT_TYPE, value:user_id::VARCHAR AS USER_ID, value:occurred_at::VARCHAR AS OCCURRED_AT,
        value:owner_id::VARCHAR AS OWNER_ID, value:channel::VARCHAR AS CHANNEL, PARSE_JSON(value:details::VARCHAR) AS DETAILS
        FROM TABLE(FLATTEN(INPUT=>PARSE_JSON(?)))) source
      ON target.DATASET=source.DATASET AND target.EVENT_ID=source.EVENT_ID
      WHEN NOT MATCHED THEN INSERT (DATASET,EVENT_ID,EVENT_TYPE,USER_ID,OCCURRED_AT,OWNER_ID,CHANNEL,DETAILS)
      VALUES (source.DATASET,source.EVENT_ID,source.EVENT_TYPE,source.USER_ID,source.OCCURRED_AT,source.OWNER_ID,source.CHANNEL,source.DETAILS)`,
      [JSON.stringify(events)]);
  }
  return { rows: events.length, cursor: String(page.slice(0, 100).at(-1)?.sequence ?? prior), more: page.length > 100 };
}
