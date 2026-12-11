import type React from "react";
import { useCallback, useEffect, useState } from "react";
import {
  Activity, ArrowLeft, ArrowRight, Check, Download, Eye, EyeOff, KeyRound, LockKeyhole, LogOut, RefreshCw,
  Search, Settings, ShieldAlert, ShieldCheck, Smartphone, Store, Trash2, UserPlus, UserX, Users, UsersRound, Wallet, X
} from "lucide-react";
import { masterAdminAuthClient } from "../../lib/cloud";
import { dateTime, downloadCsv, errorText, id, money, n, s } from "../../lib/format";
import type { Row } from "../../lib/types";
import { Empty, Modal, PageHeading, StatCard, StatusPill } from "../ui";
import "./AdminConsolePage.css";

type AdminData = {
  shops: Row[]; payments: Row[]; devices: Row[]; users: Row[]; codes: Row[];
  snapshots: Row[]; audit: Row[]; telemetry: Row[]; activity: Row[]; config: Row | null;
};
type AdminTab = "overview" | "payments" | "shops" | "devices" | "activity" | "users" | "codes" | "branches" | "audit" | "telemetry" | "team" | "settings";
type AdminTeamMember = {
  userId: string; email: string; roleKey: string; permissions: string[];
  active: boolean; expiresAt: number | string | null; since: string | number; lastSignIn: string | null;
};
type PaymentDecision = { request: Row; mode: "APPROVE" | "REJECT" };
type ShopDraft = {
  id: string; name: string; branches: number; workers: number; devices: number;
  minimumVersion: string; notes: string; whatsapp: string; killSwitch: boolean;
};
type ConfigDraft = {
  admin_whatsapp_number: string; mtn_momo_code: string; mtn_momo_phone: string;
  mtn_recipient_name: string; airtel_money_phone: string; airtel_recipient_name: string;
  apk_download_url: string; apk_version: string; min_app_version: string; support_email: string;
};
const EMPTY_CONFIG: ConfigDraft = {
  admin_whatsapp_number: "", mtn_momo_code: "", mtn_momo_phone: "", mtn_recipient_name: "",
  airtel_money_phone: "", airtel_recipient_name: "", apk_download_url: "", apk_version: "",
  min_app_version: "2.3.0", support_email: ""
};
const TABS: { id: AdminTab; label: string; icon: typeof Activity }[] = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "payments", label: "Payments", icon: Wallet },
  { id: "shops", label: "Shops", icon: Store },
  { id: "devices", label: "Devices", icon: Smartphone },
  { id: "activity", label: "Device activity", icon: Activity },
  { id: "users", label: "Shop users", icon: Users },
  { id: "codes", label: "Unlock codes", icon: KeyRound },
  { id: "branches", label: "Branch snapshots", icon: Download },
  { id: "audit", label: "Audit trail", icon: ShieldCheck },
  { id: "telemetry", label: "Security telemetry", icon: ShieldAlert },
  { id: "team", label: "Admin team", icon: UsersRound },
  { id: "settings", label: "App configuration", icon: Settings }
];

const ADMIN_NAV_GROUPS: { label: string; items: AdminTab[] }[] = [
  { label: "Workspace", items: ["overview"] },
  { label: "Revenue & licensing", items: ["payments", "shops", "codes"] },
  { label: "Operations", items: ["devices", "activity", "users", "branches"] },
  { label: "Security", items: ["audit", "telemetry"] },
  { label: "Platform", items: ["team", "settings"] }
];

function normalizePhone(value: unknown) {
  return s(value).replace(/\D/g, "").slice(-9);
}

