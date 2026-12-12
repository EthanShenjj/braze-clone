import "server-only";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import avro from "avsc";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { workspaceTransaction } from "../braze-store";
import { eventCursor, initializeEventFeed, readEventBatch, type WorkspaceDataEvent } from "./event-feed";
import { DataPlatformError, type DataPlatformConfig } from "./model";
import { platformEnvironment } from "./snowflake";
import { assertLease, type DataJob } from "./store";
import type { PreparedBatch } from "./warehouse-sync";

type Config = Extract<DataPlatformConfig, { kind: "currents" }>;
type Destination = { bucket: string; region: string; prefix: string; ownerAccount: string };
type Batch = {
  id: string; workspace_id: string; config_id: string; from_sequence: number; through_sequence: number;
  object_key: string; destination_hash: string; object_hash: string; created_at: string; row_count: number;
  delivered_at: string | null;
};

export type ObjectWriter = (destination: Destination, key: string, bytes: Buffer, checksum: string) => Promise<void>;
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");

const eventSchema: avro.Schema = {
  name: "WorkspaceEvent",
  namespace: "local.braze.currents.v1",
  type: "record",
  fields: [
    { name: "sequence", type: "long" },
    { name: "dataset", type: "string" },
    { name: "event_id", type: "string" },
    { name: "event_type", type: "string" },
    { name: "user_id", type: "string" },
    { name: "occurred_at", type: "string" },
    { name: "owner_id", type: "string" },
    { name: "channel", type: "string" },
    { name: "details", type: "string" },
  ],
};

export function s3Destination(workspace: string): Destination {
  const config = platformEnvironment("BRAZE_DATA_S3", workspace);
  if (!config) throw new DataPlatformError("Configure a Currents S3 destination for this workspace on the server.", 503);
  const { bucket, region, ownerAccount } = config;
  const prefix = config.prefix ?? "currents";
  if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
    typeof region !== "string" || !/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(region) ||
    typeof ownerAccount !== "string" || !/^\d{12}$/.test(ownerAccount) ||
    typeof prefix !== "string" || prefix.length > 180 || (prefix && !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(prefix))) {
    throw new DataPlatformError("The workspace S3 bucket, prefix, region, or owner account is invalid.", 503);
  }
  return { bucket, region, ownerAccount, prefix };
}

export async function encodeCurrents(events: WorkspaceDataEvent[], batchId: string) {
  const syncMarker = Buffer.from(sha(batchId).slice(0, 32), "hex");
  const encoder = new avro.streams.BlockEncoder(eventSchema, { syncMarker, codec: "null" });
  const chunks: Buffer[] = [];
  encoder.on("data", chunk => chunks.push(Buffer.from(chunk)));
  await pipeline(Readable.from(events), encoder);
  return Buffer.concat(chunks);
}

function statusCode(error: unknown) {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
}

export const writeS3Object: ObjectWriter = async (destination, key, bytes, checksum) => {
  const s3 = new S3Client({ region: destination.region, maxAttempts: 2 });
  const args = { Bucket: destination.bucket, Key: key, ExpectedBucketOwner: destination.ownerAccount };
  try {
    try {
      await s3.send(new PutObjectCommand({
        ...args, Body: bytes, ContentType: "application/avro", Metadata: { sha256: checksum },
        IfNoneMatch: "*", ChecksumSHA256: Buffer.from(checksum, "hex").toString("base64"),
      }), { abortSignal: AbortSignal.timeout(20000) });
    } catch (error) {
      if (statusCode(error) !== 412) throw error;
      const existing = await s3.send(new HeadObjectCommand({ ...args, ChecksumMode: "ENABLED" }),
        { abortSignal: AbortSignal.timeout(12000) });
      if (existing.ChecksumSHA256 !== Buffer.from(checksum, "hex").toString("base64") || existing.ContentLength !== bytes.byteLength) {
        throw new DataPlatformError("The existing S3 object has a different checksum. Resolve the object collision before retrying.", 409);
      }
    }
  } catch (error) {
    if (error instanceof DataPlatformError) throw error;
    throw new DataPlatformError("S3 did not confirm the Currents object. Check the destination credentials, bucket policy, and region.", 502);
  } finally {
    s3.destroy();
  }
};

