import { createClient } from "npm:@supabase/supabase-js@2";
import { shopShareSignature, verifyAndDecodeToken } from "./_shared/snapshot-integrity.ts";
import { isCompleteSnapshotGeneration, snapshotDeviceBaseId } from "./_shared/snapshot-generations.ts";
import { isShopSubscriptionActive, shopSubscriptionLockMessage } from "./_shared/subscription.ts";
import {
  createDeviceToken,
  DEVICE_ACCESS_TTL_MS,
  DEVICE_REFRESH_TTL_MS,
  isDeviceToken,
  sha256Hex,
} from "./_shared/device-credentials.ts";

type Row = Record<string, unknown>;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-beboss-device-id, x-beboss-device-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(status: number, body: Row) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
function text(value: unknown): string {
  return value == null ? "" : String(value);
}
function normalizePhone(value: string): string {
  return value.replace(/\D/g, "").slice(-9);
}
function ownerPhoneE164(value: string): string {
  const digits = value.replace(/\D/g, "");
  const local = digits.length === 9 ? digits
    : digits.startsWith("250") && digits.length === 12 ? digits.slice(3)
    : digits.startsWith("0") && digits.length === 10 ? digits.slice(1)
    : "";
  if (!/^7\d{8}$/.test(local)) {
    throw new Error("Enter the Rwanda mobile number registered to this BeBoss shop.");
  }
  return "+250" + local;
}
const BB3_ANDROID_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEEnH8Qg10M7lur8WocoKgklEJ98F6
UF9J9ektcbwahKU79+sHZdQAejA76NlwNldXfWaZGFNYu+ziDItMapV7dA==
-----END PUBLIC KEY-----`;

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function derEcdsaToRawSignature(input: Uint8Array): Uint8Array {
  let offset = 0;
  if (input[offset++] !== 0x30) throw new Error("Invalid BB3 signature encoding.");
  const sequenceLength = input[offset++];
  if (sequenceLength !== input.length - 2 || input[offset++] !== 0x02) {
    throw new Error("Invalid BB3 signature sequence.");
  }
  const readIntegerBody = () => {
    const length = input[offset++];
    if (!length || length > 33 || offset + length > input.length) {
      throw new Error("Invalid BB3 signature integer length.");
    }
    let value = input.slice(offset, offset + length);
    offset += length;
    while (value.length > 32 && value[0] === 0) value = value.slice(1);
    if (value.length > 32) throw new Error("Invalid BB3 signature integer size.");
    const padded = new Uint8Array(32);
    padded.set(value, 32 - value.length);
    return padded;
  };
  const r = readIntegerBody();
  if (input[offset++] !== 0x02) throw new Error("Invalid BB3 signature integer.");
  const s = readIntegerBody();
  if (offset !== input.length) throw new Error("Unexpected BB3 signature data.");
  const raw = new Uint8Array(64);
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

async function verifyIosBb3Signature(
  code: string,
  username: string,
  phone: string,
  planDigest: string
): Promise<boolean> {
  const parts = code.split("-");
  if (parts.length !== 7 || parts[0] !== "BB3") return false;
  const [kind, tier, dayText, expiryText, accountText, nonce, signatureText] = parts;
  const days = Number(dayText);
  const expiryDay = /^[A-F0-9]{3,8}$/.test(expiryText ?? "")
    ? Number.parseInt(expiryText, 16) : Number.NaN;
  if (kind !== "BB3" || !/^[A-Z]{2,12}$/.test(tier ?? "") ||
      !/^\d{1,3}$/.test(dayText ?? "") || !Number.isInteger(days) || days < 1 || days > 800 ||
      !Number.isFinite(expiryDay) ||
      !/^[A-F0-9]{6}$/.test(accountText ?? "") ||
      !/^[A-F0-9]{24}$/.test(nonce ?? "") ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(signatureText ?? "")) return false;
  const accountHash = (await sha256Hex(
    username.trim().toLowerCase() + ":" + normalizePhone(phone)
  )).slice(0, 6).toUpperCase();
  if (accountText !== accountHash || nonce !== planDigest.slice(0, 24).toUpperCase()) return false;
  try {
    const publicKey = await crypto.subtle.importKey(
      "spki",
      base64ToBytes(BB3_ANDROID_PUBLIC_KEY_PEM.replace(
        /-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, ""
      )),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const signature = derEcdsaToRawSignature(base64ToBytes(signatureText));
    const payloadBytes = new TextEncoder().encode(
      "BB3:" + tier + ":" + dayText + ":" + expiryText + ":" + accountText + ":" + nonce
    );
    const signatureBuffer = new ArrayBuffer(signature.byteLength);
    new Uint8Array(signatureBuffer).set(signature);
    const payloadBuffer = new ArrayBuffer(payloadBytes.byteLength);
    new Uint8Array(payloadBuffer).set(payloadBytes);
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, publicKey, signatureBuffer, payloadBuffer
    );
  } catch {
    return false;
  }
}

async function redeemIosUnlockCode(
  req: Request,
  url: string,
  publishableKey: string,
  admin: ReturnType<typeof createClient>,
  body: Row
): Promise<Row> {
  const device = await authorizeIosDevice(req, url, publishableKey);
  if (device.role !== "OWNER") {
    throw new Error("Only the registered shop owner can redeem a BeBoss BB3 unlock code.");
  }
  const rateKey = await sha256Hex(device.shopId + ":" + device.deviceId);
  const rateResponse = await admin.rpc("consume_rate_limit", {
    p_scope: "ios_unlock",
    p_key_hash: rateKey,
    p_max_hits: 8,
    p_window_seconds: 900
  });
  const rate = Array.isArray(rateResponse.data) ? rateResponse.data[0] : rateResponse.data;
  if (rateResponse.error || typeof rate?.allowed !== "boolean") {
    throw new Error("Secure activation-code verification is temporarily unavailable.");
  }
  if (!rate.allowed) throw new Error("Too many activation attempts. Wait 15 minutes and try again.");

  const rawCode = text(body.code).trim();
  if (rawCode.length < 8 || rawCode.length > 512) throw new Error("Enter a complete BeBoss BB3 activation code.");
  const rawParts = rawCode.split("-");
  if (String(rawParts[0] ?? "").toUpperCase() !== "BB3" || rawParts.length !== 7) {
    throw new Error("This iPhone accepts signed BB3 activation codes. Ask the owner or BeBoss administrator for a current BB3 code.");
  }
  const code = [
    "BB3",
    String(rawParts[1] ?? "").toUpperCase(),
    rawParts[2],
    String(rawParts[3] ?? "").toUpperCase(),
    String(rawParts[4] ?? "").toUpperCase(),
    String(rawParts[5] ?? "").toUpperCase(),
    rawParts[6]
  ].join("-");
  const { data: codeRow, error: codeError } = await admin.from("unlock_codes")
    .select("id,unlock_code,shop_username,shop_phone,tier_code,plan_days,status,plan_digest,amount_rwf")
    .eq("unlock_code", code)
    .eq("shop_username", device.ownerUsername)
    .maybeSingle();
  if (codeError) throw new Error("Could not verify the activation code against the BeBoss registry.");
  if (!codeRow ||
      text(codeRow.shop_username).trim().toLowerCase() !== device.ownerUsername ||
      normalizePhone(text(codeRow.shop_phone)) !== normalizePhone(device.ownerPhone)) {
    throw new Error("This activation code was not issued for the signed-in shop owner.");
  }
  const tier = text(codeRow.tier_code).trim().toUpperCase();
  const days = number(codeRow.plan_days);
  const parts = code.split("-");
  const expiryText = text(parts[3]).toUpperCase();
  const expiryDay = /^[A-F0-9]{3,8}$/.test(expiryText) ? Number.parseInt(expiryText, 16) : Number.NaN;
  const accountHash = (await sha256Hex(
    device.ownerUsername.toLowerCase() + ":" + normalizePhone(device.ownerPhone)
  )).slice(0, 6).toUpperCase();
  if (!/^[A-Z]{2,12}$/.test(tier) || !Number.isInteger(days) || days < 1 || days > 800 ||
      String(parts[1]).toUpperCase() !== tier || Number(parts[2]) !== days ||
      !Number.isFinite(expiryDay) ||
      (text(codeRow.status).toUpperCase() === "ISSUED" && Math.floor(Date.now() / 86_400_000) > expiryDay) ||
      String(parts[4]).toUpperCase() !== accountHash ||
      !/^[A-F0-9]{64}$/i.test(text(codeRow.plan_digest)) ||
      !["ISSUED", "REDEEMED"].includes(text(codeRow.status).toUpperCase())) {
    throw new Error("The activation code does not match the issued account, plan, status or expiry details.");
  }
  if (!(await verifyIosBb3Signature(code, device.ownerUsername, device.ownerPhone, text(codeRow.plan_digest)))) {
    throw new Error("The BB3 cryptographic signature or payment-plan binding could not be verified.");
  }
  const { data: result, error } = await admin.rpc("redeem_beboss_unlock_code", {
    p_shop_sync_key: device.shopId,
    p_unlock_code_id: text(codeRow.id),
    p_unlock_code: code,
    p_plan_days: days
  });
  if (error || !result) {
    throw new Error(error?.message || "The server could not activate the subscription for this shop.");
  }
  const entitlement = Array.isArray(result) ? result[0] : result;
  if (!entitlement || !isShopSubscriptionActive(
    entitlement.subscription_status,
    entitlement.subscription_expires_at,
    Date.now()
  )) {
    throw new Error("The activation code was accepted, but the shop entitlement could not be confirmed active. Refresh the device status and contact BeBoss support if this continues.");
  }
  return {
    ok: true,
    redeemed: true,
    alreadyRedeemed: entitlement.already_redeemed === true,
    tier,
    days,
    amountRwf: number(codeRow.amount_rwf),
    redeemedAt: number(entitlement.redeemed_at),
    subscriptionStatus: text(entitlement.subscription_status).toUpperCase(),
    subscriptionExpiresAt: number(entitlement.subscription_expires_at),
    serverTime: Date.now()
  };
}

function ownerKey(username: string, phone: string): string {
  const user = username.trim().toLowerCase();
  const digits = normalizePhone(phone);
  if (!/^[a-z0-9._-]{2,80}$/.test(user) || digits.length !== 9) {
    throw new Error("The registered shop identity is invalid.");
  }
  return user + "_" + digits;
}
function jwtAuthTime(req: Request): number {
  const header = req.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const payload = token.split(".")[1] || "";
  if (!payload) return 0;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const claims = JSON.parse(atob(normalized)) as Row;
    const value = Number(claims.auth_time);
    return Number.isFinite(value) ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

async function verifyFreshOwner(
  req: Request,
  input: Row,
  url: string,
  publishableKey: string,
  admin: ReturnType<typeof createClient>
) {
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    throw new Error("Sign in with the registered shop-owner phone first.");
  }
  const accessToken = authorization.slice(7);
  const authTime = jwtAuthTime(req);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!authTime || authTime > nowSeconds + 60 || nowSeconds - authTime > 15 * 60) {
    throw new Error("Verify the registered owner phone again before pairing this iPhone.");
  }
  const userClient = createClient(url, publishableKey, {
    global: { headers: { Authorization: "Bearer " + accessToken } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  const user = authData?.user;
  const username = text(input.username).trim().toLowerCase();
  const phone = ownerPhoneE164(text(input.phone));
  if (authError || !user?.id || !user.phone_confirmed_at ||
      normalizePhone(text(user.phone)) !== normalizePhone(phone)) {
    throw new Error("The SMS-verified account does not match the registered shop-owner phone.");
  }

  const shopId = ownerKey(username, phone);
  const { data: shop, error: shopError } = await admin
    .from("shop_accounts")
    .select("id,shop_name,owner_name,owner_username,owner_phone,remote_kill_switch,subscription_status,subscription_expires_at,monthly_fee_rwf,branch_count,worker_count,device_count,device_limit,auto_unlocked_at")
    .eq("id", shopId)
    .maybeSingle();
  if (shopError || !shop ||
      text(shop.owner_username).trim().toLowerCase() !== username ||
      normalizePhone(text(shop.owner_phone)) !== normalizePhone(phone)) {
    throw new Error("The verified phone and username do not match a registered BeBoss shop owner.");
  }
  if (shop.remote_kill_switch === true) {
    throw new Error("This shop has been disabled by BeBoss support.");
  }

  const { data: membership, error: membershipError } = await admin
    .from("shop_owner_memberships")
    .select("id,status,revoked_at")
    .eq("shop_id", shopId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError) throw new Error("Could not validate shop-owner membership.");
  if (membership && (membership.status !== "ACTIVE" || Number(membership.revoked_at || 0) > 0)) {
    throw new Error("Owner access to this shop has been revoked.");
  }
  if (!membership) {
    const { error: insertError } = await admin.from("shop_owner_memberships").insert({
      shop_id: shopId,
      user_id: user.id,
      owner_username: username,
      owner_phone: text(shop.owner_phone),
      status: "ACTIVE",
      last_verified_at: Date.now(),
      revoked_at: 0,
    });
    if (insertError) {
      const { data: raced, error: raceError } = await admin
        .from("shop_owner_memberships")
        .select("id,status,revoked_at")
        .eq("shop_id", shopId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (raceError || !raced || raced.status !== "ACTIVE" || Number(raced.revoked_at || 0) > 0) {
        throw new Error("Could not finish secure shop-owner enrollment.");
      }
    }
  } else {
    await admin.from("shop_owner_memberships")
      .update({ last_verified_at: Date.now() })
      .eq("shop_id", shopId)
      .eq("user_id", user.id)
      .eq("status", "ACTIVE")
      .eq("revoked_at", 0);
  }
  return { userId: user.id, shopId, shopName: text(shop.shop_name), ownerUsername: username };
}

async function enrollDevice(req: Request, body: Row, config: { url: string; publishableKey: string; serviceKey: string }, admin: ReturnType<typeof createClient>) {
  const owner = await verifyFreshOwner(req, body, config.url, config.publishableKey, admin);
  const deviceId = text(body.deviceId).trim();
  const deviceName = text(body.deviceName).trim();
  const joinCode = text(body.joinCode).trim().toUpperCase();
  if (!/^(?:(?:IOS|DESKTOP):[0-9a-fA-F-]{36}|ANDROID:[0-9a-fA-F-]{36}|DEV-[0-9A-Fa-f]{8})$/.test(deviceId) ||
      !deviceName || deviceName.length > 120 ||
      !/^[A-Z0-9-]{8,100}$/.test(joinCode)) {
    throw new Error("The iPhone ID, device name or owner-issued join code is invalid.");
  }

  const codeHash = await sha256Hex(joinCode);
  const { data: device, error: redeemError } = await admin.rpc("redeem_ios_shop_device_invite", {
    p_shop_sync_key: owner.shopId,
    p_code_hash: codeHash,
    p_device_id: deviceId,
    p_device_name: deviceName,
    p_owner_user_id: owner.userId,
  });
  if (redeemError || !device || typeof device !== "object") {
    throw new Error("The owner-issued invitation is invalid, expired, revoked, or no longer assigned to an active device slot.");
  }
  const assignedUserId = text((device as Row).assignedUserId);
  const deviceRecordId = text((device as Row).deviceRecordId);
  const role = text((device as Row).role).toUpperCase();
  if (!assignedUserId || !deviceRecordId || !["OWNER", "MANAGER", "CASHIER"].includes(role)) {
    throw new Error("The enrolled iPhone has no valid assigned user or role.");
  }
  const assignedResult = await admin.from("shop_users")
    .select("user_id,username,full_name,phone,role,is_active,assigned_branch_id")
    .eq("shop_sync_key", owner.shopId)
    .eq("user_id", assignedUserId)
    .maybeSingle();
  const assignedUser = assignedResult.data as Row | null;
  if (assignedResult.error || !assignedUser || assignedUser.is_active !== true ||
      text(assignedUser.role).toUpperCase() !== role || !text(assignedUser.username).trim()) {
    throw new Error("The invitation's staff assignment is no longer active. Ask the owner to issue a new device invitation.");
  }

  const accessToken = createDeviceToken();
  const refreshToken = createDeviceToken();
  const now = Date.now();
  const accessExpiresAt = now + DEVICE_ACCESS_TTL_MS;
  const refreshExpiresAt = now + DEVICE_REFRESH_TTL_MS;
  const { data: issued, error: issueError } = await admin.rpc("issue_android_device_credential", {
    p_shop_id: owner.shopId,
    p_device_id: deviceId,
    p_device_record_id: deviceRecordId,
    p_access_token_hash: await sha256Hex(accessToken),
    p_refresh_token_hash: await sha256Hex(refreshToken),
    p_access_expires_at: accessExpiresAt,
    p_refresh_expires_at: refreshExpiresAt,
  });
  if (issueError || !issued || (issued as Row).issued !== true) {
    throw new Error("The iPhone device credential could not be issued.");
  }
  return {
    ok: true,
    shopId: owner.shopId,
    shopName: owner.shopName,
    ownerUsername: owner.ownerUsername,
    deviceId,
    deviceRecordId,
    assignedUserId,
    assignedUsername: text(assignedUser.username).trim().toLowerCase(),
    assignedUserName: text(assignedUser.full_name || assignedUser.username).trim(),
    assignedPhone: text(assignedUser.phone),
    role,
    branchId: text((device as Row).branchId),
    branchName: text((device as Row).branchName),
    accessToken,
    refreshToken,
    accessExpiresAt,
    refreshExpiresAt,
  };
}

async function enrollDeviceFromInvitation(
  body: Row,
  config: { url: string; serviceKey: string },
  admin: ReturnType<typeof createClient>
) {
  const username = text(body.username).trim().toLowerCase();
  const phone = ownerPhoneE164(text(body.phone));
  const shopId = ownerKey(username, phone);
  const deviceId = text(body.deviceId).trim();
  const deviceName = text(body.deviceName).trim().slice(0, 120);
  const joinCode = text(body.joinCode).trim().toUpperCase();
  if (!/^(?:(?:IOS|DESKTOP):[0-9a-fA-F-]{36}|ANDROID:[0-9a-fA-F-]{36}|DEV-[0-9A-Fa-f]{8})$/.test(deviceId) || !deviceName ||
      !/^[A-Z0-9-]{8,100}$/.test(joinCode)) {
    throw new Error("The iPhone identity, shop details or single-use invitation code is invalid.");
  }

  const { data: shop, error: shopError } = await admin.from("shop_accounts")
    .select("id,shop_name,owner_name,owner_username,owner_phone,remote_kill_switch")
    .eq("id", shopId).maybeSingle();
  if (shopError || !shop || shop.remote_kill_switch === true ||
      text(shop.owner_username).trim().toLowerCase() !== username ||
      normalizePhone(text(shop.owner_phone)) !== normalizePhone(phone)) {
    throw new Error("The shop username and registered phone do not identify an available BeBoss business.");
  }

  // The invitation is the enrolment authority. SQL guarantees that only an owner
  // or the manager for the target branch can issue it, and that its hash is
  // one-time, expires quickly, and is bound to one pre-authorized device slot.
  const tenantAdmin = createClient(config.url, config.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "X-Shop-Sync-Key": shopId } }
  });
  const { data: redeemed, error: redeemError } = await tenantAdmin.rpc("redeem_shop_device_invite", {
    p_shop_sync_key: shopId,
    p_code_hash: await sha256Hex(joinCode),
    p_device_id: deviceId,
    p_device_name: deviceName
  });
  const device = redeemed && typeof redeemed === "object" ? redeemed as Row : null;
  if (redeemError || !device) {
    throw new Error("This invitation is invalid, expired, already used, revoked, or no longer assigned to an available device slot.");
  }

  const deviceRecordId = text(device.id);
  const assignedUserId = text(device.assigned_user_id);
  const role = text(device.role).toUpperCase();
  const branchId = text(device.branch_id);
  if (!deviceRecordId || !assignedUserId || !["MANAGER", "CASHIER"].includes(role) || !branchId) {
    throw new Error("The invitation did not resolve to an active branch staff assignment.");
  }
  const [assignedResult, branchResult] = await Promise.all([
    admin.from("shop_users")
      .select("user_id,username,full_name,phone,role,is_active,assigned_branch_id,assigned_branch_name")
      .eq("shop_sync_key", shopId).eq("user_id", assignedUserId).maybeSingle(),
    admin.from("shop_branches").select("id,name,is_active")
      .eq("shop_sync_key", shopId).eq("id", branchId).maybeSingle()
  ]);
  const assigned = assignedResult.data as Row | null;
  const branch = branchResult.data as Row | null;
  if (assignedResult.error || !assigned || assigned.is_active !== true ||
      text(assigned.role).toUpperCase() !== role ||
      text(assigned.assigned_branch_id) !== branchId ||
      branchResult.error || !branch || branch.is_active !== true ||
      !text(assigned.username).trim()) {
    throw new Error("The assigned staff account or branch is inactive, mismatched, or has been revoked.");
  }

  const accessToken = createDeviceToken();
  const refreshToken = createDeviceToken();
  const now = Date.now();
  const accessExpiresAt = now + DEVICE_ACCESS_TTL_MS;
  const refreshExpiresAt = now + DEVICE_REFRESH_TTL_MS;
  const { data: issued, error: issueError } = await admin.rpc("issue_android_device_credential", {
    p_shop_id: shopId,
    p_device_id: deviceId,
    p_device_record_id: deviceRecordId,
    p_access_token_hash: await sha256Hex(accessToken),
    p_refresh_token_hash: await sha256Hex(refreshToken),
    p_access_expires_at: accessExpiresAt,
    p_refresh_expires_at: refreshExpiresAt
  });
  if (issueError || !issued || (issued as Row).issued !== true) {
    throw new Error("The secure device credential could not be issued for this invitation.");
  }
  return {
    ok: true,
    shopId,
    shopName: text(shop.shop_name),
    ownerUsername: username,
    ownerName: text(shop.owner_name),
    ownerPhone: text(shop.owner_phone),
    subscriptionStatus: text(shop.subscription_status).toUpperCase(),
    subscriptionExpiresAt: number(shop.subscription_expires_at),
    monthlyFeeRwf: number(shop.monthly_fee_rwf),
    branchCount: Math.max(1, number(shop.branch_count)),
    workerCount: Math.max(1, number(shop.worker_count)),
    deviceCount: Math.max(1, number(shop.device_count)),
    deviceLimit: Math.max(1, number(shop.device_limit)),
    autoUnlockedAt: number(shop.auto_unlocked_at),
    deviceId,
    deviceRecordId,
    assignedUserId,
    assignedUsername: text(assigned.username).trim().toLowerCase(),
    assignedUserName: text(assigned.full_name),
    assignedPhone: text(assigned.phone),
    role,
    branchId,
    branchName: text(branch.name || assigned.assigned_branch_name),
    accessToken,
    refreshToken,
    accessExpiresAt,
    refreshExpiresAt
  };
}

async function createManagerStaffInvitation(
  req: Request,
  url: string,
  publishableKey: string,
  serviceKey: string,
  admin: ReturnType<typeof createClient>,
  body: Row
): Promise<Row> {
  const manager = await authorizeIosDevice(req, url, publishableKey);
  if (!isShopSubscriptionActive(manager.subscriptionStatus, manager.subscriptionExpiresAt)) {
    throw new Error(shopSubscriptionLockMessage(manager.subscriptionStatus, manager.subscriptionExpiresAt));
  }
  if (manager.role !== "MANAGER" || !manager.branchId || !manager.assignedUserId) {
    throw new Error("Only a verified branch manager can create a branch Cashier and issue its device invitation.");
  }
  const fullName = text(body.fullName || body.name).trim().replace(/\\s+/g, " ");
  const username = text(body.username).trim().toLowerCase();
  const phone = text(body.phone).trim().slice(0, 40);
  const deviceName = text(body.deviceName).trim().slice(0, 120) || "BeBoss staff device";
  if (!fullName || fullName.length > 160) throw new Error("Enter a valid staff full name (1–160 characters).");
  if (!/^[a-z0-9._-]{2,80}$/.test(username)) throw new Error("Choose a staff username with 2–80 letters, numbers, dots, underscores or hyphens.");
  if (phone && !/^[+0-9() .-]{7,40}$/.test(phone)) throw new Error("Enter a valid staff contact phone number or leave it blank.");

  const [branchReply, duplicateReply] = await Promise.all([
    admin.from("shop_branches").select("id,name,is_active")
      .eq("shop_sync_key", manager.shopId).eq("id", manager.branchId).maybeSingle(),
    admin.from("shop_users").select("user_id,role,assigned_branch_id")
      .eq("shop_sync_key", manager.shopId).eq("username", username).maybeSingle()
  ]);
  if (branchReply.error || !branchReply.data || branchReply.data.is_active !== true) {
    throw new Error("The branch assigned to this manager is no longer active. Ask the business owner to review the assignment.");
  }
  if (duplicateReply.error) throw new Error("The shop staff directory could not be checked for username conflicts.");
  if (duplicateReply.data) throw new Error("The username @" + username + " is already registered in this business.");

  const userId = crypto.randomUUID();
  const deviceRecordId = crypto.randomUUID();
  const now = Date.now();
  const joinBytes = crypto.getRandomValues(new Uint8Array(16));
  const joinCode = "BB-" + Array.from(joinBytes, value => value.toString(16).padStart(2, "0")).join("").toUpperCase();
  const codeHash = await sha256Hex(joinCode);
  const branchName = text(branchReply.data.name);
  const managerToken = text(req.headers.get("X-BeBoss-Device-Token")).trim();
  const scopedAdmin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        "X-Shop-Sync-Key": manager.shopId,
        "X-BeBoss-Device-ID": manager.deviceId,
        "X-BeBoss-Device-Token": managerToken
      }
    }
  });

  const userRow = {
    id: manager.shopId + "::" + userId,
    shop_sync_key: manager.shopId,
    shop_name: manager.shopName,
    user_id: userId,
    full_name: fullName,
    username,
    phone,
    role: "CASHIER",
    assigned_branch_id: manager.branchId,
    assigned_branch_name: branchName,
    is_active: true,
    updated_at: now
  };
  const { error: userInsertError } = await scopedAdmin.from("shop_users").insert(userRow);
  if (userInsertError) {
    throw new Error(userInsertError.code === "23505"
      ? "That username or staff identity is already registered in this shop."
      : "The new Cashier could not be saved to the verified shop directory: " + userInsertError.message);
  }

  const deviceRow = {
    id: deviceRecordId,
    shop_sync_key: manager.shopId,
    shop_name: manager.shopName,
    device_id: "",
    device_name: deviceName,
    join_code: "",
    assigned_user_id: userId,
    assigned_username: username,
    assigned_user_name: fullName,
    role: "CASHIER",
    branch_id: manager.branchId,
    branch_name: branchName,
    is_owner_primary: false,
    is_active: true,
    monthly_fee_addon_rwf: 1000,
    last_synced_at: 0,
    created_at: now,
    updated_at: now
  };
  const { error: deviceInsertError } = await scopedAdmin.from("shop_devices").insert(deviceRow);
  if (deviceInsertError) {
    await scopedAdmin.from("shop_users").delete().eq("id", userRow.id);
    throw new Error("The staff record exists, but the device slot could not be registered. The staff record was rolled back: " + deviceInsertError.message);
  }

  const { data: invitation, error: inviteError } = await scopedAdmin.rpc("issue_shop_device_invite", {
    p_shop_sync_key: manager.shopId,
    p_device_record_id: deviceRecordId,
    p_code_hash: codeHash,
    p_created_by_device_id: manager.deviceId,
    p_created_by_user_id: manager.assignedUserId,
    p_branch_id: manager.branchId,
    p_expires_at: now + 60 * 60 * 1000
  });
  const inviteData = invitation && typeof invitation === "object" ? invitation as Row : {};
  if (inviteError || inviteData.issued !== true) {
    await scopedAdmin.from("shop_devices").delete().eq("id", deviceRecordId);
    await scopedAdmin.from("shop_users").delete().eq("id", userRow.id);
    throw new Error("BeBoss could not issue a secure, single-use Join Existing Shop invitation. No worker or device slot was kept." +
      (inviteError?.message ? " " + inviteError.message : ""));
  }

  // Recalculate the authoritative counts used by the server-side subscription
  // fee trigger. The first owner/primary device are included in the base plan;
  // this new Cashier and extra device each add FRw 1,000 per month.
  const [branchCountReply, workerCountReply, deviceCountReply, accountUsageReply] = await Promise.all([
    admin.from("shop_branches").select("id", { count: "exact", head: true })
      .eq("shop_sync_key", manager.shopId).eq("is_active", true),
    admin.from("shop_users").select("user_id", { count: "exact", head: true })
      .eq("shop_sync_key", manager.shopId).eq("is_active", true),
    admin.from("shop_devices").select("id", { count: "exact", head: true })
      .eq("shop_sync_key", manager.shopId).eq("is_active", true),
    admin.from("shop_accounts").select("branch_count,worker_count,device_count,device_limit")
      .eq("id", manager.shopId).maybeSingle()
  ]);
  if (branchCountReply.error || workerCountReply.error || deviceCountReply.error ||
      accountUsageReply.error || !accountUsageReply.data) {
    await scopedAdmin.from("shop_devices").delete().eq("id", deviceRecordId);
    await scopedAdmin.from("shop_users").delete().eq("id", userRow.id);
    throw new Error("The worker and device were rolled back because BeBoss could not verify the shop's stored and active billing counts.");
  }
  // Existing subscribed usage can be ahead of shop_users when older terminal
  // staff metadata has not fully synchronized. Never silently reduce a recorded
  // paid worker baseline; this new Cashier adds one to that baseline. The live
  // device query already includes this new slot and remains the device authority.
  const branchCount = Math.max(1, branchCountReply.count || 0, number(accountUsageReply.data.branch_count));
  const workerCount = Math.max(1, workerCountReply.count || 0, Math.floor(number(accountUsageReply.data.worker_count)) + 1);
  const deviceCount = Math.max(1, deviceCountReply.count || 0, Math.floor(number(accountUsageReply.data.device_count)) + 1);
  const monthlyFee = await admin.rpc("compute_expected_subscription_fee", {
    p_branch_count: branchCount,
    p_worker_count: workerCount,
    p_duration_months: 1,
    p_device_count: deviceCount
  });
  if (monthlyFee.error || !Number.isFinite(Number(monthlyFee.data))) {
    await scopedAdmin.from("shop_devices").delete().eq("id", deviceRecordId);
    await scopedAdmin.from("shop_users").delete().eq("id", userRow.id);
    throw new Error("The Cashier invitation was rolled back because BeBoss could not calculate the revised monthly subscription amount.");
  }
  const { error: countsError } = await admin.from("shop_accounts").update({
    branch_count: branchCount,
    worker_count: workerCount,
    device_count: deviceCount,
    device_limit: Math.max(1, Math.floor(number(accountUsageReply.data.device_limit)) || 1, deviceCount),
    monthly_fee_rwf: Number(monthlyFee.data),
    updated_at: now
  }).eq("id", manager.shopId);
  if (countsError) {
    await scopedAdmin.from("shop_devices").delete().eq("id", deviceRecordId);
    await scopedAdmin.from("shop_users").delete().eq("id", userRow.id);
    throw new Error("The Cashier invitation was rolled back because BeBoss could not persist the revised worker/device billing counts.");
  }

  return {
    ok: true,
    staff: {
      userId,
      fullName,
      username,
      phone,
      role: "CASHIER",
      branchId: manager.branchId,
      branchName,
      isActive: true
    },
    device: {
      deviceRecordId,
      deviceName,
      role: "CASHIER",
      branchId: manager.branchId,
      branchName,
      monthlyDeviceAddonRwf: 1000
    },
    invitation: {
      joinCode,
      expiresAt: now + 60 * 60 * 1000,
      singleUse: true
    },
    monthlyExtraWorkerFeeRwf: 1000,
    monthlyExtraDeviceFeeRwf: 1000
  };
}

async function refreshDevice(body: Row, admin: ReturnType<typeof createClient>) {
  const shopId = text(body.shopId).trim();
  const deviceId = text(body.deviceId).trim();
  const refreshToken = body.refreshToken;
  if (!shopId || shopId.length > 120 || !/^(?:(?:IOS|DESKTOP):[0-9a-fA-F-]{36}|ANDROID:[0-9a-fA-F-]{36}|DEV-[0-9A-Fa-f]{8})$/.test(deviceId) || !isDeviceToken(refreshToken)) {
    throw new Error("The iPhone refresh credential is invalid. Re-enroll this terminal with its owner invitation.");
  }
  const accessToken = createDeviceToken();
  const nextRefreshToken = createDeviceToken();
  const now = Date.now();
  const accessExpiresAt = now + DEVICE_ACCESS_TTL_MS;
  const refreshExpiresAt = now + DEVICE_REFRESH_TTL_MS;
  const { data, error } = await admin.rpc("rotate_android_device_credential", {
    p_shop_id: shopId,
    p_device_id: deviceId,
    p_old_refresh_hash: await sha256Hex(refreshToken),
    p_new_access_token_hash: await sha256Hex(accessToken),
    p_new_refresh_token_hash: await sha256Hex(nextRefreshToken),
    p_access_expires_at: accessExpiresAt,
    p_refresh_expires_at: refreshExpiresAt,
  });
  if (error || data !== true) {
    throw new Error("The iPhone refresh credential is invalid, expired, or revoked.");
  }
  return { ok: true, shopId, deviceId, accessToken, refreshToken: nextRefreshToken, accessExpiresAt, refreshExpiresAt };
}

type IosDeviceContext = {
  shopId: string;
  shopName: string;
  ownerUsername: string;
  ownerPhone: string;
  deviceId: string;
  deviceRecordId: string;
  assignedUserId: string;
  role: "OWNER" | "MANAGER" | "CASHIER";
  branchId: string;
  branchName: string;
  actorName: string;
  subscriptionStatus: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
  subscriptionExpiresAt: number;
  publishableKey: string;
  serviceKey: string;
};
const SNAPSHOT_COLLECTIONS = [
  "products", "customers", "sales", "saleItems", "customerPayments",
  "purchases", "stockTransfers", "branches", "users"
] as const;
type SnapshotCollection = typeof SNAPSHOT_COLLECTIONS[number];
type Snapshot = Record<string, unknown> & {
  metadata: Row;
  shopProfile: Row;
  tombstones: Row[];
};

function number(value: unknown): number {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}
function arrayRows(value: unknown): Row[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is Row => !!row && typeof row === "object" && !Array.isArray(row));
}
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let index = 0; index < a.length; index++) result |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return result === 0;
}

async function authorizeIosDevice(
  req: Request,
  url: string,
  publishableKey: string
): Promise<IosDeviceContext> {
  const deviceId = text(req.headers.get("X-BeBoss-Device-ID")).trim();
  const accessToken = text(req.headers.get("X-BeBoss-Device-Token")).trim();
  if (!/^(?:(?:IOS|DESKTOP):[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|ANDROID:[0-9a-fA-F-]{36}|DEV-[0-9A-Fa-f]{8})$/.test(deviceId) ||
      !isDeviceToken(accessToken)) {
    throw new Error("A valid enrolled BeBoss mobile or desktop device credential is required.");
  }

  // PostgREST resolves this pair through current_shop_sync_key(). Invalid device
  // credentials resolve to an empty tenant and can never fall back to a caller key.
  const scoped = createClient(url, publishableKey, {
    global: { headers: { "X-BeBoss-Device-ID": deviceId, "X-BeBoss-Device-Token": accessToken } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const shopResult = await scoped.from("shop_accounts")
    .select("id,shop_name,owner_username,owner_phone,remote_kill_switch,subscription_status,subscription_expires_at")
    .maybeSingle();
  const shop = shopResult.data as Row | null;
  if (shopResult.error || !shop || shop.remote_kill_switch === true) {
    throw new Error("The iPhone device is not authenticated for an active BeBoss shop.");
  }

  const deviceResult = await scoped.from("shop_devices")
    .select("id,device_id,assigned_user_id,role,branch_id,branch_name,is_active")
    .eq("device_id", deviceId)
    .eq("is_active", true)
    .maybeSingle();
  const device = deviceResult.data as Row | null;
  if (deviceResult.error || !device || text(device.device_id) !== deviceId) {
    throw new Error("This device is not present in the active BeBoss shop device registry.");
  }

  const assignedUserId = text(device.assigned_user_id).trim();
  const role = text(device.role).toUpperCase();
  if (!assignedUserId || !["OWNER", "MANAGER", "CASHIER"].includes(role)) {
    throw new Error("This device is not assigned to an active shop staff account.");
  }
  const staffResult = await scoped.from("shop_users")
    .select("user_id,username,full_name,role,is_active,assigned_branch_id")
    .eq("user_id", assignedUserId)
    .maybeSingle();
  const staff = staffResult.data as Row | null;
  if (staffResult.error || !staff || staff.is_active !== true ||
      text(staff.user_id) !== assignedUserId || text(staff.role).toUpperCase() !== role) {
    throw new Error("The iPhone staff assignment is inactive or its role no longer matches.");
  }

  const branchId = text(device.branch_id).trim();
  const staffBranchId = text(staff.assigned_branch_id).trim();
  if (role !== "OWNER" && (!branchId || !staffBranchId || staffBranchId !== branchId)) {
    throw new Error("This device is not assigned to the same active branch as its staff account.");
  }
  const branchResult = branchId
    ? await scoped.from("shop_branches").select("id,name,is_active").eq("id", branchId).maybeSingle()
    : { data: null, error: null };
  if (branchResult.error || (branchId && (!branchResult.data || branchResult.data.is_active !== true))) {
    throw new Error("The iPhone's assigned branch is no longer active.");
  }

  return {
    shopId: text(shop.id),
    shopName: text(shop.shop_name),
    ownerUsername: text(shop.owner_username).trim().toLowerCase(),
    ownerPhone: text(shop.owner_phone),
    deviceId,
    deviceRecordId: text(device.id),
    assignedUserId,
    role: role as IosDeviceContext["role"],
    branchId,
    branchName: text(branchResult.data?.name || device.branch_name),
    actorName: text(staff.full_name || staff.username),
    subscriptionStatus: text(shop.subscription_status).toUpperCase() as IosDeviceContext["subscriptionStatus"],
    subscriptionExpiresAt: number(shop.subscription_expires_at),
    publishableKey,
    serviceKey: ""
  };
}

async function getIosLanSecret(
  req: Request, url: string, publishableKey: string, admin: any
): Promise<Row> {
  const device = await authorizeIosDevice(req, url, publishableKey);
  if (device.role !== "OWNER" && device.role !== "MANAGER") {
    throw new Error("Only a shop owner or assigned branch manager can use secure local-network sync.");
  }
  const result = await admin.from("shop_accounts")
    .select("lan_sync_secret,remote_kill_switch")
    .eq("id", device.shopId)
    .maybeSingle();
  const secret = text(result.data?.lan_sync_secret).trim().toLowerCase();
  if (result.error || !result.data || result.data.remote_kill_switch === true || !/^[a-f0-9]{64}$/.test(secret)) {
    throw new Error("The shop has not provisioned its protected LAN pairing key. Connect an owner Android terminal to BeBoss Cloud first.");
  }
  return { ok: true, shopId: device.shopId, secret, role: device.role, branchId: device.branchId };
}

async function getSnapshotSecrets(admin: any, shopId: string): Promise<{ shopSecret: string; legacySecret: string }> {
  const shopResult = await admin.from("shop_accounts")
    .select("lan_sync_secret,remote_kill_switch")
    .eq("id", shopId)
    .maybeSingle();
  const shopSecret = text(shopResult.data?.lan_sync_secret).trim().toLowerCase();
  if (shopResult.error || shopResult.data?.remote_kill_switch === true || !/^[a-f0-9]{64}$/.test(shopSecret)) {
    throw new Error("The shop has not provisioned its protected DataShare signing key. Connect the registered owner Android terminal to BeBoss Cloud and retry.");
  }

  let legacySecret = (Deno.env.get("BEBOSS_DATASHARE_HMAC_SECRET") || "").trim();
  if (!legacySecret) {
    const legacyResult = await admin.from("app_secrets")
      .select("value").eq("name", "BEBOSS_DATASHARE_HMAC_SECRET").maybeSingle();
    if (!legacyResult.error) legacySecret = text(legacyResult.data?.value).trim();
  }
  return { shopSecret, legacySecret };
}

function mergeSnapshotParts(parts: Row[]): Snapshot {
  const maps = Object.fromEntries(SNAPSHOT_COLLECTIONS.map(key => [key, new Map<string, Row>()])) as
    Record<SnapshotCollection, Map<string, Row>>;
  const tombstones = new Map<string, Row>();
  const tombstoneAliases: Partial<Record<SnapshotCollection, string>> = {
    saleItems: "sale_items",
    customerPayments: "customer_payments",
    stockTransfers: "stock_transfers"
  };
  let profile: Row = {};
  let metadata: Row = {};
  let exportedAt = 0;

  const version = (row: Row, fallback: number) =>
    number(row.hlcTimestamp) || number(row.updatedAt ?? row.saleDate ?? row.paymentDate ?? row.purchaseDate ?? row.timestamp ?? fallback);

  for (const part of parts) {
    const meta = part.metadata && typeof part.metadata === "object" ? part.metadata as Row : {};
    const fallback = number(meta.timestamp);
    exportedAt = Math.max(exportedAt, fallback);
    const candidateProfile = part.shopProfile && typeof part.shopProfile === "object" ? part.shopProfile as Row : {};
    if (Object.keys(candidateProfile).length &&
        (!Object.keys(profile).length || version(candidateProfile, fallback) >= version(profile, number(metadata.timestamp)))) {
      profile = candidateProfile;
    }
    if (fallback >= number(metadata.timestamp)) metadata = meta;

    for (const item of arrayRows(part.tombstones)) {
      const table = text(item.tableName || item.table_name);
      const id = text(item.recordId || item.record_id);
      if (!table || !id) continue;
      const key = table + ":" + id;
      const previous = tombstones.get(key);
      if (!previous || number(item.hlcTimestamp || item.deletedAt) >= number(previous.hlcTimestamp || previous.deletedAt)) {
        tombstones.set(key, item);
      }
    }
    for (const key of SNAPSHOT_COLLECTIONS) {
      for (const row of arrayRows(part[key])) {
        const id = text(row.id);
        if (!id) continue;
        const previous = maps[key].get(id);
        if (!previous || version(row, fallback) >= version(previous, fallback)) maps[key].set(id, row);
      }
    }
  }

  const live = (key: SnapshotCollection) => [...maps[key].values()].filter(row => {
    if (row.isDeleted === true) return false;
    const table = tombstoneAliases[key] || key;
    const tombstone = tombstones.get(table + ":" + text(row.id));
    if (!tombstone) return true;
    return version(row, exportedAt) > (number(tombstone.hlcTimestamp) || number(tombstone.deletedAt));
  });
  const sales = live("sales");
  const saleIds = new Set(sales.map(row => text(row.id)));
  return {
    metadata: { ...metadata, timestamp: exportedAt, schemaVersion: 3 },
    shopProfile: profile,
    products: live("products"),
    customers: live("customers"),
    sales,
    saleItems: live("saleItems").filter(row => saleIds.has(text(row.saleId))),
    customerPayments: live("customerPayments"),
    purchases: live("purchases"),
    stockTransfers: live("stockTransfers"),
    branches: live("branches"),
    users: live("users"),
    tombstones: [...tombstones.values()]
  };
}

function validateSnapshot(input: unknown, owner: IosDeviceContext): Snapshot {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("A complete iPhone shop snapshot is required.");
  }
  const source = input as Row;
  for (const key of SNAPSHOT_COLLECTIONS) {
    if (!Array.isArray(source[key])) throw new Error("The iPhone snapshot is missing the " + key + " collection.");
  }
  const shopProfile = source.shopProfile && typeof source.shopProfile === "object" ? source.shopProfile as Row : null;
  if (!shopProfile) throw new Error("The iPhone shop profile is missing.");
  // Some Android v3 file exports predate the explicit shopProfile.username field.
  // Their tenant binding is still authenticated by the shop-scoped BBSHARE2 key,
  // and raw .beboss file import is restricted to the already owner-enrolled iPhone.
  const packageUsername = text(shopProfile.username || shopProfile.ownerUsername).trim().toLowerCase();
  if ((packageUsername && packageUsername !== owner.ownerUsername) ||
      normalizePhone(text(shopProfile.phone)) !== normalizePhone(owner.ownerPhone)) {
    throw new Error("The DataShare package does not match the owner identity registered to this cloud shop.");
  }
  const limits: Record<SnapshotCollection, number> = {
    products: 100000, customers: 100000, sales: 500000, saleItems: 1000000,
    customerPayments: 500000, purchases: 500000, stockTransfers: 100000,
    branches: 5000, users: 5000
  };
  const result: Row = {
    metadata: source.metadata && typeof source.metadata === "object" ? source.metadata : {},
    shopProfile,
    tombstones: arrayRows(source.tombstones)
  };
  if ((result.tombstones as Row[]).length > 250000) throw new Error("The iPhone tombstone collection exceeds the safe sync limit.");
  for (const key of SNAPSHOT_COLLECTIONS) {
    const rows = arrayRows(source[key]);
    if (rows.length > limits[key]) throw new Error("The iPhone " + key + " collection exceeds the safe sync limit.");
    result[key] = key === "users"
      ? rows.map(row => {
          const safe = { ...row };
          delete safe.pinHash;
          delete safe.passwordHash;
          delete safe.password;
          delete safe.credentialHash;
          return safe;
        })
      : rows;
  }
  // Whole-shop snapshots may be larger than a single signed row. The writer
  // splits them into bounded signed chunks below; each individual chunk is capped.
  return result as Snapshot;
}

async function encodeIosSnapshotToken(snapshot: Snapshot, shopSecret: string): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(snapshot));
  if (raw.byteLength > 5 * 1024 * 1024) throw new Error("A snapshot chunk exceeds the safe 5 MB size limit.");
  const compressed = await new Response(
    new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))
  ).arrayBuffer();
  const bytes = new Uint8Array(compressed);
  let binary = "";
  const stride = 0x8000;
  for (let start = 0; start < bytes.length; start += stride) {
    binary += String.fromCharCode(...bytes.subarray(start, Math.min(start + stride, bytes.length)));
  }
  const payload = btoa(binary);
  const signature = await shopShareSignature(payload, shopSecret);
  return "BBSHARE2:" + signature + ":" + payload;
}

function splitSnapshot(snapshot: Snapshot): Snapshot[] {
  const chunks: Snapshot[] = [];
  const makeEmpty = (): Snapshot => ({
    metadata: snapshot.metadata,
    shopProfile: snapshot.shopProfile,
    tombstones: [],
    products: [], customers: [], sales: [], saleItems: [],
    customerPayments: [], purchases: [], stockTransfers: [], branches: [], users: []
  });
  for (const key of SNAPSHOT_COLLECTIONS) {
    const rows = arrayRows(snapshot[key]);
    for (let start = 0; start < rows.length; start += 50) {
      const part = makeEmpty();
      part[key] = rows.slice(start, start + 50);
      chunks.push(part);
    }
  }
  const dead = arrayRows(snapshot.tombstones);
  for (let start = 0; start < dead.length; start += 50) {
    const part = makeEmpty();
    part.tombstones = dead.slice(start, start + 50);
    chunks.push(part);
  }
  if (!chunks.length) chunks.push(makeEmpty());
  if (chunks.length > 100000) throw new Error("The iPhone snapshot contains too many chunks to upload safely.");
  return chunks;
}

async function latestVerifiedShopSnapshot(
  admin: any,
  shopId: string,
  shopSecret: string,
  legacySecret: string
): Promise<{ snapshot: Snapshot | null; latestUpdatedAt: number; sourceDevices: string[]; verifiedChunks: number }> {
  const allRows: Row[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await admin.from("branch_sync_snapshots")
      .select("id,device_id,branch_name,payload_token,updated_at,sync_generation,chunk_index,chunk_count,records_summary")
      .eq("shop_sync_key", shopId)
      .order("updated_at", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error("Could not read the shop's cloud snapshot generations: " + error.message);
    const page = (data || []) as Row[];
    allRows.push(...page);
    if (page.length < pageSize) break;
    if (allRows.length >= 100000) throw new Error("The cloud has more than 100,000 retained snapshot chunks. Complete a cleanup sync before retrying.");
  }

  const groups = new Map<string, Row[]>();
  for (const row of allRows) {
    const device = snapshotDeviceBaseId(text(row.device_id));
    const generation = text(row.sync_generation) || "legacy";
    const key = device + "::" + generation;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }

  const newestByDevice = new Map<string, { updatedAt: number; rows: Row[] }>();
  for (const list of groups.values()) {
    if (!list.length) continue;
    const head = list[0];
    const complete = isCompleteSnapshotGeneration(list.map(row => ({
      chunkIndex: number(row.chunk_index),
      chunkCount: number(row.chunk_count) || 1
    })));
    if (!complete) continue;
    const device = snapshotDeviceBaseId(text(head.device_id));
    const candidate = { updatedAt: Math.max(...list.map(row => number(row.updated_at))), rows: list };
    const previous = newestByDevice.get(device);
    if (!previous || candidate.updatedAt > previous.updatedAt) newestByDevice.set(device, candidate);
  }

  const parts: Row[] = [];
  const sourceDevices: string[] = [];
  let verifiedChunks = 0;
  let latestUpdatedAt = 0;
  for (const [device, value] of newestByDevice.entries()) {
    const ordered = [...value.rows].sort((a, b) => number(a.chunk_index) - number(b.chunk_index));
    sourceDevices.push(device);
    latestUpdatedAt = Math.max(latestUpdatedAt, value.updatedAt);
    for (const row of ordered) {
      const decoded = await verifyAndDecodeToken(text(row.payload_token), legacySecret || undefined, shopSecret);
      parts.push(decoded);
      verifiedChunks++;
    }
  }
  return {
    snapshot: parts.length ? mergeSnapshotParts(parts) : null,
    latestUpdatedAt,
    sourceDevices,
    verifiedChunks
  };
}

function snapshotRows(value: unknown): Row[] {
  return arrayRows(value);
}
function snapshotBranchId(row: Row): string {
  return text(row.branchId || row.branch_id || row.assignedBranchId || row.assigned_branch_id).trim();
}
function customerBelongsToBranch(customer: Row, sales: Row[], branchId: string): boolean {
  const explicitBranchId = snapshotBranchId(customer);
  if (explicitBranchId) return explicitBranchId === branchId;
  const customerId = text(customer.id || customer.customerId || customer.customer_id);
  if (!customerId) return false;
  const linkedBranches = new Set(sales
    .filter(sale => text(sale.customerId || sale.customer_id) === customerId)
    .map(snapshotBranchId)
    .filter(Boolean));
  return linkedBranches.size === 1 && linkedBranches.has(branchId);
}
function approxEqual(left: unknown, right: unknown): boolean {
  const a = number(left);
  const b = number(right);
  return Math.abs(a - b) <= 0.011;
}

/**
 * The service-role snapshot writer must enforce the same role/branch boundary
 * as the mobile repositories and tenant RLS. Never trust a client-supplied
 * owner profile, staff list, tombstone or cashier inventory valuation.
 */
function scopeIosSnapshotForDeviceDownload(snapshot: Snapshot, device: IosDeviceContext): Snapshot {
  if (device.role === "OWNER") return snapshot;
  if (!device.branchId) throw new Error("The enrolled staff device has no active branch assignment.");
  const branch = arrayRows(snapshot.branches).find(row => text(row.id) === device.branchId);
  if (!branch) throw new Error("The assigned branch is not present in the latest verified shop snapshot.");
  const branches = [branch];
  const products = arrayRows(snapshot.products).filter(row => snapshotBranchId(row) === device.branchId);
  const sales = arrayRows(snapshot.sales).filter(row => snapshotBranchId(row) === device.branchId);
  const saleIds = new Set(sales.map(row => text(row.id)));
  const branchUsers = arrayRows(snapshot.users).filter(row =>
    snapshotBranchId(row) === device.branchId &&
    (device.role === "MANAGER"
      ? text(row.role).toUpperCase() === "CASHIER"
      : text(row.id || row.user_id) === device.assignedUserId)
  ).map(row => ({
    ...row,
    id: text(row.id || row.user_id),
    name: text(row.name || row.fullName || row.full_name),
    role: device.role === "MANAGER" ? "CASHIER" : text(row.role).toUpperCase(),
    branchId: device.branchId,
    branchName: text(row.branchName || row.assignedBranchName || row.assigned_branch_name || branch.name),
    assignedBranchId: device.branchId,
    assignedBranchName: text(row.assignedBranchName || row.assigned_branch_name || row.branchName || branch.name),
    isActive: row.isActive !== false && row.is_active !== false
  }));
  const customers = arrayRows(snapshot.customers).filter(customer =>
    customerBelongsToBranch(customer, arrayRows(snapshot.sales), device.branchId)
  );
  if (device.role === "MANAGER") {
    return {
      ...snapshot,
      users: branchUsers,
      branches,
      products,
      customers,
      sales,
      saleItems: arrayRows(snapshot.saleItems).filter(row => saleIds.has(text(row.saleId || row.sale_id))),
      customerPayments: arrayRows(snapshot.customerPayments).filter(row => snapshotBranchId(row) === device.branchId),
      purchases: arrayRows(snapshot.purchases).filter(row => snapshotBranchId(row) === device.branchId),
      stockTransfers: arrayRows(snapshot.stockTransfers).filter(row =>
        text(row.fromBranchId || row.from_branch_id) === device.branchId ||
        text(row.toBranchId || row.to_branch_id) === device.branchId),
      tombstones: []
    };
  }
  if (device.role !== "CASHIER") throw new Error("This device role is not authorised to download business records.");
  return {
    ...snapshot,
    users: branchUsers,
    branches,
    products,
    customers,
    sales,
    saleItems: arrayRows(snapshot.saleItems).filter(row => saleIds.has(text(row.saleId || row.sale_id))),
    customerPayments: [],
    purchases: [],
    stockTransfers: [],
    tombstones: []
  };
}

function scopeIosSnapshotByDeviceRole(
  incoming: Snapshot,
  existing: Snapshot | null,
  device: IosDeviceContext
): Snapshot {
  if (device.role === "OWNER") return incoming;
  if (!existing) {
    throw new Error("An owner or manager must publish the first complete shop catalogue before this staff iPhone can synchronize.");
  }
  if (!device.branchId) {
    throw new Error("This staff iPhone has no active branch assignment and cannot synchronize operational records.");
  }

  const base = existing;
  const branchId = device.branchId;
  const baseBranches = arrayRows(base.branches);
  const branch = baseBranches.find(row => text(row.id) === branchId);
  if (!branch) throw new Error("The assigned branch is not present in the latest verified shop snapshot.");

  if (device.role === "MANAGER") {
    const sales = arrayRows(incoming.sales).filter(row => snapshotBranchId(row) === branchId);
    const saleIds = new Set(sales.map(row => text(row.id)));
    // Retain every existing owner/manager and staff identity. Replace only this
    // branch's Cashier records from the manager's validated directory upload.
    const existingUsers = arrayRows(base.users).filter(row =>
      text(row.role).toUpperCase() !== "CASHIER" || snapshotBranchId(row) !== branchId
    );
    const branchCashiers = arrayRows(incoming.users)
      .filter(row => text(row.role).toUpperCase() === "CASHIER" &&
        snapshotBranchId(row) === branchId && !!text(row.id || row.user_id).trim())
      .map(row => ({
        ...row,
        role: "CASHIER",
        branchId,
        branchName: text(row.branchName || row.assigned_branch_name || branch.name),
        canDeleteRecords: false,
        canManageCollaborators: false,
        canManageShopSettings: false,
        canExportImportData: false
      }));
    const uniqueCashiers = new Map<string, Row>();
    for (const user of branchCashiers) uniqueCashiers.set(text(user.id || user.user_id), user);
    return {
      ...incoming,
      shopProfile: base.shopProfile,
      // Managers may publish only Cashier metadata from their own branch. Owner
      // and other manager records remain sourced from the previously verified snapshot.
      users: [...existingUsers, ...uniqueCashiers.values()],
      tombstones: [],
      products: arrayRows(incoming.products).filter(row => snapshotBranchId(row) === branchId),
      customers: arrayRows(incoming.customers).filter(customer =>
        customerBelongsToBranch(customer, [...arrayRows(base.sales), ...sales], branchId)
      ),
      sales,
      saleItems: arrayRows(incoming.saleItems).filter(row => saleIds.has(text(row.saleId || row.sale_id))),
      customerPayments: arrayRows(incoming.customerPayments).filter(row => snapshotBranchId(row) === branchId),
      purchases: arrayRows(incoming.purchases).filter(row => snapshotBranchId(row) === branchId),
      stockTransfers: arrayRows(incoming.stockTransfers).filter(row =>
        text(row.fromBranchId || row.from_branch_id) === branchId ||
        text(row.toBranchId || row.to_branch_id) === branchId),
      branches: arrayRows(incoming.branches).filter(row => text(row.id) === branchId)
    };
  }

  if (device.role !== "CASHIER") {
    throw new Error("This iPhone role is not authorised to publish business snapshots.");
  }

  const existingProducts = arrayRows(base.products);
  const existingProductById = new Map(existingProducts.map(row => [text(row.id), row]));
  const existingSales = arrayRows(base.sales);
  const existingSaleIds = new Set(existingSales.flatMap(row => [text(row.id), text(row.receiptNumber || row.receipt_number)]));
  const newSales = arrayRows(incoming.sales).filter(row =>
    !existingSaleIds.has(text(row.id)) &&
    !existingSaleIds.has(text(row.receiptNumber || row.receipt_number))
  );
  const incomingLines = arrayRows(incoming.saleItems);
  const linesBySale = new Map<string, Row[]>();
  for (const line of incomingLines) {
    const id = text(line.saleId || line.sale_id);
    if (!id) continue;
    const bucket = linesBySale.get(id) || [];
    bucket.push(line);
    linesBySale.set(id, bucket);
  }

  const soldQuantity = new Map<string, number>();
  const approvedSales: Row[] = [];
  const approvedSaleLines: Row[] = [];
  for (const sale of newSales) {
    const saleId = text(sale.id);
    if (!saleId || text(sale.cashierId || sale.cashier_id) !== device.assignedUserId) {
      throw new Error("A cashier iPhone can only upload sales recorded by its assigned staff account.");
    }
    if (snapshotBranchId(sale) !== branchId) {
      throw new Error("A cashier iPhone can only upload sales for its assigned branch.");
    }
    const discount = number(sale.discountAmount || sale.discount_amount);
    const total = number(sale.totalAmount || sale.total_amount);
    const paid = number(sale.amountPaid || sale.amount_paid);
    if (discount > 0.001 || total <= 0 || !approxEqual(paid, total)) {
      throw new Error("Cashier sync permits fully paid, non-discounted sales only. A manager must approve credit or discounts.");
    }
    const lines = linesBySale.get(saleId) || arrayRows(sale.items);
    if (!lines.length || lines.length > 500) throw new Error("A cashier sale must contain valid saved receipt lines.");
    let subtotal = 0;
    let costTotal = 0;
    const acceptedLines: Row[] = [];
    let customLineCount = 0;
    for (const line of lines) {
      const productId = text(line.productId || line.product_id);
      const quantity = number(line.quantitySold || line.quantity_sold || line.quantity);
      const unitPrice = number(line.unitPriceAtSale || line.unit_price_at_sale);
      const unitCost = number(line.costPriceAtSale || line.cost_price_at_sale);
      const lineTotal = number(line.subtotal || line.total);
      if (!productId || quantity <= 0 || unitPrice <= 0 || lineTotal <= 0 ||
          !approxEqual(lineTotal, unitPrice * quantity)) {
        throw new Error("A cashier receipt contains an invalid or inconsistent line item.");
      }
      if (productId.startsWith("custom_" + saleId)) {
        customLineCount++;
      } else {
        const product = existingProductById.get(productId);
        if (!product || snapshotBranchId(product) !== branchId) {
          throw new Error("A cashier receipt references a product outside its assigned branch catalogue.");
        }
        if (!approxEqual(unitPrice, product.sellingPrice || product.selling_price) ||
            !approxEqual(unitCost, product.costPrice || product.cost_price)) {
          throw new Error("A cashier receipt contains a price or cost override. Only manager-approved catalogue prices can sync.");
        }
        soldQuantity.set(productId, (soldQuantity.get(productId) || 0) + quantity);
      }
      subtotal += lineTotal;
      costTotal += unitCost * quantity;
      acceptedLines.push(line);
    }
    if (customLineCount > 0 && (customLineCount !== 1 || acceptedLines.length !== 1 ||
        number(acceptedLines[0].quantitySold || acceptedLines[0].quantity_sold || acceptedLines[0].quantity) !== 1)) {
      throw new Error("A quick custom sale must contain exactly one custom item with quantity one.");
    }
    if (!approxEqual(subtotal, total) ||
        (!customLineCount && !approxEqual(costTotal, number(sale.totalCost || sale.total_cost))) ||
        (!customLineCount && !approxEqual(total - costTotal, number(sale.totalProfit || sale.total_profit)))) {
      throw new Error("A cashier receipt total does not match its saved line items.");
    }
    approvedSales.push(sale);
    for (const line of acceptedLines) {
      if (!linesBySale.has(saleId)) {
        approvedSaleLines.push({ ...line, saleId });
      } else {
        approvedSaleLines.push(line);
      }
    }
  }

  const products: Row[] = [];
  const now = Date.now();
  for (const product of existingProducts) {
    const productId = text(product.id);
    const quantity = soldQuantity.get(productId) || 0;
    if (quantity <= 0) continue;
    const stock = number(product.quantityInStock || product.quantity_in_stock || product.stock);
    if (stock < quantity) {
      throw new Error("The cashier sold more stock than the latest cloud catalogue contains. Refresh this iPhone and retry.");
    }
    products.push({
      ...product,
      quantityInStock: stock - quantity,
      quantity_in_stock: undefined,
      stock: stock - quantity,
      updatedAt: now,
      syncVersion: number(product.syncVersion || product.sync_version) + 1,
      hlcTimestamp: String((BigInt(now) << 16n).toString())
    });
  }

  // Customer profiles are shared shop records; a cashier may edit contact details,
  // but may neither collect debt nor manufacture a debt balance through sync.
  const existingCustomers = new Map(arrayRows(base.customers).map(row => [text(row.id), row]));
  const customers: Row[] = [];
  const salesForCustomerScope = [...existingSales, ...newSales];
  for (const raw of arrayRows(incoming.customers)) {
    const id = text(raw.id);
    if (!id) continue;
    const old = existingCustomers.get(id);
    if (!customerBelongsToBranch(old || raw, salesForCustomerScope, branchId)) continue;
    const oldDebt = old ? number(old.debtBalance || old.debt_balance) : 0;
    const newDebt = number(raw.debtBalance || raw.debt_balance);
    if (!approxEqual(oldDebt, newDebt)) {
      throw new Error("Cashier sync cannot change customer debt. Record debt collection with an authorised manager.");
    }
    if (old) customers.push({ ...raw, debtBalance: oldDebt });
    else if (newDebt <= 0) customers.push(raw);
    else throw new Error("A cashier cannot create a customer with an opening debt balance.");
  }

  return {
    ...incoming,
    shopProfile: base.shopProfile,
    users: [],
    tombstones: [],
    products,
    customers,
    sales: approvedSales,
    saleItems: approvedSaleLines,
    customerPayments: [],
    purchases: [],
    stockTransfers: [],
    branches: [],
    metadata: {
      ...incoming.metadata,
      exportedBy: device.actorName,
      exportedByRole: "CASHIER",
      activeBranchId: branchId
    }
  };
}

async function persistManagerBranchCashierDirectory(
  admin: ReturnType<typeof createClient>,
  device: IosDeviceContext,
  incoming: Snapshot
): Promise<number> {
  if (device.role !== "MANAGER") return 0;
  if (!device.branchId) throw new Error("The manager device has no verified branch assignment.");
  const candidates = arrayRows(incoming.users).filter(row =>
    text(row.role).toUpperCase() === "CASHIER" &&
    snapshotBranchId(row) === device.branchId
  );
  if (!candidates.length) return 0;

  const [branchReply, directoryReply] = await Promise.all([
    admin.from("shop_branches").select("id,name,is_active")
      .eq("shop_sync_key", device.shopId).eq("id", device.branchId).maybeSingle(),
    admin.from("shop_users").select("user_id,username,role,assigned_branch_id,is_active")
      .eq("shop_sync_key", device.shopId).limit(1000)
  ]);
  if (branchReply.error || !branchReply.data || branchReply.data.is_active !== true) {
    throw new Error("The manager's assigned branch is not active in the cloud.");
  }
  if (directoryReply.error) throw new Error("The existing cloud staff directory could not be validated.");

  const existing = (Array.isArray(directoryReply.data) ? directoryReply.data : []) as Row[];
  const byId = new Map(existing.map(row => [text(row.user_id), row]));
  const usernameOwners = new Map(existing.map(row => [text(row.username).trim().toLowerCase(), text(row.user_id)]));
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const rows: Row[] = [];
  const branchName = text(branchReply.data.name);

  for (const raw of candidates) {
    const userId = text(raw.id || raw.user_id).trim();
    const username = text(raw.username).trim().toLowerCase();
    const fullName = text(raw.name || raw.fullName || raw.full_name).trim();
    if (!userId || userId.length > 120 || !/^[a-z0-9._-]{2,80}$/.test(username) ||
        !fullName || fullName.length > 160) {
      throw new Error("A branch Cashier record has an invalid ID, username, or full name.");
    }
    if (seenIds.has(userId) || seenNames.has(username)) {
      throw new Error("The manager upload contains duplicate staff IDs or usernames.");
    }
    seenIds.add(userId);
    seenNames.add(username);
    const previous = byId.get(userId);
    if (previous && (text(previous.role).toUpperCase() !== "CASHIER" ||
        text(previous.assigned_branch_id) !== device.branchId)) {
      throw new Error("The manager cannot update an owner, another manager, or a Cashier assigned to a different branch.");
    }
    const usernameOwner = usernameOwners.get(username);
    if (usernameOwner && usernameOwner !== userId) {
      throw new Error("The username @" + username + " is already assigned to another staff account in this shop.");
    }
    const isActive = typeof raw.isActive === "boolean" ? raw.isActive :
      typeof raw.is_active === "boolean" ? raw.is_active : true;
    rows.push({
      id: device.shopId + "::" + userId,
      shop_sync_key: device.shopId,
      shop_name: device.shopName,
      user_id: userId,
      full_name: fullName,
      username,
      phone: text(raw.phone).trim().slice(0, 40),
      role: "CASHIER",
      assigned_branch_id: device.branchId,
      assigned_branch_name: branchName,
      is_active: isActive,
      updated_at: Math.max(0, Math.floor(number(raw.updatedAt || raw.updated_at))) || Date.now()
    });
  }

  const { error } = await admin.from("shop_users").upsert(rows, { onConflict: "id" });
  if (error) throw new Error("The verified branch Cashier directory could not be synchronized: " + error.message);
  return rows.length;
}

async function attachVerifiedBranchStaffDirectory(
  admin: any,
  device: IosDeviceContext,
  snapshot: Snapshot
): Promise<Snapshot> {
  if (!device.branchId) throw new Error("This staff device has no active branch assignment.");
  const query = admin.from("shop_users")
    .select("user_id,username,full_name,phone,role,is_active,assigned_branch_id,assigned_branch_name")
    .eq("shop_sync_key", device.shopId)
    .eq("assigned_branch_id", device.branchId)
    .eq("is_active", true);
  const { data, error } = await query;
  if (error) throw new Error("The active branch staff directory could not be loaded from BeBoss Cloud.");
  const rows = Array.isArray(data) ? data as Row[] : [];
  const allowed = device.role === "MANAGER"
    ? rows.filter(row => text(row.role).toUpperCase() === "CASHIER")
    : rows.filter(row => text(row.user_id) === device.assignedUserId &&
        text(row.role).toUpperCase() === "CASHIER");
  if (device.role === "CASHIER" && !allowed.some(row => text(row.user_id) === device.assignedUserId)) {
    throw new Error("This cashier account is inactive or no longer assigned to this branch. Contact the business owner.");
  }
  const normalized = allowed.map(row => {
    const userId = text(row.user_id).trim();
    const username = text(row.username).trim().toLowerCase();
    const fullName = text(row.full_name).trim();
    if (!userId || !username || !fullName ||
        text(row.assigned_branch_id) !== device.branchId) {
      throw new Error("The verified branch directory contains an incomplete or cross-branch staff assignment.");
    }
    return {
      id: userId,
      name: fullName,
      fullName,
      username,
      phone: text(row.phone),
      role: "CASHIER",
      branchId: device.branchId,
      branchName: text(row.assigned_branch_name || device.branchName),
      assignedBranchId: device.branchId,
      assignedBranchName: text(row.assigned_branch_name || device.branchName),
      isActive: true,
      is_active: true,
      canSellPOS: true,
      canApplyDiscounts: false,
      canManageInventory: false,
      canViewCostAndProfit: false,
      canViewAnalytics: false,
      canManageCustomers: true,
      canCollectDebt: false,
      canDeleteRecords: false,
      canExportReports: false,
      canManageCollaborators: false,
      canManageShopSettings: false,
      canExportImportData: false
    };
  });
  const byId = new Map<string, Row>();
  for (const current of arrayRows(snapshot.users)) {
    const id = text(current.id || current.user_id);
    if (id) byId.set(id, current);
  }
  for (const staff of normalized) byId.set(text(staff.id), staff);
  return { ...snapshot, users: [...byId.values()] };
}

async function handleIosSnapshotAction(
  action: string,
  req: Request,
  body: Row,
  config: { url: string; publishableKey: string; serviceKey: string },
  admin: any
): Promise<Row> {
  const device = await authorizeIosDevice(req, config.url, config.publishableKey);
  const secrets = await getSnapshotSecrets(admin, device.shopId);
  const cloud = await latestVerifiedShopSnapshot(admin, device.shopId, secrets.shopSecret, secrets.legacySecret);

  if (action === "sync_status") {
    return {
      ok: true,
      role: device.role,
      branchId: device.branchId,
      branchName: device.branchName,
      canUpload: isShopSubscriptionActive(device.subscriptionStatus, device.subscriptionExpiresAt),
      subscriptionStatus: device.subscriptionStatus,
      subscriptionExpiresAt: device.subscriptionExpiresAt,
      serverTime: Date.now(),
      latestUpdatedAt: cloud.latestUpdatedAt,
      snapshotCount: cloud.verifiedChunks,
      reason: isShopSubscriptionActive(device.subscriptionStatus, device.subscriptionExpiresAt)
        ? (cloud.snapshot
          ? "This iPhone is enrolled and can upload or download verified shop snapshots."
          : "This iPhone is enrolled. The cloud does not yet contain a complete verified shop snapshot.")
        : shopSubscriptionLockMessage(device.subscriptionStatus, device.subscriptionExpiresAt)
    };
  }

  if (action === "sync_download") {
    let scoped = cloud.snapshot
      ? scopeIosSnapshotForDeviceDownload(cloud.snapshot, device)
      : null;
    if (scoped) scoped = await attachVerifiedBranchStaffDirectory(admin, device, scoped);
    return {
      ok: true,
      latestUpdatedAt: cloud.latestUpdatedAt,
      snapshots: scoped ? [scoped] : [],
      snapshotCount: cloud.verifiedChunks
    };
  }

  if (action === "share_export_file") {
    if (device.role === "CASHIER") {
      throw new Error("Cashier iPhones cannot export whole-shop DataShare files. Ask the owner or branch manager.");
    }
    const raw = validateSnapshot(body.snapshot, device);
    const scoped = scopeIosSnapshotByDeviceRole(raw, cloud.snapshot, device);
    return {
      ok: true,
      format: "beboss_branch_datashare_v3",
      shopName: device.shopName,
      createdAt: Date.now(),
      snapshot: scoped
    };
  }

  if (action === "share_export") {
    if (device.role === "CASHIER") {
      throw new Error("Cashier iPhones cannot export whole-shop DataShare packages. Ask the owner or branch manager.");
    }
    const raw = validateSnapshot(body.snapshot, device);
    const scoped = scopeIosSnapshotByDeviceRole(raw, cloud.snapshot, device);
    const parts = splitSnapshot(scoped);
    if (parts.length > 200) throw new Error("This DataShare export is too large for one iPhone file. Sync first and export a smaller branch package.");
    // All chunks inherit the same snapshot metadata, but replay protection is
    // token-scoped. Give every signed chunk its own authenticated nonce so a
    // complete multi-chunk package can be imported without false duplicate rejection.
    parts.forEach((part, index) => {
      part.metadata = {
        ...part.metadata,
        nonce: crypto.randomUUID().replaceAll("-", ""),
        chunkIndex: index,
        chunkCount: parts.length
      };
    });
    const tokens: string[] = [];
    let totalBytes = 0;
    for (const part of parts) {
      const token = await encodeIosSnapshotToken(part, secrets.shopSecret);
      totalBytes += token.length;
      if (token.length > 4 * 1024 * 1024 || totalBytes > 10 * 1024 * 1024) {
        throw new Error("The BBSHARE2 package exceeds the safe 10 MB iPhone transfer limit. Export a smaller branch package.");
      }
      tokens.push(token);
    }
    return {
      ok: true,
      format: "BEBOSS_BBSHARE2_PACKAGE_V1",
      shopName: device.shopName,
      ownerUsername: device.ownerUsername,
      createdAt: Date.now(),
      tokenCount: tokens.length,
      tokens
    };
  }

  if ((action === "sync_upload" || action === "share_import" || action === "share_import_raw") &&
      !isShopSubscriptionActive(device.subscriptionStatus, device.subscriptionExpiresAt)) {
    throw new Error(shopSubscriptionLockMessage(device.subscriptionStatus, device.subscriptionExpiresAt));
  }

  if (action !== "sync_upload" && action !== "share_import" && action !== "share_import_raw") {
    throw new Error("Unsupported iPhone snapshot operation.");
  }
  let rawIncoming: Snapshot;
  if (action === "share_import_raw") {
    if (device.role !== "OWNER") {
      throw new Error("Only the registered owner iPhone can import an unsigned Android-compatible .beboss file. Use a signed BBSHARE2 token for manager-to-manager transfers.");
    }
    rawIncoming = validateSnapshot(body.snapshot, device);
  } else if (action === "share_import") {
    if (device.role === "CASHIER") {
      throw new Error("Cashier iPhones cannot import whole-shop DataShare packages. Ask the owner or branch manager.");
    }
    if (!Array.isArray(body.tokens) || body.tokens.length < 1 || body.tokens.length > 200) {
      throw new Error("A valid BBSHARE2 package with 1–200 signed chunks is required.");
    }
    const tokenRows = body.tokens.filter((value): value is string => typeof value === "string");
    if (tokenRows.length !== body.tokens.length || tokenRows.some(value => !value.startsWith("BBSHARE2:"))) {
      throw new Error("Only current shop-scoped BBSHARE2 packages are accepted by this iPhone. Legacy BBSHARE1 tokens must be verified through the owner recovery process.");
    }
    if (tokenRows.reduce((total, value) => total + value.length, 0) > 10 * 1024 * 1024) {
      throw new Error("The selected DataShare file exceeds the safe 10 MB import limit.");
    }
    const decoded: Row[] = [];
    const nonces = new Set<string>();
    for (const token of tokenRows) {
      const part = await verifyAndDecodeToken(token, undefined, secrets.shopSecret);
      const metadata = part.metadata && typeof part.metadata === "object" ? part.metadata as Row : {};
      const expiresAt = number(metadata.expiresAt);
      if (expiresAt > 0 && Date.now() > expiresAt) throw new Error("This BBSHARE2 package has expired. Ask the owner to export a fresh package.");
      const nonce = text(metadata.nonce);
      if (nonce && nonces.has(nonce)) throw new Error("The DataShare package contains a duplicate signed chunk.");
      if (nonce) nonces.add(nonce);
      decoded.push(validateSnapshot(part, device));
    }
    rawIncoming = mergeSnapshotParts(decoded);
  } else {
    rawIncoming = validateSnapshot(body.snapshot, device);
  }
  const incoming = scopeIosSnapshotByDeviceRole(rawIncoming, cloud.snapshot, device);
  const expectedUpdatedAt = Math.max(0, Math.floor(number(body.expectedUpdatedAt)));
  if (expectedUpdatedAt !== cloud.latestUpdatedAt) {
    return {
      ok: true,
      accepted: false,
      conflict: true,
      latestUpdatedAt: cloud.latestUpdatedAt,
      message: "A different shop device synchronized newer data. Download and merge the latest cloud data, then retry."
    };
  }

  const merged = mergeSnapshotParts([...(cloud.snapshot ? [cloud.snapshot] : []), incoming]);
  const timestamp = Date.now();
  merged.metadata = {
    ...merged.metadata,
    app: "BeBoss",
    version: "ios-1.0",
    schemaVersion: 3,
    format: "beboss_branch_datashare_v3",
    timestamp,
    issuedAt: timestamp,
    expiresAt: timestamp + 30 * 24 * 60 * 60 * 1000,
    nonce: crypto.randomUUID().replaceAll("-", ""),
    exportedBy: device.ownerUsername,
    exportedByRole: device.role,
    devicePlatform: device.deviceId.startsWith("DEV-") || device.deviceId.startsWith("ANDROID:")
      ? "ANDROID" : device.deviceId.split(":")[0]
  };
  for (const user of arrayRows(merged.users)) {
    delete user.pinHash;
    delete user.passwordHash;
    delete user.password;
  }

  const parts = splitSnapshot(merged);
  const generation = crypto.randomUUID();
  const now = Date.now();
  const branch = arrayRows(merged.branches).find(item => item.isMainBranch === true) || arrayRows(merged.branches)[0] || {};
  const summary = arrayRows(merged.branches).length + " branches • " +
    arrayRows(merged.products).length + " products • " +
    arrayRows(merged.sales).length + " sales • " +
    arrayRows(merged.customers).length + " customers";
  const rows: Row[] = [];
  for (let index = 0; index < parts.length; index++) {
    const token = await encodeIosSnapshotToken(parts[index], secrets.shopSecret);
    if (token.length > 4 * 1024 * 1024) {
      throw new Error("One signed iPhone snapshot chunk exceeds the 4 MB transport limit.");
    }
    rows.push({
      id: device.shopId + "::" + device.deviceId + "::" + generation + "::" + index,
      shop_sync_key: device.shopId,
      device_id: device.deviceId + "#c" + index,
      sync_generation: generation,
      chunk_index: index,
      chunk_count: parts.length,
      branch_id: text(branch.id) || device.branchId || "main_branch",
      branch_name: text(branch.name) || device.branchName || "Main Store",
      shop_name: device.shopName,
      owner_username: device.ownerUsername,
      payload_token: token,
      records_summary: summary.slice(0, 500),
      updated_at: now
    });
  }

  // An interrupted batch leaves an incomplete generation; all readers ignore it.
  // The final RPC validates every chunk and optimistic concurrency before pruning.
  const batchSize = 50;
  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    const { error } = await admin.from("branch_sync_snapshots").insert(batch);
    if (error) throw new Error("The iPhone snapshot chunk upload failed: " + error.message);
  }

  const { data: committed, error: commitError } = await admin.rpc("commit_ios_snapshot_generation", {
    p_shop_sync_key: device.shopId,
    p_device_id: device.deviceId,
    p_device_record_id: device.deviceRecordId,
    p_assigned_user_id: device.assignedUserId,
    p_role: device.role,
    p_sync_generation: generation,
    p_expected_chunk_count: parts.length,
    p_expected_latest_updated_at: expectedUpdatedAt
  });
  if (commitError) throw new Error("The cloud could not commit the iPhone snapshot: " + commitError.message);
  const result = committed as Row;
  if (result?.accepted !== true) {
    return {
      ok: true,
      accepted: false,
      conflict: result?.conflict === true,
      latestUpdatedAt: number(result?.latestUpdatedAt) || cloud.latestUpdatedAt,
      message: result?.conflict === true
        ? "A different device committed newer data while this iPhone was uploading. Download and merge again."
        : "The uploaded snapshot generation was incomplete and has not replaced the last good cloud copy."
    };
  }
  let staffDirectorySynced = true;
  let managerStaffCount = 0;
  if (device.role === "MANAGER") {
    try {
      managerStaffCount = await persistManagerBranchCashierDirectory(admin, device, rawIncoming);
    } catch (directoryError) {
      staffDirectorySynced = false;
      console.error("[BeBoss iOS manager staff directory]", directoryError instanceof Error ? directoryError.message : "sync failed");
    }
  }
  return {
    ok: true,
    accepted: true,
    staffDirectorySynced,
    managerStaffCount,
    uploadedAt: number(result.uploadedAt) || now,
    latestUpdatedAt: number(result.latestUpdatedAt) || now,
    chunkCount: parts.length,
    sourceDevices: cloud.sourceDevices
  };
}


type ApnsEnvironment = "sandbox" | "production";
type ApnsTarget = {
  id: string;
  device_id: string;
  branch_id: string;
  apns_token: string;
  environment: ApnsEnvironment;
  last_sync_wakeup_at?: number;
};
type ApnsMessage = {
  category: string;
  title?: string;
  body?: string;
  eventId: string;
  silent?: boolean;
};

function apnsSettings() {
  const key = (Deno.env.get("APNS_AUTH_KEY_P8") || "").replace(/\\n/g, "\n").trim();
  const keyId = (Deno.env.get("APNS_KEY_ID") || "").trim();
  const teamId = (Deno.env.get("APNS_TEAM_ID") || "").trim();
  const topic = (Deno.env.get("APNS_TOPIC") || "rw.beboss.ios").trim();
  return { key, keyId, teamId, topic, configured: !!key && !!keyId && !!teamId && !!topic };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodePrivateKeyPem(pem: string): Uint8Array {
  const base64 = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error("The APNs signing key is not a valid PKCS#8 PEM value.");
  }
  const binary = atob(base64);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function joseEcdsaSignature(signature: Uint8Array): Uint8Array {
  // Web Crypto normally returns the 64-byte IEEE-P1363 form. Also accept DER
  // so the APNs JWT remains portable across supported Edge runtimes.
  if (signature.length === 64) return signature;
  let offset = 0;
  if (signature[offset++] !== 0x30) throw new Error("The APNs ECDSA signature format is invalid.");
  let sequenceLength = signature[offset++];
  if (sequenceLength & 0x80) {
    const count = sequenceLength & 0x7f;
    sequenceLength = 0;
    for (let index = 0; index < count; index++) sequenceLength = (sequenceLength << 8) | signature[offset++];
  }
  if (offset + sequenceLength > signature.length) throw new Error("The APNs ECDSA signature is truncated.");
  const readInteger = (): Uint8Array => {
    if (signature[offset++] !== 0x02) throw new Error("The APNs ECDSA signature integer is invalid.");
    const length = signature[offset++];
    let value = signature.slice(offset, offset + length);
    offset += length;
    while (value.length > 32 && value[0] === 0) value = value.slice(1);
    if (value.length > 32) throw new Error("The APNs ECDSA signature integer is too large.");
    const padded = new Uint8Array(32);
    padded.set(value, 32 - value.length);
    return padded;
  };
  const r = readInteger();
  const s = readInteger();
  const output = new Uint8Array(64);
  output.set(r, 0);
  output.set(s, 32);
  return output;
}

let cachedApnsProviderToken = "";
let cachedApnsProviderTokenAt = 0;
async function getApnsProviderToken(): Promise<string> {
  const settings = apnsSettings();
  if (!settings.configured) throw new Error("APNs signing secrets are not configured on BeBoss Cloud.");
  const now = Math.floor(Date.now() / 1000);
  if (cachedApnsProviderToken && now - cachedApnsProviderTokenAt < 50 * 60) return cachedApnsProviderToken;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    decodePrivateKeyPem(settings.key),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const header = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "ES256", kid: settings.keyId })));
  const claims = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ iss: settings.teamId, iat: now })));
  const unsigned = header + "." + claims;
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(unsigned)
  ));
  cachedApnsProviderToken = unsigned + "." + bytesToBase64Url(joseEcdsaSignature(signature));
  cachedApnsProviderTokenAt = now;
  return cachedApnsProviderToken;
}

function apnsPayload(message: ApnsMessage): Row {
  const aps: Row = message.silent
    ? { "content-available": 1 }
    : {
        alert: {
          title: (message.title || "BeBoss").slice(0, 100),
          body: (message.body || "Your shop has an update.").slice(0, 240)
        },
        sound: "default",
        "thread-id": "beboss-" + message.category
      };
  return {
    aps,
    app: "BeBoss",
    category: message.category,
    eventId: message.eventId,
    silent: message.silent === true
  };
}

async function deliverApns(
  admin: any,
  target: ApnsTarget,
  message: ApnsMessage,
  providerToken: string
): Promise<{ delivered: boolean; status: number; reason: string }> {
  const settings = apnsSettings();
  const host = target.environment === "sandbox"
    ? "https://api.sandbox.push.apple.com"
    : "https://api.push.apple.com";
  const headers: Record<string, string> = {
    "authorization": "bearer " + providerToken,
    "apns-topic": settings.topic,
    "apns-push-type": message.silent ? "background" : "alert",
    "apns-priority": message.silent ? "5" : "10",
    "apns-expiration": message.silent ? "0" : String(Math.floor(Date.now() / 1000) + 3600),
    "content-type": "application/json"
  };
  if (!message.silent) headers["apns-collapse-id"] = ("BeBoss-" + message.eventId).slice(0, 64);
  const response = await fetch(host + "/3/device/" + encodeURIComponent(target.apns_token), {
    method: "POST",
    headers,
    body: JSON.stringify(apnsPayload(message))
  });
  const responseText = await response.text();
  if (response.status === 410) {
    await admin.from("ios_push_tokens").update({
      is_active: false,
      updated_at: new Date().toISOString()
    }).eq("id", target.id);
    return { delivered: false, status: response.status, reason: "APNs reported an unregistered device token." };
  }
  if (!response.ok) {
    return { delivered: false, status: response.status, reason: responseText.slice(0, 300) || "APNs rejected the notification." };
  }
  return { delivered: true, status: response.status, reason: "" };
}

async function registerIosPushToken(
  req: Request, url: string, publishableKey: string, admin: any, body: Row
): Promise<Row> {
  const device = await authorizeIosDevice(req, url, publishableKey);
  const token = text(body.token).trim().toLowerCase();
  const environment = text(body.environment).trim().toLowerCase();
  if (!/^(?:[a-f0-9]{64,256})$/.test(token) || token.length % 2 !== 0 ||
      (environment !== "sandbox" && environment !== "production")) {
    throw new Error("The APNs device token or APNs environment is invalid.");
  }
  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();
  const { error } = await admin.from("ios_push_tokens").upsert({
    shop_id: device.shopId,
    device_id: device.deviceId,
    user_id: device.assignedUserId,
    branch_id: device.branchId,
    apns_token: token,
    token_hash: tokenHash,
    environment,
    is_active: true,
    last_seen_at: now,
    updated_at: now
  }, { onConflict: "shop_id,device_id" });
  if (error) throw new Error("The APNs token could not be registered securely: " + error.message);
  return {
    ok: true,
    registered: true,
    apnsConfigured: apnsSettings().configured,
    environment
  };
}

async function removeIosPushToken(
  req: Request, url: string, publishableKey: string, admin: any
): Promise<Row> {
  const device = await authorizeIosDevice(req, url, publishableKey);
  const { error } = await admin.from("ios_push_tokens")
    .delete().eq("shop_id", device.shopId).eq("device_id", device.deviceId);
  if (error) throw new Error("The APNs registration could not be removed: " + error.message);
  return { ok: true, removed: true };
}

async function loadActiveIosPushTargets(admin: any, sender: IosDeviceContext): Promise<ApnsTarget[]> {
  // Push tokens are not the authority for device access. Re-check the live
  // shop device registry, assigned staff role and active branch at delivery
  // time so a revoked/reassigned terminal cannot keep receiving shop alerts.
  const devicesReply = await admin.from("shop_devices")
    .select("device_id,assigned_user_id,role,branch_id,is_active")
    .eq("shop_sync_key", sender.shopId)
    .eq("is_active", true)
    .limit(500);
  if (devicesReply.error) throw new Error("The active iPhone device registry could not be checked: " + devicesReply.error.message);
  const devices = (Array.isArray(devicesReply.data) ? devicesReply.data : []) as Row[];
  const staffIds = [...new Set(devices.map(row => text(row.assigned_user_id).trim()).filter(Boolean))];
  if (!staffIds.length) return [];

  const staffReply = await admin.from("shop_users")
    .select("user_id,role,is_active,assigned_branch_id")
    .eq("shop_sync_key", sender.shopId)
    .eq("is_active", true)
    .in("user_id", staffIds)
    .limit(500);
  if (staffReply.error) throw new Error("Active iPhone staff assignments could not be checked: " + staffReply.error.message);
  const staffById = new Map<string, Row>();
  for (const row of (Array.isArray(staffReply.data) ? staffReply.data : []) as Row[]) {
    staffById.set(text(row.user_id).trim(), row);
  }

  const branchIds = [...new Set(devices.map(row => text(row.branch_id).trim()).filter(Boolean))];
  const activeBranches = new Set<string>();
  if (branchIds.length) {
    const branchesReply = await admin.from("shop_branches")
      .select("id,is_active")
      .eq("shop_sync_key", sender.shopId)
      .eq("is_active", true)
      .in("id", branchIds)
      .limit(500);
    if (branchesReply.error) throw new Error("Active iPhone branch assignments could not be checked: " + branchesReply.error.message);
    for (const row of (Array.isArray(branchesReply.data) ? branchesReply.data : []) as Row[]) {
      activeBranches.add(text(row.id).trim());
    }
  }

  const activeDevices = new Map<string, Row>();
  for (const row of devices) {
    const id = text(row.device_id).trim();
    const userId = text(row.assigned_user_id).trim();
    const role = text(row.role).toUpperCase();
    const branchId = text(row.branch_id).trim();
    const staff = staffById.get(userId);
    if (!id.startsWith("IOS:") || !userId || !staff || staff.is_active !== true ||
        text(staff.role).toUpperCase() !== role ||
        !["OWNER", "MANAGER", "CASHIER"].includes(role)) continue;
    if (role !== "OWNER" &&
        (!branchId || !text(staff.assigned_branch_id).trim() || text(staff.assigned_branch_id).trim() !== branchId)) continue;
    if (branchId && !activeBranches.has(branchId)) continue;
    activeDevices.set(id, row);
  }

  const tokenReply = await admin.from("ios_push_tokens")
    .select("id,device_id,user_id,branch_id,apns_token,environment,last_sync_wakeup_at")
    .eq("shop_id", sender.shopId)
    .eq("is_active", true)
    .limit(500);
  if (tokenReply.error) throw new Error("Registered iPhone notification targets could not be loaded: " + tokenReply.error.message);

  const targets: ApnsTarget[] = [];
  for (const row of (Array.isArray(tokenReply.data) ? tokenReply.data : []) as Row[]) {
    const deviceId = text(row.device_id).trim();
    const activeDevice = activeDevices.get(deviceId);
    if (!activeDevice || deviceId === sender.deviceId) continue;
    const branchId = text(activeDevice.branch_id).trim();
    if (text(row.user_id).trim() !== text(activeDevice.assigned_user_id).trim() ||
        text(row.branch_id).trim() !== branchId) continue;
    if (sender.role !== "OWNER" && branchId !== sender.branchId) continue;
    targets.push({
      id: text(row.id),
      device_id: deviceId,
      branch_id: branchId,
      apns_token: text(row.apns_token),
      environment: text(row.environment) as ApnsEnvironment,
      last_sync_wakeup_at: Number(row.last_sync_wakeup_at) || 0
    });
  }
  return targets;
}

async function sendIosPushBroadcast(
  req: Request, url: string, publishableKey: string, admin: any, body: Row
): Promise<Row> {
  const device = await authorizeIosDevice(req, url, publishableKey);
  const category = text(body.category).trim();
  const allowed = new Set(["sales", "inventory", "debts", "sync", "targets", "security", "transfers"]);
  if (!allowed.has(category)) throw new Error("The BeBoss notification category is not supported.");
  if (device.role === "CASHIER" && category !== "sales") {
    throw new Error("Cashier devices may only broadcast sale notifications.");
  }
  if (device.role !== "OWNER" && !device.branchId) {
    throw new Error("A branch assignment is required to broadcast shop notifications.");
  }
  const title = text(body.title).trim().slice(0, 100);
  const content = text(body.body).trim().slice(0, 240);
  if (!title || !content) throw new Error("A notification title and message are required.");
  const eventId = text(body.eventId).trim().replace(/[^A-Za-z0-9._-]/g, "").slice(0, 48) || crypto.randomUUID();
  const targets = await loadActiveIosPushTargets(admin, device);
  if (!apnsSettings().configured) {
    return { ok: true, configured: false, targetCount: targets.length, deliveredCount: 0, message: "APNs credentials are not configured on BeBoss Cloud yet." };
  }
  const providerToken = await getApnsProviderToken();
  const results = await Promise.all(targets.map(target => deliverApns(admin, target, {
    category, title, body: content, eventId
  }, providerToken).catch(error => ({
    delivered: false, status: 0, reason: error instanceof Error ? error.message : "APNs delivery failed."
  }))));
  return {
    ok: true,
    configured: true,
    targetCount: targets.length,
    deliveredCount: results.filter(result => result.delivered).length,
    failedCount: results.filter(result => !result.delivered).length
  };
}

async function sendIosSyncWakeup(
  req: Request, url: string, publishableKey: string, admin: any
): Promise<void> {
  if (!apnsSettings().configured) return;
  const device = await authorizeIosDevice(req, url, publishableKey);
  const now = Date.now();
  const cutoff = now - 20 * 60 * 1000;
  const targets = (await loadActiveIosPushTargets(admin, device))
    .filter(target => Number(target.last_sync_wakeup_at || 0) < cutoff);
  if (!targets.length) return;
  const providerToken = await getApnsProviderToken();
  await Promise.all(targets.map(async target => {
    // Atomically claim this device's 20-minute wake-up window so concurrent
    // terminal uploads do not flood APNs with silent pushes.
    const claim = await admin.from("ios_push_tokens")
      .update({ last_sync_wakeup_at: now })
      .eq("id", target.id)
      .lt("last_sync_wakeup_at", cutoff)
      .select("id")
      .maybeSingle();
    if (claim.error || !claim.data) return;
    await deliverApns(admin, target, {
      category: "sync",
      eventId: "sync-" + crypto.randomUUID(),
      silent: true
    }, providerToken).catch(error => {
      console.warn("[BeBoss APNs sync wake-up]", error instanceof Error ? error.message : "delivery failed");
      return { delivered: false, status: 0, reason: "delivery failed" };
    });
  }));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { ok: false, message: "Method not allowed." });
  try {
    const raw = await req.text();
    if (raw.length > 12 * 1024 * 1024) return json(413, { ok: false, message: "iPhone device-auth or snapshot request is too large." });
    const body = JSON.parse(raw) as Row;
    const url = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const publishableKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    if (!url || !serviceKey || !publishableKey) {
      return json(503, { ok: false, message: "The BeBoss iPhone device-auth service is not configured." });
    }
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    if (body.action === "enroll") {
      const result = await enrollDevice(req, body, { url, serviceKey, publishableKey }, admin);
      return json(200, result);
    }
    if (body.action === "enroll_invite") {
      const result = await enrollDeviceFromInvitation(body, { url, serviceKey }, admin);
      return json(200, result);
    }
    if (body.action === "manager_staff_invite") {
      const result = await createManagerStaffInvitation(req, url, publishableKey, serviceKey, admin, body);
      return json(200, result);
    }
    if (body.action === "refresh") {
      const result = await refreshDevice(body, admin);
      return json(200, result);
    }
    if (body.action === "redeem_unlock_code") {
      return json(200, await redeemIosUnlockCode(req, url, publishableKey, admin, body));
    }
    if (body.action === "lan_secret") {
      return json(200, await getIosLanSecret(req, url, publishableKey, admin));
    }
    if (body.action === "push_register") {
      return json(200, await registerIosPushToken(req, url, publishableKey, admin, body));
    }
    if (body.action === "push_remove") {
      return json(200, await removeIosPushToken(req, url, publishableKey, admin));
    }
    if (body.action === "push_broadcast") {
      return json(200, await sendIosPushBroadcast(req, url, publishableKey, admin, body));
    }
    if (body.action === "sync_status" || body.action === "sync_download" || body.action === "sync_upload" ||
        body.action === "share_export" || body.action === "share_import" ||
        body.action === "share_export_file" || body.action === "share_import_raw") {
      const rawBody = JSON.stringify(body);
      if (rawBody.length > 12 * 1024 * 1024) {
        return json(413, { ok: false, message: "The iPhone snapshot request exceeds the safe upload size." });
      }
      const result = await handleIosSnapshotAction(text(body.action), req, body, { url, serviceKey, publishableKey }, admin);
      if (body.action === "sync_upload" && result.accepted === true) {
        try {
          await sendIosSyncWakeup(req, url, publishableKey, admin);
        } catch (pushError) {
          console.warn("[BeBoss APNs sync wake-up]", pushError instanceof Error ? pushError.message : "delivery skipped");
        }
      }
      return json(200, result);
    }
    return json(400, { ok: false, message: "Unsupported iPhone device-auth operation." });
  } catch (error) {
    console.error("[BeBoss iOS device-auth]", error instanceof Error ? error.message : "unknown error");
    return json(401, {
      ok: false,
      message: error instanceof Error ? error.message : "The iPhone device credential could not be issued."
    });
  }
});
