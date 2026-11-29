import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import {
  normalizeSupabaseServiceKey,
  resolveSupabaseServiceKey,
  supabaseServiceFetch,
  supabaseServiceHeaders,
} from "./supabase-admin.ts";

const opaqueKey = ["sb", "secret", "unit-test-fixture"].join("_");
const legacyJwt = ["fixture", "legacy-service-role"].join(".");

Deno.test("the opaque secret key takes precedence over the legacy service-role key", () => {
  assertEquals(resolveSupabaseServiceKey({
    SUPABASE_SECRET_KEY: opaqueKey,
    SUPABASE_SERVICE_ROLE_KEY: legacyJwt,
  }), opaqueKey);
});

Deno.test("the legacy service-role JWT remains a supported fallback", () => {
  assertEquals(resolveSupabaseServiceKey({
    SUPABASE_SERVICE_ROLE_KEY: legacyJwt,
  }), legacyJwt);
});

Deno.test("a missing key returns an empty value for the caller's fail-closed check", () => {
  assertEquals(resolveSupabaseServiceKey({}), "");
});

Deno.test("normalization removes pasted whitespace", () => {
  assertEquals(
    normalizeSupabaseServiceKey(" sb_secret_fixture \n key ", "SUPABASE_SECRET_KEY"),
    "sb_secret_fixturekey",
  );
});

Deno.test("invalid non-printable API keys are rejected", () => {
  assertThrows(() => normalizeSupabaseServiceKey("invalid\u0001key", "SUPABASE_SECRET_KEY"));
});

Deno.test("opaque secret keys use apikey and omit their matching Bearer value", () => {
  const headers = supabaseServiceHeaders(opaqueKey, {
    Authorization: "Bearer " + opaqueKey,
    "X-Custom": "preserved",
  });
  assertEquals(headers.get("apikey"), opaqueKey);
  assertEquals(headers.has("Authorization"), false);
  assertEquals(headers.get("X-Custom"), "preserved");
});

Deno.test("opaque secret-key handling preserves a distinct user session JWT", () => {
  const userJwt = ["fixture", "user-session"].join(".");
  const headers = supabaseServiceHeaders(opaqueKey, {
    Authorization: "Bearer " + userJwt,
  });
  assertEquals(headers.get("apikey"), opaqueKey);
  assertEquals(headers.get("Authorization"), "Bearer " + userJwt);
});

Deno.test("legacy service-role keys retain the JWT Bearer header", () => {
  const headers = supabaseServiceHeaders(legacyJwt);
  assertEquals(headers.get("apikey"), legacyJwt);
  assertEquals(headers.get("Authorization"), "Bearer " + legacyJwt);
});

Deno.test("the supabase-js fetch adapter preserves custom headers and strips only the opaque key bearer", async () => {
  let captured: Headers | undefined;
  const fakeFetch: typeof fetch = async (input, init) => {
    captured = new Request(input, init).headers;
    return new Response("ok", { status: 200 });
  };
  const wrappedFetch = supabaseServiceFetch(opaqueKey, fakeFetch);
  await wrappedFetch(new Request("https://unit.test/rest/v1/probe", {
    headers: {
      Authorization: "Bearer " + opaqueKey,
      "X-Tenant-Context": "fixture-shop",
    },
  }));
  assertEquals(captured?.get("apikey"), opaqueKey);
  assertEquals(captured?.has("Authorization"), false);
  assertEquals(captured?.get("X-Tenant-Context"), "fixture-shop");
});

Deno.test("the supabase-js fetch adapter retains legacy JWT authorization", async () => {
  let captured: Headers | undefined;
  const fakeFetch: typeof fetch = async (input, init) => {
    captured = new Request(input, init).headers;
    return new Response("ok", { status: 200 });
  };
  await supabaseServiceFetch(legacyJwt, fakeFetch)("https://unit.test/rest/v1/probe");
  assertEquals(captured?.get("apikey"), legacyJwt);
  assertEquals(captured?.get("Authorization"), "Bearer " + legacyJwt);
});
