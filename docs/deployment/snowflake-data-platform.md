# Snowflake and S3 data platform

Use the persistent SQLite deployment. The web service and background worker share the same database file. Give both services the workspace’s Snowflake configuration and give the worker access to the S3 destination. The workspace worker discovers enabled jobs and processes at most a bounded batch per configuration per pass.

The dashboard uses a workspace access token from `BRAZE_WORKSPACE_FEATURE_ACCESS` and signs browser sessions with `BRAZE_WORKSPACE_SESSION_SECRET`. Grant `data.read` for workspace access and SELECT query runs. Grant `data.write` for saved configurations, scheduling, and job requests. Grant both scopes plus `data.pii` to export with Currents, provision a share, or use the separately configured PII query role. Revocation requires read and write access.

## Snowflake workspace connections

Set `BRAZE_DATA_SNOWFLAKE` to a server-side JSON object keyed by workspace ID. This example illustrates the `source` and `query` connection structure.

```json
{
  "warehouse-sandbox": {
    "source": {
      "account": "myorg-sandbox",
      "user": "BRAZE_SANDBOX_SOURCE",
      "privateKeyEnv": "BRAZE_DATA_SNOWFLAKE_KEY_SANDBOX_SOURCE",
      "warehouse": "BRAZE_SANDBOX_WH",
      "database": "BRAZE_SANDBOX",
      "schema": "INGESTION",
      "role": "BRAZE_SANDBOX_SOURCE_READER"
    },
    "query": {
      "account": "myorg-sandbox",
      "user": "BRAZE_SANDBOX_QUERY",
      "privateKeyEnv": "BRAZE_DATA_SNOWFLAKE_KEY_SANDBOX_QUERY",
      "warehouse": "BRAZE_SANDBOX_WH",
      "database": "BRAZE_SANDBOX",
      "schema": "MASKED",
      "role": "BRAZE_SANDBOX_QUERY_READER"
    }
  }
}
```

