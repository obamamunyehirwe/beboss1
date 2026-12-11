import type { Snapshot, Row } from "./types";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
const STAFF_SESSION_KEY = "desktop-staff-device-session:";

export type DesktopStaffSession = {
  shopId: string;
  shopName: string;
  ownerUsername: string;
  ownerName: string;
  ownerPhone: string;
  deviceId: string;
  deviceRecordId: string;
  assignedUserId: string;
  assignedUsername: string;
  assignedUserName: string;
  assignedPhone: string;
  role: "MANAGER" | "CASHIER";
  branchId: string;
  branchName: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  localAuth: { salt: string; verifier: string; iterations: number };
};

export type DesktopStaffAction = "sync_download" | "sync_upload" | "manager_staff_invite";

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (item) => item.charCodeAt(0));
}

async function passwordVerifier(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  if (password.length < 8 || password.length > 128) throw new Error("Use a local desktop password with 8–128 characters.");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  // Copy to a definite ArrayBuffer for the stricter WebCrypto BufferSource types
  // shipped with recent TypeScript DOM declarations.
  const saltBuffer: ArrayBuffer = Uint8Array.from(salt).buffer;
  return new Uint8Array(await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", salt: saltBuffer, iterations
  }, material, 256));
}

async function makeLocalAuth(password: string) {
  const iterations = 310_000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return {
    salt: base64(salt),
    verifier: base64(await passwordVerifier(password, salt, iterations)),
    iterations
  };
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}

function deviceIdentity(deviceId: string): string {
  if (!/^[A-Fa-f0-9-]{36}$/.test(deviceId)) {
    throw new Error("This desktop has no valid persistent installation identity. Restart BeBoss and try again.");
  }
  return "DESKTOP:" + deviceId.toLowerCase();
}

function sessionStorageKey(deviceId: string): string {
  return STAFF_SESSION_KEY + deviceIdentity(deviceId);
}

