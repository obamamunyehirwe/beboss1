const MAX_HOOK_BODY_BYTES = 20 * 1024;
const MAX_CLOCK_SKEW_SECONDS = 5 * 60;
const PHONE_E164 = /^\\+[1-9][0-9]{7,14}$/;
const OTP_PATTERN = /^[0-9]{4,8}$/;
const ACCEPTED_AT_STATUS_CODES = new Set([100, 101, 102]);

function json(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Pragma": "no-cache",
      ...extraHeaders,
    },
  });
}

function decodeBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase64(value) {
  let binary = "";
  for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function parseHookSecrets(value) {
  return String(value ?? "")
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const match = /^v1,whsec_([A-Za-z0-9+/]+={0,2})$/.exec(item);
      if (!match) throw new Error("The Supabase SMS hook signing secret is malformed.");
      return match[1];
    });
}

async function verifySupabaseHook(request, rawBody, secretValue, nowMs) {
  const id = request.headers.get("webhook-id") ?? "";
  const timestamp = request.headers.get("webhook-timestamp") ?? "";
  const signatures = request.headers.get("webhook-signature") ?? "";
  if (!id || !timestamp || !signatures) return false;

  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds)) return false;
  if (Math.abs(Math.floor(nowMs / 1000) - timestampSeconds) > MAX_CLOCK_SKEW_SECONDS) return false;

  let secrets;
  try {
    secrets = parseHookSecrets(secretValue);
  } catch {
    return false;
  }
  if (secrets.length === 0) return false;

  const supplied = signatures
    .split(/\\s+/)
    .map((item) => /^v1,([A-Za-z0-9+/]+={0,2})$/.exec(item))
    .filter(Boolean)
    .map((match) => match[1]);
  if (supplied.length === 0) return false;

  const signedContent = new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`);
  for (const encodedSecret of secrets) {
    let keyBytes;
    try {
      keyBytes = decodeBase64(encodedSecret);
    } catch {
      continue;
    }
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const expected = encodeBase64(await crypto.subtle.sign("HMAC", key, signedContent));
    for (const candidate of supplied) {
      if (constantTimeEqual(expected, candidate)) return true;
    }
  }
  return false;
}

function providerEndpoint(environment) {
  if (environment === "sandbox") return "https://api.sandbox.africastalking.com/version1/messaging";
  if (environment === "production") return "https://api.africastalking.com/version1/messaging";
  return null;
}

async function sendAfricaTalkingSms({ env, phone, otp, fetchImpl }) {
  const apiKey = String(env.AT_API_KEY ?? "").trim();
  const username = String(env.AT_USERNAME ?? "").trim();
  const endpoint = providerEndpoint(String(env.AT_ENV ?? "production").trim().toLowerCase());
  if (!apiKey || !username || !endpoint) {
    return { ok: false, retryable: false, reason: "SMS gateway configuration is incomplete." };
  }

  const message = `Your BeBoss verification code is ${otp}. Do not share this code with anyone.`;
  const body = new URLSearchParams({
    username,
    to: phone,
    message,
  });
  const sender = String(env.AT_FROM ?? "").trim();
  if (sender) body.set("from", sender);

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
        apiKey,
      },
      body,
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    return { ok: false, retryable: true, reason: "Africa's Talking is temporarily unreachable." };
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, retryable: response.status >= 500, reason: "Africa's Talking returned an invalid response." };
  }

  if (!response.ok) {
    return {
      ok: false,
      retryable: response.status === 429 || response.status >= 500,
      reason: "Africa's Talking rejected the SMS request.",
    };
  }

  const recipients = payload?.SMSMessageData?.Recipients;
  if (!Array.isArray(recipients) || recipients.length !== 1) {
    return { ok: false, retryable: false, reason: "Africa's Talking did not accept exactly one recipient." };
  }

  const statusCode = Number(recipients[0]?.statusCode);
  if (!ACCEPTED_AT_STATUS_CODES.has(statusCode)) {
    return {
      ok: false,
      retryable: statusCode >= 500,
      reason: "Africa's Talking did not accept the SMS for delivery.",
    };
  }

  // 100/101/102 confirms provider acceptance/queueing, not handset delivery.
  return { ok: true, statusCode };
}

export async function handleRequest(request, env, fetchImpl = fetch, nowMs = Date.now()) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return json(200, { status: "ok", service: "beboss-sms-gateway" });
  }
  if (request.method !== "POST") {
    return json(405, { error: "Method not allowed." }, { Allow: "POST" });
  }
  if (url.pathname !== "/v1/send-sms") {
    return json(404, { error: "Not found." });
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_HOOK_BODY_BYTES) {
    return json(413, { error: "SMS hook payload is too large." });
  }

  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_HOOK_BODY_BYTES) {
    return json(413, { error: "SMS hook payload is too large." });
  }

  const hookSecrets = env.SUPABASE_SEND_SMS_HOOK_SECRETS;
  if (!hookSecrets) return json(503, { error: "SMS gateway signing is not configured." });

  const verified = await verifySupabaseHook(request, rawBody, hookSecrets, nowMs);
  if (!verified) return json(401, { error: "Invalid or expired Supabase webhook signature." });

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "Invalid SMS hook JSON payload." });
  }

  const phone = String(event?.user?.phone ?? "").trim();
  const otp = String(event?.sms?.otp ?? "").trim();
  if (!PHONE_E164.test(phone) || !OTP_PATTERN.test(otp)) {
    return json(400, { error: "The SMS hook did not contain a valid E.164 phone and OTP." });
  }

  const result = await sendAfricaTalkingSms({ env, phone, otp, fetchImpl });
  if (!result.ok) {
    const status = result.retryable ? 503 : 502;
    return json(status, { error: result.reason }, result.retryable ? { "Retry-After": "1" } : {});
  }

  // Never log OTPs, phone numbers, webhook bodies, or provider credentials.
  return json(200, {});
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
