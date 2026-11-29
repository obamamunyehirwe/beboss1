import { createClient } from "npm:@supabase/supabase-js@2";
import { getSupabaseServiceKey, supabaseServiceFetch } from "../_shared/supabase-admin.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const SERVICE_ROLE_KEY = getSupabaseServiceKey();
const PUBLIC_KEY = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";

const ROLE_PERMISSIONS: Record<string, string[]> = {
  RELEASE_MANAGER: ["releases.manage"],
  ANNOUNCEMENT_MANAGER: ["announcements.manage"],
  DEVICE_AUDITOR: ["devices.audit", "sync.view", "shops.view"],
  SUPPORT: ["inbox.manage", "shops.view"],
  FINANCE_REVIEWER: ["payments.review", "billing.view", "shops.view"],
  ANALYST: ["analytics.view", "shops.view", "sync.view"],
  OPERATIONS_MANAGER: ["shops.view", "devices.audit", "sync.view"],
  STAFF_MANAGER: ["users.manage", "shops.view"],
};
const ALLOWED_ROLES = new Set(["SUPER_ADMIN", ...Object.keys(ROLE_PERMISSIONS)]);

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
function requiredConfig() {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !PUBLIC_KEY) {
    throw new HttpError(503, "The secure administrator-team service is not configured in Supabase.");
  }
}

async function authorizeMasterAdmin(request: Request) {
  requiredConfig();
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) throw new HttpError(401, "Sign in as a BeBoss Master Admin first.");
  const token = authorization.slice(7).trim();
  if (!token || token.length > 8192) throw new HttpError(401, "Your administrator session is invalid or expired.");

  const caller = createClient(SUPABASE_URL, PUBLIC_KEY, {
    global: { headers: { Authorization: "Bearer " + token } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser(token);
  if (userError || !userData.user?.id || !userData.user.email) {
    throw new HttpError(401, "Your administrator session is invalid or expired. Sign in again.");
  }
  const { data: allowed, error: roleError } = await caller.rpc("is_beboss_admin");
  if (roleError) throw new HttpError(503, "Supabase could not verify Master Admin permissions.");
  if (allowed !== true) throw new HttpError(403, "Only an active Master Admin can manage the BeBoss administrator team.");

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    global: { fetch: supabaseServiceFetch(SERVICE_ROLE_KEY) },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { admin, caller, userId: userData.user.id, email: userData.user.email };
}

async function findAuthUsers(admin: any, requiredIds?: Set<string>) {
  const users = new Map<string, { email: string; lastSignIn: string | null }>();
  const remaining = requiredIds ? new Set(requiredIds) : undefined;
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new HttpError(503, "Could not load the administrator Auth directory: " + error.message);
    for (const user of data.users) {
      if (!user.id) continue;
      users.set(user.id, {
        email: user.email ?? "unknown",
        lastSignIn: user.last_sign_in_at ?? null,
      });
      remaining?.delete(user.id);
    }
    if (data.users.length < 200 || (remaining && remaining.size === 0)) return users;
  }
  if (remaining && remaining.size > 0) {
    throw new HttpError(503, "The administrator Auth directory exceeded its safe pagination limit. Retry or contact the project owner.");
  }
  return users;
}

async function listTeam(admin: any, me: string) {
  const [rolesResult, grantsResult, profilesResult] = await Promise.all([
    admin.from("user_roles").select("user_id,role,created_at").order("created_at", { ascending: true }).limit(1000),
    admin.from("admin_role_grants").select("user_id,role_key,permissions,is_active,expires_at,granted_at").limit(1000),
    admin.from("admin_profiles").select("user_id,role,is_active").limit(1000),
  ]);
  if (rolesResult.error || grantsResult.error || profilesResult.error) {
    const detail = rolesResult.error?.message ?? grantsResult.error?.message ?? profilesResult.error?.message;
    throw new HttpError(503, "Could not load the live administrator directory: " + (detail ?? "database query failed"));
  }
  const roles = rolesResult.data ?? [];
  const grants = grantsResult.data ?? [];
  const profiles = profilesResult.data ?? [];
  const users = await findAuthUsers(admin, new Set(roles.map((row: any) => row.user_id)));
  const members = roles.map((row: any) => {
    const grant = grants.find((item: any) => item.user_id === row.user_id);
    const profile = profiles.find((item: any) => item.user_id === row.user_id);
    const auth = users.get(row.user_id);
    return {
      userId: row.user_id,
      role: row.role,
      roleKey: String(grant?.role_key ?? profile?.role ?? (row.role === "admin" ? "SUPER_ADMIN" : "SUPPORT")),
      permissions: Array.isArray(grant?.permissions) ? grant.permissions : [],
      active: profile?.is_active !== false && grant?.is_active !== false,
      expiresAt: grant?.expires_at ?? null,
      since: grant?.granted_at ?? row.created_at,
      email: auth?.email ?? "unknown",
      lastSignIn: auth?.lastSignIn ?? null,
    };
  });
  members.sort((left: any, right: any) => {
    if (left.roleKey === "SUPER_ADMIN" && right.roleKey !== "SUPER_ADMIN") return -1;
    if (right.roleKey === "SUPER_ADMIN" && left.roleKey !== "SUPER_ADMIN") return 1;
    return left.email.localeCompare(right.email);
  });
  return { members, me };
}

async function grantRole(
  caller: any,
  admin: any,
  callerId: string,
  emailInput: unknown,
  roleInput: unknown,
) {
  const email = typeof emailInput === "string" ? emailInput.trim().toLowerCase() : "";
  const role = typeof roleInput === "string" ? roleInput : "";
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "Enter a valid administrator email address.");
  }
  if (!ALLOWED_ROLES.has(role)) throw new HttpError(400, "The selected administrator role is not supported.");

  // Invitations live in Supabase Auth, outside PostgreSQL transactions. No
  // platform permission is granted until the following authenticated RPC
  // atomically changes all role/profile/grant rows and persists its audit event.
  const users = await findAuthUsers(admin);
  const existing = [...users.entries()].find(([, user]) => user.email.toLowerCase() === email);
  let userId = existing?.[0] ?? "";
  let invited = false;
  if (!userId) {
    const redirectTo = (Deno.env.get("BEBOSS_ADMIN_URL") ?? "").trim();
    let invitation;
    if (redirectTo) {
      let parsed: URL;
      try { parsed = new URL(redirectTo); } catch { throw new HttpError(503, "BEBOSS_ADMIN_URL is not a valid invitation redirect URL."); }
      if (parsed.protocol !== "https:") throw new HttpError(503, "BEBOSS_ADMIN_URL must use HTTPS.");
      invitation = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: parsed.toString() });
    } else {
      invitation = await admin.auth.admin.inviteUserByEmail(email);
    }
    if (invitation.error) throw new HttpError(502, "Could not invite this team member: " + invitation.error.message);
    userId = invitation.data.user?.id ?? "";
    if (!userId) throw new HttpError(502, "Supabase did not return the invited user account.");
    invited = true;
  }

  const { data: permissions, error } = await caller.rpc("admin_grant_team_role_atomic", {
    p_user_id: userId,
    p_email: email,
    p_role_key: role,
    p_invited: invited,
  });
  if (error) {
    console.error("[admin-team] Atomic role grant failed:", error.message);
    const status = error.code === "42501" ? 403 : error.code === "22023" || error.code === "23514" ? 409 : 503;
    const prefix = invited
      ? "The invitation was created, but the administrator permission transaction did not commit. No new platform role was granted. Retry the assignment or review the invitation."
      : "The administrator role transaction did not commit.";
    throw new HttpError(status, prefix + " " + error.message);
  }

  return {
    ok: true,
    invited,
    email,
    role,
    permissions: Array.isArray(permissions) ? permissions : role === "SUPER_ADMIN" ? ["*"] : ROLE_PERMISSIONS[role],
  };
}

