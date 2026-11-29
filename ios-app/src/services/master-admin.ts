import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as Keychain from 'react-native-keychain';
import { Buffer } from 'buffer';
import { getCloudRestConfiguration } from './cloud';
import { getVerifiedGatewaySettlementNote, type AdminTeamRole } from '../core/admin';

export type AdminRow = Record<string, any>;
export type MasterAdminCloudHealth = {
  checkedAt: number;
  postgrestReachable: boolean;
  latencyMs: number;
  snapshotSchemaReady: boolean;
  telemetryTableReady: boolean;
  branchesTableReady: boolean;
  transfersTableReady: boolean;
  adminSessionValid: boolean;
  summaryMessage: string;
};

export type AdminListKey = 'payments' | 'shops' | 'telemetry' | 'cloudActivity';

export type AdminTeamMember = {
  userId: string;
  email: string;
  role: string;
  roleKey: string;
  permissions: string[];
  active: boolean;
  expiresAt: number | string | null;
  since: number | string;
  lastSignIn: string | null;
};

export type AdminDashboard = {
  paymentRequests: AdminRow[];
  shops: AdminRow[];
  devices: AdminRow[];
  shopUsers: AdminRow[];
  unlockCodes: AdminRow[];
  branchSnapshots: AdminRow[];
  auditLogs: AdminRow[];
  telemetry: AdminRow[];
  cloudActivity: AdminRow[];
  paymentConfig: AdminRow | null;
  refreshedAt: number;
};
const AUTH_SERVICE = 'rw.beboss.ios.master-admin.';
let client: SupabaseClient | null = null;

const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    const entry = await Keychain.getGenericPassword({ service: AUTH_SERVICE + key });
    return entry ? entry.password : null;
  },
  async setItem(key: string, value: string): Promise<void> {
    await Keychain.setGenericPassword(key, value, {
      service: AUTH_SERVICE + key,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY
    });
  },
  async removeItem(key: string): Promise<void> {
    await Keychain.resetGenericPassword({ service: AUTH_SERVICE + key });
  }
};

function adminClient(): SupabaseClient {
  if (client) return client;
  const config = getCloudRestConfiguration();
  client = createClient(config.url, config.publishableKey, {
    auth: {
      storage: secureStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: 'pkce'
    },
    global: { headers: { 'X-Client-Info': 'beboss-ios-master-admin/1.0' } }
  });
  return client;
}

async function requireMasterAdmin(): Promise<{ api: SupabaseClient; userId: string; email: string; name: string }> {
  const api = adminClient();
  const session = await api.auth.getSession();
  if (session.error || !session.data.session) throw new Error('Sign in with your BeBoss Master Admin account first.');
  const authUser = await api.auth.getUser(session.data.session.access_token);
  const user = authUser.data.user;
  if (authUser.error || !user?.id || !user.email) throw new Error('The Master Admin session is invalid or expired. Sign in again.');
  const [role, profile, userRole] = await Promise.all([
    api.rpc('is_beboss_admin'),
    api.from('admin_profiles').select('role,is_active,full_name').eq('user_id', user.id).maybeSingle(),
    api.from('user_roles').select('role').eq('user_id', user.id).eq('role', 'admin').limit(1)
  ]);
  if (role.error || role.data !== true || profile.error || userRole.error ||
      profile.data?.role !== 'SUPER_ADMIN' || profile.data?.is_active !== true ||
      !userRole.data?.length) {
    await api.auth.signOut();
    throw new Error('This account is not an active BeBoss SUPER_ADMIN. An existing Master Admin must grant access in Admin Team.');
  }
  return {
    api,
    userId: user.id,
    email: user.email,
    name: String(profile.data.full_name || user.user_metadata?.full_name || user.email)
  };
}

export async function signInMasterAdmin(emailInput: string, password: string): Promise<{ email: string; name: string }> {
  const email = emailInput.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) {
    throw new Error('Enter a valid administrator email and password.');
  }
  const api = adminClient();
  const result = await api.auth.signInWithPassword({ email, password });
  if (result.error || !result.data.user) {
    throw new Error(result.error?.message || 'Master Admin sign-in failed.');
  }
  try {
    const verified = await requireMasterAdmin();
    return { email: verified.email, name: verified.name };
  } catch (error) {
    await api.auth.signOut();
    throw error;
  }
}

export async function signOutMasterAdmin(): Promise<void> {
  if (!client) return;
  const result = await client.auth.signOut();
  if (result.error) throw new Error(result.error.message);
}