Set each referenced variable to an RSA private key in PEM format with at least 2048 bits, and register its public key on the corresponding Snowflake service user. For encrypted keys, add `passphraseEnv` referencing a server variable with the prefix `BRAZE_DATA_SNOWFLAKE_PASSPHRASE_`. For regional account locators, set `account` to the account’s hostname prefix and optionally override the JWT identifier with `jwtAccount`. The connector uses the Snowflake SQL API over HTTPS with signed, short-lived JWTs. [Snowflake key-pair authentication](https://docs.snowflake.com/en/developer-guide/sql-api/authenticating)

Create separately scoped service users with a custom role and no default secondary roles. Give the source user `USAGE` on its warehouse, database and schemas, and `SELECT` on the specific ingestion and Connected Source relations. Give the normal query user `SELECT` on approved masked or non-PII views. An optional `pii` entry uses the same connection structure but a distinct service user granted access to approved unmasked views. Avoid granting write privileges, stages, procedures, or external functions to either query user. SQL queries and SQL Segment Extensions also have row, byte and time limits. [Snowflake access control](https://docs.snowflake.com/en/user-guide/security-access-control-overview)

For sharing, add a `share` connection with the same fields and an `accounts` array of approved same-region recipient identifiers in `ORGANIZATION.ACCOUNT` format. Use a dedicated empty schema. The role needs `CREATE SHARE`, `MANAGE SHARE TARGET`, `CREATE TABLE` and `CREATE VIEW` for the schema, access to its warehouse, and the ability to grant `USAGE` on the database/schema to the share. Provisioning creates a private backing table and grants access to the selected secure views. Use the displayed share name to create the database in the consumer account. Revocation drops the Snowflake share. The provider’s private backing objects stay available for re-provisioning and operator-managed retention. [Snowflake direct shares](https://docs.snowflake.com/en/user-guide/data-sharing-gs) · [Snowflake share target privileges](https://docs.snowflake.com/en/sql-reference/sql/alter-share)

## Source contracts

Cloud Data Ingestion uses a fully qualified table or view with a UTC `TIMESTAMP_NTZ(9)` update column and a stable string row ID. The default names are `UPDATED_AT` and `SOURCE_ID`. Rows at the same timestamp must have unique stable IDs. A two-minute source delay gives recent commits time to settle. The source must publish rows in cursor order after this delay. Backfilled rows with timestamps behind a committed cursor need a new integration or a source view that exposes their actual update time.

| Sync | Default source fields |
| --- | --- |
| User profiles | `EXTERNAL_ID` and any supported profile fields, such as `EMAIL`, `FIRST_NAME`, `COUNTRY` and an `ATTRIBUTES` object |
| Custom events | `EXTERNAL_ID`, `NAME`, optional `EVENT_TIME` and `PROPERTIES` object |
| Purchases | `EXTERNAL_ID`, `PRODUCT_ID`, `PRICE`, optional `QUANTITY`, `CURRENCY`, `EVENT_TIME` and `PROPERTIES` |
| Catalog items | `ITEM_ID` or the stable row ID, optional `NAME`, `FIELDS` object and boolean `DELETED` |
| Deactivation requests | `EXTERNAL_ID`. The app marks existing profiles pending deletion and unreachable and records a tombstone for later warehouse profile upserts. This workflow does not erase historical or personal data. |

A custom column mapping is a JSON object keyed by local field name, with the Snowflake column as its value. Custom events and purchases use stable, immutable source event IDs and require an existing profile in the same workspace. Catalog sync requires an existing catalog. A failed page rolls back native changes, receipt markers and checkpoint updates together. Correct the source data or column mapping and retry the same job. An on-demand job with additional pages remains queued for the next worker pass.

A Connected Source membership view returns `EXTERNAL_ID`. A refresh stores only the derived ID membership. Select the source in an audience filter under Segment Extension after the first successful refresh. The app does not create profiles from membership data.

A Connected Source Canvas stream uses the same timestamp and stable ID contract. It returns `EXTERNAL_ID` and exposes an `EVENT_CONTEXT` object. Select an active API-triggered Canvas in the same workspace. The poller persists the source and event reference after accepting an event for an existing user. Supported asynchronous Canvas message delivery resolves the context from Snowflake with that reference and exposes it as entry properties, such as `{{canvas_entry_properties.offer_code}}`. Keep referenced rows available until the corresponding Canvas deliveries finish. A field from the warehouse is not written to the user’s profile. Membership and Canvas use separate Connected Source configurations.

A SQL Segment Extension in full mode returns `EXTERNAL_ID`. Incremental mode also returns boolean `IS_MEMBER`, UTC `UPDATED_AT`, and stable `SOURCE_ID`. Use a false row to remove a membership. The initial or operator-requested full refresh replaces the set using the most recent change for each ID. A scheduled incremental refresh applies changes in cursor order. Each full refresh accepts up to 20,000 IDs.

Query Builder accepts a single Snowflake SELECT or SELECT with CTEs. Preview returns up to 50 rows. A saved execution stores up to 2,000 rows and supports CSV download. The 25 most recent result sets in each workspace remain available, with older execution metadata retained. The dedicated role determines which columns the query can read.

## S3 Currents destination

Set `BRAZE_DATA_S3` on the server to a JSON map of destinations.

```json
{
  "warehouse-sandbox": {
    "bucket": "braze-currents-sandbox",
    "region": "us-east-1",
    "prefix": "workspace-currents",
    "ownerAccount": "111122223333"
  }
}
```

Use the AWS SDK credential provider chain, such as a workload role. Grant `s3:PutObject` and `s3:GetObject` on the configured prefix. If the bucket uses SSE-KMS, grant the role the required permissions to put the object and verify its checksum through `HeadObject`. The integration confirms the bucket owner, uses conditional object creation and verifies the SHA-256 checksum on retry. It accepts an existing object at the batch key only when the checksum and length match. [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)

The Avro object container stores event IDs, event type, logged time, user IDs, source owner and channel, plus structured delivery or purchase details. The feed excludes records marked as tests, seeds, simulations, filtered traffic or bots and excludes unstructured event properties. The S3 configuration defaults to records written after creation. Set a historical start time to include events at or after that timestamp. Replay verifies or recreates the original object at the same key without advancing the checkpoint. Persist the SQLite database and retain batch objects for the desired replay window.

## Verification with sandbox accounts

1. Configure a scratch workspace ID, SELECT service accounts, an approved recipient and a scratch S3 bucket. Use synthetic users. Run the web and background services on the same persistent database.
2. In Snowflake, create a scratch table or view with two synthetic rows at the same timestamp, each with a different stable ID. Run Cloud Data Ingestion and confirm both users appear. Rerun and confirm zero additional rows. Add a later purchase for one user and verify it appears once.
3. Configure an audience view and a Connected Source Canvas event for a known user. Refresh the membership and verify the audience filter. Start a Canvas with a supported asynchronous delivery using an entry property and confirm that it resolves the Snowflake value. Inspect the target profile to confirm its attributes did not change.
4. Run a SELECT in Query Builder and download its CSV. Confirm the masked role and the PII role see only their granted view results. Refresh a SQL Segment Extension, then add a false membership change and verify the scheduled removal.
5. Produce an event and export a Currents batch. Decode the S3 object and verify expected event IDs. Replay it and verify its key and checksum. Provision the secure share, inspect it from the recipient, then revoke it and verify that access is gone.

The local fixtures use synthetic Snowflake HTTP responses and in-process adapters. They exercise SQL bindings, partition retrieval, transactional checkpoints, scoped memberships, Canvas references, Avro encoding, retries and share orchestration.

```sh
node --experimental-transform-types --test tests/data-platform.test.mjs
```
