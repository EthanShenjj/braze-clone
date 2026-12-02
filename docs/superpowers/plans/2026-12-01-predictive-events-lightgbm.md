# Predictive Events LightGBM Implementation Plan

> For agentic workers: use superpowers:subagent-driven-development or superpowers:executing-plans. The user explicitly requested implementation with LightGBM; continue through verification without another approval round.

**Goal:** Implement the documented Predictive Events workflow backed by real LightGBM training and reusable workspace-scoped scores.
**Architecture:** Next.js UI/API and SQLite coordinate versioned models/jobs/scores; a Node worker calls an isolated Python LightGBM process. Existing audience SQL consumes the published score generation. Persistent self-hosting runs both background workers; Vercel reports its execution limitation.
**Tech Stack:** Next.js 16, React 19, Node 22.22.3, SQLite, Python 3.11+, official LightGBM.
**Spec:** `docs/superpowers/specs/2026-12-01-predictive-events-design.md`

## Global Constraints

- Actual LightGBM binary GBDT; no fabricated scores or model metrics.
- 1–60 whole days; 5 concurrent full models, 1 preview; production default minimum 3,500 distinct positive users.
- Demo synthetic records are isolated and cannot be used in audience filters; Preview cannot target users or schedule score refreshes.
- Timestamped features precede labels; mature labels, independent validation and no identity features.
- Atomic generation publication; workspace/revision/lease checks; missing scores are null.
- UI English; repository's existing components and CSS; preserve catalog prediction routes.
- Do not publish or push automatically as part of this feature implementation.

## Review Focus

- Stale jobs / concurrent archive must not publish scores.
- Unscored, foreign-workspace and preview users must not pass numerical filters.
- Too few samples / missing Python / unavailable worker must produce actionable errors.
- Full Filter first-window validation must keep users disjoint and state its validation mode.
- Retries and restarts must not duplicate generations or create concurrent scheduler jobs.

## Interfaces

`lib/predictive-model.ts` defines `PredictiveDefinition`: `{eventType:'purchase'|'custom'|'order',eventName:string,windowDays:number,audience:AudienceGroup[],fullFilter:boolean,schedule:{frequency:'daily'|'weekly',hour:number,minute:number,weekday:number,timeZone:string}}`.

Models contain `{id,workspaceId,name,description,mode:'full'|'preview'|'demo',status:'Draft'|'Collecting'|'Training'|'Active'|'Failed'|'Archived',definition,updatedAt,createdAt,lastTrainedAt,lastScoredAt,nextScoreAt,nextTrainAt,generationId,error,scoreCount}` plus optional analytics metadata.

`GET /api/predictive-events?workspaceId=...` -> `{models,events,runtime:{available,persistent,error?},capabilities:{maxActive,minPositive,canEdit}}`.
`POST /api/predictive-events` creates a draft from `{workspaceId,name,description,definition,mode}`.
`GET /api/predictive-events/:id?workspaceId=...` -> `{model,analytics,jobs}`; analytics contains `{buckets:[{min,max,count}],categories:{low,medium,high},quality,auc,correlations,validationMode}`.
`PATCH /api/predictive-events/:id` saves `{workspaceId,name,description,definition,expectedUpdatedAt}`.
`POST /api/predictive-events/check` accepts `{workspaceId,definition}` -> `{eligible,positive,negative,canBuild,warnings,needsCollection}`.
`POST /api/predictive-events/:id/actions` accepts `{workspaceId,action,expectedUpdatedAt,minScore?,maxScore?}`; actions: build, retrain, refresh, archive, restore, create-segment, create-campaign.
`POST /api/predictive-events/run` explicitly processes bounded pending work; normal GET is read-only.
`GET /api/predictive-events/:id/export?workspaceId=...` returns CSV.

Pure store exports (no import of braze-store): `initializePredictive(db)`, `predictionRuleSQL(db,rule,values,workspaceId):string|undefined`, `getPredictiveUserScores(db,workspaceId,userId)`.
Root adds `predictiveDatabase():DatabaseSync` to braze-store; `predictionRuleSQL` receives the normal audience rule, returns a SQL expression for `event_likelihood_score` / `event_likelihood_category` using `rule.params.predictionId`, and pushes any placeholders into values.