export async function masterAdminSession(): Promise<{ email: string; name: string } | null> {
  try {
    const admin = await requireMasterAdmin();
    return { email: admin.email, name: admin.name };
  } catch {
    return null;
  }
}

async function rows(table: string, order: string, limit = 500): Promise<AdminRow[]> {
  const { api } = await requireMasterAdmin();
  const result = await api.from(table).select('*').order(order, { ascending: false }).limit(limit);
  if (result.error) throw new Error('Could not load ' + table + ': ' + result.error.message);
  return (result.data || []) as AdminRow[];
}

export async function runMasterAdminCloudDiagnostics(): Promise<MasterAdminCloudHealth> {
  const { api } = await requireMasterAdmin();
  const startedAt = Date.now();
  const postgrest = await api.from('app_config').select('id').limit(1);
  const latencyMs = Math.max(1, Date.now() - startedAt);

  const [snapshot, telemetry, branches, transfers] = await Promise.all([
    api.from('branch_sync_snapshots').select('id,sync_generation,chunk_index,chunk_count').limit(1),
    api.from('device_security_telemetry').select('id,risk_score').limit(1),
    api.from('shop_branches').select('id,operational_status').limit(1),
    api.from('shop_stock_transfers').select('id,status').limit(1)
  ]);

  const result = {
    checkedAt: Date.now(),
    postgrestReachable: !postgrest.error,
    latencyMs,
    snapshotSchemaReady: !snapshot.error,
    telemetryTableReady: !telemetry.error,
    branchesTableReady: !branches.error,
    transfersTableReady: !transfers.error,
    adminSessionValid: true
  };
  const readyCount = [
    result.postgrestReachable,
    result.snapshotSchemaReady,
    result.telemetryTableReady,
    result.branchesTableReady,
    result.transfersTableReady
  ].filter(Boolean).length;
  return {
    ...result,
    summaryMessage: (result.postgrestReachable
      ? 'PostgREST online (' + latencyMs + ' ms)'
      : 'PostgREST unreachable') +
      ' · Checks ' + readyCount + '/5' +
      (!result.snapshotSchemaReady ? ' · Snapshot schema missing or inaccessible' : '') +
      (!result.telemetryTableReady ? ' · Telemetry table missing or inaccessible' : '') +
      (!result.branchesTableReady ? ' · Branch table missing or inaccessible' : '') +
      (!result.transfersTableReady ? ' · Transfer table missing or inaccessible' : '')
  };
}

export async function loadMoreMasterAdminRows(kind: AdminListKey, offset: number): Promise<AdminRow[]> {
  const { api } = await requireMasterAdmin();
  const settings: Record<AdminListKey, { table: string; order: string; pageSize: number }> = {
    payments: { table: 'payment_requests', order: 'created_at', pageSize: 100 },
    shops: { table: 'shop_accounts', order: 'updated_at', pageSize: 150 },
    telemetry: { table: 'device_security_telemetry', order: 'updated_at', pageSize: 100 },
    cloudActivity: { table: 'cloud_sync_events', order: 'created_at', pageSize: 200 }
  };
  const query = settings[kind];
  const start = Math.max(0, Math.floor(offset));
  const result = await api.from(query.table).select('*')
    .order(query.order, { ascending: false })
    .range(start, start + query.pageSize - 1);
  if (result.error) throw new Error('Could not load more ' + query.table + ': ' + result.error.message);
  return (result.data || []) as AdminRow[];
}

