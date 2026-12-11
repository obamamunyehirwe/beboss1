import { createClient, type Session } from "@supabase/supabase-js";
import { buildDesktopActionBody } from "./cloud-request";
import { normalizeDesktopOwnerCredentials, normalizeDesktopOwnerPassword, normalizeOwnerPhoneE164 } from "./owner-auth";
import {
  desktopDeviceCredentialNeedsRefresh,
  isDesktopDeviceCredentialResponse,
  parseDesktopDeviceCredential,
  type DesktopDeviceCredential
} from "./device-credentials";

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

if (!url || !publishableKey) {
  throw new Error("Desktop cloud configuration is missing. Copy .env.example to .env.local and set the BeBoss Supabase URL and publishable key.");
}

const secureStorage = {
  getItem: (key: string) => window.beBossDesktop.secureStore.get(key),
  setItem: (key: string, value: string) => window.beBossDesktop.secureStore.set(key, value).then(() => undefined),
  removeItem: (key: string) => window.beBossDesktop.secureStore.remove(key).then(() => undefined)
};

export const authClient = createClient(url, publishableKey, {
  auth: {
    storage: secureStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: "pkce"
  },
  global: {
    headers: { "X-BeBoss-Client": "desktop" }
  }
});


/**
 * Verify the actual Supabase Data API backed by PostgreSQL. A TCP handshake to
 * port 443 is not enough: this request must reach PostgREST with the configured
 * public project key before first-run setup can complete.
 */
export async function checkCloudDatabase(): Promise<{
  host: string;
  latencyMs: number;
  reachable: boolean;
  details: string;
}> {
  const host = new URL(url).host;
  const endpoint = url.replace(/\/+$/, "") + "/rest/v1/app_releases?select=id&limit=1";
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8_000);
  const startedAt = performance.now();
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: {
        apikey: publishableKey,
        Accept: "application/json"
      },
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 240);
      throw new Error("Supabase PostgreSQL Data API returned HTTP " + response.status +
        (detail ? ": " + detail : ""));
    }
    const rows = await response.json().catch(() => null);
    if (!Array.isArray(rows)) {
      throw new Error("Supabase responded, but the protected public-release query did not return a valid database response.");
    }
    return {
      host,
      latencyMs: Math.round(performance.now() - startedAt),
      reachable: true,
      details: "Supabase PostgREST is responding. Owner authentication and tenant-scoped access are verified at sign-in."
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(detail.includes("aborted")
      ? "Supabase PostgreSQL connection timed out after 8 seconds."
      : "Could not verify the Supabase PostgreSQL Data API: " + detail);
  } finally {
    window.clearTimeout(timeout);
  }
}

// Master Admin uses a separate Supabase Auth client and encrypted token namespace.
// This keeps the global administrator's credentials completely separate from a
// shop owner's mobile-number verified session.
const masterAdminSecureStorage = {
  getItem: (key: string) => window.beBossDesktop.secureStore.get("master-admin:" + key),
  setItem: (key: string, value: string) => window.beBossDesktop.secureStore.set("master-admin:" + key, value).then(() => undefined),
  removeItem: (key: string) => window.beBossDesktop.secureStore.remove("master-admin:" + key).then(() => undefined)
};

export const masterAdminAuthClient = createClient(url, publishableKey, {
  auth: {
    storage: masterAdminSecureStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: "pkce"
  },
  global: {
    headers: { "X-BeBoss-Client": "desktop-master-admin" }
  }
});

export type OwnerCredentials = { username: string; phone: string };

export class OwnerAuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OwnerAuthorizationError";
  }
}

export class DeviceFeeConfirmationRequired extends Error {
  readonly monthlyAddonRwf: number;

  constructor(monthlyAddonRwf = 1_000, message = "A new desktop requires owner approval for the monthly device add-on.") {
    super(message);
    this.name = "DeviceFeeConfirmationRequired";
    this.monthlyAddonRwf = Number.isFinite(monthlyAddonRwf) && monthlyAddonRwf > 0 ? Math.floor(monthlyAddonRwf) : 1_000;
  }
}

