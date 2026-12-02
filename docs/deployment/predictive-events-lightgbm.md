# Predictive Events with LightGBM

This module trains official Python LightGBM binary classifiers locally. Next.js persists definitions, jobs, plain-text model versions and published score generations in the existing SQLite database. The Node prediction worker processes training and scoring independently of web requests. No hosted model account or API key is needed.

## Local setup

Use Node 22.22.3 or newer within Node 22.x, Python 3.11+ and a writable persistent disk. Install the pinned Python dependencies in an isolated environment:

```sh
python3 -m venv .venv-predictive
.venv-predictive/bin/python -m pip install -r requirements-predictive.txt
.venv-predictive/bin/python -c 'import lightgbm; print(lightgbm.__version__)'
```

On macOS, LightGBM may need Homebrew's `libomp`; on Debian/Ubuntu the corresponding runtime is `libgomp1`. The Docker image already installs it. Set `PREDICTIVE_PYTHON` to the absolute interpreter path in both terminals. Without it, the runtime uses `python3` from PATH, including a normally activated virtual environment. Python itself is external to the Next.js bundle.

Run the web server and worker in separate terminals, with the same working directory and `BRAZE_DATABASE_PATH`:

```sh
export BRAZE_DATABASE_PATH="$PWD/.data/braze-local.sqlite"
export PREDICTIVE_PYTHON="$PWD/.venv-predictive/bin/python"
npm run dev
```

```sh
export BRAZE_DATABASE_PATH="$PWD/.data/braze-local.sqlite"
export PREDICTIVE_PYTHON="$PWD/.venv-predictive/bin/python"
npm run predictive:worker
```

Open **Analytics → Predictive Events**. Create a prediction through Prediction Basics, Event Tracking, Prediction Audience, Update Schedule and Build Prediction. Jobs continue when the page is closed; opening or refreshing a page never trains a model. Without a running worker, the page reports paused automatic processing and offers an explicit **Run pending job** for local inspection.

For a bounded manual pass or a worker health check:

```sh
npm run predictive:worker -- --once --limit 1 --health-file /tmp/predictive-manual-health.json
node scripts/predictive-worker.mjs --health-check
```

The manual health-file override prevents a one-time process from replacing the daemon's heartbeat. `--at` accepts a timezone-qualified ISO timestamp only with `--once`, for controlled tests. The daemon uses the current time, processes a bounded batch and waits ten seconds before its next pass. SIGTERM stops new work and lets the current job finish. SQLite leases, revision checks and atomic generation publication protect against restarts and stale results.

## Data and model behavior

- The target is whether a user performs a purchase, named custom event or `ecommerce.order_placed` during the next 1–60 whole days. Features are bounded historical activity counts, purchase amounts, recency, active days and account age. IDs and future events are excluded.
- Normal training and validation use separate, mature chronological label windows. The same feature construction is used when loading the stored LightGBM text model for scoring.
- Full Filter Mode freezes audience membership and features at collection time and waits a complete event window for outcomes. Its first model uses a deterministic user-disjoint holdout, explicitly labelled **User-isolated holdout**; it is not presented as an out-of-time backtest.
- Full predictions require both outcome classes and at least 3,500 distinct positive users in the historical training label window (for Full Filter, the mature snapshot window before its user holdout). Full Filter can begin without old positives when at least 3,504 eligible users exist, then enforces the actual positive threshold after collection. Up to five full models can be active or pending. The seed population of 1,000 users does not satisfy this requirement.
- **Demo** builds a real LightGBM model on isolated synthetic history and cannot target real users. **Preview** provides one-time analysis on eligible workspace history; it cannot target users or run periodic score updates. Preview has a separate one-model quota. Demo and Preview do not auto-retrain.
- Scores range from 0 to 100; categories are Low below 50, Medium from 50 to below 75 and High from 75. A score is a ranking signal, not a guaranteed or calibrated probability.
- Quality is a local normalized lift measure on held-out outcomes, with Poor/Fair/Good/Excellent bands at 20/40/60. ROC-AUC is reported separately. This implementation does not reproduce Braze's private model parameters or guarantee its quality values.
- Full-model score updates follow the configured daily or weekly IANA-timezone schedule. Retraining runs separately every two weeks. Refreshing scores reloads the published model without retraining it.
- Segment, Campaign and Canvas filters consume the same workspace-scoped published generation. Missing scores remain null. Archived, foreign-workspace, Demo and Preview models cannot be used for targeting. User profiles display actual eligible prediction scores.

The range selector queries actual user scores; its expected outcomes are estimates from validation data. Creating a Segment or Campaign creates a local audience resource or draft and does not send a message. Archive stops future processing and makes referencing prediction filters unavailable; references are shown before archiving.

## Deployment and verification

Use the [persistent SQLite self-hosted deployment](self-hosted-sqlite.md) to run web, Canvas worker and prediction worker on the shared volume. Vercel's temporary filesystem and absence of a persistent worker are explicitly reported as unsupported for training and scheduled prediction execution; drafts remain viewable. This feature does not provision an external database or deploy a new service.

```sh
PREDICTIVE_PYTHON="$PWD/.venv-predictive/bin/python" npm run test:predictive
.venv-predictive/bin/python tests/predictive-python.test.py
npx tsc --noEmit
npm run build
```

Tests use disposable SQLite databases and disable message delivery. The service tests exercise actual LightGBM training, persisted model reload, full-filter collection, workspace boundaries, score refresh and isolated demonstration data. Python tests validate the serialization protocol and reject malformed input.

References: [Braze creation flow](https://www.braze.com/docs/user_guide/brazeai/predictive_suite/predictive_events/creating_an_event_prediction), [Braze analytics](https://www.braze.com/docs/user_guide/brazeai/predictive_suite/predictive_events/analytics), [LightGBM Python API](https://lightgbm.readthedocs.io/en/stable/Python-Intro.html).
