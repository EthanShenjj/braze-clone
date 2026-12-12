# Campaign and Engagement reports

## Campaign reports

Use the date filter in Campaign Analytics to select entry dates in UTC. Funnel and retention reports start from recorded production sends, provider acceptance, first impressions, or holdout assignments. Group by variant and holdout across the selected dates or split those cohorts by entry day. Each cohort uses the first entry per user. Funnel steps take tracked event names and count each user once per step in the selected order. The observation window starts at entry and spans 1 to 30 elapsed days.

Retention uses a tracked event, such as `session_start` or `purchase`. Range retention uses day 0, days 1–2, days 3–6, days 7–13, days 14–29, and day 30. Rolling retention counts at and beyond the selected day through the time of report generation. Each denominator includes users whose full interval has elapsed. The CSV includes eligible and completed counts, cohort labels, UTC dates, and report settings. [Braze funnel reports](https://braze.com/docs/user_guide/messaging/canvas/testing_canvases/canvas_funnel_reports), [Braze retention reports](https://www.braze.com/docs/user_guide/analytics/reports/retention_reports)

## Engagement Reports

Use **Report preview** for filtered Campaign and Canvas metrics and CSV downloads. Use **Scheduled emails** to choose message sources, channels, grouping, recipients, the local send time, the IANA time zone, and the number of prior complete local calendar days to report. Weekly schedules can use multiple weekdays. Monthly dates use the last day in shorter months. When clocks skip a time, the send moves forward by the clock change. When a time occurs twice, the first occurrence is used. [Braze engagement reports](https://www.braze.com/docs/user_guide/analytics/reports/engagement_reports)

Each schedule occurrence creates one durable run. The report worker attaches the CSV to an email addressed to the configured recipients. It keeps the request body and idempotency key stable across retries. The history records the provider acceptance ID or the failure and each attempt. Provider acceptance indicates Resend received the submission. [Resend send email API](https://resend.com/docs/api-reference/emails/send-email), [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Staging prerequisites

- Run the dashboard and report worker against the same persistent SQLite database. Set `BRAZE_DATABASE_PATH` to the shared durable database path. The scheduler needs to invoke the report worker at least once per minute for minute-level send times.
- Grant staging operators `reports.read` for previews and exports and `reports.schedule` for scheduled email configuration and history in the intended workspace. The dashboard uses the signed workspace feature session.
- Set `BRAZE_REPORT_RESEND_API_KEY` to a staging Resend sending key and `BRAZE_REPORT_FROM_EMAIL` to an address on a verified sender domain. Use explicitly approved staging recipients to verify inbox delivery.
- To verify without email delivery, use Node 22.22.3 and run `node --experimental-transform-types --test tests/engagement-report.test.mjs`. This test suite replaces the provider request with a fixture and verifies idempotency, acceptance history, and retry behavior.
