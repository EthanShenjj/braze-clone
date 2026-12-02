# BrazeAI Suite implementation plan

Spec: `docs/superpowers/specs/2026-12-01-brazeai-suite-design.md`. The user approved implementation of all milestones. Use subagent-driven-development for serial backend implementation tasks, root-owned UI/integration, scoped task reviews and final broad review. No commits/deployment.

## Global Constraints

Actual algorithms and persisted facts; workspace isolation; no future leakage; no demo-to-real targeting/learning; null prediction semantics; idempotent jobs/feedback/dispatch; current-clock lease fencing; global frequency/quiet/subscription guards; GET read-only; no fake readiness or sends. Preserve existing Events behavior and all baseline changes. English UI. No subagents spawned by implementers/reviewers. At most one implementation subagent runs at a time, with root handling disjoint UI/glue.

### Task 1: Churn backend and compatible prediction foundation

Ownership: lib/predictive-*.ts, app/api/predictive-events/**, app/api/predictive-churn/**, scripts/predictive* and Churn/backend tests. No root UI, braze-store, catalog, navigation or packaging edits.

Read this task with the spec Churn/shared invariants. Add optional definition.churn and a migrated predictive_models.kind column default'event', expose model.kind. Preserve old Event definition serialization/metadata-only edits; old models keep IDs/versions/scores. Existing service/API defaults remain Events; new Churn API matches Events list/check/create/detail/save/actions/run/export contracts and filters kind. New kind never accesses the other API's models. Score SQL adds churn_risk_score and rejects wrong-kind models.

Exact UI interface: export ChurnDefinition={operator:'AND'|'OR',rules:Array<{id:string,action:'do'|'do_not',eventType:'session'|'purchase'|'order'|'custom'|'uninstall',eventName:string}>}; defaultChurnDefinition():PredictiveDefinition retains required legacy eventType/eventName base fields plus churn. PredictiveDefinition.schedule adds frequency'monthly' and optional monthDay, otherwise old shape unchanged. Create input.kind?'event'|'churn'; listPredictiveEvents(workspaceId,kind='event'); checkPredictiveData infers Churn from definition.churn. Model.kind returns'event'|'churn'. Pure listPredictiveModels optional kind filter; root targeting/profile chooses model.kind. Keep feature schema compatible for old Event artifacts. Churn features may reuse base RFM/history; labeling and active eligibility must evaluate composite past/future windows at their correct timestamps. Normal and snapshot labels/backtests must all support absence, composite rules and true source identity.

Write RED tests first for migration/Event stability, do/do_not and mixed groups, already-churned exclusion, timestamps/uninstall, 100/20 class gates, monthly+IANA schedule, Churn API scope/actions, null risk targeting, snapshot holdout and actual LightGBM Churn artifact reload. Run existing predictive suite with explicit PREDICTIVE_PYTHON. Report signatures/commands, changes, RED→GREEN evidence and any concerns to the provided report path. Do not commit.

### Task 2: Four recommendation engines and scoped APIs

Ownership: lib/recommendation-{model,data,store,service,engine}.ts, scripts/recommendation*, requirements-recommendation.txt, app/api/recommendations/** and recommendation backend/Python tests. Root owns existing braze-store exports/cookies consumers, Liquid/composers, UI, workers composite, Docker/package.

Implement all recommendation behavior from spec with actual PyTorch two-tower learning, chronological validation, safe artifacts, statistical rankings, local Trending formula, exact source/property mapping including order arrays, catalog/Selection filtering, popular fallback and repeatable top30 sampling. Reuse resources type'recommendations' and existing record envelope {id,name,status,description,updatedAt,data}, adding dedicated versions/jobs/generations/rank tables. Scoped server source is authoritative for execution; retain cookie recovery only as an explicit draft path, never executable models. Legacy no-workspace records belong to local. Existing record IDs retained. CRUD/list/check/build/refresh/archive/restore/export, preview and analytics, Free/Pro schedules/limits, scoped user lookup. No time-consuming work in GET.

Use lib/ml-common.ts root-provided bounded Python JSON protocol/HTTP/scope/revision/transaction utilities. Export processRecommendationWork({at?,limit?,workspaceId?,workerId?}) for composite ML worker, and read-only recommendationRuntime() from persisted worker heartbeat plus actual engine health. Expose a pure synchronous resolveRecommendationItems(db,workspaceId,reference,userId,{dispatchId?,limit?,mode?}) for root Liquid integration: return catalog-field objects, source/version/generation metadata, enforce mode/scope/status/failed-training and stable dispatch seed. Do not throw for other unreferenced models. Confirm concrete API schemas early with root before writing broad UI-facing code.

Tests first: four algorithms produce distinct real rankings; actual neural serialization/reload and held-out metrics; no future/source/workspace/demo leakage; boundary filter/stock/removal and exclusion; fallback versus failure; retries stable; quotas/leases/restarts; API conflicts and old drafts. Report exact signatures and verification. Do not commit.

### Task 3: Go/Pro decisioning backend and learning

Ownership: lib/decisioning-{model,data,store,service,engine}.ts, scripts/decisioning*, app/api/decisioning/**, requirements-decisioning.txt if needed and decisioning backend/Python tests. Root owns braze-store membership/Canvas hooks, generic workspace-service intercept, UI/editors, composite worker, packaging.

Implement the spec's shared contextual LinUCB+epsilon0.1, Go/Pro capability separation, stable AI/Random cohorts and epochs, published config/action snapshots, current-time schedules/eligibility/budgets/repetition/quiet guards, real dispatch correlation and mature idempotent learning. Separate processDecisioningWork(dispatch/schedule) from processDecisioningLearning for root ML worker. Existing ai-decisioning resources migrate to editable Draft with legacyConfiguration preserved; never auto-activate old generic placeholders. No mandatory WORKSPACE_AI_ENDPOINT.

Store facts in own workspace-scoped tables (members,decision/exposure/reward/policy snapshots, daily cohort counts,jobs/config versions). Pure store exports for root: initializeDecisioning(db), enrollDecisioningMember(db,workspaceId,agentId,userId,sourceKey,at), decisioningMembershipSQL(db,agentId,values,workspaceId):predicate string. Reference other existing models/catalogs by scoped IDs with explicit adapters. Root will integrate existing message executor; provide dispatchDecision(input) adapter boundary so tests can verify accepted versus rejected/prepared/delivered faithfully, not fabricate sends. API list/create/detail/save/promote/actions/check/preview/members/features(batch CSV/JSON)/feedback/reports. Confirm exact schemas and guard/executor adapter with root early.

Tests RED→GREEN for individualized contextual policy improvement on fixed seeded feedback (not global winner), real safe state reload, null/pending maturity, fake/bot/unsub rejection, dedup/retries/archive/revision, cohorts/denominators and zero baseline, channel opt-in/quiet/frequency constraints, member recursion and Canvas enrollment contract, Pro custom features/objectives/action banks, actual API errors and no cross-workspace/demo contamination. Report exact interfaces and verification. Do not commit.

### Task 4: Root UI, navigation and existing module integration

Root ownership: app/ui, navigation/audience/catalog schemas, braze-store bridge, email-liquid and composers, existing workspace-service, cross-module UI/integration tests. While each backend is implemented, finish the matching frontend against agreed schema.

Shared prediction UI adds Churn mode/five steps/monthly and risk semantics; all data/analytics use APIs. Content adds recommendation list/detail/three-step setup/event mapping/user preview/model and fallback metrics; preserve legacy recommendation routes. Dedicated Decisioning list/Go+Pro config flows/live draft promotion and Performance/Preferences/Decision Log; authored content slots, features and Action Bank editors, direct Canvas membership, real reported learning state. English native layout/CSS, accessible fields, existing unsaved/version conflict flow. Runtime availability and failed operations actionable. Compose inserters and product_recommendation assignment work in actual rendering, failed unreferenced models do not break other messages. UI and API preserve current scopes and old IDs.

Write focused failing route/schema/behavior tests before glue changes; browser verify all eight capabilities using isolated datasets, real training and explicitly isolated simulator. Preserve source account read-only. No arbitrary synthetic values in product charts.

### Task 5: Root workers, packaging, manuals and end-to-end verification

Root ownership: lib/ml-common.ts, scripts/ml-worker.mjs, package/Docker/Compose/requirements consolidation, docs and cross-module tests. Python3.11+/Node22.22.3; existing .venv-predictive has LightGBM and inherits installed Torch/safetensors. Probe actual versions before installing. Heavy CPU Torch dependencies go in ML runtime, not serverless bundle. Explicit Python script tracing and supported Turbopack spawn ignore.

Composite ML worker serially/fairly processes prediction/recommendation/policy-learning batches with isolated errors. Independent Decisioning worker dispatches without waiting for heavy model training. Persist shared-volume health and documented start commands. Test actual APIs/artifacts/rendering/feedback and durable restart; full Node/Python regressions once after integrations, tsc/build and Docker Compose/startup if daemon available. Restore temporary Next-generated config paths and report actual container limitations. Finish fresh whole-change review, material fixes and covering tests; keep changes uncommitted as approved.