### Task 1: Training, persistence, API and background execution

Ownership: `lib/predictive-*.ts`, `scripts/predictive*`, `requirements-predictive.txt`, `app/api/predictive-events/**`, backend/Python tests.

- [x] Write failing tests for actual LightGBM serialization/prediction, timestamp leakage, invalid windows, workspace isolation, quotas and generation publishing.
- [x] Implement Python JSON train/predict protocol using official LightGBM, bounded resources and plain-text model artifacts.
- [x] Implement SQLite model/job/score store and scoped service over existing event/audience records.
- [x] Implement API, demo path, state transitions, readiness, Full Filter collection, separate retraining/scoring schedules and restartable worker.
- [x] Verify with real LightGBM and temporary databases. Report exact commands, failures and any spec gaps.

### Task 2: Native UI and navigation

Ownership: `app/ui/predictive-events*`, dashboard/navigation/menu wiring and supporting capability card.

- [x] Add native and canonical routes without intercepting existing recommendation detail routes.
- [x] Build list, five-step editor, data checks, draft save, training/error/collection state, analytics histogram/range selection, settings, actions and export.
- [x] All charts and counts consume actual API data; current selection and its estimates remain consistent. Poll pending jobs, disclose unavailable execution, never auto-run on GET.
- [x] Verify browser flow using isolated demo model and refresh; test route restoration.

### Task 3: Audience and user profile integration

Ownership: audience catalog/schema/editor, braze-store glue, audience-user detail/profile view, integration tests.

- [x] Add score/category catalog entries and prediction selector shared by existing consumers.
- [x] Invoke pure SQL resolver in configuredAudienceRuleSQL; reject unavailable or foreign models and preserve null semantics.
- [x] Add workspace-scoped published model scores to the user profile.
- [x] Verify segment, campaign preview and Canvas paths share the same evaluator and scores; verify no accidental sends.

### Task 4: Packaging, end-to-end checks and review

Ownership: package scripts, Dockerfile/Compose/ignore settings, deployment docs, final review fixes.

- [x] Install pinned official Python packages in an isolated environment; add Python/OpenMP support to self-hosted image and predictive worker service.
- [x] Run relevant Node/Python tests, TypeScript, production build and broader regression once; report any unrelated failures.
- [x] Run HTTP/browser demo workflow and a real-history test model; verify persisted artifact reload and score/category filtering.
- [x] Fresh review of implementation against the design and explicit LightGBM requirement; fix material findings and rerun relevant checks.

## Execution ledger

- Ruling: user's instruction to implement with LightGBM authorizes proceeding with the existing design, replacing the proposed custom tree engine with the official Python library.
- Ruling: use the existing feature branch/workspace; do not discard the previously prepared design. Backend responsibility may be delegated to one implementer while the root handles disjoint frontend/integration files; no concurrent implementation subagents.
- Ruling: leave changes uncommitted for review; this request does not require another production deployment.


## Completed verification

- Full Node regression: 751/751 passed, with PREDICTIVE_PYTHON pointing to the isolated LightGBM environment.
- Python protocol: 3/3 passed using official LightGBM4.6.0.
- TypeScript: passed. Production Turbopack build: passed; external Python spawn is explicitly excluded from static tracing and its .py script is explicitly included.
- Canvas regression: 246/246 passed, including existing runtime behaviors after shared SQL integration.
- Production HTTP smoke: created a demo, processed its actual LightGBM job, read400published scores, selected5users in75<=score<80 and exported400CSVrows.
- Browser: five-step creation, actual training, exact range selection, persisted analytics, failed-build draft adoption/retry and validation evidence verified.
- Fresh read-only review completed; all material findings and the manual-job outcome notice were fixed in one coordinated pass with regression coverage.
- Docker Compose schema/shared-volume/worker wiring validated. Docker daemon is unavailable; container image startup was not executed.
- Generated temporary Next.js type/config paths restored; implementation remains uncommitted on the original feature branch.
