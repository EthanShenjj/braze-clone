# Campaign, native messaging and warehouse rollout

The persistent deployment in [the self-hosted guide](self-hosted-sqlite.md) runs Campaign experiments, transactional email, Snowflake data jobs, Currents delivery and scheduled engagement reports. The Canvas worker runs these queues on the same persistent database. The on-demand warehouse and report routes also use that database. Use a separate database and credentials for staging.

## Control access

Set `BRAZE_PUBLIC_URL` to the HTTPS dashboard origin. Set `BRAZE_WORKSPACE_SESSION_SECRET` to a dedicated random value of at least 32 characters. `BRAZE_WORKSPACE_FEATURE_ACCESS` is an array of grants. Each grant contains a lowercase SHA-256 `tokenHash` and a `workspaces` object whose values are arrays of allowed scopes. Provision independent tokens for different operators and integrations.

| Scope | Access |
| --- | --- |
| `messaging.send` | Native transactional sends and activity operations |
| `messaging.manage` | Sender management and protected campaign event import |
| `data.read` | Workspace connector and query results |
| `data.write` | Workspace connector and query configuration and operations |
| `data.pii` | Explicitly scoped Snowflake PII queries |
| `reports.read` | Protected workspace reporting |
| `reports.schedule` | Create and run scheduled email reports |

Browser panels exchange the operator token for a one-hour signed same-origin session. Integration requests present the token as a bearer credential. Change or remove its grant to revoke access immediately. Store provider secrets in deployment configuration and supply references in connection settings. The new delivery and reporting APIs do not require exposing tokens to end users or putting them in client bundles.

## Verify Campaign behavior

Publish a test Campaign with two authored variants and a test audience with enough recipients for both the sample and the remaining send. Pick a channel and its optimization event, set an experiment duration and choose the fallback. Verify that initial recipients get the assigned variant, that no reserved users are sent before the observation window, and that a subsequent worker pass sends the winning variant to the remaining eligible recipients. Preview-only results do not count as evidence. Two-sided Pearson tests are used for the single-send significance decision when all expected counts are at least five. Fallback is visible in analytics.

For recurring or triggered Campaigns select continuous optimization or stop at confidence before starting. Older Campaigns without an explicit setting retain continuous optimization. The local stop rule evaluates deterministic Beta-posterior draws after three days of valid evidence and saves the outcome. Tests should include a cohort with little difference, one with a decisive winner, and a fixed control group. Use a fresh Campaign to start a new experiment after a winner is frozen.

The message log distinguishes accepted, delivered and device-reported events. Compare those statuses to provider logs and to the actual test devices. For a provider timeout with an unknown result, reconcile the dispatch before any manual retry. A processing interruption in a single-send experiment preserves completed work and flags an unresolved dispatch for review.

## Verify warehouse and reports

Use a dedicated read-only Snowflake source role, an independent read-only query role and a tightly scoped publisher role. Configure a test S3 prefix and a same-region Snowflake consumer account. First check that a source update with a repeated timestamp but different source ID imports once, and that restarting the worker keeps the committed checkpoint. Next verify a Connected Source membership and an API-triggered Canvas message using a bound warehouse event reference. Only the reference is stored as Canvas entry properties. The worker reads personalization data when preparing the message.

Confirm that Currents writes Avro to the test prefix, that replay uses the same object key and event IDs, and that a share grants only the expected secure views to the test consumer. Verify that revoking the consumer's access is effective. Run a saved query, refresh a SQL Segment Extension, then compare report counts with controlled test events.

Set `BRAZE_REPORT_FROM_EMAIL` to a verified Resend sender and `BRAZE_REPORT_RESEND_API_KEY` to the deployment credential. Create a schedule with an explicit test email recipient, verify the timezone and attachment, and check the report run's provider status. Pause the schedule after staging verification.