export async function loadMasterAdminDashboard(): Promise<AdminDashboard> {
  const { api } = await requireMasterAdmin();
  const results = await Promise.all([
    api.from('payment_requests').select('*').order('created_at', { ascending: false }).limit(500),
    api.from('shop_accounts').select('*').order('updated_at', { ascending: false }).limit(500),
    api.from('shop_devices').select('*').order('updated_at', { ascending: false }).limit(500),
    api.from('shop_users').select('*').order('updated_at', { ascending: false }).limit(500),
    api.from('unlock_codes').select('*').order('issued_at', { ascending: false }).limit(500),
    api.from('branch_sync_snapshots').select('id,shop_sync_key,device_id,sync_generation,chunk_index,chunk_count,branch_id,branch_name,shop_name,owner_username,records_summary,updated_at').order('updated_at', { ascending: false }).limit(500),
    api.from('admin_audit_logs').select('*').order('created_at', { ascending: false }).limit(500),
    api.from('device_security_telemetry').select('*').order('updated_at', { ascending: false }).limit(500),
    api.from('cloud_sync_events').select('*').order('created_at', { ascending: false }).limit(500),
    api.from('app_config').select('*').eq('id', 'global').maybeSingle()
  ]);
  const names = ['payment queue', 'shop accounts', 'devices', 'shop users', 'unlock codes', 'branch snapshots', 'audit logs', 'device telemetry', 'cloud activity'];
  results.slice(0, 9).forEach((result, index) => {
    if (result.error) throw new Error('Could not load ' + names[index] + ': ' + result.error.message);
  });
  if (results[9].error) throw new Error('Could not load payment configuration: ' + results[9].error.message);
  return {
    paymentRequests: (results[0].data || []) as AdminRow[],
    shops: (results[1].data || []) as AdminRow[],
    devices: (results[2].data || []) as AdminRow[],
    shopUsers: (results[3].data || []) as AdminRow[],
    unlockCodes: (results[4].data || []) as AdminRow[],
    branchSnapshots: (results[5].data || []) as AdminRow[],
    auditLogs: (results[6].data || []) as AdminRow[],
    telemetry: (results[7].data || []) as AdminRow[],
    cloudActivity: (results[8].data || []) as AdminRow[],
    paymentConfig: (results[9].data || null) as AdminRow | null,
    refreshedAt: Date.now()
  };
}

function digits(value: unknown): string {
  return String(value || '').replace(/\D/g, '').slice(-9);
}
function subscriptionPricing(branches: number, workers: number, devices: number, months: number) {
  const branchFee = branches <= 1 ? 5000 : branches === 2 ? 10000 : 20000;
  const workerFee = workers <= 1 ? 0 : workers <= 3 ? 2000 : workers <= 5 ? 4000 : 4000 + (workers - 5) * 1000;
  const monthly = branchFee + workerFee + Math.max(0, devices - 1) * 2000;
  const gross = monthly * months;
  const discount = months === 12 ? 20 : months === 3 ? 10 : 0;
  return { monthly, expected: gross - Math.floor(gross * discount / 100) };
}
async function audit(api: SupabaseClient, email: string, action: string, target: string, details: string) {
  const result = await api.from('admin_audit_logs').insert({
    id: 'ios-admin-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10),
    admin_email: email, action, target_id: target, details: details.slice(0, 1000), created_at: Date.now()
  });
  if (result.error) throw new Error('The operation was applied, but its audit event could not be recorded: ' + result.error.message);
}