function selected(events: WorkspaceDataEvent[], config: Config) {
  return events.filter(event => (!config.since || event.occurred_at >= config.since) &&
    (!config.events.length || config.events.includes(event.event_type)));
}

async function verifyAndWrite(batch: Batch, config: Config, upload: ObjectWriter) {
  const destination = s3Destination(batch.workspace_id);
  if (sha(JSON.stringify(destination)) !== batch.destination_hash) {
    throw new DataPlatformError("The saved destination changed. Restore the original S3 configuration before retrying.", 409);
  }
  const events = selected(readEventBatch(batch.workspace_id, batch.from_sequence, batch.through_sequence), config);
  const data = await encodeCurrents(events, batch.id);
  if (events.length !== batch.row_count || sha(data) !== batch.object_hash) {
    throw new DataPlatformError("The durable Currents batch no longer matches its manifest.", 409);
  }
  await upload(destination, batch.object_key, data, batch.object_hash);
}

export async function prepareCurrents(job: DataJob, config: Config, at: string, upload: ObjectWriter): Promise<PreparedBatch> {
  const db = initializeEventFeed(), after = eventCursor(job.cursor);
  let batch = db.prepare("SELECT * FROM workspace_data_currents_batches WHERE config_id=? AND workspace_id=? AND from_sequence=?")
    .get(job.id, job.workspace_id, after) as Batch | undefined;
  if (!batch) {
    const destination = s3Destination(job.workspace_id);
    const page = readEventBatch(job.workspace_id, after);
    const through = page.slice(0, 100).at(-1)?.sequence ?? after;
    const events = selected(page.slice(0, 100), config);
    if (!events.length) return { rows: 0, cursor: String(through), more: page.length > 100 };
    const id = sha(JSON.stringify([job.workspace_id, job.id, after, through]));
    const key = [destination.prefix, job.id, `${after + 1}-${through}-${id.slice(0, 12)}.avro`].filter(Boolean).join("/");
    const contents = await encodeCurrents(events, id);
    batch = workspaceTransaction(() => {
      assertLease(db, job);
      db.prepare(`INSERT INTO workspace_data_currents_batches
        (id,workspace_id,config_id,from_sequence,through_sequence,object_key,destination_hash,object_hash,created_at,row_count)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, job.workspace_id, job.id, after, through, key, sha(JSON.stringify(destination)), sha(contents), at, events.length);
      return db.prepare("SELECT * FROM workspace_data_currents_batches WHERE id=?").get(id) as Batch;
    });
  }

  await verifyAndWrite(batch, config, upload);
  const { id, row_count: rows, through_sequence: through } = batch;
  return {
    rows, cursor: String(through), more: readEventBatch(job.workspace_id, through).length > 0,
    commit() { db.prepare("UPDATE workspace_data_currents_batches SET delivered_at=? WHERE workspace_id=? AND config_id=? AND id=?")
      .run(at, job.workspace_id, job.id, id); },
  };
}

export function currentsBatches(job: DataJob) {
  return (initializeEventFeed().prepare(`SELECT id,object_key,created_at,row_count,delivered_at FROM workspace_data_currents_batches
    WHERE workspace_id=? AND config_id=? ORDER BY created_at DESC, id LIMIT 30`).all(job.workspace_id, job.id) as Batch[])
    .map(batch => ({ id: batch.id, objectKey: batch.object_key, createdAt: batch.created_at, rowCount: batch.row_count, deliveredAt: batch.delivered_at }));
}

export async function replayCurrentsBatch(job: DataJob, config: Config, id: string, upload: ObjectWriter) {
  const batch = initializeEventFeed().prepare(`SELECT * FROM workspace_data_currents_batches
    WHERE workspace_id=? AND config_id=? AND id=? AND delivered_at IS NOT NULL`).get(job.workspace_id, job.id, id) as Batch | undefined;
  if (!batch) throw new DataPlatformError("Only delivered batches in this workspace can be replayed.", 404);
  await verifyAndWrite(batch, config, upload);
  return { id, objectKey: batch.object_key, rows: batch.row_count };
}