function functionPayloadMessage(payload: unknown): string {
  if (typeof payload === "string") {
    const value = payload.trim();
    if (!value) return "";
    try { return functionPayloadMessage(JSON.parse(value)); } catch { return value; }
  }
  if (!payload || typeof payload !== "object") return "";
  const record = payload as Record<string, unknown>;
  for (const key of ["message", "error_description", "details", "hint", "error"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (value && typeof value === "object") {
      const nested = functionPayloadMessage(value);
      if (nested) return nested;
    }
  }
  return "";
}

/** Supabase function errors may expose a Response, a parsed object, or a plain string. */
async function functionErrorMessage(error: unknown, fallback: string): Promise<string> {
  const source = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const context = source.context;
  let message = functionPayloadMessage(context);
  if (!message && context && typeof context === "object") {
    const response = context as {
      clone?: () => unknown;
      json?: () => Promise<unknown>;
      text?: () => Promise<string>;
      body?: unknown;
    };
    let readable: typeof response = response;
    if (typeof response.clone === "function") {
      try { readable = response.clone() as typeof response; } catch { readable = response; }
    }
    if (typeof readable.json === "function") {
      try { message = functionPayloadMessage(await readable.json()); } catch { /* try a text or body payload below */ }
    }
    if (!message && typeof readable.text === "function") {
      try { message = functionPayloadMessage(await readable.text()); } catch { /* use the original invocation error */ }
    }
    if (!message) message = functionPayloadMessage(response.body);
  }
  return message || s(source.message) || fallback;
}
function toHex(value: ArrayBuffer) {
  return Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}
async function sha256(value: string) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
function feePlan(request: Row) {
  const months = n(request.duration_months);
  const branches = n(request.branch_count);
  const workers = n(request.worker_count);
  const devices = Math.max(1, n(request.device_count) || 1);
  if (![1, 3, 6, 12].includes(months) || !Number.isInteger(branches) || branches < 1 || branches > 100 ||
      !Number.isInteger(workers) || workers < 1 || workers > 500 || !Number.isInteger(devices) || devices < 1 || devices > 100) {
    throw new Error("Saved subscription plan parameters are invalid; this payment cannot be approved.");
  }
  const branchFee = branches === 1 ? 5000 : branches === 2 ? 10000 : 20000;
  const workerFee = (workers - 1) * 1000;
  const monthly = branchFee + workerFee + (devices - 1) * 1000;
  const gross = monthly * months;
  const discount = months === 12 ? 20 : months === 3 ? 10 : 0;
  const total = gross - Math.floor(gross * discount / 100);
  return {
    months, branches, workers, devices, monthly, total, days: months * 30,
    tier: months >= 12 ? "ANNUAL" : branches >= 3 ? "MULTI" : branches === 2 ? "DUAL" : "SINGLE"
  };
}

async function fetchAll(table: string, columns: string, order: string, cap = 5000): Promise<Row[]> {
  const result: Row[] = [];
  const pageSize = 500;
  for (let from = 0; from < cap; from += pageSize) {
    const { data, error } = await masterAdminAuthClient.from(table).select(columns)
      .order(order, { ascending: false }).range(from, Math.min(from + pageSize - 1, cap - 1));
    if (error) throw new Error(table + ": " + error.message);
    const page = (data ?? []) as Row[];
    result.push(...page);
    if (page.length < pageSize) break;
  }
  return result;
}

async function verifyMasterAdmin(userId: string) {
  const [roleCheck, roleRow, profile] = await Promise.all([
    masterAdminAuthClient.rpc("is_beboss_admin"),
    masterAdminAuthClient.from("user_roles").select("user_id").eq("user_id", userId).eq("role", "admin").maybeSingle(),
    masterAdminAuthClient.from("admin_profiles").select("user_id,role,is_active,email,full_name")
      .eq("user_id", userId).eq("role", "SUPER_ADMIN").eq("is_active", true).maybeSingle()
  ]);
  if (roleCheck.error || roleRow.error || profile.error) {
    throw new Error("BeBoss could not verify the Master Admin role against Supabase. " +
      (roleCheck.error?.message || roleRow.error?.message || profile.error?.message || ""));
  }
  if (roleCheck.data !== true || !roleRow.data || !profile.data || profile.data.is_active !== true) {
    throw new Error("This account does not have an active BeBoss Master Admin role.");
  }
  return profile.data as Row;
}

export function AdminConsolePage({ onExit, theme = "dark" }: { onExit?: () => void; theme?: "dark" | "light" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [adminName, setAdminName] = useState("");
  const [verified, setVerified] = useState(false);
  const [checking, setChecking] = useState(true);
  const [loginBusy, setLoginBusy] = useState(false);
  const [data, setData] = useState<AdminData | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [tab, setTab] = useState<AdminTab>("overview");
  const [query, setQuery] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [decision, setDecision] = useState<PaymentDecision | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [shopDraft, setShopDraft] = useState<ShopDraft | null>(null);
  const [configDraft, setConfigDraft] = useState<ConfigDraft>(EMPTY_CONFIG);
  const [teamMembers, setTeamMembers] = useState<AdminTeamMember[]>([]);
  const [teamMe, setTeamMe] = useState("");
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamEmail, setTeamEmail] = useState("");
  const [teamRole, setTeamRole] = useState("SUPPORT");
  const [teamQuery, setTeamQuery] = useState("");
  const [teamRoleFilter, setTeamRoleFilter] = useState("ALL");
  const [teamStatusFilter, setTeamStatusFilter] = useState("ALL");
  const [teamError, setTeamError] = useState("");
  const [teamNotice, setTeamNotice] = useState("");

  const invokeAdminTeam = useCallback(async (body: Record<string, unknown>) => {
    const { data: result, error: invokeError } = await masterAdminAuthClient.functions.invoke("admin-team", { body });
    if (invokeError) {
      throw new Error(await functionErrorMessage(invokeError, "The secure admin-team service failed."));
    }
    if (!result || typeof result !== "object") throw new Error("Supabase returned an invalid administrator-team response.");
    return result as Record<string, unknown>;
  }, []);

  const refreshTeam = useCallback(async () => {
    setTeamLoading(true);
    setTeamError("");
    try {
      const result = await invokeAdminTeam({ action: "list" });
      if (!Array.isArray(result.members)) throw new Error("The administrator-team response did not contain a member list.");
      setTeamMembers(result.members as AdminTeamMember[]);
      setTeamMe(s(result.me));
    } catch (e) {
      setTeamError(errorText(e));
    } finally {
      setTeamLoading(false);
    }
  }, [invokeAdminTeam]);

  const refreshData = useCallback(async () => {
    setLoadingData(true);
    setError("");
    try {
      const [shops, payments, devices, users, codes, snapshots, audit, telemetry, activity, configResult] = await Promise.all([
        fetchAll("shop_accounts",
          "id,shop_name,owner_name,owner_username,owner_phone,branch_count,worker_count,device_count,device_limit,monthly_fee_rwf,subscription_status,subscription_expires_at,remote_kill_switch,min_app_version,admin_notes,admin_whatsapp,updated_at",
          "updated_at"),
        fetchAll("payment_requests",
          "id,shop_name,owner_username,owner_phone,provider,payer_phone,payer_full_name,payment_time_ms,payment_note,amount_rwf,duration_months,branch_count,worker_count,device_count,fee_per_device_rwf,status,approval_mode,generated_unlock_code,verified_by_admin,admin_verification_note,rejection_reason,created_at,updated_at,gateway_provider,gateway_reference,gateway_transaction_id,gateway_amount_rwf,gateway_currency,gateway_verified_at",
          "created_at"),
        fetchAll("shop_devices",
          "id,shop_sync_key,shop_name,device_id,device_name,assigned_user_id,assigned_username,assigned_user_name,role,branch_id,branch_name,is_owner_primary,is_active,monthly_fee_addon_rwf,last_synced_at,created_at,updated_at",
          "updated_at"),
        fetchAll("shop_users",
          "id,shop_sync_key,shop_name,user_id,full_name,username,phone,role,assigned_branch_id,assigned_branch_name,is_active,updated_at",
          "updated_at"),
        fetchAll("unlock_codes",
          "id,unlock_code,payment_request_id,shop_username,shop_phone,tier_code,plan_days,amount_rwf,duration_months,branch_count,worker_count,device_count,payment_time_ms,payment_provider,payer_phone,payer_full_name,payment_note,plan_digest,status,issued_by_admin,issued_at,redeemed_at",
          "issued_at"),
        fetchAll("branch_sync_snapshots",
          "id,shop_sync_key,device_id,sync_generation,chunk_index,chunk_count,branch_id,branch_name,shop_name,owner_username,records_summary,updated_at",
          "updated_at"),
        fetchAll("admin_audit_logs", "id,admin_email,action,target_id,details,created_at", "created_at", 3000),
        fetchAll("device_security_telemetry",
          "id,shop_sync_key,shop_name,device_id,device_name,device_platform,manufacturer,model,os_release,sdk_int,app_version,app_build,locale_tag,timezone_id,posture_label,risk_score,is_rooted,is_emulator,clock_rollback_detected,has_hooking,keystore_backing,tamper_incident_count,tamper_reason,unsynced_messages_count,permissions_summary,latitude,longitude,accuracy_meters,location_captured_at,location_label,inspected_at,updated_at",
          "updated_at", 5000),
        fetchAll("cloud_sync_events",
          "id,shop_sync_key,shop_name,entity,action,actor,device_id,detail,created_at",
          "created_at", 5000),
        masterAdminAuthClient.from("app_config").select("id,admin_whatsapp_number,mtn_momo_code,mtn_momo_phone,mtn_recipient_name,airtel_money_phone,airtel_recipient_name,per_device_fee_rwf,apk_download_url,apk_version,min_app_version,support_email,updated_at")
          .eq("id", "global").maybeSingle()
      ]);
      if (configResult.error) throw new Error("app_config: " + configResult.error.message);
      setData({ shops, payments, devices, users, codes, snapshots, audit, telemetry, activity, config: configResult.data as Row | null });
      if (configResult.data) {
        const c = configResult.data as Row;
        setConfigDraft({
          admin_whatsapp_number: s(c.admin_whatsapp_number), mtn_momo_code: s(c.mtn_momo_code),
          mtn_momo_phone: s(c.mtn_momo_phone), mtn_recipient_name: s(c.mtn_recipient_name),
          airtel_money_phone: s(c.airtel_money_phone), airtel_recipient_name: s(c.airtel_recipient_name),
          apk_download_url: s(c.apk_download_url), apk_version: s(c.apk_version),
          min_app_version: s(c.min_app_version) || "2.3.0", support_email: s(c.support_email)
        });
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoadingData(false);
    }
  }, []);

  const establishSession = useCallback(async (userId: string) => {
    const profile = await verifyMasterAdmin(userId);
    setAdminEmail(s(profile.email));
    setAdminName(s(profile.full_name) || s(profile.email));
    setVerified(true);
    await refreshData();
  }, [refreshData]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data: sessionData, error: sessionError } = await masterAdminAuthClient.auth.getSession();
        if (sessionError) throw sessionError;
        if (sessionData.session) await establishSession(sessionData.session.user.id);
      } catch (e) {
        if (mounted) {
          setVerified(false);
          setError(errorText(e));
          await masterAdminAuthClient.auth.signOut().catch(() => undefined);
        }
      } finally {
        if (mounted) setChecking(false);
      }
    })();
    const { data: listener } = masterAdminAuthClient.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setVerified(false); setAdminEmail(""); setAdminName(""); setData(null);
        setTeamMembers([]); setTeamMe(""); setTeamError(""); setTeamNotice("");
      }
    });
    return () => { mounted = false; listener.subscription.unsubscribe(); };
  }, [establishSession]);

  useEffect(() => {
    if (!verified) return;
    const timer = window.setInterval(() => { void refreshData(); }, 30000);
    return () => window.clearInterval(timer);
  }, [verified, refreshData]);

  useEffect(() => {
    if (verified && tab === "team") void refreshTeam();
  }, [verified, tab, refreshTeam]);

  async function grantDesktopTeamRole(event: React.FormEvent) {
    event.preventDefault();
    if (teamBusy || !teamEmail.trim()) return;
    setTeamBusy(true); setTeamError(""); setTeamNotice("");
    try {
      const result = await invokeAdminTeam({ action: "grant", email: teamEmail.trim(), role: teamRole });
      setTeamEmail("");
      setTeamNotice((result.invited ? "Invitation sent to " : "Access granted to ") + s(result.email) +
        (result.auditWarning ? " · " + s(result.auditWarning) : ""));
      await refreshTeam();
    } catch (e) {
      setTeamError(errorText(e));
    } finally {
      setTeamBusy(false);
    }
  }

  async function revokeDesktopTeamMember(member: AdminTeamMember) {
    if (teamBusy || member.userId === teamMe) return;
    if (!window.confirm("Remove all BeBoss platform-admin roles and delegated permissions from " + member.email + "? Their shop account will remain.")) return;
    setTeamBusy(true); setTeamError(""); setTeamNotice("");
    try {
      const result = await invokeAdminTeam({ action: "revoke", userId: member.userId });
      setTeamNotice("Administrator access removed from " + member.email +
        (result.auditWarning ? " · " + s(result.auditWarning) : ""));
      await refreshTeam();
    } catch (e) {
      setTeamError(errorText(e));
    } finally {
      setTeamBusy(false);
    }
  }

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setLoginBusy(true); setError(""); setNotice("");
    try {
      const { data: result, error: authError } = await masterAdminAuthClient.auth.signInWithPassword({
        email: email.trim().toLowerCase(), password
      });
      if (authError || !result.session) throw new Error(authError?.message || "Supabase did not return an administrator session.");
      try {
        await establishSession(result.session.user.id);
        setPassword("");
      } catch (e) {
        await masterAdminAuthClient.auth.signOut();
        throw e;
      }
    } catch (e) {
      setVerified(false);
      setError(errorText(e));
    } finally {
      setLoginBusy(false); setChecking(false);
    }
  }

  async function signOutAdmin() {
    setBusyKey("signout");
    try {
      const { error: authError } = await masterAdminAuthClient.auth.signOut();
      if (authError) throw new Error(authError.message);
      setVerified(false); setAdminEmail(""); setAdminName(""); setData(null); setNotice("Master Admin signed out.");
    } catch (e) { setError(errorText(e)); }
    finally { setBusyKey(""); }
  }

  async function auditAction(action: string, target: string, details: string) {
    const { error: auditError } = await masterAdminAuthClient.from("admin_audit_logs").insert({
      id: crypto.randomUUID(), admin_email: adminEmail || "BeBoss Master Admin", action,
      target_id: target, details: details.slice(0, 1000), created_at: Date.now()
    });
    if (auditError) throw new Error("The business change was saved, but its audit record failed: " + auditError.message);
  }

  async function runAction(key: string, action: string, target: string, details: string, work: () => Promise<void>) {
    if (busyKey) return;
    setBusyKey(key); setError(""); setNotice("");
    try {
      await work();
      await auditAction(action, target, details);
      setNotice("Saved: " + details);
      await refreshData();
    } catch (e) {
      const message = errorText(e);
      await refreshData();
      setError(message);
    } finally {
      setBusyKey("");
    }
  }

  async function approvePayment(request: Row, verificationNote: string) {
    const { data: latest, error: loadError } = await masterAdminAuthClient.from("payment_requests").select("*")
      .eq("id", s(request.id)).maybeSingle();
    if (loadError || !latest) throw new Error("Payment request could not be reloaded from the live database.");
    const payment = latest as Row;
    if (["APPROVED", "REDEEMED"].includes(s(payment.status))) throw new Error("This payment is already finalized. Refresh the queue; do not issue another code.");
    if (!["PENDING_VERIFICATION", "REJECTED"].includes(s(payment.status))) throw new Error("Only pending or rejected claims can be approved.");
    if (verificationNote.trim().length < 5) throw new Error("Record the provider verification evidence (at least five characters).");

    const username = s(payment.owner_username).trim().toLowerCase();
    const ownerPhone = s(payment.owner_phone);
    const payerPhone = s(payment.payer_phone) || ownerPhone;
    const normalizedOwnerPhone = normalizePhone(ownerPhone);
    if (!username || normalizedOwnerPhone.length !== 9 || normalizePhone(payerPhone).length !== 9) {
      throw new Error("The saved owner or payer phone number is invalid.");
    }
    const shopId = username + "_" + normalizedOwnerPhone;
    const { data: shop, error: shopError } = await masterAdminAuthClient.from("shop_accounts")
      .select("id,shop_name,owner_username,owner_phone,subscription_expires_at").eq("id", shopId).maybeSingle();
    if (shopError || !shop ||
        s(shop.owner_username).trim().toLowerCase() !== username ||
        normalizePhone(shop.owner_phone) !== normalizedOwnerPhone) {
      throw new Error("No registered shop matches the exact owner details on this payment. No code was issued.");
    }

    const plan = feePlan(payment);
    if (n(payment.amount_rwf) !== plan.total) {
      throw new Error("Payment amount mismatch. This saved plan calculates to " + money(plan.total) + "; recorded claim is " + money(payment.amount_rwf) + ".");
    }
    const paymentTimeMs = n(payment.payment_time_ms) || n(payment.created_at) || Date.now();
    const payerName = s(payment.payer_full_name).trim().normalize("NFKC");
    const paymentNote = s(payment.payment_note).trim().normalize("NFKC");
    const canonical = [
      "BEBOSS-PAYMENT-PLAN-V1", s(payment.id).trim(), username, normalizedOwnerPhone,
      s(payment.provider).trim().toUpperCase(), normalizePhone(payerPhone), payerName,
      Math.floor(plan.total), Math.floor(plan.months), Math.floor(plan.branches),
      Math.floor(plan.workers), Math.floor(plan.devices), Math.floor(paymentTimeMs), paymentNote
    ].join("\n");
    const expectedDigest = await sha256(canonical);

    const { data: signed, error: signerError } = await masterAdminAuthClient.functions.invoke("issue-bb3-unlock", {
      body: { paymentRequestId: s(payment.id), providerVerified: true, verificationNote: verificationNote.trim() }
    });
    if (signerError) {
      throw new Error(await functionErrorMessage(signerError, "The secure BB3 signing service rejected this payment."));
    }
    if (!signed?.code?.startsWith("BB3-") || signed.planDigest !== expectedDigest ||
        s(signed.requestId) !== s(payment.id) || s(signed.shopId) !== shopId ||
        n(signed.amountRwf) !== plan.total || n(signed.days) !== plan.days || s(signed.tier) !== plan.tier ||
        n(signed.paymentTimeMs) !== paymentTimeMs) {
      throw new Error("The secure BB3 signer returned a voucher that does not match the live payment plan. Nothing was activated.");
    }

    const { data: prior, error: priorError } = await masterAdminAuthClient.from("unlock_codes")
      .select("id,unlock_code,plan_digest,status").eq("payment_request_id", s(payment.id))
      .in("status", ["ISSUED", "REDEEMED"]).maybeSingle();
    if (priorError) throw new Error("Could not check for an existing payment-linked unlock code.");
    let codeToUse = s(signed.code);
    let codeId = "";
    let insertedNew = false;
    if (prior) {
      if (s(prior.plan_digest) !== expectedDigest || !s(prior.unlock_code)) {
        throw new Error("This payment already has an active unlock record with different plan details. No second code was created.");
      }
      codeToUse = s(prior.unlock_code); codeId = s(prior.id);
    } else {
      const newCodeId = crypto.randomUUID();
      codeId = newCodeId;
      const { error: insertError } = await masterAdminAuthClient.from("unlock_codes").insert({
        id: newCodeId, unlock_code: codeToUse, payment_request_id: s(payment.id),
        shop_username: username, shop_phone: ownerPhone, device_challenge: s(payment.device_challenge),
        tier_code: plan.tier, plan_days: plan.days, amount_rwf: plan.total,
        duration_months: plan.months, branch_count: plan.branches, worker_count: plan.workers, device_count: plan.devices,
        payment_time_ms: paymentTimeMs, payment_provider: s(payment.provider), payer_phone: payerPhone,
        payer_full_name: payerName, payment_note: paymentNote, plan_digest: expectedDigest,
        status: "ISSUED", issued_by_admin: "BeBoss Admin (" + adminEmail + ")", issued_at: Date.now()
      });
      if (insertError) {
        const { data: winner } = await masterAdminAuthClient.from("unlock_codes")
          .select("id,unlock_code,plan_digest,status").eq("payment_request_id", s(payment.id))
          .in("status", ["ISSUED", "REDEEMED"]).maybeSingle();
        if (!winner || s(winner.plan_digest) !== expectedDigest || !s(winner.unlock_code)) throw new Error(insertError.message);
        codeToUse = s(winner.unlock_code); codeId = s(winner.id);
      } else insertedNew = true;
    }

    const now = Date.now();
    const { data: claim, error: claimError } = await masterAdminAuthClient.from("payment_requests").update({
      status: "APPROVED", approval_mode: "UNLOCK_CODE", amount_rwf: plan.total,
      generated_unlock_code: codeToUse, verified_by_admin: "BeBoss Admin (" + adminEmail + ")",
      admin_verification_note: verificationNote.trim(), rejection_reason: "", updated_at: now
    }).eq("id", s(payment.id)).in("status", ["PENDING_VERIFICATION", "REJECTED"]).select("id").maybeSingle();

    if (claimError || !claim) {
      const { data: current } = await masterAdminAuthClient.from("payment_requests")
        .select("status,approval_mode,generated_unlock_code").eq("id", s(payment.id)).maybeSingle();
      const { data: linked } = await masterAdminAuthClient.from("unlock_codes")
        .select("id,unlock_code,plan_digest,status").eq("payment_request_id", s(payment.id))
        .in("status", ["ISSUED", "REDEEMED"]).maybeSingle();
      if (["APPROVED", "REDEEMED"].includes(s(current?.status)) &&
          s(current?.generated_unlock_code) === codeToUse &&
          s(linked?.unlock_code) === codeToUse && s(linked?.plan_digest) === expectedDigest) {
        throw new Error("Another administrator completed this approval. The existing signed code was preserved; refresh the queue.");
      }
      if (insertedNew) {
        await masterAdminAuthClient.from("unlock_codes").update({ status: "REVOKED" }).eq("id", codeId).eq("status", "ISSUED");
      }
      throw new Error(claimError?.message || "The payment changed while you were approving it. The queue has been refreshed; review its current status.");
    }

    const expiresAt = Math.max(n(shop.subscription_expires_at), now) + plan.days * 86400000;
    const { error: activationError } = await masterAdminAuthClient.from("shop_accounts").update({
      subscription_status: "ACTIVE", subscription_expires_at: expiresAt, branch_count: plan.branches,
      worker_count: plan.workers, device_count: plan.devices, device_limit: plan.devices,
      monthly_fee_rwf: Math.max(5000, plan.monthly), updated_at: now
    }).eq("id", shopId);
    if (activationError) {
      throw new Error("Payment and signed code were saved, but subscription activation failed. The shop needs administrator follow-up: " + activationError.message);
    }
    return codeToUse;
  }

  async function handleDecisionSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!decision) return;
    const request = decision.request;
    const mode = decision.mode;
    const note = decisionNote.trim();
    if (note.length < 5) { setError("Enter at least five characters of verification evidence or rejection reason."); return; }
    setBusyKey("payment:" + s(request.id)); setError(""); setNotice("");
    try {
      if (mode === "APPROVE") {
        const code = await approvePayment(request, note);
        await auditAction("APPROVE_PAYMENT", "@" + s(request.owner_username), "Verified payment " + s(request.id) + "; signed BB3 code issued; code " + code);
        setNotice("Payment approved and signed BB3 code issued: " + code);
      } else {
        const { data: rejected, error: updateError } = await masterAdminAuthClient.from("payment_requests").update({
          status: "REJECTED", rejection_reason: note, verified_by_admin: "BeBoss Admin (" + adminEmail + ")",
          admin_verification_note: note, updated_at: Date.now()
        }).eq("id", s(request.id)).in("status", ["PENDING_VERIFICATION", "REJECTED"]).select("id").maybeSingle();
        if (updateError) throw new Error(updateError.message);
        if (!rejected) throw new Error("This payment changed while the rejection was being saved. Refresh the payment queue and review its current status.");
        await auditAction("REJECT_PAYMENT", "@" + s(request.owner_username), "Rejected payment " + s(request.id) + ": " + note);
        setNotice("Payment claim rejected and recorded.");
      }
      setDecision(null); setDecisionNote("");
      await refreshData();
    } catch (e) {
      const message = errorText(e);
      await refreshData();
      setError(message);
    } finally { setBusyKey(""); }
  }

  function openShopControls(shop: Row) {
    setShopDraft({
      id: s(shop.id), name: s(shop.shop_name), branches: Math.max(1, n(shop.branch_count)),
      workers: Math.max(1, n(shop.worker_count)), devices: Math.max(1, n(shop.device_limit)),
      minimumVersion: s(shop.min_app_version) || "2.3.0", notes: s(shop.admin_notes),
      whatsapp: s(shop.admin_whatsapp), killSwitch: shop.remote_kill_switch === true
    });
  }

  async function saveShopControls(event: React.FormEvent) {
    event.preventDefault();
    if (!shopDraft) return;
    const d = shopDraft;
    if (!/^\d+(\.\d+){0,3}$/.test(d.minimumVersion.trim())) { setError("Minimum app version must look like 2.3.0."); return; }
    if (!Number.isInteger(d.branches) || d.branches < 1 || d.branches > 100 || !Number.isInteger(d.workers) || d.workers < 1 || d.workers > 500 || !Number.isInteger(d.devices) || d.devices < 1 || d.devices > 100) {
      setError("Branch, staff or device limits are outside the allowed range."); return;
    }
    const monthly = (d.branches === 1 ? 5000 : d.branches === 2 ? 10000 : 20000) +
      ((d.workers - 1) * 1000) +
      (d.devices - 1) * 1000;
    await runAction("shop-controls:" + d.id, "UPDATE_SHOP_CONTROLS", d.id,
      "Updated " + d.name + " quotas and remote controls", async () => {
        const { error: updateError } = await masterAdminAuthClient.from("shop_accounts").update({
          branch_count: d.branches, worker_count: d.workers, device_count: d.devices, device_limit: d.devices,
          monthly_fee_rwf: monthly, min_app_version: d.minimumVersion.trim(), admin_notes: d.notes,
          admin_whatsapp: d.whatsapp, remote_kill_switch: d.killSwitch, updated_at: Date.now()
        }).eq("id", d.id);
        if (updateError) throw new Error(updateError.message);
        setShopDraft(null);
      });
  }

  async function saveConfig(event: React.FormEvent) {
    event.preventDefault();
    if (configDraft.mtn_momo_code && !/^\d{4,20}$/.test(configDraft.mtn_momo_code.trim())) {
      setError("MTN merchant code must contain 4–20 digits."); return;
    }
    const phonePattern = /^\+?[0-9\s()-]{9,20}$/;
    if ((configDraft.mtn_momo_phone && !phonePattern.test(configDraft.mtn_momo_phone)) ||
        (configDraft.airtel_money_phone && !phonePattern.test(configDraft.airtel_money_phone))) {
      setError("Enter a valid Mobile Money phone number."); return;
    }
    await runAction("app-config", "SAVE_APP_CONFIG", "global", "Saved global BeBoss app configuration", async () => {
      const { error: updateError } = await masterAdminAuthClient.from("app_config").upsert({
        id: "global", ...configDraft, per_device_fee_rwf: 1000,
        min_app_version: configDraft.min_app_version.trim() || "2.3.0", updated_at: Date.now()
      });
      if (updateError) throw new Error(updateError.message);
    });
  }

  async function setShopStatus(shop: Row, status: string) {
    const now = Date.now();
    const patch: Row = { subscription_status: status, updated_at: now };
    if (status === "EXPIRED") patch.subscription_expires_at = Math.min(n(shop.subscription_expires_at), now - 1000);
    await runAction("shop-status:" + s(shop.id), "SET_SHOP_STATUS", s(shop.id),
      s(shop.shop_name) + " -> " + status, async () => {
        const { error: updateError } = await masterAdminAuthClient.from("shop_accounts").update(patch).eq("id", s(shop.id));
        if (updateError) throw new Error(updateError.message);
      });
  }

  async function extendShop(shop: Row, days: number) {
    const now = Date.now();
    await runAction("extend:" + s(shop.id), "EXTEND_SHOP", s(shop.id),
      "Extended " + s(shop.shop_name) + " by " + days + " days", async () => {
        const { error: updateError } = await masterAdminAuthClient.from("shop_accounts").update({
          subscription_status: "ACTIVE",
          subscription_expires_at: Math.max(n(shop.subscription_expires_at), now) + days * 86400000,
          updated_at: now
        }).eq("id", s(shop.id));
        if (updateError) throw new Error(updateError.message);
      });
  }

  async function toggleDevice(device: Row) {
    const next = device.is_active !== true;
    await runAction("device:" + s(device.id), "TOGGLE_DEVICE", s(device.id),
      (next ? "Activated " : "Deactivated ") + s(device.device_name || device.device_id), async () => {
        const { error: updateError } = await masterAdminAuthClient.from("shop_devices").update({
          is_active: next, updated_at: Date.now()
        }).eq("id", s(device.id));
        if (updateError) throw new Error(updateError.message);
      });
  }

  async function updateUser(user: Row, patch: Row, action: string) {
    await runAction("user:" + s(user.id), action, s(user.id),
      "Updated " + s(user.username) + " (" + Object.keys(patch).join(", ") + ")", async () => {
        const { error: updateError } = await masterAdminAuthClient.from("shop_users").update({ ...patch, updated_at: Date.now() }).eq("id", s(user.id));
        if (updateError) throw new Error(updateError.message);
      });
  }

  async function revokeCode(code: Row) {
    await runAction("code:" + s(code.id), "REVOKE_UNLOCK_CODE", s(code.id),
      "Revoked unlock code issued to @" + s(code.shop_username), async () => {
        const { error: updateError } = await masterAdminAuthClient.from("unlock_codes").update({ status: "REVOKED" })
          .eq("id", s(code.id)).eq("status", "ISSUED");
        if (updateError) throw new Error(updateError.message);
      });
  }

  async function deleteSnapshot(snapshot: Row) {
    if (!window.confirm("Permanently delete this cloud snapshot chunk for " + s(snapshot.shop_name) + " / " + s(snapshot.branch_name) + "? The shop must sync again to recreate it.")) return;
    await runAction("snapshot:" + s(snapshot.id), "DELETE_SNAPSHOT", s(snapshot.id),
      "Deleted cloud snapshot " + s(snapshot.shop_name) + " / " + s(snapshot.branch_name), async () => {
        const { error: deleteError } = await masterAdminAuthClient.from("branch_sync_snapshots").delete().eq("id", s(snapshot.id));
        if (deleteError) throw new Error(deleteError.message);
      });
  }

  async function removeDevice(device: Row) {
    if (!window.confirm("Remove this paired device from " + s(device.shop_name) + "? The shop owner will need to enroll it again.")) return;
    await runAction("device-delete:" + s(device.id), "DELETE_DEVICE", s(device.id),
      "Removed device " + s(device.device_name || device.device_id), async () => {
        const { error: deleteError } = await masterAdminAuthClient.from("shop_devices").delete().eq("id", s(device.id));
        if (deleteError) throw new Error(deleteError.message);
      });
  }

  async function deleteShop(shop: Row) {
    const confirmName = window.prompt("Type the exact shop name to permanently delete " + s(shop.shop_name) + ". This removes its devices, staff records and cloud snapshots.");
    if (confirmName !== s(shop.shop_name)) return;
    await runAction("shop-delete:" + s(shop.id), "DELETE_SHOP", "@" + s(shop.owner_username),
      "Deleted shop " + s(shop.shop_name) + " and its paired cloud records", async () => {
        const idValue = s(shop.id);
        for (const table of ["shop_devices", "shop_users", "branch_sync_snapshots"]) {
          const { error: deleteError } = await masterAdminAuthClient.from(table).delete().eq("shop_sync_key", idValue);
          if (deleteError) throw new Error("Could not remove " + table + ": " + deleteError.message);
        }
        const { error: deleteError } = await masterAdminAuthClient.from("shop_accounts").delete().eq("id", idValue);
        if (deleteError) throw new Error(deleteError.message);
      });
  }

  const matches = (row: Row) => {
    const q = query.trim().toLowerCase();
    return !q || Object.values(row).some((value) => s(value).toLowerCase().includes(q));
  };
  const pendingPayments = data?.payments.filter((payment) => s(payment.status) === "PENDING_VERIFICATION") ?? [];
  const filteredTeamMembers = teamMembers.filter((member) => {
    const term = teamQuery.trim().toLowerCase();
    const searchable = [member.email, member.userId, member.roleKey, ...(member.permissions ?? [])];
    const matchesQuery = !term || searchable.some((value) => String(value ?? "").toLowerCase().includes(term));
    const matchesRole = teamRoleFilter === "ALL" || member.roleKey === teamRoleFilter;
    const matchesStatus = teamStatusFilter === "ALL" ||
      (teamStatusFilter === "ACTIVE" ? member.active === true : member.active !== true);
    return matchesQuery && matchesRole && matchesStatus;
  });
  const filteredPayments = data?.payments.filter(matches) ?? [];
  const filteredShops = data?.shops.filter(matches) ?? [];
  const filteredDevices = data?.devices.filter(matches) ?? [];
  const filteredActivity = data?.activity.filter(matches) ?? [];
  const filteredUsers = data?.users.filter(matches) ?? [];
  const filteredCodes = data?.codes.filter(matches) ?? [];
  const exportRows = data ? ({
    payments: filteredPayments,
    shops: filteredShops,
    devices: filteredDevices,
    users: filteredUsers,
    codes: filteredCodes,
    branches: data.snapshots.filter(matches),
    audit: data.audit.filter(matches),
    telemetry: data.telemetry.filter(matches),
    activity: filteredActivity
  } as Partial<Record<AdminTab, Row[]>>)[tab] ?? [] : [];
  const exportColumns = Object.keys(exportRows[0] ?? {});

  if (checking) return <div className="setup-loading"><RefreshCw className="spin" size={24} /><span>Verifying Master Admin access…</span></div>;
  if (!verified) return <main className="master-admin-auth" data-mode={theme}>
    <div className="master-admin-auth-atmosphere" aria-hidden="true"><i /><b /><span /></div>
    <header className="master-admin-auth-header">
      <a className="master-admin-auth-brand" href="#master-admin-auth" aria-label="BeBoss Master Admin">
        <img src="/beboss-app-icon.png" alt="" />
        <span><strong>BeBoss</strong><small>PRIVILEGED WORKSPACE</small></span>
      </a>
      {onExit && <button className="master-admin-auth-back" type="button" onClick={onExit}><ArrowLeft size={15} /> Back to BeBoss home</button>}
    </header>
    <div className="master-admin-auth-layout" id="master-admin-auth">
      <section className="master-admin-auth-story" aria-labelledby="master-admin-auth-title">
        <span className="master-admin-auth-eyebrow"><i /> <ShieldCheck size={15} /> GLOBAL OPERATIONS · RESTRICTED ACCESS</span>
        <h1 id="master-admin-auth-title">One secure command center.<em>Every shop in view.</em></h1>
        <p>Review payments, manage shop access, monitor registered devices, publish trusted releases and oversee the BeBoss platform from one protected administrator workspace.</p>
        <div className="master-admin-auth-visual">
          <img src="/Friendly Modern Store Checkout.png" alt="BeBoss retail operations environment" />
          <div className="master-admin-auth-visual-shade" />
          <div className="master-admin-auth-visual-brand">
            <span className="master-admin-auth-visual-icon"><ShieldCheck size={20} /></span>
            <span><strong>BeBoss Master Admin</strong><small>LIVE PLATFORM · ROLE-VERIFIED ACCESS</small></span>
          </div>
          <div className="master-admin-auth-visual-stamp"><LockKeyhole size={14} /> Dedicated administrator identity</div>
        </div>
        <div className="master-admin-auth-proof">
          <span><ShieldCheck size={15} /> Policy checked</span>
          <span><KeyRound size={15} /> Password protected</span>
          <span><Activity size={15} /> Audited controls</span>
        </div>
      </section>
      <section className="master-admin-auth-form-wrap" aria-labelledby="master-admin-form-title">
        <div className="master-admin-auth-card">
          <div className="master-admin-auth-form-icon"><LockKeyhole size={22} /></div>
          <p className="master-admin-auth-kicker">BE BOSS · ADMIN ACCESS</p>
          <h2 id="master-admin-form-title">Secure administrator sign-in</h2>
          <p className="master-admin-auth-intro">Sign in with a dedicated Supabase administrator account. Shop-owner credentials do not grant global admin access.</p>
          <div className="master-admin-auth-policy">
            <ShieldCheck size={16} />
            <span>Access is verified against the live <code>is_beboss_admin()</code> policy, the admin role record and an active <strong>SUPER_ADMIN</strong> profile. No service-role key is stored in this desktop application.</span>
          </div>
          {error && <div className="master-admin-auth-error" role="alert"><ShieldAlert size={16} /><span>{error}</span></div>}
          <form className="master-admin-auth-form" onSubmit={(event) => void signIn(event)}>
            <div className="master-admin-auth-field">
              <label htmlFor="master-admin-email">Imeyili y'umuyobozi</label>
              <input id="master-admin-email" type="email" required autoComplete="username" autoCapitalize="none" spellCheck={false}
                value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@example.com"
                disabled={loginBusy || checking} />
            </div>
            <div className="master-admin-auth-field">
              <label htmlFor="master-admin-password">Ijambobanga</label>
              <div className="master-admin-auth-password">
                <input id="master-admin-password" type={passwordVisible ? "text" : "password"} required autoComplete="current-password"
                  value={password} onChange={(event) => setPassword(event.target.value)} disabled={loginBusy || checking} />
                <button type="button" onClick={() => setPasswordVisible((visible) => !visible)}
                  aria-label={passwordVisible ? "Hide password" : "Show password"} aria-pressed={passwordVisible}
                  disabled={loginBusy || checking}>{passwordVisible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </div>
            </div>
            <button className="master-admin-auth-submit" type="submit" disabled={loginBusy || checking || !email.trim() || !password}>
              {loginBusy ? <RefreshCw size={17} className="spin" /> : <LockKeyhole size={17} />}
              {loginBusy ? "Verifying access…" : "Sign in to Master Admin"}
              {!loginBusy && <ArrowRight size={16} />}
            </button>
          </form>
          <div className="master-admin-auth-card-foot"><span><LockKeyhole size={13} /> Secure administrator session</span><span>Authorized access only</span></div>
        </div>
      </section>
    </div>
    <footer className="master-admin-auth-footer"><span>© {new Date().getFullYear()} BeBoss POS</span><span>Privileged workspace · No shop-owner role elevation</span></footer>
  </main>;

  const currentTab = TABS.find((item) => item.id === tab);
  return <div className="master-admin-shell" data-mode={theme}>
    <aside className="master-admin-sidebar">
      <a className="master-admin-brand" href="#master-admin-workspace" aria-label="BeBoss Master Admin home" onClick={(event) => { event.preventDefault(); setTab("overview"); setQuery(""); }}>
        <img src="/beboss-app-icon.png" alt="" />
        <span><strong>BeBoss</strong><small>MASTER ADMIN</small></span>
      </a>
      <div className="master-admin-sidebar-caption">
        <span>GLOBAL OPERATIONS</span>
        <strong>Platform control</strong>
      </div>
      <nav className="master-admin-nav" aria-label="Master Admin sections">
        {ADMIN_NAV_GROUPS.map((group) => <section className="master-admin-nav-group" key={group.label} aria-label={group.label}>
          <h2>{group.label}</h2>
          {group.items.map((itemId) => {
            const item = TABS.find((candidate) => candidate.id === itemId);
            if (!item) return null;
            const Icon = item.icon;
            return <button key={item.id} type="button" className={tab === item.id ? "master-admin-nav-item active" : "master-admin-nav-item"}
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => { setTab(item.id); setQuery(""); }}>
              <Icon size={17} strokeWidth={1.8} />
              <span>{item.label}</span>
              {item.id === "payments" && pendingPayments.length > 0 ? <em>{pendingPayments.length}</em> : null}
            </button>;
          })}
        </section>)}
      </nav>
      <div className="master-admin-sidebar-footer">
        <span className="master-admin-avatar">{(adminName || adminEmail || "A").slice(0, 1).toUpperCase()}</span>
        <span className="master-admin-identity"><strong>{adminName || "Administrator"}</strong><small>{adminEmail}</small><i><span /> ROLE VERIFIED</i></span>
        <button type="button" className="master-admin-side-signout" onClick={() => void signOutAdmin()} disabled={busyKey === "signout"} aria-label="Sign out">
          <LogOut size={16} />
        </button>
      </div>
    </aside>
    <main className="master-admin-main" id="master-admin-workspace">
      <header className="master-admin-topbar">
        <div><span>BE BOSS / PLATFORM</span><strong>{currentTab?.label || "Master Admin"}</strong></div>
        <div className="master-admin-topbar-right">
          <span className="master-admin-live"><i /> LIVE CLOUD DATA</span>
          <button type="button" className="master-admin-topbar-button" onClick={() => void refreshData()} disabled={loadingData}>
            <RefreshCw size={15} className={loadingData ? "spin" : ""} /> Refresh data
          </button>
          <button type="button" className="master-admin-topbar-button master-admin-signout" onClick={() => void signOutAdmin()} disabled={busyKey === "signout"}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </header>
      <div className="master-admin-content">
    <PageHeading eyebrow="PRIVILEGED WORKSPACE · ROW-LEVEL SECURITY VERIFIED" title={tab === "overview" ? "Platform overview" : currentTab?.label || "Master Admin"} description={tab === "overview"
      ? "A live view of BeBoss shops, subscription revenue, connected terminals, payment reviews and platform security."
      : "Authenticated as " + adminName + " · " + adminEmail + ". Manage live platform records with auditable, role-verified controls."} />
    {error && <div className="global-alert error"><ShieldAlert size={16} /><span>{error}</span><button onClick={() => setError("")}><X size={15} /></button></div>}
    {notice && <div className="global-alert success"><Check size={16} /><span>{notice}</span><button onClick={() => setNotice("")}><X size={15} /></button></div>}
    {loadingData && !data && <div className="panel"><Empty title="Loading live administrator records" description="Connecting to Supabase with the verified Master Admin session." /></div>}

    {tab === "team" && <section className="panel admin-team-console">
      <div className="panel-heading">
        <div>
          <span className="eyebrow muted">PLATFORM ACCESS CONTROL</span>
          <h3>Administrator team</h3>
          <p>Invite Master Admins or assign scoped roles. Supabase verifies every operation and records the audit event.</p>
        </div>
        <div className="heading-actions">
          <button className="btn-outline" onClick={() => void refreshTeam()} disabled={teamLoading || teamBusy}>
            <RefreshCw size={14} className={teamLoading ? "spin" : ""} /> Refresh team
          </button>
          <button className="btn-outline" disabled={!teamMembers.length} onClick={() => downloadCsv(
            "beboss-admin-team-" + Date.now() + ".csv",
            ["userId", "email", "roleKey", "active", "permissions", "since", "lastSignIn"],
            teamMembers.map((member) => ({
              userId: member.userId,
              email: member.email,
              roleKey: member.roleKey,
              active: member.active,
              permissions: (member.permissions ?? []).join(" | "),
              since: member.since,
              lastSignIn: member.lastSignIn ?? "",
            })) as unknown as Row[],
          )}>
            <Download size={14} /> Export team
          </button>
        </div>
      </div>

      {teamError && <div className="global-alert error" role="alert"><ShieldAlert size={15}/><span>{teamError}</span><button onClick={() => setTeamError("")}><X size={14}/></button></div>}
      {teamNotice && <div className="global-alert success" role="status"><Check size={15}/><span>{teamNotice}</span><button onClick={() => setTeamNotice("")}><X size={14}/></button></div>}

      <div className="admin-team-metrics">
        <div><strong>{teamError && !teamMembers.length ? "—" : teamLoading && !teamMembers.length ? "…" : teamMembers.length}</strong><span>Team members</span></div>
        <div><strong>{teamError && !teamMembers.length ? "—" : teamMembers.filter((member) => member.active).length}</strong><span>Active access</span></div>
        <div><strong>{teamError && !teamMembers.length ? "—" : teamMembers.filter((member) => !member.active).length}</strong><span>Suspended access</span></div>
      </div>

      <form className="admin-team-form" onSubmit={(event) => void grantDesktopTeamRole(event)}>
        <label>Administrator email
          <input type="email" required maxLength={200} autoComplete="email" value={teamEmail} onChange={(event) => setTeamEmail(event.target.value)} placeholder="teammate@example.com" />
        </label>
        <label>Platform role
          <select value={teamRole} onChange={(event) => setTeamRole(event.target.value)}>
            <option value="SUPPORT">Support</option>
            <option value="RELEASE_MANAGER">Release manager</option>
            <option value="ANNOUNCEMENT_MANAGER">Announcement manager</option>
            <option value="DEVICE_AUDITOR">Device and sync auditor</option>
            <option value="FINANCE_REVIEWER">Finance reviewer</option>
            <option value="ANALYST">Business analyst</option>
            <option value="OPERATIONS_MANAGER">Operations manager</option>
            <option value="STAFF_MANAGER">Staff manager</option>
            <option value="SUPER_ADMIN">Master Admin · full access</option>
          </select>
          <small className="admin-team-role-note">{teamRole === "SUPER_ADMIN"
            ? "Full platform authority. Reserve this role for trusted platform owners."
            : teamRole === "FINANCE_REVIEWER" ? "Review payment and billing evidence without unrestricted platform control."
            : teamRole === "RELEASE_MANAGER" ? "Manage trusted desktop and mobile release publication."
            : teamRole === "DEVICE_AUDITOR" ? "Inspect device posture, connectivity and sync evidence."
            : teamRole === "STAFF_MANAGER" ? "Manage shop-user operations for authorized support workflows."
            : teamRole === "OPERATIONS_MANAGER" ? "Review shop operations, registered devices and sync health."
            : teamRole === "ANALYST" ? "Read shop and synchronization insights for reporting."
            : teamRole === "ANNOUNCEMENT_MANAGER" ? "Publish and manage platform announcements."
            : "Handle support workflows with limited shop visibility."}</small>
        </label>
        <button className="btn-primary" type="submit" disabled={teamBusy || !teamEmail.trim()}>
          {teamBusy ? "Saving…" : <><UserPlus size={14}/> Invite / assign role</>}
        </button>
      </form>

      <div className="admin-team-directory-toolbar">
        <div><strong>Live team directory</strong><small>Showing {filteredTeamMembers.length} of {teamMembers.length} platform accounts · your own access is protected</small></div>
        <div className="admin-team-filters">
          <label className="global-search"><Search size={14}/><input value={teamQuery} onChange={(event) => setTeamQuery(event.target.value)} placeholder="Search email, role or permission…"/></label>
          <select aria-label="Filter administrators by role" value={teamRoleFilter} onChange={(event) => setTeamRoleFilter(event.target.value)}>
            <option value="ALL">All platform roles</option>
            <option value="SUPER_ADMIN">Master Admin</option>
            <option value="SUPPORT">Support</option>
            <option value="RELEASE_MANAGER">Release manager</option>
            <option value="ANNOUNCEMENT_MANAGER">Announcement manager</option>
            <option value="DEVICE_AUDITOR">Device auditor</option>
            <option value="FINANCE_REVIEWER">Finance reviewer</option>
            <option value="ANALYST">Business analyst</option>
            <option value="OPERATIONS_MANAGER">Operations manager</option>
            <option value="STAFF_MANAGER">Staff manager</option>
          </select>
          <select aria-label="Filter administrators by access state" value={teamStatusFilter} onChange={(event) => setTeamStatusFilter(event.target.value)}>
            <option value="ALL">All access states</option><option value="ACTIVE">Active access</option><option value="SUSPENDED">Suspended access</option>
          </select>
        </div>
      </div>

      {teamLoading && !teamMembers.length ? <Empty title="Loading administrator team" description="Verifying the current Master Admin session and loading Auth users, grants and profiles from Supabase."/> :
       teamError && !teamMembers.length ? <div className="global-alert error admin-team-load-error" role="alert"><ShieldAlert size={15}/><span>Administrator team could not be loaded: {teamError}</span><button className="btn-outline" onClick={() => void refreshTeam()} disabled={teamLoading}><RefreshCw size={14}/> Retry</button></div> :
       filteredTeamMembers.length === 0 ? <Empty title={teamMembers.length ? "No matching team members" : "No administrator accounts"} description={teamMembers.length ? "Change the search or access filters to see other team members." : "No Supabase Auth users currently have a BeBoss platform role."}/> :
       <div className="admin-team-cards">
        {filteredTeamMembers.map((member) => <article className="admin-team-member" key={member.userId}>
          <div className="admin-team-member-head">
            <div className="admin-team-avatar">{(member.email || "?").slice(0, 1).toUpperCase()}</div>
            <div className="admin-team-member-identity">
              <strong>{member.email || "Unknown email"}</strong>
              <small className="mono">{member.userId}</small>
            </div>
            <div className="admin-team-member-status">
              <StatusPill value={member.active ? "ACTIVE" : "SUSPENDED"}/>
              <StatusPill value={member.roleKey}/>
            </div>
          </div>
          <div className="admin-team-permissions">
            {member.roleKey === "SUPER_ADMIN" ? <span className="admin-team-permission">Full platform access</span> :
              (member.permissions ?? []).map((permission) => <span className="admin-team-permission" key={permission}>{permission}</span>)}
          </div>
          <div className="admin-team-member-foot">
            <small>Assigned {member.since ? dateTime(member.since) : "—"} · Last sign-in {member.lastSignIn ? dateTime(member.lastSignIn) : "never"} · {member.expiresAt ? "Expires " + dateTime(member.expiresAt) : "No expiry set"}</small>
            <button className="btn-outline danger-icon" disabled={teamBusy || member.userId === teamMe} onClick={() => void revokeDesktopTeamMember(member)} title={member.userId === teamMe ? "You cannot revoke your own access" : "Remove all administrator roles"}>
              <UserX size={14}/> Revoke access
            </button>
          </div>
        </article>)}
       </div>}
    </section>}

    {tab === "overview" && data && <>
      <div className="stat-grid four">
        <StatCard label="Registered shops" value={data.shops.length.toLocaleString()} icon={Store} />
        <StatCard label="Pending payment claims" value={pendingPayments.length.toLocaleString()} icon={Wallet} tone={pendingPayments.length ? "orange" : "green"} />
        <StatCard label="Paired devices" value={data.devices.length.toLocaleString()} icon={Smartphone} />
        <StatCard label="Active shop users" value={data.users.filter((user) => user.is_active === true).length.toLocaleString()} icon={Users} />
        <StatCard label="Issued unlock codes" value={data.codes.filter((code) => code.status === "ISSUED").length.toLocaleString()} icon={KeyRound} />
        <StatCard label="Security alerts" value={data.telemetry.filter((item) => n(item.risk_score) >= 50 || item.is_rooted || item.has_hooking || item.clock_rollback_detected).length.toLocaleString()} icon={ShieldAlert} tone="red" />
        <StatCard label="Cloud snapshots" value={data.snapshots.length.toLocaleString()} icon={Download} />
        <StatCard label="Audit events" value={data.audit.length.toLocaleString()} icon={Activity} />
      </div>
      <section className="panel"><div className="panel-heading"><div><span className="eyebrow muted">ADMINISTRATOR ACTION REQUIRED</span><h3>Payment verification queue</h3></div><button className="text-btn" onClick={() => setTab("payments")}>Open queue</button></div>
        {pendingPayments.length ? <div className="table-wrap"><table><thead><tr><th>Shop</th><th>Provider</th><th>Claimed amount</th><th>Submitted</th><th>State</th><th /></tr></thead><tbody>{pendingPayments.slice(0, 8).map((payment) => <tr key={s(payment.id)}><td><strong>{s(payment.shop_name)}</strong><small className="cell-sub">@{s(payment.owner_username)}</small></td><td>{s(payment.provider)}</td><td>{money(payment.amount_rwf)}</td><td>{dateTime(payment.created_at)}</td><td><StatusPill value={s(payment.status)} /></td><td><button className="btn-outline" onClick={() => { setDecision({request:payment,mode:"APPROVE"}); setDecisionNote(""); }}>Review payment</button></td></tr>)}</tbody></table></div> : <Empty title="No pending payment claims" description="New subscription claims appear here after shop owners submit payment proof." />}
      </section>
      <section className="master-admin-insight-grid">
        <article className="panel master-admin-insight-panel">
          <div className="master-admin-insight-heading">
            <div><span className="eyebrow muted">PRIORITY WORKLIST</span><h3>Needs attention</h3><p>Live subscription, payment and endpoint signals that may need review.</p></div>
            <ShieldAlert size={19} />
          </div>
          <div className="master-admin-attention-list">
            {pendingPayments.length > 0 ? <button type="button" onClick={() => setTab("payments")}><span className="master-admin-attention-icon warning"><Wallet size={16}/></span><span><strong>{pendingPayments.length} payment claim{pendingPayments.length === 1 ? "" : "s"} awaiting review</strong><small>{money(pendingPayments.reduce((total, row) => total + n(row.amount_rwf), 0))} in the verification queue</small></span><ArrowRight size={16}/></button> : null}
            {data.shops.filter((shop) => shop.remote_kill_switch === true || ["SUSPENDED", "EXPIRED"].includes(s(shop.subscription_status).toUpperCase())).slice(0, 4).map((shop) => <button type="button" key={s(shop.id)} onClick={() => setTab("shops")}><span className="master-admin-attention-icon danger"><Store size={16}/></span><span><strong>{s(shop.shop_name) || s(shop.owner_username) || "Shop requires review"}</strong><small>{shop.remote_kill_switch === true ? "Remote access block enabled" : "Subscription " + s(shop.subscription_status).toLowerCase()}</small></span><ArrowRight size={16}/></button>)}
            {data.telemetry.filter((item) => n(item.risk_score) >= 50 || item.is_rooted || item.has_hooking || item.clock_rollback_detected).slice(0, 4).map((item) => <button type="button" key={s(item.id)} onClick={() => setTab("telemetry")}><span className="master-admin-attention-icon danger"><ShieldAlert size={16}/></span><span><strong>{s(item.shop_name) || "Device security alert"}</strong><small>{s(item.device_name) || s(item.device_id)} · risk {n(item.risk_score)}/100</small></span><ArrowRight size={16}/></button>)}
            {pendingPayments.length === 0 && data.shops.every((shop) => shop.remote_kill_switch !== true && !["SUSPENDED", "EXPIRED"].includes(s(shop.subscription_status).toUpperCase())) && data.telemetry.every((item) => n(item.risk_score) < 50 && !item.is_rooted && !item.has_hooking && !item.clock_rollback_detected) ? <div className="master-admin-attention-clear"><ShieldCheck size={18}/><span><strong>No critical items detected</strong><small>New signals will appear here after the next refresh.</small></span></div> : null}
          </div>
        </article>
        <article className="panel master-admin-insight-panel">
          <div className="master-admin-insight-heading">
            <div><span className="eyebrow muted">CLOUD EVENT STREAM</span><h3>Latest activity</h3><p>Recent business and device events reported by connected terminals.</p></div>
            <Activity size={19} />
          </div>
          <div className="master-admin-event-list">
            {data.activity.slice(0, 7).map((event) => <div className="master-admin-event-row" key={s(event.id)}>
              <span className="master-admin-event-dot" />
              <span><strong>{s(event.shop_name) || "BeBoss platform"}</strong><small>{[s(event.entity), s(event.action)].filter(Boolean).join(" · ").replaceAll("_", " ").toLowerCase()}{s(event.detail) ? " — " + s(event.detail) : ""}</small></span>
              <time>{dateTime(event.created_at)}</time>
            </div>)}
            {!data.activity.length ? <Empty title="No cloud events yet" description="Pairing, sync and shop-management events will appear here when devices report activity." icon={Activity}/> : null}
          </div>
          <button type="button" className="master-admin-insight-link" onClick={() => setTab("activity")}>Open activity log <ArrowRight size={14}/></button>
        </article>
      </section>
      <p className="panel-hint">All figures and lists are loaded from Supabase, not sample records. Refresh runs automatically every 30 seconds while this console is open. Supabase row-level security protects changes and the administrator audit trail records privileged actions.</p>
    </>}

    {tab !== "overview" && tab !== "settings" && tab !== "team" && <div className="panel-heading admin-list-heading"><div><span className="eyebrow muted">LIVE SUPABASE RECORDS</span><h3>{TABS.find((item) => item.id === tab)?.label}</h3></div><div className="heading-actions"><label className="global-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter records…" /></label><button className="btn-outline" onClick={() => downloadCsv("beboss-admin-" + tab + "-" + Date.now() + ".csv", exportColumns, exportRows)} disabled={!data || exportRows.length === 0}> <Download size={15} /> Export CSV</button></div></div>}

    {tab === "payments" && data && <section className="panel">
      {filteredPayments.length ? <div className="table-wrap"><table><thead><tr><th>Shop / owner</th><th>Provider & payer</th><th>Plan</th><th>Amount</th><th>Gateway evidence</th><th>Submitted</th><th>State</th><th>Actions</th></tr></thead><tbody>{filteredPayments.map((payment) => <tr key={s(payment.id)}>
        <td><strong>{s(payment.shop_name)}</strong><small className="cell-sub">@{s(payment.owner_username)} · {s(payment.owner_phone)}</small></td>
        <td>{s(payment.provider)}<small className="cell-sub">{s(payment.payer_phone)} · {s(payment.payer_full_name)}</small></td>
        <td>{n(payment.duration_months)} mo · {n(payment.branch_count)} br · {n(payment.worker_count)} staff · {n(payment.device_count)} dev</td>
        <td className="strong">{money(payment.amount_rwf)}</td>
        <td>{payment.gateway_verified_at && payment.gateway_reference ? <StatusPill value="GATEWAY VERIFIED" /> : <StatusPill value="MANUAL CHECK REQUIRED" />}<small className="cell-sub">{s(payment.gateway_reference)}</small></td>
        <td>{dateTime(payment.created_at)}</td><td><StatusPill value={s(payment.status)} /></td>
        <td>{["PENDING_VERIFICATION","REJECTED"].includes(s(payment.status)) ? <div className="row-actions"><button className="btn-primary" disabled={!!busyKey} onClick={() => { setDecision({request:payment,mode:"APPROVE"}); setDecisionNote(""); }}>Verify & issue BB3</button><button className="btn-outline" disabled={!!busyKey} onClick={() => { setDecision({request:payment,mode:"REJECT"}); setDecisionNote(""); }}>Reject</button></div> : payment.generated_unlock_code ? <button className="text-btn" onClick={() => void navigator.clipboard.writeText(s(payment.generated_unlock_code)).then(() => setNotice("Existing BB3 code copied."), (e) => setError(errorText(e)))}>Copy existing code</button> : "—"}</td>
      </tr>)}</tbody></table></div> : <Empty title="No payment claims" description="No records matched the filter." />}
    </section>}

    {tab === "shops" && data && <section className="panel"><div className="table-wrap"><table><thead><tr><th>Shop / owner</th><th>License</th><th>Quota</th><th>Expires</th><th>Controls</th><th>Actions</th></tr></thead><tbody>{filteredShops.map((shop) => <tr key={s(shop.id)}>
      <td><strong>{s(shop.shop_name)}</strong><small className="cell-sub">@{s(shop.owner_username)} · {s(shop.owner_phone)}</small></td><td><StatusPill value={s(shop.subscription_status)} />{shop.remote_kill_switch && <small className="warn-text">Remote kill enabled</small>}</td><td>{n(shop.branch_count)} branches · {n(shop.worker_count)} staff · {n(shop.device_limit)} devices</td><td>{dateTime(shop.subscription_expires_at)}</td>
      <td><button className="btn-outline" onClick={() => openShopControls(shop)}>Manage limits</button></td><td><div className="row-actions"><button className="btn-outline" disabled={!!busyKey} onClick={() => void extendShop(shop,30)}>+30 days</button><button className="btn-outline" disabled={!!busyKey} onClick={() => void setShopStatus(shop,s(shop.subscription_status)==="SUSPENDED"?"ACTIVE":"SUSPENDED")}>{s(shop.subscription_status)==="SUSPENDED"?"Activate":"Suspend"}</button><button className="icon-btn danger-icon" disabled={!!busyKey} title="Delete shop" onClick={() => void deleteShop(shop)}><Trash2 size={14}/></button></div></td>
    </tr>)}</tbody></table></div>{!filteredShops.length && <Empty title="No shops found" description="No shop accounts matched the current filter."/>}</section>}

    {tab === "devices" && data && <section className="panel"><div className="table-wrap"><table><thead><tr><th>Shop</th><th>Device</th><th>Platform</th><th>Assigned operator</th><th>Branch / role</th><th>Last sync</th><th>Status</th><th>Actions</th></tr></thead><tbody>{filteredDevices.map((device)=><tr key={s(device.id)}><td>{s(device.shop_name)}<small className="cell-sub">{s(device.shop_sync_key)}</small></td><td><strong>{s(device.device_name)||s(device.device_id)}</strong><small className="cell-sub">{s(device.device_id)}</small></td><td>{s(device.device_id).startsWith("DESKTOP:") ? "Desktop app" : "Android terminal"}</td><td>{s(device.assigned_user_name)||s(device.assigned_username)||"—"}</td><td>{s(device.branch_name)} · {s(device.role)}</td><td>{dateTime(device.last_synced_at)}</td><td><StatusPill value={device.is_active?"ACTIVE":"INACTIVE"}/></td><td><div className="row-actions"><button className="btn-outline" disabled={!!busyKey} onClick={()=>void toggleDevice(device)}>{device.is_active?"Deactivate":"Activate"}</button><button className="icon-btn danger-icon" disabled={!!busyKey} onClick={()=>void removeDevice(device)} title="Remove paired device"><Trash2 size={14}/></button></div></td></tr>)}</tbody></table></div>{!filteredDevices.length&&<Empty title="No paired devices" description="Device registrations sync from enrolled BeBoss terminals."/>}</section>}

    {tab === "activity" && data && <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow muted">AUDITABLE CLOUD EVENT STREAM</span><h3>Device & business activity</h3><p>Events come from database activity triggers and include pairing, device state, assignment, heartbeat, branch snapshot, staff, payment and license changes.</p></div><span className="muted">{filteredActivity.length.toLocaleString()} events</span></div>
      <div className="table-wrap"><table><thead><tr><th>Time</th><th>Shop</th><th>Device / source</th><th>Type</th><th>Action</th><th>Actor</th><th>Details</th></tr></thead><tbody>
        {filteredActivity.map((event)=>{
          const deviceId = s(event.device_id);
          const deviceType = deviceId.startsWith("DESKTOP:") ? "Desktop app" : deviceId ? "Android terminal" : "Cloud / platform";
          return <tr key={s(event.id)}>
            <td>{new Date(s(event.created_at)).toLocaleString()}</td>
            <td><strong>{s(event.shop_name)||"—"}</strong><small className="cell-sub">{s(event.shop_sync_key)}</small></td>
            <td><span>{deviceType}</span><small className="cell-sub mono">{deviceId||"No device id"}</small></td>
            <td><StatusPill value={s(event.entity)||"EVENT"}/></td>
            <td><StatusPill value={s(event.action)||"RECORDED"}/></td>
            <td>{s(event.actor)||"SYSTEM"}</td>
            <td>{s(event.detail)||"—"}</td>
          </tr>;
        })}
      </tbody></table></div>
      {!filteredActivity.length&&<Empty title="No activity events" description="New device and shop events appear here after the first cloud registration or synchronization."/>}
    </section>}
    {tab === "users" && data && <section className="panel"><div className="table-wrap"><table><thead><tr><th>Shop</th><th>Staff member</th><th>Branch</th><th>Role</th><th>State</th><th>Actions</th></tr></thead><tbody>{filteredUsers.map((user)=><tr key={s(user.id)}><td>{s(user.shop_name)}</td><td><strong>{s(user.full_name)}</strong><small className="cell-sub">@{s(user.username)} · {s(user.phone)}</small></td><td>{s(user.assigned_branch_name)||"—"}</td><td><select value={s(user.role)} disabled={!!busyKey} onChange={(event)=>void updateUser(user,{role:event.target.value},"UPDATE_USER_ROLE")}><option value="OWNER">OWNER</option><option value="MANAGER">MANAGER</option><option value="CASHIER">CASHIER</option></select></td><td><StatusPill value={user.is_active?"ACTIVE":"INACTIVE"}/></td><td><button className="btn-outline" disabled={!!busyKey} onClick={()=>void updateUser(user,{is_active:user.is_active!==true}, "TOGGLE_USER")}>{user.is_active?"Deactivate":"Activate"}</button></td></tr>)}</tbody></table></div>{!filteredUsers.length&&<Empty title="No shop users" description="Synchronized shop staff accounts appear here. PINs and password hashes are never downloaded to this admin console."/>}</section>}

    {tab === "codes" && data && <section className="panel"><div className="table-wrap"><table><thead><tr><th>Unlock code</th><th>Shop</th><th>Plan</th><th>Issued by</th><th>Issued</th><th>Status</th><th>Action</th></tr></thead><tbody>{filteredCodes.map((code)=><tr key={s(code.id)}><td className="mono">{s(code.unlock_code)}</td><td>@{s(code.shop_username)}<small className="cell-sub">{s(code.shop_phone)}</small></td><td>{s(code.tier_code)} · {n(code.plan_days)} days · {money(code.amount_rwf)}</td><td>{s(code.issued_by_admin)}</td><td>{dateTime(code.issued_at)}</td><td><StatusPill value={s(code.status)}/></td><td>{s(code.status)==="ISSUED"?<button className="btn-outline" disabled={!!busyKey} onClick={()=>{if(window.confirm("Revoke this signed unlock code? It will no longer be accepted."))void revokeCode(code);}}>Revoke</button>:"—"}</td></tr>)}</tbody></table></div>{!filteredCodes.length&&<Empty title="No unlock code records" description="Issued signed codes are loaded from the payment ledger."/>}</section>}

    {tab === "branches" && data && <section className="panel"><div className="table-wrap"><table><thead><tr><th>Shop / branch</th><th>Device</th><th>Snapshot generation</th><th>Chunk</th><th>Record summary</th><th>Updated</th><th>Action</th></tr></thead><tbody>{data.snapshots.filter(matches).map((snapshot)=><tr key={s(snapshot.id)}><td><strong>{s(snapshot.shop_name)}</strong><small className="cell-sub">{s(snapshot.branch_name)} · @{s(snapshot.owner_username)}</small></td><td>{s(snapshot.device_id)}</td><td className="mono">{s(snapshot.sync_generation).slice(0,16)}</td><td>{n(snapshot.chunk_index)+1} / {n(snapshot.chunk_count)}</td><td>{s(snapshot.records_summary).slice(0,180)}</td><td>{dateTime(snapshot.updated_at)}</td><td><button className="btn-outline" disabled={!!busyKey} onClick={()=>void deleteSnapshot(snapshot)}>Delete chunk</button></td></tr>)}</tbody></table></div>{!data.snapshots.filter(matches).length&&<Empty title="No branch snapshots" description="Cloud snapshot manifests appear as devices synchronize."/>}</section>}

    {tab === "audit" && data && <section className="panel"><div className="table-wrap"><table><thead><tr><th>Time</th><th>Administrator</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody>{data.audit.filter(matches).map((entry)=><tr key={s(entry.id)}><td>{dateTime(entry.created_at)}</td><td>{s(entry.admin_email)}</td><td><StatusPill value={s(entry.action)}/></td><td>{s(entry.target_id)}</td><td>{s(entry.details)}</td></tr>)}</tbody></table></div>{!data.audit.filter(matches).length&&<Empty title="No audit events" description="Privileged administration changes are recorded here."/>}</section>}

    {tab === "telemetry" && data && <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow muted">PRIVACY-AWARE DEVICE REPORTS</span><h3>Security, software & last shared location</h3><p>Locations are shown only when the device user opted in. A coordinate is the last captured foreground fix, never a live tracker.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>Shop / device</th><th>Platform & software</th><th>Security posture</th><th>Risk</th><th>Signals</th><th>Last shared location</th><th>Key store</th><th>Incidents</th><th>Inspected</th></tr></thead><tbody>{data.telemetry.filter(matches).map((item)=>{
        const latitude = n(item.latitude);
        const longitude = n(item.longitude);
        const capturedAt = n(item.location_captured_at);
        const optedIn = /(?:^|;)location_sharing=enabled(?:;|$)/i.test(s(item.permissions_summary));
        const hasLocation = optedIn && capturedAt > 0 && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180 && (latitude !== 0 || longitude !== 0);
        return <tr key={s(item.id)}>
          <td><strong>{s(item.shop_name)}</strong><small className="cell-sub">{s(item.device_name)||s(item.device_id)}</small><small className="cell-sub mono">{s(item.device_id)}</small></td>
          <td><StatusPill value={s(item.device_platform)||"ANDROID"}/><small className="cell-sub">{[s(item.manufacturer),s(item.model)].filter(Boolean).join(" ")||"Hardware model not reported"}</small><small className="cell-sub">{s(item.os_release) ? "OS "+s(item.os_release)+" · API "+n(item.sdk_int) : "OS version unavailable"}</small><small className="cell-sub">{s(item.app_version) ? "BeBoss "+s(item.app_version)+" ("+n(item.app_build)+")" : "App version unavailable"}</small></td>
          <td><StatusPill value={s(item.posture_label)||"UNKNOWN"}/></td>
          <td className={n(item.risk_score)>=50?"warn-text":"strong"}>{n(item.risk_score)}/100</td>
          <td>{[item.is_rooted&&"Rooted",item.is_emulator&&"Emulator",item.has_hooking&&"Hooking",item.clock_rollback_detected&&"Clock rollback"].filter(Boolean).join(" · ")||"No flagged signal"}</td>
          <td>{hasLocation ? <><a className="text-link" href={`https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`} target="_blank" rel="noreferrer">{s(item.location_label)||latitude.toFixed(5)+", "+longitude.toFixed(5)}</a><small className="cell-sub">Captured {dateTime(capturedAt)} · ±{Math.round(n(item.accuracy_meters))}m</small></> : <><StatusPill value={optedIn ? "OPT-IN · NO RECENT FIX" : "NOT SHARED"}/><small className="cell-sub">Coordinates hidden unless the device explicitly shares location.</small></>}</td>
          <td>{s(item.keystore_backing)}</td>
          <td>{n(item.tamper_incident_count)}<small className="cell-sub">{s(item.tamper_reason)}</small></td>
          <td>{dateTime(item.inspected_at||item.updated_at)}</td>
        </tr>;
      })}</tbody></table></div>{!data.telemetry.filter(matches).length&&<Empty title="No security telemetry" description="Device integrity and security reports appear after enrolled devices sync."/>}</section>}

    {tab === "settings" && data && <section className="panel"><div className="panel-heading"><div><span className="eyebrow muted">GLOBAL APP SETTINGS</span><h3>Payment instructions and release settings</h3></div><StatusPill value="RLS PROTECTED"/></div><form className="form-grid" onSubmit={(event)=>void saveConfig(event)}>
      <label>Admin WhatsApp number<input value={configDraft.admin_whatsapp_number} onChange={(e)=>setConfigDraft({...configDraft,admin_whatsapp_number:e.target.value})}/></label>
      <label>MTN merchant code<input value={configDraft.mtn_momo_code} onChange={(e)=>setConfigDraft({...configDraft,mtn_momo_code:e.target.value})}/></label>
      <label>MTN MoMo number<input value={configDraft.mtn_momo_phone} onChange={(e)=>setConfigDraft({...configDraft,mtn_momo_phone:e.target.value})}/></label>
      <label>MTN recipient name<input value={configDraft.mtn_recipient_name} onChange={(e)=>setConfigDraft({...configDraft,mtn_recipient_name:e.target.value})}/></label>
      <label>Airtel Money number<input value={configDraft.airtel_money_phone} onChange={(e)=>setConfigDraft({...configDraft,airtel_money_phone:e.target.value})}/></label>
      <label>Airtel recipient name<input value={configDraft.airtel_recipient_name} onChange={(e)=>setConfigDraft({...configDraft,airtel_recipient_name:e.target.value})}/></label>
      <label>APK version<input value={configDraft.apk_version} onChange={(e)=>setConfigDraft({...configDraft,apk_version:e.target.value})}/></label>
      <label>Minimum app version<input value={configDraft.min_app_version} onChange={(e)=>setConfigDraft({...configDraft,min_app_version:e.target.value})}/></label>
      <label className="field-wide">APK download URL<input type="url" value={configDraft.apk_download_url} onChange={(e)=>setConfigDraft({...configDraft,apk_download_url:e.target.value})}/></label>
      <label className="field-wide">Support email<input type="email" value={configDraft.support_email} onChange={(e)=>setConfigDraft({...configDraft,support_email:e.target.value})}/></label>
      <p className="panel-hint field-wide">Per-device fee is fixed at FRw 1,000/month by the subscription policy and cannot be overridden here. BB3 private signing keys are not exposed to the desktop client.</p>
      <div className="form-actions field-wide"><button type="submit" className="btn-primary" disabled={!!busyKey}>{busyKey==="app-config"?"Saving…":"Save global configuration"}</button></div>
    </form></section>}

    {decision && <Modal title={decision.mode === "APPROVE" ? "Verify payment and issue signed BB3 code" : "Reject payment claim"} onClose={()=>{if(!busyKey){setDecision(null);setDecisionNote("");}}}>
      <form className="form-grid" onSubmit={(event)=>void handleDecisionSubmit(event)}>
        <div className="field-wide"><strong>{s(decision.request.shop_name)} · @{s(decision.request.owner_username)}</strong><p className="panel-hint">{money(decision.request.amount_rwf)} · {n(decision.request.duration_months)} months · {n(decision.request.branch_count)} branches · {n(decision.request.worker_count)} staff · {n(decision.request.device_count)} devices</p></div>
        <label className="field-wide">{decision.mode === "APPROVE" ? "Provider verification evidence" : "Reason for rejection"}<textarea rows={4} minLength={5} maxLength={500} required value={decisionNote} onChange={(event)=>setDecisionNote(event.target.value)} placeholder={decision.mode === "APPROVE" ? "Record the provider, reference and confirmation from the official merchant portal…" : "Explain why the submitted payment proof is not accepted…"}/></label>
        {decision.mode === "APPROVE" && <p className="panel-hint field-wide">Confirm the transaction in the official MTN/Airtel/provider merchant system before approving. The server checks the admin role, registered shop, calculated plan and BB3 signer response. A signed code is linked to this payment with a conditional update; no placeholder code is generated.</p>}
        <div className="form-actions field-wide"><button type="button" className="btn-outline" onClick={()=>setDecision(null)} disabled={!!busyKey}>Cancel</button><button type="submit" className="btn-primary" disabled={!!busyKey||decisionNote.trim().length<5}>{busyKey?"Processing…":decision.mode==="APPROVE"?"Verify & issue code":"Reject claim"}</button></div>
      </form>
    </Modal>}

    {shopDraft && <Modal title={"Manage " + shopDraft.name} onClose={()=>{if(!busyKey)setShopDraft(null);}}>
      <form className="form-grid" onSubmit={(event)=>void saveShopControls(event)}>
        <label>Branch quota<input type="number" min="1" max="100" value={shopDraft.branches} onChange={(e)=>setShopDraft({...shopDraft,branches:Number(e.target.value)})}/></label>
        <label>Staff quota<input type="number" min="1" max="500" value={shopDraft.workers} onChange={(e)=>setShopDraft({...shopDraft,workers:Number(e.target.value)})}/></label>
        <label>Device quota<input type="number" min="1" max="100" value={shopDraft.devices} onChange={(e)=>setShopDraft({...shopDraft,devices:Number(e.target.value)})}/></label>
        <label>Minimum app version<input value={shopDraft.minimumVersion} onChange={(e)=>setShopDraft({...shopDraft,minimumVersion:e.target.value})}/></label>
        <label className="field-wide">Admin notes<textarea rows={3} maxLength={2000} value={shopDraft.notes} onChange={(e)=>setShopDraft({...shopDraft,notes:e.target.value})}/></label>
        <label className="field-wide">Admin WhatsApp<input value={shopDraft.whatsapp} onChange={(e)=>setShopDraft({...shopDraft,whatsapp:e.target.value})}/></label>
        <label className="field-wide toggle-row"><input type="checkbox" checked={shopDraft.killSwitch} onChange={(e)=>setShopDraft({...shopDraft,killSwitch:e.target.checked})}/> Remote kill switch (blocks shop access on its next sync)</label>
        <div className="form-actions field-wide"><button type="button" className="btn-outline" onClick={()=>setShopDraft(null)} disabled={!!busyKey}>Cancel</button><button className="btn-primary" type="submit" disabled={!!busyKey}>Save shop controls</button></div>
      </form>
    </Modal>}
      </div>
    </main>
  </div>;
}