export async function approvePaymentAndIssueBB3(request: AdminRow, verificationNote: string): Promise<string> {
  const { api, email, name } = await requireMasterAdmin();
  const gatewayNote = getVerifiedGatewaySettlementNote(request);
  const note = gatewayNote || verificationNote.trim();
  if (!gatewayNote && note.length < 5) {
    throw new Error('Enter the provider-portal verification reference and note (at least 5 characters) before issuing BB3.');
  }
  if (['APPROVED', 'REDEEMED'].includes(String(request.status))) {
    if (request.approval_mode !== 'UNLOCK_CODE' || !request.generated_unlock_code) {
      throw new Error('This payment has already been activated or redeemed. Do not issue a second code.');
    }
    return String(request.generated_unlock_code);
  }
  if (!['PENDING_VERIFICATION', 'REJECTED'].includes(String(request.status))) {
    throw new Error('This payment is no longer awaiting approval.');
  }
  const signed = await api.functions.invoke('issue-bb3-unlock', {
    body: {
      paymentRequestId: String(request.id),
      providerVerified: true,
      verificationNote: note
    }
  });
  if (signed.error) {
    const detail = (signed.error as any).context?.json || (signed.error as any).context?.body;
    throw new Error(detail?.message || signed.error.message || 'The secure BB3 signing service rejected this payment.');
  }
  const code = String(signed.data?.code || '');
  const digest = String(signed.data?.planDigest || '').toUpperCase();
  const shopId = String(signed.data?.shopId || '');
  const days = Number(signed.data?.days || 0);
  const amount = Number(signed.data?.amountRwf || 0);
  const paymentTime = Number(signed.data?.paymentTimeMs || 0);
  const months = Number(request.duration_months || 0);
  const branches = Math.max(1, Number(request.branch_count || 1));
  const workers = Math.max(1, Number(request.worker_count || 1));
  const devices = Math.max(1, Number(request.device_count || 1));
  const fee = subscriptionPricing(branches, workers, devices, months);
  if (!code.startsWith('BB3-') || digest.length !== 64 || !/^[A-F0-9]{64}$/.test(digest) ||
      !shopId || days !== months * 30 || amount !== Number(request.amount_rwf) ||
      fee.expected !== amount || !paymentTime) {
    throw new Error('The server-signed BB3 plan does not exactly match the submitted payment. No approval was saved.');
  }

  const operator = name + ' (' + email + ')';
  let codeId = 'ios-bb3-' + String(request.id);
  let codeToUse = code;
  let existingCode: AdminRow | null = null;
  const lookup = await api.from('unlock_codes').select('id,unlock_code,plan_digest,status')
    .eq('payment_request_id', String(request.id)).in('status', ['ISSUED', 'REDEEMED']).maybeSingle();
  if (lookup.error && !lookup.error.message.toLowerCase().includes('multiple')) {
    throw new Error('Could not check the payment-linked BB3 ledger: ' + lookup.error.message);
  }
  existingCode = lookup.data as AdminRow | null;
  if (existingCode) {
    if (String(existingCode.plan_digest || '').toUpperCase() !== digest || !String(existingCode.unlock_code || '')) {
      throw new Error('A different payment plan is already linked to this BB3 record. Stop and reconcile the ledger; no replacement was issued.');
    }
    // ECDSA signatures may be randomized. Reuse the already-issued code for
    // this exact immutable plan digest; never mint a second voucher.
    codeToUse = String(existingCode.unlock_code);
    codeId = String(existingCode.id);
  } else {
    const inserted = await api.from('unlock_codes').insert({
      id: codeId,
      unlock_code: code,
      payment_request_id: String(request.id),
      shop_username: String(request.owner_username || '').trim().toLowerCase(),
      shop_phone: String(request.owner_phone || ''),
      device_challenge: String(request.device_challenge || ''),
      tier_code: String(signed.data?.tier || ''),
      plan_days: days,
      amount_rwf: amount,
      duration_months: months,
      branch_count: branches,
      worker_count: workers,
      device_count: devices,
      payment_time_ms: paymentTime,
      payment_provider: String(request.provider || ''),
      payer_phone: String(request.payer_phone || ''),
      payer_full_name: String(request.payer_full_name || ''),
      payment_note: String(request.payment_note || ''),
      plan_digest: digest,
      status: 'ISSUED',
      issued_by_admin: operator,
      issued_at: Date.now()
    });
    if (inserted.error) {
      const raced = await api.from('unlock_codes').select('id,unlock_code,plan_digest,status')
        .eq('payment_request_id', String(request.id)).maybeSingle();
      if (raced.error || !raced.data || !['ISSUED', 'REDEEMED'].includes(String(raced.data.status)) ||
          String(raced.data.plan_digest || '').toUpperCase() !== digest || !String(raced.data.unlock_code || '')) {
        throw new Error('Could not save or safely reuse the unique BB3 code for this payment: ' + inserted.error.message);
      }
      codeToUse = String(raced.data.unlock_code);
      codeId = String(raced.data.id);
    }
  }

  const updatedPayment = await api.from('payment_requests').update({
    status: 'APPROVED',
    approval_mode: 'UNLOCK_CODE',
    amount_rwf: amount,
    generated_unlock_code: codeToUse,
    verified_by_admin: operator,
    admin_verification_note: note || 'Provider settlement verified by the server.',
    rejection_reason: '',
    updated_at: Date.now()
  }).eq('id', String(request.id)).in('status', ['PENDING_VERIFICATION', 'REJECTED']).select('id');
  if (updatedPayment.error || !updatedPayment.data?.length) {
    const current = await api.from('payment_requests').select('status,generated_unlock_code')
      .eq('id', String(request.id)).maybeSingle();
    if (current.data?.status === 'APPROVED' && current.data.generated_unlock_code === codeToUse) {
      return codeToUse;
    }
    if (!existingCode) await api.from('unlock_codes').update({ status: 'REVOKED' }).eq('id', codeId).eq('status', 'ISSUED');
    throw new Error(updatedPayment.error?.message || 'The payment was changed by another administrator. Refresh the queue before retrying.');
  }

  const shop = await api.from('shop_accounts').select('subscription_expires_at,device_count')
    .eq('id', shopId).maybeSingle();
  if (shop.error || !shop.data) throw new Error('The payment is approved and BB3 is issued, but the shop licence row could not be loaded. Refresh and reconcile the subscription expiry.');
  const now = Date.now();
  const expiry = Math.max(Number(shop.data.subscription_expires_at || 0), now) + days * 86_400_000;
  const licence = await api.from('shop_accounts').update({
    subscription_status: 'ACTIVE',
    subscription_expires_at: expiry,
    branch_count: branches,
    worker_count: workers,
    device_limit: devices,
    device_count: Math.max(Number(shop.data.device_count || 1), devices),
    monthly_fee_rwf: fee.monthly,
    updated_at: now
  }).eq('id', shopId).select('id');
  if (licence.error || !licence.data?.length) {
    throw new Error('The payment and BB3 code are saved, but the shop subscription update failed. Use the Licences tab to reconcile it: ' + (licence.error?.message || 'no shop row updated'));
  }
  await audit(api, email, 'APPROVE_PAYMENT', String(request.owner_username || ''), 'Verified payment ' + request.id + ' (' + amount + ' RWF); payment-linked BB3 issued and licence extended.');
  return codeToUse;
}

