FROM node:22.22.3-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Build-time route collection must never write to the deployed data volume.
ENV BRAZE_DATABASE_PATH=/tmp/braze-build.sqlite
RUN npm run build

FROM node:22.22.3-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements-predictive.txt /tmp/requirements-predictive.txt
RUN python3 -m venv /opt/predictive-venv && /opt/predictive-venv/bin/pip install --no-cache-dir -r /tmp/requirements-predictive.txt
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    BRAZE_DATABASE_PATH=/app/data/braze.sqlite \
    CANVAS_WORKER_HEALTH_FILE=/app/data/canvas-worker-health.json \
    PREDICTIVE_PYTHON=/opt/predictive-venv/bin/python \
    PREDICTIVE_WORKER_HEALTH_FILE=/app/data/predictive-worker-health.json \
    ML_WORKER_HEALTH_FILE=/app/data/ml-worker-health.json \
    DECISIONING_WORKER_HEALTH_FILE=/app/data/decisioning-worker-health.json
COPY --from=build --chown=node:node /app ./
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]

# Neural training is isolated from the Web/Canvas/dispatch runtime.
FROM runtime AS ml-runtime
USER root
COPY requirements-recommendation.txt /tmp/requirements-recommendation.txt
RUN /opt/predictive-venv/bin/pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.9.0 && /opt/predictive-venv/bin/pip install --no-cache-dir -r /tmp/requirements-recommendation.txt
ENV ML_PYTHON=/opt/predictive-venv/bin/python
USER node
CMD ["node", "--conditions=react-server", "--experimental-transform-types", "--import", "./scripts/register-runtime.mjs", "./scripts/ml-worker.mjs"]