async function post(urlPath: string, headers: Record<string, string>, body: Row) {
  if (!supabaseUrl || !publishableKey) throw new Error("BeBoss Supabase URL and publishable key are not configured.");
  const response = await fetch(supabaseUrl.replace(/\/+$/, "") + urlPath, {
    method: "POST",
    headers: {
      apikey: publishableKey,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...headers
    },
    cache: "no-store",
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({})) as Row;
  if (!response.ok || payload.ok !== true) {
    throw new Error(clean(payload.message) || "BeBoss rejected the secure staff-device request (HTTP " + response.status + ").");
  }
  return payload;
}

async function persist(session: DesktopStaffSession) {
  const ok = await window.beBossDesktop.secureStore.set(
    sessionStorageKey(session.deviceId.replace(/^DESKTOP:/, "")),
    JSON.stringify(session)
  );
  if (!ok) throw new Error("The desktop operating-system credential vault could not store the staff device session.");
}

function parseSession(value: string | null, deviceId: string): DesktopStaffSession | null {
  if (!value) return null;
  try {
    const v = JSON.parse(value) as DesktopStaffSession;
    if (v.deviceId !== deviceIdentity(deviceId) || !v.shopId || !v.assignedUserId ||
        !v.assignedUsername || !["MANAGER", "CASHIER"].includes(v.role) ||
        !/^[a-f0-9]{64}$/i.test(v.accessToken) || !/^[a-f0-9]{64}$/i.test(v.refreshToken) ||
        !v.localAuth?.salt || !v.localAuth?.verifier || !Number.isFinite(v.localAuth?.iterations)) {
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

export async function joinDesktopExistingShop(input: {
  ownerUsername: string;
  ownerPhone: string;
  invitationCode: string;
  localPassword: string;
}): Promise<DesktopStaffSession> {
  const ownerUsername = input.ownerUsername.trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,80}$/.test(ownerUsername)) throw new Error("Enter the registered shop-owner username.");
  const digits = input.ownerPhone.replace(/[^0-9]/g, "");
  const localPhone = digits.length === 12 && digits.startsWith("250") ? digits.slice(3) :
    digits.length === 10 && digits.startsWith("0") ? digits.slice(1) : digits;
  if (!/^7[0-9]{8}$/.test(localPhone)) throw new Error("Enter the registered Rwanda shop phone number.");
  const code = input.invitationCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{8,100}$/.test(code)) throw new Error("Enter a valid one-time invitation code.");

  const nativeId = await window.beBossDesktop.getDeviceId();
  const deviceId = deviceIdentity(nativeId);
  const issued = await post("/functions/v1/ios-device-auth", {}, {
    action: "enroll_invite",
    username: ownerUsername,
    phone: "+250" + localPhone,
    joinCode: code,
    deviceId,
    deviceName: "BeBoss Desktop · " + (navigator.userAgent.slice(0, 90) || "Desktop")
  });
  const session: DesktopStaffSession = {
    shopId: clean(issued.shopId),
    shopName: clean(issued.shopName),
    ownerUsername: clean(issued.ownerUsername).toLowerCase(),
    ownerName: clean(issued.ownerName),
    ownerPhone: clean(issued.ownerPhone),
    deviceId,
    deviceRecordId: clean(issued.deviceRecordId),
    assignedUserId: clean(issued.assignedUserId),
    assignedUsername: clean(issued.assignedUsername).toLowerCase(),
    assignedUserName: clean(issued.assignedUserName),
    assignedPhone: clean(issued.assignedPhone),
    role: clean(issued.role).toUpperCase() as DesktopStaffSession["role"],
    branchId: clean(issued.branchId),
    branchName: clean(issued.branchName),
    accessToken: clean(issued.accessToken),
    refreshToken: clean(issued.refreshToken),
    accessExpiresAt: Number(issued.accessExpiresAt) || 0,
    refreshExpiresAt: Number(issued.refreshExpiresAt) || 0,
    localAuth: await makeLocalAuth(input.localPassword)
  };
  if (!session.shopId || !session.deviceRecordId || !session.assignedUserId ||
      !["MANAGER", "CASHIER"].includes(session.role) || !session.branchId ||
      !/^[a-f0-9]{64}$/i.test(session.accessToken) || !/^[a-f0-9]{64}$/i.test(session.refreshToken)) {
    throw new Error("The invitation response did not contain a complete verified staff and branch assignment.");
  }
  await persist(session);
  return session;
}

export async function loginJoinedDesktopShop(username: string, password: string): Promise<DesktopStaffSession> {
  const nativeId = await window.beBossDesktop.getDeviceId();
  const saved = await window.beBossDesktop.secureStore.get(sessionStorageKey(nativeId));
  const session = parseSession(saved, nativeId);
  if (!session) throw new Error("This desktop has not joined a shop yet. Choose Join Existing Shop and redeem an invitation.");
  if (clean(username).toLowerCase() !== session.assignedUsername) {
    throw new Error("This desktop is assigned to @" + session.assignedUsername + ". Sign in with that staff username.");
  }
  const expected = fromBase64(session.localAuth.verifier);
  const actual = await passwordVerifier(password, fromBase64(session.localAuth.salt), session.localAuth.iterations);
  if (!constantTimeEqual(expected, actual)) throw new Error("The local staff password is incorrect.");
  // Always perform a live, one-time refresh on fresh sign-in. This rejects
  // devices revoked by the owner or manager even while an older access token's
  // nominal expiry time has not yet elapsed.
  return refreshDesktopStaffSession(session, true);
}

export async function refreshDesktopStaffSession(current: DesktopStaffSession, force = false): Promise<DesktopStaffSession> {
  if (!force && current.accessExpiresAt > Date.now() + 120_000) return current;
  if (current.refreshExpiresAt <= Date.now()) {
    throw new Error("This desktop staff-device credential has expired or been revoked. Ask the business owner or branch manager to issue a new invitation.");
  }
  const rotated = await post("/functions/v1/ios-device-auth", {}, {
    action: "refresh",
    shopId: current.shopId,
    deviceId: current.deviceId,
    refreshToken: current.refreshToken
  });
  const next = {
    ...current,
    accessToken: clean(rotated.accessToken),
    refreshToken: clean(rotated.refreshToken),
    accessExpiresAt: Number(rotated.accessExpiresAt) || 0,
    refreshExpiresAt: Number(rotated.refreshExpiresAt) || 0
  };
  if (!/^[a-f0-9]{64}$/i.test(next.accessToken) || !/^[a-f0-9]{64}$/i.test(next.refreshToken)) {
    throw new Error("BeBoss did not return a valid rotated desktop staff credential.");
  }
  await persist(next);
  return next;
}

export async function callDesktopStaffAction<T extends Row = Row>(
  current: DesktopStaffSession,
  action: DesktopStaffAction,
  payload: Row = {}
): Promise<{ session: DesktopStaffSession; data: T }> {
  let session = await refreshDesktopStaffSession(current);
  try {
    const data = await post("/functions/v1/ios-device-auth", {
      "X-BeBoss-Device-ID": session.deviceId,
      "X-BeBoss-Device-Token": session.accessToken
    }, { action, ...payload }) as T;
    return { session, data };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/credential|unauthorized|revoked|not authenticated/i.test(message) && session.refreshExpiresAt > Date.now()) {
      session = await refreshDesktopStaffSession(session, true);
      const data = await post("/functions/v1/ios-device-auth", {
        "X-BeBoss-Device-ID": session.deviceId,
        "X-BeBoss-Device-Token": session.accessToken
      }, { action, ...payload }) as T;
      return { session, data };
    }
    throw error;
  }
}

export async function createDesktopBranchCashierInvite(
  current: DesktopStaffSession,
  input: { fullName: string; username: string; phone: string; deviceName?: string }
): Promise<{ session: DesktopStaffSession; data: Row }> {
  if (current.role !== "MANAGER") {
    throw new Error("Only an assigned branch manager can invite a Cashier from this desktop.");
  }
  const fullName = input.fullName.trim();
  const username = input.username.trim().toLowerCase();
  if (!fullName || fullName.length > 160) throw new Error("Enter the Cashier's full name.");
  if (!/^[a-z0-9._-]{2,80}$/.test(username)) throw new Error("Choose a unique username with 2–80 valid characters.");
  const session = await refreshDesktopStaffSession(current);
  const data = await post("/functions/v1/ios-device-auth", {
    "X-BeBoss-Device-ID": session.deviceId,
    "X-BeBoss-Device-Token": session.accessToken
  }, {
    action: "manager_staff_invite",
    fullName,
    username,
    phone: input.phone.trim(),
    deviceName: input.deviceName?.trim() || (fullName + " · BeBoss device")
  });
  return { session, data };
}

export async function forgetJoinedDesktopShop(deviceId?: string): Promise<void> {
  const nativeId = deviceId || await window.beBossDesktop.getDeviceId();
  await window.beBossDesktop.secureStore.remove(sessionStorageKey(nativeId));
}

export function isDesktopStaffSnapshot(value: unknown): value is Snapshot {
  const v = value as Partial<Snapshot> | null;
  return !!v && typeof v === "object" &&
    Array.isArray(v.products) && Array.isArray(v.sales) &&
    Array.isArray(v.users) && Array.isArray(v.branches);
}
