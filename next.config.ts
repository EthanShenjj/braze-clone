import type { NextConfig } from "next";

// The brief parser runs in a native Node worker, outside Next's module bundle.
// Keep only its locked runtime dependency closure in this route's file trace.
const briefParserPackages = [
  "unpdf", "mammoth", "@xmldom/xmldom", "argparse", "base64-js", "core-util-is",
  "dingbat-to-unicode", "duck", "immediate", "inherits", "isarray", "jszip", "lie",
  "lop", "option", "pako", "process-nextick-args", "readable-stream", "safe-buffer",
  "setimmediate", "sprintf-js", "string_decoder", "underscore", "util-deprecate", "xmlbuilder",
];

// Persistent workspace data belongs on the runtime volume.
const localDatabaseFiles = [
  "./.data/**/*",
  "./**/*.{sqlite,sqlite3,db}",
  "./**/*.{sqlite,sqlite3,db}-{wal,shm,journal}",
];

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_BUILD_DIR || ".next",
  reactStrictMode: true,
  experimental: { turbopackFileSystemCacheForBuild: process.env.NEXT_DISABLE_BUILD_CACHE !== "1",turbopackFileSystemCacheForDev:process.env.NEXT_DISABLE_DEV_CACHE !== '1' },
  serverExternalPackages: ["unpdf", "mammoth"],
  // Python is provisioned by the host/container, outside the Node deployment.
  outputFileTracingExcludes: {
    "/*": ["./.venv-predictive/**/*", ...localDatabaseFiles],
    "next-server": localDatabaseFiles,
  },
  outputFileTracingIncludes: {
    "/api/campaign-operator": briefParserPackages.map(name => `./node_modules/${name}/**/*`),
    "/api/predictive-events": ["./scripts/predictive-lightgbm.py"],
    "/api/predictive-events/**": ["./scripts/predictive-lightgbm.py"],
    "/api/predictive-churn": ["./scripts/predictive-lightgbm.py"],
    "/api/predictive-churn/**": ["./scripts/predictive-lightgbm.py"],
    "/api/recommendations/**": ["./scripts/recommendation-*.py"],
  },
  turbopack: { root: process.cwd() },
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  env: { NEXT_PUBLIC_CANVAS_BROWSER_STORAGE: process.env.NEXT_PUBLIC_CANVAS_BROWSER_STORAGE === "true" ? "true" : "false" },
};

export default nextConfig;
