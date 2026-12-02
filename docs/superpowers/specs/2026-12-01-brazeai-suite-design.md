# BrazeAI Suite implementation specification

Status: user approved the proposed plan and explicitly requested implementation. No further design-approval gate applies.

## Product and scope

Implement all eight capabilities as runnable local/self-hosted features: Predictive Churn, existing Predictive Events, AI Personalized / Most Popular / Most Recent / Trending recommendations, Decisioning Studio Go and Pro. English UI follows Braze's native patterns. Existing Events implementation and uncommitted source are the starting baseline, not disposable changes.

Reference account observations: Analytics did not expose predictions; Decisioning displayed an empty agent list without a Create action. Unavailable flows are reconstructed from public documentation; private model equivalence is not claimed.

Official references:
- https://www.braze.com/docs/user_guide/brazeai/predictive_suite/predictive_churn/creating_a_churn_prediction
- https://www.braze.com/docs/user_guide/brazeai/item_recommendations
- https://www.braze.com/docs/user_guide/brazeai/item_recommendations/creating_recommendations/ai
- https://www.braze.com/docs/user_guide/brazeai/item_recommendations/using_recommendations
- https://www.braze.com/docs/user_guide/brazeai/decisioning_studio_go/setup
- https://www.braze.com/docs/user_guide/brazeai/decisioning_studio_go/reporting
- https://www.braze.com/docs/user_guide/brazeai/decisioning_studio_go/creative_setup
- https://www.braze.com/docs/user_guide/example_library/decisioning_studio/multi_channel

## Shared invariants

- Actual algorithms, learned artifacts and persisted generations; never invent results, metrics, successful sends or an available worker.
- Scope all profiles, events, catalogs, models, actions, feedback and jobs by workspace. Unscored predictions remain null. Demo history, results and feedback never target or train real users.
- Features precede outcomes; require mature labels and independent validation. Score refresh and model retraining have separate schedules.
- Short SQLite transactions, leases checked against current time, immutable published versions, revision fencing, atomic publication, idempotent jobs/feedback/dispatch. A broken model cannot starve other jobs. GET is read-only.
- Local/self-hosted persistent disk and workers are required. Vercel alone is unavailable for reliable execution. Default external delivery remains off.
- Reuse existing subscriptions, reachability, global frequency caps, quiet hours and message execution. Never use an LLM endpoint as a substitute for prediction/recommendation/decision learning.
- Do not commit, push, publish or deploy automatically. Preserve the current branch and all preexisting source.

## Predictive Churn

Five steps: Basics, Churn Definition, Audience, Update Schedule, Build. Churn definitions combine do/do_not rows with AND/OR, one 1–60-day window, and session/purchase/order/custom/timestamped-uninstall sources. At each cutoff, users who already satisfy the complete definition over the preceding window are ineligible; the future window supplies the label. Do not use today's mutable uninstall flag as a historical event.

LightGBM binary classifier, shared historical features/metrics/artifact pipeline, Full Filter snapshots and user-disjoint first holdout. Default real-data minimums are local quality rules: training100perclass and validation20perclass; they are separate from Events'3500positive threshold. Demo uses isolated synthetic events, actual training and no targeting. Five full / one preview concurrent models per prediction kind. Daily/weekly/monthly scores and independent14day retraining. Risk score, validation, exact ranges, historical matured outcomes, exports, targeting and profile output. Monthly day clamps to the last valid day; IANA/DST scheduling preserves consumed repeated wall times.

## Item Recommendations

List, create/configure, scoped catalog and optional Selection, event source/property mapping, check/build/status, user preview, analytics, archive/restore and retraining. Purchase objects, custom events and order arrays preserve their source identity. Legacy recently_viewed maps to most_recent; ambiguous purchase_event mapping remains an editable draft until confirmed.

Most Popular ranks actual six-month valid interaction counts; Most Recent deduplicates by user/item and sorts last interaction. Trending uses70days split into recent14/prior56, score=((recent/14+1)/(prior/56+1))*log1p(recent), requires recent>=5. Public method is a local approximation, not Braze's private weights.

AI Personalized uses actual PyTorch CPU two-tower embeddings/MLP, dot-product ranking, negative sampling and chronological held-out subsequent interactions. Persist safe weights, vocabularies and preprocessing with each artifact. Report Recall@K,NDCG@K,coverage and popular fallback rate. No fake personalized scores for unseen users. Fill insufficient personalized/recent lists from eligible popular items up to30, deduplicate, apply current catalog/Selection and AI-only exclude-prior-interactions. Selection expressions with dynamic Liquid are not supported for AI training.

Free/Pro capability profiles: free1model/type, weekly user refresh/monthly retraining; pro100/type,daily user refresh/weekly retraining. Global Popular/Trending refresh on rebuild. Local default Pro. Weighted sampling from top30 uses a persisted per-dispatch seed; retries preserve the same selections. Failed training blocks referencing message rendering, while legitimate cold start can use popular fallback. Add official product_recommendation Liquid object/assign compatibility and composer inserters; unused unavailable recommendations do not abort unrelated messages.

## Decisioning Go / Pro

Dedicated list and editors; Configuration,Performance,Preferences,Decision Log. Draft/live configurations require promote; optimistic revisions and publication snapshots. Go uses one Segment, fixed frequency, allowed days/local times, quiet hours, repeat-content guards, authored base creatives and subject/CTA/image variants. Go learning features are mail engagement and resolved authored-content features; custom business attributes are Pro-only.

Shared local contextual bandit: LinUCB with epsilon0.1 exploration, stable exact selection probabilities and persisted model state; user/action interaction features enable different choices for different users. Default AI80/Random20, minimum Random5%; stable cohort until audience/split changes, which starts a new comparison epoch. Random receives content under the same guards/frequency. Content is authored, not generated by the learner.

Pro adds mapped first-party attributes/predictive scores/CSV+JSON batch features, channel/creative/offer/item/time/frequency action banks, action eligibility, active dates, budgets and explicit no-send. Supported execution adapters are existing Email,SMS,Push,IAM. Objectives: binary conversion, single-currency revenue and configured numeric event-property reward. Go reward horizon24hours; Pro default7days, configurable1–60days. Pending outcomes are not negative until mature. Feedback must correlate to an accepted decision/dispatch and deduplicate event IDs. Bot/machine/unsubscribe/test feedback never trains real policies. Demo simulator is explicit and isolated.

Log candidate actions, context, selected probability, policy/config versions, dispatch IDs, maturity and actual reward. Go report uses unique genuine clickers per day divided by everyone in that cohort's daily audience; zero comparison rate produces unavailable uplift, not infinity. Show provisional recent days and evidence-based local learning stage. Pro reports selected business metric and all cohort denominators. All charts read stored facts. Canvas destination enrolls the local agent idempotently while the source journey continues; generic external Agent connectors remain unchanged.

## Packaging and acceptance

Keep Web and Canvas worker, add ML loop for predictions/recommendations/policy learning and separate decisioning dispatch loop. Shared persistent SQLite volume; Python environments/CPU dependencies outside Next asset bundle, explicit script tracing and health/error status. Disposable DB tests and no external sends. Cover actual LightGBM/PyTorch training+reload, source/time separation, all ranking types, bandit contextual learning, feedback idempotency, guards, failover, API conflicts/workspaces, all UI flows, full Node/Python regression, tsc, production build, Compose schema, and container startup when daemon is available. Deliver runtime/manual and behavior-difference/verification records.
