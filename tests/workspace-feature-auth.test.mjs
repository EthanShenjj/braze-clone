import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  return next(specifier, context);
} });
const { authorizeWorkspaceFeature, WorkspaceFeatureError, workspaceFeatureAccess, workspaceFeatureSession } =
  await import("../lib/workspace-feature-auth.ts");

test("workspace grants apply only to the requested scopes and can expire or be revoked", t => {
  const token = "sandbox-fixture-token-" + "a".repeat(24);
  const hash = createHash("sha256").update(token).digest("hex");
  const previous = Object.fromEntries(["BRAZE_WORKSPACE_FEATURE_ACCESS", "BRAZE_WORKSPACE_SESSION_SECRET", "BRAZE_PUBLIC_URL"]
    .map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const origin = "https://reports-fixture.example.test";
  process.env.BRAZE_PUBLIC_URL = origin;
  process.env.BRAZE_WORKSPACE_FEATURE_ACCESS = JSON.stringify([{ tokenHash: hash, workspaces: { west: ["data.read", "reports.schedule"] } }]);
  process.env.BRAZE_WORKSPACE_SESSION_SECRET = "session-fixture-secret-" + "b".repeat(16);
  const endpoint = origin + "/api/workspace-feature-access";
  const bearer = new Request(endpoint, { headers: { Authorization: "Bearer " + token } });
  authorizeWorkspaceFeature(bearer, "west", "data.read");
  assert.throws(() => authorizeWorkspaceFeature(bearer, "east", "data.read"), WorkspaceFeatureError);
  assert.throws(() => authorizeWorkspaceFeature(bearer, "west", "data.pii"), WorkspaceFeatureError);

  const session = workspaceFeatureSession(new Request(endpoint, { method: "POST", headers: { origin } }), token);
  assert.match(session, /HttpOnly; SameSite=Strict; Secure/);
  assert.ok(!session.includes(token));
  const cookie = session.split(";")[0];
  authorizeWorkspaceFeature(new Request(endpoint, { headers: { cookie } }), "west", "reports.schedule");
  assert.throws(() => authorizeWorkspaceFeature(new Request(endpoint, {
    method: "POST", headers: { cookie, origin: "https://another.example.test" },
  }), "west", "reports.schedule"), WorkspaceFeatureError);
  assert.deepEqual(workspaceFeatureAccess(new Request(endpoint, { headers: { cookie: cookie.slice(0,-1) + (cookie.endsWith("0") ? "1" : "0") } }), "west").scopes, []);
  process.env.BRAZE_WORKSPACE_FEATURE_ACCESS = "[]";
  assert.deepEqual(workspaceFeatureAccess(new Request(endpoint, { headers: { cookie } }), "west").scopes, []);
});
