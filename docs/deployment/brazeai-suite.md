# BrazeAI Suite — local runtime and operations

This implementation reconstructs the public workflows in the existing clone. It does not change entitlements in a Braze account or reproduce proprietary Braze model weights. Model results and reports come from retained workspace data and actual local algorithms.

| Capability | Local algorithm | Result |
| --- | --- | --- |
| Predictive Churn | LightGBM binary classifier | Risk of meeting the configured churn definition in the next1–60days |
| Predictive Events | LightGBM binary classifier | Probability of a purchase, order or custom event in the prediction window |
| AI Personalized | PyTorch CPU two-tower embeddings and MLP with negative sampling | Individual catalog rankings with chronological validation |
| Most Popular | Six calendar months of valid interaction counts | Global popular ranking |
| Most Recent | Last interaction per user/item, deduplicated | Per-user recent ranking |
| Trending | Recent14days versus preceding56days | Growing interaction activity |
| Decisioning Studio Go | Contextual LinUCB with10% epsilon exploration | Authored email action selection for genuine clicks |
| Decisioning Studio Pro | Same contextual learner with additional features/actions/objectives | Business-outcome action selection across Email,SMS,Push,IAM and no-send |

The neural architecture, Trending smoothing and contextual policy are transparent local choices. They are not claims about Braze's private implementation. Trending requires at least5recent interactions and uses `((recent/14+1)/(prior/56+1))*log1p(recent)`.

## Start locally

Use Node22.22.3 and Python3.11or later. Set up a Python environment and install the actual model dependencies:

```sh
python3 -m venv .venv-predictive
.venv-predictive/bin/python -m pip install -r requirements-predictive.txt
.venv-predictive/bin/python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.9.0
.venv-predictive/bin/python -m pip install -r requirements-recommendation.txt
export PREDICTIVE_PYTHON="$PWD/.venv-predictive/bin/python"
export ML_PYTHON="$PREDICTIVE_PYTHON"
export BRAZE_DATABASE_PATH="$PWD/.data/braze-local.sqlite"
export MESSAGE_DELIVERY_ENABLED=false
```

Start each process in a separate terminal with those environment variables:

```sh
npm run dev -- --hostname 127.0.0.1 --port 3100
npm run canvas:worker
npm run ml:worker
npm run decisioning:worker
```

The ML worker processes one bounded batch from each domain serially; a failed job does not prevent the other domains from progressing. The separate Decisioning worker can dispatch while neural training runs. The existing `predictive:worker` command remains available for a prediction-only installation; do not run it alongside the composite ML worker unless you intentionally want additional prediction consumers.

Both workers support `--once`, `--limit 1`, `--workspace-id ID` and `--health-file PATH`. One-shot passes default to a process-specific file by appending `.once-<pid>` to the daemon health path. Specify a separate file with `--health-file` when you need a fixed location. `--once --at ISO` sets the data cutoff for prediction. Prediction leases always use the current clock. The live Decisioning message adapter refuses to send under a materially different clock.

For daemons, `--health-check` verifies readiness and `--liveness-check` checks that the process is alive and the heartbeat is current. Starting and degraded workers can be alive while unready. The dashboard reports readiness from the persisted daemon heartbeat, with detailed failures available in worker logs. A stopped or stale worker is displayed as offline.

## Open the features

- Analytics → Predictive Churn: `/analytics/predictive-churn?workspace=local`.
- Analytics → Predictive Events: `/analytics/predictive-events?workspace=local`.
- Content → Item Recommendations: `/content/item-recommendations?workspace=local`.
- AI Decisioning: `/decisioning_studio/agents/local`.

Each work area retains the selected workspace. Legacy recommendation detail URLs and the existing Events routes continue to work. An old generic recommendation or decisioning placeholder does not become a trained, active model automatically.

## Predictions