function isOwnerAuthorizationMessage(value: unknown) {
  const message = typeof value === "string" ? value.toLowerCase() : "";
  return /sign in with the registered shop-owner username, phone and password|registered beboss shop owner|shop has been disabled|owner access .*revoked|not been enrolled as the owner|secure shop-owner enrollment|owner session has expired|unauthorized|forbidden|not authorized/.test(message);
}
export type DesktopAction =
  | "bootstrap"
  | "register_desktop"
  | "device_enroll"
  | "restore_preview"
  | "redeem_unlock_code"
  | "save_snapshot"
  | "branch_upsert"
  | "branch_delete"
  | "branch_reconcile"
  | "approval_policy_save"
  | "finance_ledger_post"
  | "finance_ledger_reverse"
  | "transfer_create"
  | "transfer_command"
  | "staff_update"
  | "device_create"
  | "device_update"
  | "device_set_active"
  | "device_reinvite"
  | "device_remove"
  | "management_refresh"
  | "management_probe"
  | "create_checkout"
  | "submit_payment_proof"
  | "create_branch_share"
  | "verify_branch_share"
  | "lan_pairing_credentials";

export async function signInOwnerWithPassword(credentials: OwnerCredentials, password: string) {
  const normalized = normalizeDesktopOwnerCredentials(credentials.username, credentials.phone);
  const secret = normalizeDesktopOwnerPassword(password);

  // An explicit sign-in must never reuse another shop owner's previous session,
  // including when the new password is wrong.
  await authClient.auth.signOut({ scope: "local" }).catch(() => undefined);

  const { data, error } = await authClient.auth.signInWithPassword({
    phone: normalized.phone,
    password: secret
  });
  if (error || !data.session || !data.user) {
    const detail = error?.message?.toLowerCase() ?? "";
    if (detail.includes("invalid login") || detail.includes("invalid credentials")) {
      throw new Error("The shop username, registered phone or password is incorrect, or this owner account does not yet have a desktop password.");
    }
    throw new Error(error?.message || "Supabase Auth did not return an owner session.");
  }

  let signedInPhone = "";
  try {
    signedInPhone = data.user.phone ? normalizeOwnerPhoneE164(data.user.phone) : "";
  } catch {
    // Treat a malformed/non-Rwanda Auth phone as an identity mismatch and sign out.
  }
  if (!data.user.phone_confirmed_at || signedInPhone !== normalized.phone) {
    await authClient.auth.signOut({ scope: "local" }).catch(() => undefined);
    throw new Error("This owner account's registered phone is not confirmed. Contact BeBoss support to review the shop-owner account before signing in.");
  }
  return data.session;
}

const DEVICE_CREDENTIAL_KEY_PREFIX = "desktop-device-credential:";
const DEVICE_CREDENTIAL_REFRESH_SKEW_MS = 2 * 60 * 1000;
const credentialRefreshFlights = new Map<string, Promise<DesktopDeviceCredential>>();

function desktopDeviceCredentialKey(credentials: OwnerCredentials): string {
  const normalized = normalizeDesktopOwnerCredentials(credentials.username, credentials.phone);
  return DEVICE_CREDENTIAL_KEY_PREFIX + ownerTenantKey(normalized.username, normalized.phone);
}

function toStoredDesktopCredential(
  shopId: string,
  deviceId: string,
  value: unknown
): DesktopDeviceCredential {
  const candidate = value as Record<string, unknown>;
  const serialized = JSON.stringify({
    version: 1,
    shopId,
    deviceId,
    role: candidate.role,
    accessToken: candidate.accessToken,
    refreshToken: candidate.refreshToken,
    accessExpiresAt: candidate.accessExpiresAt,
    refreshExpiresAt: candidate.refreshExpiresAt
  });
  const parsed = parseDesktopDeviceCredential(serialized, shopId, deviceId);
  if (!parsed || !isDesktopDeviceCredentialResponse({ ...candidate, deviceId }, deviceId)) {
    throw new OwnerAuthorizationError("BeBoss Cloud returned an invalid desktop device credential. No unverified credential was stored.");
  }
  return parsed;
}

async function saveDesktopDeviceCredential(key: string, credential: DesktopDeviceCredential): Promise<void> {
  const saved = await window.beBossDesktop.secureStore.set(key, JSON.stringify(credential));
  if (!saved) throw new Error("The desktop's encrypted credential vault could not save its device credential.");
}

