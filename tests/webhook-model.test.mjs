import assert from "node:assert/strict";
import test from "node:test";
import {
  changeWebhookMethod,
  defaultWebhookVariant,
  normalizeWebhookVariants,
  redactHeaders,
  renderWebhookBody,
  renderWebhookText,
  validateWebhookVariant,
  webhookJsonBody,
} from "../lib/webhook-model.ts";

test("normalizes legacy webhook campaign values", () => {
  const variants = normalizeWebhookVariants({ body: '{"id":"static"}', config: { channelValues: { method: "PUT", url: "https://example.com/hook", headers: "Content-Type: application/json\nX-Team: growth" } } });
  assert.equal(variants.length, 1);
  assert.equal(variants[0].method, "PUT");
  assert.equal(variants[0].headers[1].key, "X-Team");
});

test("renders personalization defaults and translations", () => {
  const source = "{% translation greeting %}Hello{% endtranslation %}, {{${first_name} | default: 'there'}}";
  assert.equal(renderWebhookText(source, { first_name: "Ada" }, "zh-CN", { "zh-CN": { greeting: "你好" } }), "你好, Ada");
  assert.equal(renderWebhookText(source, {}, "en", {}), "Hello, there");
});

test("validates URL ports, defaults, GET bodies, and rendered JSON", () => {
  const valid = { ...defaultWebhookVariant(), url: "https://example.com/users/{{${user_id} | default: 'unknown'}}", body: '{"name":"{{${first_name} | default: \'there\'}}"}' };
  assert.deepEqual(validateWebhookVariant(valid), []);
  const invalid = { ...valid, method: "GET", url: "https://example.com:8443/{{${user_id}}}", body: "not allowed" };
  const issues = validateWebhookVariant(invalid);
  assert.ok(issues.some(issue => issue.includes("default value")));
  assert.ok(issues.some(issue => issue.includes("port 80 or 443")));
  assert.ok(issues.some(issue => issue.includes("GET webhooks")));
});

test("redacts authorization and token headers", () => {
  const headers = redactHeaders([{ id: "1", key: "Authorization", value: "Bearer secret" }, { id: "2", key: "Content-Type", value: "application/json" }]);
  assert.equal(headers[0].value, "••••••••");
  assert.equal(headers[1].value, "application/json");
});

test("a GET draft keeps its authored body through saving and reopening", () => {
  const text = "account=demo&event=checkout";
  const original = { ...defaultWebhookVariant(), url: "https://example.test", body: text, bodyType: "text" };
  const get = { ...original, ...changeWebhookMethod(original, "GET") };
  const [reopened] = normalizeWebhookVariants({ config: { channelValues: { webhookVariants: [JSON.parse(JSON.stringify(get))] } } });
  assert.equal(renderWebhookBody(reopened, {}), "");
  assert.deepEqual(validateWebhookVariant(reopened), []);
  assert.equal(changeWebhookMethod(reopened, "POST").body, text);
});

test("JSON field edits preserve saved JSON types and escape personalization inside strings", () => {
  const body = JSON.stringify({ count: 7, ready: true, empty: null, list: [1], label: "7", first: "{{first_name}}" });
  const legacy = defaultWebhookVariant(body);
  const jsonPairs = legacy.jsonPairs.map(({ kind, ...pair }) => pair);
  const [normalized] = normalizeWebhookVariants({ config: { channelValues: { webhookVariants: [{ ...legacy, jsonPairs }] } } });
  const draft = { ...normalized, url: "https://example.test", body: webhookJsonBody(normalized.jsonPairs) };
  assert.deepEqual(JSON.parse(draft.body), JSON.parse(body));
  const firstName = 'Ada "L" Doe\nNext line';
  assert.deepEqual(validateWebhookVariant(draft, { first_name: firstName }), []);
  assert.deepEqual(JSON.parse(renderWebhookBody(draft, { first_name: firstName })), { ...JSON.parse(body), first: firstName });
});