Churn uses five steps: basics, churn definition, audience, score update schedule and build. Combine presence/absence rules with AND/OR over a1–60day window. Supported sources are sessions, purchases, orders, custom events and timestamped uninstall observations. Users already meeting the complete definition at the scoring cutoff are excluded. Features precede the cutoff; labels come from the following mature window.

Full Filter Mode snapshots the eligible audience and waits one outcome window. Initial validation uses a user-disjoint holdout. A real Churn build requires100training examples per class and20independent validation examples per class. Events keeps its existing3,500positive quality gate. These gates are implementation choices, not account entitlement checks.

Score refresh and retraining are separate. Models retrain every14days. Churn supports daily, weekly and monthly score schedules with IANA time zones; short months clamp the selected day. Preview and synthetic demo models cannot target real users. A demo still trains the real LightGBM engine in an isolated population.

Use published full-model scores in Campaigns, Segments and Canvas paths. Event scores and Churn Risk Score enforce the corresponding model kind. Missing scores remain NULL, including excluded groups. A profile shows the current model/version and score. Exports and historical outcomes retain generation identity, including an empty scored population.

SDK sessions carry `source:session`. An SDK custom event defaults to `source:custom`, even if its name resembles a native event. Explicit `source:order` and `source:uninstall` preserve native observations. Bulk tracking accepts `row.time`; invalid timestamps roll back the batch. A mutable uninstall boolean cannot supply a historical uninstall label.

## Recommendations

Create a recommendation, choose a scoped catalog and optional Selection, select one of the four algorithms, then map an interaction source to the catalog item ID. Purchase objects, custom events and order product arrays are distinct sources. Order arrays can use `products[].product_id`. Legacy ambiguous `purchase_event` drafts require an explicit mapping before building.

Build publishes a version and ranking generation after successful validation. Personalized and Most Recent lists use eligible popular items for cold starts or short lists, up to30items. AI-only prior-interaction exclusion, current catalog contents, stock configuration and Selection filters apply at consumption time. A legitimate cold start may fall back; a failed or archived model may not render a referenced message. An unrelated unavailable model does not affect a message that never references it.

Free allows one model per type, weekly user refresh and monthly retraining. Local Pro allows100per type, daily user refresh and weekly retraining. The workspace capability is deployment-controlled: `BRAZE_RECOMMENDATION_PLAN=free` sets a default, and `BRAZE_RECOMMENDATION_WORKSPACE_PLANS` accepts a JSON map of workspace IDs to `free` or `pro`. Configure the same values on Web and workers. A model draft cannot raise its workspace quota. Existing active models continue serving after a downgrade; new activations must fit the new limit. Popular and Trending refresh on rebuild. Statistical engines do not require a neural runtime. Neural training persists safe weights, vocabularies and preprocessing; it reports held-out Recall@K,NDCG@K,coverage and fallback facts.

The Email and SMS personalization selectors insert the official product recommendation object. The same object renders in Push and IAM:

```liquid
{% assign items = {{product_recommendation.${Top Picks}}} %}
{% for item in items %}
  {{ item.name }}
{% endfor %}
```

The standard Liquid form is `{% assign items = product_recommendation["MODEL_ID"] %}`. Use a model ID to keep templates stable through renames. A sampled dispatch stores its ordered item IDs, catalog and ranking generation. The same dispatch keeps those items across refreshes and rebuilds. A retry stops if a requested item no longer qualifies under the current catalog, stock or Selection rules, or if an older record cannot verify the original items.

## Decisioning

Create a Go or Pro agent, choose its Segment, provide authored creative actions, configure delivery preferences, save a draft and promote it. Launch uses the immutable published configuration. Saving an edit does not change the live policy until promotion.

Go uses fixed frequency, allowed local days/hours, repeat-content guards and authored subject/CTA/image/body alternatives. It learns from mail engagement and content features. Its reward is a genuine click within24hours. Pro adds first-party attributes, prediction scores, CSV/JSON batch features, channels, offers/items, costs/budgets, active dates and no-send actions. Pro supports binary event conversion, single-currency revenue and a configured numeric event property over a1–60day outcome window.

