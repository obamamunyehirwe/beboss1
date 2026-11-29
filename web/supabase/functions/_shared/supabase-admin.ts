/**
 * Resolve a backend-only Supabase API key.
 *
 * New sb_secret_ keys are opaque API keys, not JWTs: send them only in the
 * apikey header. The legacy service_role key is a JWT and still uses both
 * apikey and Authorization: Bearer for compatibility.
 */
export function normalizeSupabaseServiceKey(value: string, variableName: string): string {
  const normalized = value.replace(/\s+/gu, "");
  if (!normalized || /[^\x21-\x7E]/u.test(normalized)) {
    throw new Error(variableName + " is not a valid Supabase API key.");
  }
  return normalized;
}

export function resolveSupabaseServiceKey(
  env: Record<string, string | undefined>,
): string {
  const secretKey = env["SUPABASE_SECRET_KEY"];
  if (secretKey) return normalizeSupabaseServiceKey(secretKey, "SUPABASE_SECRET_KEY");

  const legacyKey = env["SUPABASE_SERVICE_ROLE_KEY"];
  if (legacyKey) return normalizeSupabaseServiceKey(legacyKey, "SUPABASE_SERVICE_ROLE_KEY");

  return "";
}

export function getSupabaseServiceKey(): string {
  return resolveSupabaseServiceKey({
    SUPABASE_SECRET_KEY: Deno.env.get("SUPABASE_SECRET_KEY"),
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  });
}

function isOpaqueSecretKey(apiKey: string): boolean {
  return apiKey.startsWith("sb_secret_");
}

export function supabaseServiceHeaders(apiKey: string, extra?: HeadersInit): Headers {
  if (!apiKey) throw new Error("A server-side Supabase API key is required.");
  const headers = new Headers(extra);
  headers.set("apikey", apiKey);

  if (isOpaqueSecretKey(apiKey)) {
    // A new API key is not a JWT. Remove only the SDK's matching default
    // bearer value; never erase a distinct signed-in user's JWT.
    if (headers.get("Authorization") === "Bearer " + apiKey) {
      headers.delete("Authorization");
    }
  } else if (!headers.has("Authorization")) {
    // Backward compatibility for the legacy JWT-based service_role key.
    headers.set("Authorization", "Bearer " + apiKey);
  }

  return headers;
}

/**
 * Adapt supabase-js server clients to the new opaque API-key format while
 * retaining legacy JWT behavior and preserving any custom request headers.
 */
export function supabaseServiceFetch(
  apiKey: string,
  fetchImplementation: typeof fetch = fetch,
): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, name) => headers.set(name, value));
    }
    const safeHeaders = supabaseServiceHeaders(apiKey, headers);
    return fetchImplementation(input, { ...init, headers: safeHeaders });
  };
}