async function rotateDesktopDeviceCredential(
  key: string,
  credential: DesktopDeviceCredential
): Promise<DesktopDeviceCredential> {
  const existing = credentialRefreshFlights.get(key);
  if (existing) return existing;
  const flight = (async () => {
    if (credential.refreshExpiresAt <= Date.now()) {
      await window.beBossDesktop.secureStore.remove(key).catch(() => false);
      throw new OwnerAuthorizationError("This desktop's device refresh credential has expired. Sign in again to securely re-enroll this terminal.");
    }
    const response = await fetch(url.replace(/\/+$/, "") + "/functions/v1/android-device-auth", {
      method: "POST",
      headers: { apikey: publishableKey, "Content-Type": "application/json", Accept: "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        action: "refresh",
        shopId: credential.shopId,
        deviceId: credential.deviceId,
        refreshToken: credential.refreshToken
      })
    });
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok || !payload?.ok) {
      const message = typeof payload?.message === "string" ? payload.message : "The desktop device credential could not be refreshed.";
      if (response.status === 401 || response.status === 403) {
        await window.beBossDesktop.secureStore.remove(key).catch(() => false);
        throw new OwnerAuthorizationError(message);
      }
      throw new Error(message);
    }
    const next = toStoredDesktopCredential(credential.shopId, credential.deviceId, {
      ...payload,
      role: "OWNER"
    });
    await saveDesktopDeviceCredential(key, next);
    return next;
  })();
  credentialRefreshFlights.set(key, flight);
  try {
    return await flight;
  } finally {
    if (credentialRefreshFlights.get(key) === flight) credentialRefreshFlights.delete(key);
  }
}

/**
 * Enrol this installation only after the owner has signed in and the cloud has
 * registered its DESKTOP:<installation UUID> row. Tokens are stored only in the
 * encrypted local secure store; plain tokens are never written to logs or cache.
 */
export async function ensureDesktopDeviceCredential(
  credentials: OwnerCredentials,
  installationId: string,
  deviceName: string
): Promise<DesktopDeviceCredential> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(installationId)) {
    throw new Error("The protected desktop installation identity is invalid.");
  }
  const normalized = normalizeDesktopOwnerCredentials(credentials.username, credentials.phone);
  const shopId = ownerTenantKey(normalized.username, normalized.phone);
  const deviceId = "DESKTOP:" + installationId;
  const key = desktopDeviceCredentialKey(normalized);
  const stored = await window.beBossDesktop.secureStore.get(key);
  let credential = parseDesktopDeviceCredential(stored, shopId, deviceId);
  if (stored && !credential) await window.beBossDesktop.secureStore.remove(key).catch(() => false);
  if (credential) {
    if (desktopDeviceCredentialNeedsRefresh(credential, Date.now(), DEVICE_CREDENTIAL_REFRESH_SKEW_MS)) {
      try {
        credential = await rotateDesktopDeviceCredential(key, credential);
      } catch (error) {
        if (!(error instanceof OwnerAuthorizationError)) throw error;
        credential = null;
      }
    }
    if (credential) return credential;
  }

  const enrolled = await callDesktopApi<Record<string, unknown>>("device_enroll", credentials, {
    deviceId,
    deviceName
  });
  const next = toStoredDesktopCredential(shopId, deviceId, enrolled);
  await saveDesktopDeviceCredential(key, next);
  return next;
}

async function credentialHeadersForRequest(credentials: OwnerCredentials): Promise<Record<string, string>> {
  const key = desktopDeviceCredentialKey(credentials);
  const installationId = await window.beBossDesktop.getDeviceId().catch(() => "");
  if (!installationId) return {};
  const deviceId = "DESKTOP:" + installationId;
  const normalized = normalizeDesktopOwnerCredentials(credentials.username, credentials.phone);
  const shopId = ownerTenantKey(normalized.username, normalized.phone);
  const stored = await window.beBossDesktop.secureStore.get(key);
  let credential = parseDesktopDeviceCredential(stored, shopId, deviceId);
  if (!credential) return {};
  if (desktopDeviceCredentialNeedsRefresh(credential)) {
    credential = await rotateDesktopDeviceCredential(key, credential);
  }
  return {
    "X-BeBoss-Device-ID": credential.deviceId,
    "X-BeBoss-Device-Token": credential.accessToken
  };
}