Default comparison is80%AI/20%Random, with at least5%Random. Both cohorts receive actions under the same guards. Audience or split changes start a new comparison epoch. Go reporting uses unique genuine clickers divided by all eligible members of the daily cohort; a zero comparison rate yields unavailable uplift. Recent days remain provisional. Pending outcomes are not treated as negative before maturity.

Decision logs retain context, candidate actions, chosen action/probability, configuration/policy versions, dispatch identity and reward maturity. Feedback must correlate to a real accepted dispatch. Bot, machine, test, unsubscribe and duplicate feedback do not train the real policy. The explicitly selected simulator uses an isolated demo agent and synthetic feedback only. No-send uses a fixed zero message-attributable reward baseline and records zero delivery exposures. Organic untreated value is outside this local attribution model.

Offer IDs identify authored offers in the published action bank. Use `catalogId:itemId`, or an unqualified item ID when it is unique in the workspace. Item eligibility checks the current catalog, stock settings and data provenance at promotion and dispatch. Authored messages can use `{{event_properties.${offer_id}}}` and `{{event_properties.${item_id}}}`. The latter resolves the canonical item ID.

A missing prediction remains null in the decision log and fails numeric action eligibility rules. The policy can use a configured default to score other eligible actions. Dispatch rotates among agents with due work independently of the planning scan.

The native executor rechecks subscriptions, reachability, suppression, global control and frequency caps. With external delivery disabled, email/SMS/push messages are prepared and are not counted as accepted exposures. An available IAM waits for a genuine SDK receipt. Authored creative campaigns cannot be manually launched as ordinary audience-wide Campaigns.

A Canvas Decisioning destination enrolls the user idempotently while the source journey continues. Segment membership can reference the local Decisioning agent through its persisted members.

### Decisioning Studio Go

In **Email creative library**, start with a blank creative or import an email template, Campaign variant or Canvas email step from the selected workspace. Imports are editable snapshots. Supply subject, CTA and image alternatives independently. Each creative combination is available in the agent's allowed sending hours. Review the generated count before promotion. The limit is 256 actions per configuration, including combinations with sending hours. The repeat guard treats the same creative at different hours as the same content.

Use `{{ decisioning.cta_text }}`, `{{ decisioning.cta_url }}` and `{{ decisioning.image_url }}` to place options in the body. Without a corresponding placeholder, the executor appends that selected CTA or image. Promotion reuses learned state for unchanged actions when the audience, split and learning context remain compatible. An outcome from an earlier publication retains its original attribution.

The email performance panel uses the UTC send-date range and reports accepted sends, recorded deliveries, unique opens and clicks per send, bounces, unsubscribes and complaints by cohort. The learning report uses audience-based rates and the 24-hour genuine-click outcome. Email provider acceptance counts as a send. Providers can post subsequent delivery, bounce and complaint facts to `POST /api/decisioning/:id/email-receipts` using a workspace bearer token. Configure `BRAZE_DECISIONING_EMAIL_RECEIPT_TOKENS` as a JSON map of workspace IDs to names of server-side token environment variables. The body fields are `workspaceId`, `dispatchId`, `eventId` and `type` (`delivered`, `hard_bounce`, `soft_bounce` or `complained`). Provider retries reuse the original `eventId`.

### Decisioning Studio Pro

Set an action's destination to an active API-triggered Campaign or Canvas in the same workspace, with a matching message channel. The published action retains the destination ID. The native executor uses the destination's own audience, eligibility, subscriptions and delivery settings. A Canvas enrollment keeps the destination's routing and timing. Only an actual message on the bound channel is attributable to the decision. Canvas uses its own content and can also execute steps on other channels. The native email/SMS link and IAM receipt paths verify click provenance. For Push, use a business event or revenue objective when using a bound destination.