async function revokeRole(caller: any, callerId: string, targetIdInput: unknown) {
  const userId = typeof targetIdInput === "string" ? targetIdInput.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    throw new HttpError(400, "A valid administrator user ID is required.");
  }
  if (userId === callerId) throw new HttpError(409, "You cannot revoke your own Master Admin access from this session.");

  const { error } = await caller.rpc("admin_revoke_team_role_atomic", { p_user_id: userId });
  if (error) {
    console.error("[admin-team] Atomic role revocation failed:", error.message);
    const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "22023" ? 409 : 503;
    throw new HttpError(status, "The administrator revocation transaction did not commit. " + error.message);
  }
  return { ok: true };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json(405, { message: "Method not allowed." });
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 16_384) throw new HttpError(413, "The administrator-team request is too large.");
    const raw = await request.text();
    if (raw.length > 16_384) throw new HttpError(413, "The administrator-team request is too large.");
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw) as Record<string, unknown>; } catch { throw new HttpError(400, "The administrator-team request is not valid JSON."); }

    const caller = await authorizeMasterAdmin(request);
    const action = String(body.action ?? "");
    if (action === "list") return json(200, await listTeam(caller.admin, caller.userId));
    if (action === "grant") return json(200, await grantRole(caller.caller, caller.admin, caller.userId, body.email, body.role));
    if (action === "revoke") return json(200, await revokeRole(caller.caller, caller.userId, body.userId));
    throw new HttpError(400, "Unsupported administrator-team operation.");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof Error ? error.message : "The administrator-team operation failed.";
    if (status >= 500) console.error("[admin-team]", message);
    return json(status, { message });
  }
});
