import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes, webcrypto } from "node:crypto";
import { handleRequest } from "../src/index.mjs";

globalThis.crypto ??= webcrypto;

const NOW = 1_795_950_000_000;
const SECRET_BYTES = randomBytes(32);
const SECRET_B64 = SECRET_BYTES.toString("base64");
const HOOK_SECRET = `v1,whsec_${SECRET_B64}`;
const EVENT = {
  user: { phone: "+250788123456" },
  sms: { otp: "482913" },
};

function signedRequest({ body = JSON.stringify(EVENT), timestamp = Math.floor(NOW / 1000), id = "hook-test-1", secret = SECRET_BYTES, method = "POST", extraHeaders = {} } = {}) {
  const signature = createHmac("sha256", secret)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return new Request("https://sms.example.workers.dev/v1/send-sms", {
    method,
    headers: {
      "Content-Type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": String(timestamp),
      "webhook-signature": `v1,${signature}`,
      ...extraHeaders,
    },
    body: method === "GET" ? undefined : body,
  });
}

function configuredEnv(overrides = {}) {
  return {
    SUPABASE_SEND_SMS_HOOK_SECRETS: HOOK_SECRET,
    AT_API_KEY: "test-api-key",
    AT_USERNAME: "test-app",
    AT_ENV: "sandbox",
    ...overrides,
  };
}

test("rejects a request without a Supabase webhook signature", async () => {
  const request = new Request("https://sms.example.workers.dev/v1/send-sms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(EVENT),
  });
  const response = await handleRequest(request, configuredEnv(), async () => {
    throw new Error("Provider must not be called for unsigned requests.");
  }, NOW);
  assert.equal(response.status, 401);
});

test("rejects a modified webhook body", async () => {
  const signed = signedRequest();
  const request = new Request(signed.url, {
    method: "POST",
    headers: signed.headers,
    body: JSON.stringify({ ...EVENT, sms: { otp: "000000" } }),
  });
  const response = await handleRequest(request, configuredEnv(), async () => {
    throw new Error("Provider must not be called for a tampered body.");
  }, NOW);
  assert.equal(response.status, 401);
});

test("rejects an expired webhook timestamp", async () => {
  const request = signedRequest({ timestamp: Math.floor(NOW / 1000) - 600 });
  const response = await handleRequest(request, configuredEnv(), async () => {
    throw new Error("Provider must not be called for an expired signature.");
  }, NOW);
  assert.equal(response.status, 401);
});

test("sends only a signed Supabase OTP to the configured Africa's Talking environment", async () => {
  const request = signedRequest();
  let calledUrl = "";
  let calledInit;
  const response = await handleRequest(request, configuredEnv({ AT_FROM: "BEBOSS" }), async (url, init) => {
    calledUrl = url;
    calledInit = init;
    return new Response(JSON.stringify({
      SMSMessageData: {
        Recipients: [{ statusCode: 102, status: "Success", number: "+250788123456" }],
      },
    }), { status: 201, headers: { "Content-Type": "application/json" } });
  }, NOW);

  assert.equal(response.status, 200);
  assert.equal(calledUrl, "https://api.sandbox.africastalking.com/version1/messaging");
  assert.equal(calledInit.headers.apiKey, "test-api-key");
  const body = new URLSearchParams(calledInit.body);
  assert.equal(body.get("username"), "test-app");
  assert.equal(body.get("to"), EVENT.user.phone);
  assert.equal(body.get("from"), "BEBOSS");
  assert.match(body.get("message"), /482913/);
  assert.doesNotMatch(body.get("message"), /shop_|password/i);
});

test("returns a retryable response when Africa's Talking is unavailable", async () => {
  const request = signedRequest();
  const response = await handleRequest(request, configuredEnv(), async () => {
    throw new Error("provider network unavailable");
  }, NOW);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "1");
});

test("does not claim success when Africa's Talking rejects the destination", async () => {
  const request = signedRequest();
  const response = await handleRequest(request, configuredEnv(), async () => new Response(JSON.stringify({
    SMSMessageData: {
      Recipients: [{ statusCode: 403, status: "InvalidPhoneNumber", number: EVENT.user.phone }],
    },
  }), { status: 201, headers: { "Content-Type": "application/json" } }), NOW);
  assert.equal(response.status, 502);
});

test("rejects unsigned HTTP methods", async () => {
  const response = await handleRequest(new Request("https://sms.example.workers.dev/v1/send-sms", {
    method: "GET",
  }), configuredEnv(), async () => {
    throw new Error("Provider must not be called.");
  }, NOW);
  assert.equal(response.status, 405);
});

test("exposes a minimal health response without provider credentials", async () => {
  const response = await handleRequest(new Request("https://sms.example.workers.dev/health"), configuredEnv(), async () => {
    throw new Error("Provider must not be called.");
  }, NOW);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "beboss-sms-gateway",
  });
});

test("fails closed when the hook signing secret is missing", async () => {
  const request = signedRequest();
  const response = await handleRequest(request, configuredEnv({
    SUPABASE_SEND_SMS_HOOK_SECRETS: "",
  }), async () => {
    throw new Error("Provider must not be called.");
  }, NOW);
  assert.equal(response.status, 503);
});