Authored and bound messages can reference `offer_id`, `item_id`, `decision_id` and `dispatch_id` via Campaign `api_trigger_properties` or Canvas `canvas_entry_properties`. Keep the dispatch ID when recording downstream business events for precise attribution. Each finalized outcome retains the action, destination, dispatch, version and cohort identifiers.

Configure a warehouse source on the Web and ML worker processes using the same server-side settings. `BRAZE_DECISIONING_FEATURE_SOURCES` maps workspace IDs to an HTTPS adapter configuration. For example:

```sh
export BRAZE_DECISIONING_FEATURE_SOURCES='{"local":{"name":"Warehouse","url":"https://data.example.test/features","tokenEnv":"BRAZE_DECISIONING_WAREHOUSE_TOKEN","intervalMinutes":60}}'
export BRAZE_DECISIONING_OUTCOME_TOKENS='{"local":"BRAZE_DECISIONING_EXPORT_TOKEN"}'
```

Supply the named secrets through the deployment environment. In Pro, create Warehouse feature mappings from source fields to local feature keys, promote and launch the configuration. The ML worker syncs due agents. The detail page also shows the sync state and provides a manual sync. The adapter receives a bearer-authenticated GET with `workspaceId`, `agentId`, `limit` and a `cursor` when continuing. Its JSON response contains `rows`, `nextCursor` and optional `hasMore`. Each row contains `userId`, `observedAt` (ISO time) and `values` (a map of mapped source fields to numbers or null). Newer observations replace older ones. A null value will use the mapped default at decision time.

Pull finalized outcomes with `GET /api/decisioning/:id/outcomes?workspaceId=local&cursor=0&limit=100` and the workspace export credential. Save `nextCursor` after consuming each page, including pages with no visible rows, and use `hasMore` to continue. The HTTPS feature adapter and outcome export can run with a warehouse or ingestion service chosen by the deployment operator.

## Containers and persistence

`compose.yaml` defines Web, Canvas worker, ML worker and Decisioning dispatch worker on the same named SQLite volume. The Web/dispatch `runtime` target contains LightGBM; the separate `ml-runtime` target adds CPU PyTorch. Model state, versions, generations, queues, scores, ranking seeds, membership, dispatch/reward facts and heartbeats persist in the shared database. Keep the entire database, its WAL and shared storage together when taking an operational backup.

```sh
docker compose config
docker compose up --build -d
docker compose logs -f ml-worker decisioning-worker
```

Set provider credentials and explicitly enable delivery only when ready to send. Pure serverless deployment does not provide the persistent disk or long-lived workers this implementation requires.

## Public references

- [Create a Churn Prediction](https://www.braze.com/docs/user_guide/brazeai/predictive_suite/predictive_churn/creating_a_churn_prediction)
- [Create an Event Prediction](https://www.braze.com/docs/user_guide/brazeai/predictive_suite/predictive_events/creating_an_event_prediction)
- [Item Recommendations](https://www.braze.com/docs/user_guide/brazeai/item_recommendations/)
- [Use Recommendations](https://www.braze.com/docs/user_guide/brazeai/item_recommendations/using_recommendations)
- [Decisioning Studio Go Setup](https://www.braze.com/docs/user_guide/brazeai/decisioning_studio_go/setup)
- [Decisioning Studio Go Creative Setup](https://www.braze.com/docs/user_guide/brazeai/decisioning_studio_go/creative_setup)
- [Decisioning Studio Go Reporting](https://www.braze.com/docs/user_guide/brazeai/decisioning_studio_go/reporting)
- [Decisioning Studio Pro Orchestration Setup](https://www.braze.com/docs/user_guide/brazeai/decisioning_studio/orchestration_setup)
- [Decisioning Studio Pro Multi-channel Scenarios](https://www.braze.com/docs/user_guide/example_library/decisioning_studio/multi_channel)

Acceptance commands and their observed results are recorded separately in the verification report. No test result or container startup is implied by this manual.
