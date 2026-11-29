import { createClient } from "npm:@supabase/supabase-js@2";
import { ownerOtpPhoneBucketKey } from "../_shared/owner-otp-rate-limit.ts";
 
async function ownerOtpIpBucketKey(ip: string, serviceKey: string): Promise<string> {
  const normalized = ip.trim();
  if (!normalized || normalized.length > 64 || /[\s,]/.test(normalized)) {
    throw new Error("Owner OTP source address is unavailable.");
  }
  // Domain-separate the digest from other public endpoint rate-limit keys.
  // Raw IP addresses are never stored in the rate-limit table.
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`owner-otp-ip:${serviceKey.slice(0, 24)}:${normalized}`),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}


const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store, max-age=0",
  "Pragma": "no-cache",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function ownerPhoneE164(value: string) {
  const digits = String(value ?? "").replace(/\D/g, "");
  const local = digits.length === 9 ? digits :
    digits.startsWith("250") && digits.length === 12 ? digits.slice(3) :
    digits.startsWith("0") && digits.length === 10 ? digits.slice(1) : "";
  if (!/^7\d{8}$/.test(local)) throw new Error("Enter the registered Rwanda shop-owner phone number.");
  return "+250" + local;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { accepted: false, message: "Method not allowed." });

  let identityInputValidated = false;
  const accepted = () => json(200, { accepted: true });

  try {
    const contentLength = Number(req.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > 4096) {
      return json(413, { accepted: false, message: "The owner verification request is too large." });
    }

    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).length > 4096) {
      return json(413, { accepted: false, message: "The owner verification request is too large." });
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return json(400, { accepted: false, message: "The owner verification request is invalid." });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return json(400, { accepted: false, message: "The owner verification request is invalid." });
    }

    const username = String(body.username ?? "").trim().toLowerCase();
    const phone = ownerPhoneE164(String(body.phone ?? ""));
    if (!/^[a-z0-9._-]{2,80}$/.test(username)) {
      return json(400, {
        accepted: false,
        message: "Please enter a valid shop owner username (2-80 characters, alphanumeric)."
      });
    }
    identityInputValidated = true;

    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const publishableKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    if (!url || !serviceKey || !publishableKey) {
      return json(503, { accepted: false, message: "Owner verification service is not configured." });
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const publicClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    // Protect the unauthenticated lookup from high-volume enumeration attempts.
    // Reuse the existing atomic public-ingress limiter with a domain-separated
    // IP digest. This bucket is independent of contact-form limits and stores
    // no raw network address.
    const sourceIp = req.headers.get("cf-connecting-ip") ??
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      req.headers.get("x-real-ip");
    if (!sourceIp) return accepted();
    const ipBucket = await ownerOtpIpBucketKey(sourceIp, serviceKey);
    const { data: ipLimitRows, error: ipLimitError } = await admin.rpc("consume_rate_limit", {
      p_scope: "public_contact",
      p_key_hash: ipBucket,
      p_max_hits: 30,
      p_window_seconds: 600
    });
    if (ipLimitError) {
      console.error("[BeBoss owner OTP] IP rate-limit service unavailable.");
      return accepted();
    }
    const ipLimit = Array.isArray(ipLimitRows) ? ipLimitRows[0] : ipLimitRows;
    if (!ipLimit || typeof ipLimit.allowed !== "boolean" || !ipLimit.allowed) {
      return accepted();
    }

    // First verify the exact registered owner username/phone pair.
    // Invalid pairs receive a generic acceptance response and do not consume
    // the real owner's SMS quota, preventing unauthenticated OTP-denial abuse.
    const { data: registeredOwner, error: ownerLookupError } = await admin.rpc("is_registered_shop_owner", {
      p_username: username,
      p_phone: phone
    });
    if (ownerLookupError) {
      console.error("[BeBoss owner OTP] Registered owner lookup failed.");
      return accepted();
    }

    if (registeredOwner !== true) {
      // No SMS is sent and no destination quota is consumed. The response
      // intentionally matches a successful request to prevent account discovery.
      return accepted();
    }

    // Only a verified owner pair can consume the phone-destination quota.
    // The stored bucket is a SHA-256 digest, not a raw phone number or username.
    const phoneBucket = await ownerOtpPhoneBucketKey(phone);
    const { data: attemptId, error: throttleError } = await admin.rpc("take_shop_owner_otp_slot", {
      p_shop_id: phoneBucket,
      p_now_ms: Date.now(),
      p_window_ms: 600000,
      p_max_attempts: 3
    });
    if (throttleError) {
      console.error("[BeBoss owner OTP] Phone throttle service unavailable.");
      return accepted();
    }
    if (!attemptId) {
      // Match the unknown-pair response; a throttled request must not reveal
      // that the submitted owner pair exists.
      return accepted();
    }

    const { data: existingUserId, error: lookupError } = await admin.rpc("find_auth_user_by_phone", {
      p_phone: phone
    });
    if (lookupError) {
      await admin.from("shop_owner_otp_attempts").update({ status: "FAILED" }).eq("id", attemptId);
      console.error("[BeBoss owner OTP] Auth user lookup failed.");
      return accepted();
    }

    if (!existingUserId) {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        phone,
        phone_confirm: false,
        user_metadata: { account_type: "shop_owner" }
      });
      if (createError || !created.user) {
        const retry = await admin.rpc("find_auth_user_by_phone", { p_phone: phone });
        if (retry.error || !retry.data) {
          await admin.from("shop_owner_otp_attempts").update({ status: "FAILED" }).eq("id", attemptId);
          console.error("[BeBoss owner OTP] Auth user initialization failed.");
          return accepted();
        }
      }
    }

    const { error: otpError } = await publicClient.auth.signInWithOtp({
      phone,
      options: { shouldCreateUser: false, channel: "sms" }
    });
    if (otpError) {
      await admin.from("shop_owner_otp_attempts").update({ status: "FAILED" }).eq("id", attemptId);
      console.error("[BeBoss owner OTP] SMS provider rejected delivery.");
      return accepted();
    }

    await admin.from("shop_owner_otp_attempts").update({ status: "SENT" }).eq("id", attemptId);
    return accepted();
  } catch (error) {
    // Once the request has valid username/phone syntax, never return a response
    // that lets an unauthenticated caller distinguish a real account from a
    // failed/throttled SMS delivery. Verification logs remain server-side.
    if (identityInputValidated) {
      console.error("[BeBoss owner OTP] Request failed after identity input validation.");
      return accepted();
    }
    return json(400, {
      accepted: false,
      message: error instanceof Error ? error.message : "Please check the owner username and phone number."
    });
  }
});