export type BatchApprovalSummary = {
  approvedCount: number;
  failedCount: number;
  skippedCount: number;
};

/** Bulk approval is restricted to complete webhook-verified settlements. */
export async function approvePendingVerifiedMasterPayments(requests: AdminRow[]): Promise<BatchApprovalSummary> {
  const pending = requests.filter(request => String(request.status) === 'PENDING_VERIFICATION');
  let approvedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  for (const request of pending) {
    if (!getVerifiedGatewaySettlementNote(request)) {
      skippedCount += 1;
      continue;
    }
    try {
      await approvePaymentAndIssueBB3(request, '');
      approvedCount += 1;
    } catch {
      failedCount += 1;
    }
  }
  return { approvedCount, failedCount, skippedCount };
}

async function invokeAdminTeam<T>(body: Record<string, unknown>): Promise<T> {
  const { api } = await requireMasterAdmin();
  const result = await api.functions.invoke('admin-team', { body });
  if (result.error) {
    let message = result.error.message || 'The administrator-team service rejected the request.';
    const context = (result.error as any).context;
    if (context && typeof context.json === 'function') {
      try {
        const payload = await context.json();
        if (typeof payload?.message === 'string' && payload.message.trim()) message = payload.message;
      } catch {
        // Preserve the original Functions error when the response body is unavailable.
      }
    }
    throw new Error(message);
  }
  return result.data as T;
}

export async function loadMasterAdminTeam(): Promise<{ members: AdminTeamMember[]; me: string }> {
  const result = await invokeAdminTeam<{ members?: AdminTeamMember[]; me?: string }>({ action: 'list' });
  if (!Array.isArray(result.members) || typeof result.me !== 'string') {
    throw new Error('Supabase returned an invalid administrator-team directory.');
  }
  return { members: result.members, me: result.me };
}

export async function grantMasterAdminRole(email: string, role: AdminTeamRole): Promise<{
  ok: boolean; invited: boolean; email: string; role: string; permissions: string[]; auditWarning?: string;
}> {
  return invokeAdminTeam({ action: 'grant', email: email.trim(), role });
}

export async function revokeMasterAdminRole(userId: string): Promise<{ ok: boolean; auditWarning?: string }> {
  return invokeAdminTeam({ action: 'revoke', userId });
}

export async function rejectMasterAdminPayment(request: AdminRow, reason: string): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const clean = reason.trim();
  if (clean.length < 5) throw new Error('Enter a rejection reason of at least 5 characters.');
  const result = await api.from('payment_requests').update({
    status: 'REJECTED', rejection_reason: clean.slice(0, 500),
    verified_by_admin: email, updated_at: Date.now()
  }).eq('id', String(request.id)).eq('status', 'PENDING_VERIFICATION').select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'This payment is no longer pending. Refresh the queue.');
  await audit(api, email, 'REJECT_PAYMENT', String(request.owner_username || ''), clean);
}