export async function callDesktopApi<T = Record<string, unknown>>(
  action: DesktopAction,
  credentials: OwnerCredentials,
  payload: Record<string, unknown> = {}
): Promise<T> {
  const { data: sessionData } = await authClient.auth.getSession();
  const session = sessionData.session;
  if (!session?.access_token) throw new OwnerAuthorizationError("Your owner session has expired. Sign in with your registered username, phone and password.");

  const credentialHeaders = action === "register_desktop" || action === "device_enroll"
    ? {}
    : await credentialHeadersForRequest(credentials);
  const { data, error } = await authClient.functions.invoke("beboss-desktop", {
    body: buildDesktopActionBody(action, credentials, payload),
    headers: { "X-BeBoss-Client": "desktop", ...credentialHeaders }
  });
  if (error) {
    const context = (error as { context?: Response }).context;
    if (context) {
      const details = await context.clone().json().catch(() => null);
      const responseMessage = typeof details?.message === "string" ? details.message : "";
      if (details?.requiresDeviceFeeConfirmation === true) {
        throw new DeviceFeeConfirmationRequired(
          Number(details.monthlyAddonRwf) || 1_000,
          responseMessage || "This additional desktop requires approval for its monthly device fee."
        );
      }
      if (context.status === 401 || context.status === 403 || isOwnerAuthorizationMessage(responseMessage)) {
        if (credentialHeaders["X-BeBoss-Device-Token"] &&
            /device credential|no longer an active owner device/i.test(responseMessage)) {
          await window.beBossDesktop.secureStore.remove(desktopDeviceCredentialKey(credentials)).catch(() => false);
        }
        throw new OwnerAuthorizationError(responseMessage || "The owner session is no longer authorized.");
      }
      if (responseMessage) throw new Error(responseMessage);
    }
    if (isOwnerAuthorizationMessage(error.message)) throw new OwnerAuthorizationError(error.message);
    throw new Error(error.message || "The BeBoss cloud request failed.");
  }
  if (!data || data.ok !== true) {
    const message = typeof data?.message === "string" ? data.message : "The BeBoss cloud request was rejected.";
    if (isOwnerAuthorizationMessage(message)) throw new OwnerAuthorizationError(message);
    throw new Error(message);
  }
  return data as T;
}

export async function signOut() {
  // A desktop sign-out must not revoke the owner's Android or other device sessions.
  const { error } = await authClient.auth.signOut({ scope: "local" });
  if (error) throw new Error(error.message);
}

export function currentSession(): Promise<Session | null> {
  return authClient.auth.getSession().then(({ data }) => data.session);
}

export function toOwnerPhoneE164(value: string) {
  return normalizeOwnerPhoneE164(value);
}

export function ownerTenantKey(username: string, phone: string) {
  return username.trim().toLowerCase() + "_" + phone.replace(/\D/g, "").slice(-9);
}

export type ShopRealtimeChange = {
  table: string;
  operation: string;
  updatedAt: string;
  deviceId: string;
};

/**
 * Subscribe to an owner-authorized private channel. Broadcast payloads contain
 * only the table and change metadata; the app always reloads verified records
 * through the authenticated BeBoss edge function before applying an update.
 */
export function subscribeToShopChanges(
  shopSyncKey: string,
  onChange: (change: ShopRealtimeChange) => void,
  onStatus?: (status: string) => void
) {
  const topic = shopSyncKey.trim();
  if (!topic || topic.length > 200) throw new Error("The shop identity is invalid for realtime subscription.");

  const channel = authClient
    .channel("shop:" + topic, { config: { private: true } })
    .on("broadcast", { event: "shop-data-changed" }, (message) => {
      const payload = message.payload && typeof message.payload === "object"
        ? message.payload as Record<string, unknown>
        : {};
      const table = typeof payload.table === "string" ? payload.table : "";
      if (!table) return;
      onChange({
        table,
        operation: typeof payload.operation === "string" ? payload.operation : "",
        updatedAt: typeof payload.updatedAt === "string" ? payload.updatedAt : "",
        deviceId: typeof payload.deviceId === "string" ? payload.deviceId : ""
      });
    })
    .subscribe((status) => onStatus?.(status));

  return () => {
    void authClient.removeChannel(channel);
  };
}