export async function setMasterShopStatus(shop: AdminRow, status: 'ACTIVE' | 'TRIAL' | 'SUSPENDED' | 'EXPIRED'): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const now = Date.now();
  const patch: AdminRow = { subscription_status: status, updated_at: now };
  if (status === 'SUSPENDED' || status === 'EXPIRED') {
    patch.subscription_expires_at = now;
  }
  const result = await api.from('shop_accounts').update(patch).eq('id', String(shop.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The shop status was not updated.');
  await audit(api, email, 'SET_SHOP_STATUS', String(shop.owner_username || ''), String(shop.shop_name || '') + ' -> ' + status);
}

export async function extendMasterShopLicense(shop: AdminRow, daysInput: number): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const days = Math.max(1, Math.min(3650, Math.floor(daysInput)));
  const now = Date.now();
  const result = await api.from('shop_accounts').update({
    subscription_status: 'ACTIVE',
    subscription_expires_at: Math.max(Number(shop.subscription_expires_at || 0), now) + days * 86_400_000,
    updated_at: now
  }).eq('id', String(shop.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The subscription expiry was not updated.');
  await audit(api, email, 'EXTEND_SHOP', String(shop.owner_username || ''), 'Extended ' + String(shop.shop_name || '') + ' by ' + days + ' days.');
}

export async function resetMasterShopTrial(shop: AdminRow, daysInput = 4): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const days = Math.max(1, Math.min(14, Math.floor(daysInput)));
  const now = Date.now();
  const result = await api.from('shop_accounts').update({
    subscription_status: 'TRIAL', subscription_expires_at: now + days * 86_400_000, updated_at: now
  }).eq('id', String(shop.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The free trial could not be reset.');
  await audit(api, email, 'RESET_TRIAL', String(shop.owner_username || ''), 'Reset trial to ' + days + ' days.');
}

export async function deleteMasterShopAccount(shop: AdminRow): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const result = await api.from('shop_accounts').delete().eq('id', String(shop.id)).select('id');
  if (result.error || !result.data?.length) {
    throw new Error(result.error?.message || 'The shop registry record was not deleted.');
  }
  await audit(api, email, 'DELETE_SHOP', String(shop.owner_username || shop.id),
    'Removed shop registry record for ' + String(shop.shop_name || shop.id) + '.');
}

export async function updateMasterShopLimits(shop: AdminRow, branchesInput: number, workersInput: number, devicesInput: number): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const branches = Math.max(1, Math.min(100, Math.floor(branchesInput)));
  const workers = Math.max(1, Math.min(500, Math.floor(workersInput)));
  const devices = Math.max(1, Math.min(100, Math.floor(devicesInput)));
  const monthly = subscriptionPricing(branches, workers, devices, 1).monthly;
  const result = await api.from('shop_accounts').update({
    branch_count: branches, worker_count: workers, device_limit: devices,
    monthly_fee_rwf: monthly, updated_at: Date.now()
  }).eq('id', String(shop.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The shop limits were not updated.');
  await audit(api, email, 'UPDATE_SHOP_LIMITS', String(shop.owner_username || ''), 'Branches=' + branches + ', staff=' + workers + ', device limit=' + devices + '.');
}

export async function setMasterDeviceActive(device: AdminRow, active: boolean): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const result = await api.from('shop_devices').update({ is_active: active, updated_at: Date.now() })
    .eq('id', String(device.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The device state was not updated.');
  await audit(api, email, active ? 'ACTIVATE_DEVICE' : 'DISABLE_DEVICE', String(device.device_id || device.id), String(device.shop_name || ''));
}

export async function deleteMasterDevice(device: AdminRow): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const result = await api.from('shop_devices').delete().eq('id', String(device.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The device was not removed.');
  await audit(api, email, 'DELETE_DEVICE', String(device.device_id || device.id), String(device.shop_name || ''));
}

export async function updateMasterShopUser(user: AdminRow, patch: { role?: string; active?: boolean }): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const update: AdminRow = { updated_at: Date.now() };
  if (patch.role) update.role = patch.role;
  if (patch.active !== undefined) update.is_active = patch.active;
  const result = await api.from('shop_users').update(update).eq('id', String(user.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The staff account was not updated.');
  await audit(api, email, 'UPDATE_SHOP_USER', String(user.username || user.user_id || user.id), JSON.stringify(patch));
}

export async function deleteMasterShopUser(user: AdminRow): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const result = await api.from('shop_users').delete().eq('id', String(user.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The shop user was not removed.');
  await audit(api, email, 'DELETE_SHOP_USER', String(user.username || user.id), String(user.shop_name || ''));
}

export async function revokeMasterUnlockCode(code: AdminRow): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  if (code.status === 'REDEEMED') throw new Error('A redeemed unlock code cannot be revoked retroactively.');
  const result = await api.from('unlock_codes').update({ status: 'REVOKED' }).eq('id', String(code.id)).eq('status', 'ISSUED').select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The code may already be redeemed or revoked. Refresh the codes ledger.');
  await audit(api, email, 'REVOKE_CODE', String(code.unlock_code || code.id), String(code.shop_username || ''));
}

export async function deleteMasterBranchSnapshot(snapshot: AdminRow): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const result = await api.from('branch_sync_snapshots').delete().eq('id', String(snapshot.id)).select('id');
  if (result.error || !result.data?.length) throw new Error(result.error?.message || 'The snapshot chunk was not deleted.');
  await audit(api, email, 'DELETE_SNAPSHOT', String(snapshot.device_id || snapshot.id), String(snapshot.branch_name || snapshot.shop_name || ''));
}

export async function saveMasterPaymentConfiguration(input: {
  whatsapp: string; mtnCode: string; mtnPhone: string; mtnName: string;
  airtelPhone: string; airtelName: string; apkUrl: string; apkVersion: string;
}): Promise<void> {
  const { api, email } = await requireMasterAdmin();
  const result = await api.from('app_config').upsert({
    id: 'global',
    admin_whatsapp_number: input.whatsapp.trim(),
    per_device_fee_rwf: 2000,
    mtn_momo_code: input.mtnCode.trim(),
    mtn_momo_phone: input.mtnPhone.trim(),
    mtn_recipient_name: input.mtnName.trim(),
    airtel_money_phone: input.airtelPhone.trim(),
    airtel_recipient_name: input.airtelName.trim(),
    apk_download_url: input.apkUrl.trim(),
    apk_version: input.apkVersion.trim(),
    updated_at: Date.now()
  }, { onConflict: 'id' });
  if (result.error) throw new Error('The global BeBoss configuration was not saved: ' + result.error.message);
  await audit(api, email, 'UPDATE_PAYMENT_CONFIG', 'global', 'Updated BeBoss payment contacts and release configuration.');
}


/**
 * Generate a self-contained, shareable PDF report without native PDF dependencies.
 * Text is normalized to WinAnsi-compatible ASCII for the built-in Helvetica font.
 */
export function masterAdminExecutivePdf(data: AdminDashboard): string {
  const now = new Date(data.refreshedAt || Date.now());
  const activeShops = data.shops.filter(item =>
    String(item.subscription_status || '').toUpperCase() === 'ACTIVE' &&
    Number(item.subscription_expires_at || 0) > now.getTime()
  );
  const trialShops = data.shops.filter(item =>
    String(item.subscription_status || '').toUpperCase() === 'TRIAL' &&
    Number(item.subscription_expires_at || 0) > now.getTime()
  );
  const lockedShops = data.shops.filter(item =>
    ['SUSPENDED', 'EXPIRED'].includes(String(item.subscription_status || '').toUpperCase()) ||
    Number(item.subscription_expires_at || 0) <= now.getTime()
  );
  const pending = data.paymentRequests.filter(item => item.status === 'PENDING_VERIFICATION');
  const activeMonthlyRevenue = activeShops.reduce((sum, item) => sum + Number(item.monthly_fee_rwf || 0), 0);
  const money = (value: unknown) => Math.round(Number(value || 0)).toLocaleString('en-US');
  const date = (value: unknown) => {
    if (!value) return '—';
    const numeric = Number(value);
    const parsed = Number.isFinite(numeric) && String(value).trim() !== ''
      ? new Date(numeric) : new Date(String(value));
    return Number.isNaN(parsed.getTime()) ? '—' : parsed.toISOString().slice(0, 16).replace('T', ' ');
  };
  const clean = (value: unknown, max = 110) =>
    String(value ?? '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const lines = [
    'BEBOSS RETAIL - EXECUTIVE ADMIN REPORT',
    'Generated: ' + now.toISOString(),
    '',
    'EXECUTIVE OVERVIEW',
    'Registered shops: ' + data.shops.length,
    'Active paid shops: ' + activeShops.length,
    'Active trials: ' + trialShops.length,
    'Locked / expired shops: ' + lockedShops.length,
    'Pending payment claims: ' + pending.length,
    'Pending claim value (RWF): ' + money(pending.reduce((sum, item) => sum + Number(item.amount_rwf || 0), 0)),
    'Estimated active monthly recurring revenue (RWF): ' + money(activeMonthlyRevenue),
    'Registered devices: ' + data.devices.length + ' | Active: ' + data.devices.filter(item => item.is_active === true).length,
    'Shop staff records: ' + data.shopUsers.length,
    'Issued BB3 codes: ' + data.unlockCodes.filter(item => item.status === 'ISSUED').length,
    'Device telemetry records: ' + data.telemetry.length,
    'Cloud sync events: ' + data.cloudActivity.length,
    'Admin audit entries: ' + data.auditLogs.length,
    'Branch snapshot chunks: ' + data.branchSnapshots.length,
    '',
    'PAYMENT VERIFICATION QUEUE',
    'Status | Shop | Owner | Amount RWF | Provider | Created'
  ];
  for (const item of data.paymentRequests) {
    lines.push([
      clean(item.status, 22), clean(item.shop_name, 26), '@' + clean(item.owner_username, 18),
      money(item.amount_rwf), clean(item.provider, 14), date(item.created_at)
    ].join(' | '));
  }
  lines.push('', 'SHOP LICENSING DIRECTORY', 'Shop | Owner | Status | Expiry | Branches | Staff | Devices | Monthly RWF');
  for (const item of data.shops) {
    lines.push([
      clean(item.shop_name, 22), '@' + clean(item.owner_username, 16),
      clean(item.subscription_status, 12), date(item.subscription_expires_at),
      money(item.branch_count), money(item.worker_count), money(item.device_count),
      money(item.monthly_fee_rwf)
    ].join(' | '));
  }
  lines.push('', 'DEVICE FLEET', 'Shop | Device | Assigned user | Role | Branch | Status | Last sync');
  for (const item of data.devices) {
    lines.push([
      clean(item.shop_name, 20), clean(item.device_name || item.device_id, 20),
      clean(item.assigned_username, 18), clean(item.role, 10), clean(item.branch_name, 18),
      item.is_active ? 'ACTIVE' : 'DISABLED', date(item.last_synced_at)
    ].join(' | '));
  }
  lines.push('', 'RECENT ADMIN AUDIT', 'Action | Target | Administrator | Timestamp | Details');
  for (const item of data.auditLogs.slice(0, 250)) {
    lines.push([
      clean(item.action, 24), clean(item.target_id, 20), clean(item.admin_email, 24),
      date(item.created_at), clean(item.details, 40)
    ].join(' | '));
  }
  lines.push('', 'Report generated from the authenticated BeBoss Master Admin iPhone console.');
  const pageLines = 48;
  const pages: string[][] = [];
  for (let offset = 0; offset < lines.length; offset += pageLines) {
    pages.push(lines.slice(offset, offset + pageLines));
  }
  if (!pages.length) pages.push(['BEBOSS RETAIL - EXECUTIVE ADMIN REPORT']);

  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 3 + index * 2);
  const fontId = 3 + pages.length * 2;
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = '<< /Type /Pages /Kids [' + pageIds.map(id => id + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>';
  pages.forEach((page, index) => {
    const pageId = 3 + index * 2;
    const streamId = pageId + 1;
    const commands = [
      'BT',
      '/F1 14 Tf',
      '48 754 Td',
      '(' + (index === 0 ? 'BeBoss Executive Admin Report' : 'BeBoss Executive Admin Report - continued') + ') Tj',
      '/F1 8 Tf',
      '0 -22 Td',
      ...page.map((line, lineIndex) => {
        const printable = clean(line, 112).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
        return (lineIndex === 0 ? '(' + printable + ') Tj' : '0 -13 Td (' + printable + ') Tj');
      }),
      'ET'
    ].join('\n');
    objects[pageId] =
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
      '/Resources << /Font << /F1 ' + fontId + ' 0 R >> >> /Contents ' + streamId + ' 0 R >>';
    objects[streamId] = '<< /Length ' + commands.length + ' >>\nstream\n' + commands + '\nendstream';
  });
  objects[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';

  let pdf = '%PDF-1.4\n%BeBoss\n';
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = pdf.length;
    pdf += id + ' 0 obj\n' + objects[id] + '\nendobj\n';
  }
  const xrefOffset = pdf.length;
  pdf += 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n';
  for (let id = 1; id < objects.length; id += 1) {
    pdf += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += 'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R >>\n' +
    'startxref\n' + xrefOffset + '\n%%EOF';
  return Buffer.from(pdf, 'ascii').toString('base64');
}

export function masterAdminCsv(data: AdminDashboard): string {
  const rows = [
    ['record_type','id','name','owner','status','amount_rwf','updated_at'],
    ...data.shops.map(item => ['SHOP', item.id, item.shop_name, item.owner_username, item.subscription_status, '', item.updated_at]),
    ...data.paymentRequests.map(item => ['PAYMENT', item.id, item.shop_name, item.owner_username, item.status, item.amount_rwf, item.created_at]),
    ...data.devices.map(item => ['DEVICE', item.id, item.device_name, item.assigned_username, item.is_active ? 'ACTIVE' : 'DISABLED', '', item.updated_at])
  ];
  return rows.map(row => row.map(value => '"' + String(value ?? '').replace(/"/g, '""') + '"').join(',')).join('\n');
}
