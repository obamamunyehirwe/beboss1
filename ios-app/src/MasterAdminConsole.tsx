import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { BeBossText as Text, BeBossTextInput as TextInput, BeBossView as View, BeBossPressable as Pressable, BeBossScrollView as ScrollView, showBeBossAlert } from './services/presentation';
import {
  AdminDashboard, AdminListKey, AdminRow, AdminTeamMember, MasterAdminCloudHealth,
  approvePendingVerifiedMasterPayments, approvePaymentAndIssueBB3, deleteMasterBranchSnapshot,
  deleteMasterDevice, deleteMasterShopAccount, deleteMasterShopUser, extendMasterShopLicense,
  grantMasterAdminRole, loadMasterAdminDashboard, loadMasterAdminTeam, loadMoreMasterAdminRows,
  rejectMasterAdminPayment, resetMasterShopTrial, revokeMasterAdminRole, revokeMasterUnlockCode,
  runMasterAdminCloudDiagnostics, saveMasterPaymentConfiguration, setMasterDeviceActive,
  setMasterShopStatus, signInMasterAdmin, signOutMasterAdmin, updateMasterShopLimits,
  updateMasterShopUser, masterAdminCsv
} from './services/master-admin';
import { ADMIN_TEAM_ROLES, type AdminTeamRole } from './core/admin';
import { masterAdminExecutivePdf } from './core/admin-report';
import RNFS from 'react-native-fs';
import Share from 'react-native-share';

type Tab = 'OVERVIEW' | 'PAYMENTS' | 'SHOPS' | 'DEVICES' | 'STAFF' | 'TEAM' | 'CODES' | 'OPERATIONS' | 'CONFIG';
const TABS: Tab[] = ['OVERVIEW', 'PAYMENTS', 'SHOPS', 'DEVICES', 'STAFF', 'TEAM', 'CODES', 'OPERATIONS', 'CONFIG'];
const fmt = (value: unknown) => Number(value || 0).toLocaleString();
const when = (value: unknown) => {
  if (!value) return '—';
  const numeric = Number(value);
  const date = Number.isFinite(numeric) && String(value).trim() !== '' ? new Date(numeric) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
};
const s = (value: unknown) => String(value ?? '');

export function MasterAdminConsole({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<{ email: string; name: string } | null>(null);
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [tab, setTab] = useState<Tab>('OVERVIEW');
  const [search, setSearch] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [limits, setLimits] = useState<Record<string, { branches: string; workers: string; devices: string }>>({});
  const [config, setConfig] = useState({ whatsapp: '', mtnCode: '', mtnPhone: '', mtnName: '', airtelPhone: '', airtelName: '', apkUrl: '', apkVersion: '' });
  const [teamMembers, setTeamMembers] = useState<AdminTeamMember[]>([]);
  const [teamMe, setTeamMe] = useState('');
  const [teamError, setTeamError] = useState('');
  const [teamEmail, setTeamEmail] = useState('');
  const [teamRole, setTeamRole] = useState<AdminTeamRole>('SUPPORT');
  const [cloudHealth, setCloudHealth] = useState<MasterAdminCloudHealth | null>(null);
  const [loadingMore, setLoadingMore] = useState<AdminListKey | null>(null);
  const [exhaustedLists, setExhaustedLists] = useState<Partial<Record<AdminListKey, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refreshTeam = useCallback(async () => {
    setTeamError('');
    try {
      const loaded = await loadMasterAdminTeam();
      setTeamMembers(loaded.members);
      setTeamMe(loaded.me);
    } catch (caught: any) {
      setTeamError(caught?.message || 'The administrator-team directory could not be loaded.');
    }
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const loaded = await loadMasterAdminDashboard();
      setData(loaded);
      if (loaded.paymentConfig) {
        const row = loaded.paymentConfig;
        setConfig({
          whatsapp: s(row.admin_whatsapp_number), mtnCode: s(row.mtn_momo_code),
          mtnPhone: s(row.mtn_momo_phone), mtnName: s(row.mtn_recipient_name),
          airtelPhone: s(row.airtel_money_phone), airtelName: s(row.airtel_recipient_name),
          apkUrl: s(row.apk_download_url), apkVersion: s(row.apk_version)
        });
      }
      setNotice('Master Admin data refreshed from Supabase.');
    } catch (caught: any) {
      setError(caught?.message || 'The Master Admin data could not be loaded.');
    } finally {
      setBusy(false);
    }
  }, []);

  // This console is frequently opened on a shared POS terminal. Do not restore
  // a previous privileged session automatically; the administrator must enter
  // the password again whenever the Master Admin screen is opened.
  const signIn = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await signInMasterAdmin(email, password);
      setSession(next);
      setPassword('');
      await refresh();
    } catch (caught: any) {
      setError(caught?.message || 'Master Admin authentication failed.');
    } finally { setBusy(false); }
  };

  const runCloudDiagnostics = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await runMasterAdminCloudDiagnostics();
      setCloudHealth(result);
      setNotice(result.summaryMessage);
    } catch (caught: any) {
      setError(caught?.message || 'Cloud diagnostics failed.');
    } finally {
      setBusy(false);
    }
  };

  const loadMore = async (kind: AdminListKey) => {
    if (!data || loadingMore) return;
    const field = kind === 'payments' ? 'paymentRequests'
      : kind === 'shops' ? 'shops'
      : kind === 'telemetry' ? 'telemetry'
      : 'cloudActivity';
    const current = data[field];
    setLoadingMore(kind); setError('');
    try {
      const next = await loadMoreMasterAdminRows(kind, current.length);
      if (!next.length) {
        setExhaustedLists(previous => ({ ...previous, [kind]: true }));
        setNotice('All available ' + kind + ' records are loaded.');
      } else {
        setData(previous => {
          if (!previous) return previous;
          const existing = previous[field] as AdminRow[];
          const merged = [...existing, ...next.filter(item => !existing.some(old => String(old.id) === String(item.id)))];
          return { ...previous, [field]: merged };
        });
        if (next.length < (kind === 'shops' ? 150 : kind === 'cloudActivity' ? 200 : 100)) {
          setExhaustedLists(previous => ({ ...previous, [kind]: true }));
        }
        setNotice('Loaded ' + next.length + ' more ' + kind + ' records.');
      }
    } catch (caught: any) {
      setError(caught?.message || 'Could not load more ' + kind + ' records.');
    } finally {
      setLoadingMore(null);
    }
  };

  const perform = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      await action();
      await refresh();
      setNotice(success);
    } catch (caught: any) {
      setError(caught?.message || 'The administrator operation failed.');
    } finally { setBusy(false); }
  };

  const confirm = (title: string, message: string, action: () => Promise<unknown>, success: string) => {
    showBeBossAlert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Continue', style: 'destructive', onPress: () => { void perform(action, success); } }
    ]);
  };

  const closeConsole = async () => {
    setBusy(true);
    try {
      await signOutMasterAdmin();
    } catch (caught: any) {
      setError(caught?.message || 'Master Admin sign-out failed.');
    } finally {
      setSession(null);
      setData(null);
      setTeamMembers([]);
      setTeamMe('');
      setBusy(false);
      onClose();
    }
  };

  const filtered = <T extends AdminRow>(items: T[]) => {
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter(item => JSON.stringify(item).toLowerCase().includes(term));
  };
  const pendingCount = useMemo(() => data?.paymentRequests.filter(item => item.status === 'PENDING_VERIFICATION').length || 0, [data]);
  const kpis = data ? [
    { label: 'Shops', value: data.shops.length },
    { label: 'Pending claims', value: pendingCount },
    { label: 'Active devices', value: data.devices.filter(item => item.is_active === true).length },
    { label: 'Issued codes', value: data.unlockCodes.filter(item => item.status === 'ISSUED').length }
  ] : [];

  const exportLedger = async () => {
    if (!data) return;
    try {
      const path = RNFS.CachesDirectoryPath + '/beboss-master-admin-' + Date.now() + '.csv';
      await RNFS.writeFile(path, masterAdminCsv(data), 'utf8');
      await Share.open({ url: 'file://' + path, type: 'text/csv', title: 'BeBoss Master Admin ledger export' });
    } catch (caught: any) {
      if (!String(caught?.message || '').toLowerCase().includes('cancel')) setError(caught?.message || 'CSV export failed.');
    }
  };

  const exportExecutivePdf = async () => {
    if (!data) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const path = RNFS.CachesDirectoryPath + '/beboss-executive-admin-' + Date.now() + '.pdf';
      await RNFS.writeFile(path, masterAdminExecutivePdf(data), 'base64');
      await Share.open({
        url: 'file://' + path,
        type: 'application/pdf',
        title: 'BeBoss Executive Admin Report'
      });
      setNotice('Executive PDF report exported and shared.');
    } catch (caught: any) {
      if (!String(caught?.message || '').toLowerCase().includes('cancel')) {
        setError(caught?.message || 'Executive PDF export failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const renderOverview = () => (
    <View>
      <View style={styles.kpis}>
        {kpis.map(item => <View key={item.label} style={styles.kpi}><Text style={styles.kpiValue}>{fmt(item.value)}</Text><Text style={styles.muted}>{item.label}</Text></View>)}
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Live administration status</Text>
        <Text style={styles.body}>Authenticated as {session?.email}. Master Admin actions are checked against the live Supabase SUPER_ADMIN profile and admin role before each operation.</Text>
        <Text style={styles.muted}>Last refresh: {when(data?.refreshedAt)}</Text>
        <Action title="Refresh all records" onPress={refresh} disabled={busy} />
        <View style={styles.inline}>
          <Action title="Export admin ledger CSV" onPress={exportLedger} disabled={!data} secondary />
          <Action title="Export executive PDF" onPress={exportExecutivePdf} disabled={!data} secondary />
        </View>
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Payment verification queue</Text>
        {data?.paymentRequests.filter(item => item.status === 'PENDING_VERIFICATION').slice(0, 6).map(item => (
          <Text key={item.id} style={styles.rowText}>{s(item.shop_name)} · @{s(item.owner_username)} · {fmt(item.amount_rwf)} RWF</Text>
        ))}
        {!pendingCount ? <Text style={styles.muted}>No payment claims are awaiting review.</Text> : <Action title={'Review ' + pendingCount + ' pending claim(s)'} onPress={() => setTab('PAYMENTS')} />}
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Security and cloud health</Text>
        <Text style={styles.rowText}>Telemetry records: {fmt(data?.telemetry.length)}</Text>
        <Text style={styles.rowText}>Cloud sync events: {fmt(data?.cloudActivity.length)}</Text>
        <Text style={styles.rowText}>Audit entries: {fmt(data?.auditLogs.length)}</Text>
        <Text style={styles.rowText}>Snapshot chunks: {fmt(data?.branchSnapshots.length)}</Text>
        <Action title="Open operations centre" onPress={() => setTab('OPERATIONS')} secondary />
      </View>
    </View>
  );

  const runVerifiedGatewayBatch = () => {
    showBeBossAlert(
      'Process gateway-verified payments',
      'Only pending claims with a complete, matching Flutterwave, Stripe or MTN MoMo webhook settlement will be approved. Manual payment proofs remain pending and still require individual merchant-portal verification.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', onPress: () => {
          void (async () => {
            setBusy(true); setError(''); setNotice('');
            try {
              const result = await approvePendingVerifiedMasterPayments(data?.paymentRequests || []);
              await refresh();
              setNotice('Batch review complete: ' + result.approvedCount + ' approved, ' +
                result.failedCount + ' failed, ' + result.skippedCount +
                ' manual/unverified claim(s) left pending.');
            } catch (caught: any) {
              setError(caught?.message || 'The verified payment batch could not be processed.');
            } finally {
              setBusy(false);
            }
          })();
        }}
      ]
    );
  };

  const renderPayments = () => (
    <View>
      <Text style={styles.muted}>Approve only after checking the transaction in the official merchant portal. The server signs a unique payment-linked BB3 code; the iPhone never stores the private signing key.</Text>
      {pendingCount > 0 ? <Action title="Process verified gateway payments" secondary disabled={busy} onPress={runVerifiedGatewayBatch} /> : null}
      {filtered(data?.paymentRequests || []).map(item => (
        <View key={item.id} style={styles.card}>
          <View style={styles.rowBetween}><Text style={styles.cardTitle}>{s(item.shop_name)}</Text><Tag value={s(item.status)} /></View>
          <Text style={styles.body}>Owner @{s(item.owner_username)} · {s(item.owner_phone)}</Text>
          <Text style={styles.rowText}>Payer: {s(item.payer_full_name)} · {s(item.payer_phone)}</Text>
          <Text style={styles.rowText}>Provider: {s(item.provider)} · {fmt(item.amount_rwf)} RWF · {fmt(item.duration_months)} month(s)</Text>
          <Text style={styles.rowText}>Plan: {fmt(item.branch_count)} branches · {fmt(item.worker_count)} staff · {fmt(item.device_count)} devices</Text>
          <Text style={styles.muted}>Created {when(item.created_at)} · Gateway: {s(item.gateway_reference) || 'manual settlement review'}</Text>
          {item.status === 'PENDING_VERIFICATION' || item.status === 'REJECTED' ? <>
            <TextInput style={styles.input} multiline placeholder="Merchant portal transaction reference and verification note (minimum 5 characters)" value={notes[s(item.id)] || ''} onChangeText={value => setNotes(previous => ({ ...previous, [s(item.id)]: value }))} />
            <Action title="Verify payment and issue BB3" disabled={busy} onPress={() => confirm('Approve payment and issue BB3?', 'Only continue after the provider settlement is confirmed. This action approves the payment, records the one-time BB3 code and extends the shop licence.', () => approvePaymentAndIssueBB3(item, notes[s(item.id)] || ''), 'Payment approved and signed BB3 code issued.')} />
            {item.status === 'PENDING_VERIFICATION' ? <>
              <TextInput style={styles.input} placeholder="Rejection reason (minimum 5 characters)" value={reasons[s(item.id)] || ''} onChangeText={value => setReasons(previous => ({ ...previous, [s(item.id)]: value }))} />
              <Action title="Reject claim" secondary disabled={busy} onPress={() => confirm('Reject payment claim?', 'This records the rejection reason in the payment queue and audit log.', () => rejectMasterAdminPayment(item, reasons[s(item.id)] || ''), 'Payment claim rejected.')} />
            </> : null}
          </> : item.generated_unlock_code ? <Text style={styles.code}>{s(item.generated_unlock_code)}</Text> : null}
        </View>
      ))}
      {!data?.paymentRequests.length ? <Empty text="No payment requests found." /> : null}
      {!exhaustedLists.payments ? <Action title={loadingMore === 'payments' ? 'Loading payments…' : 'Load more payment claims'} secondary disabled={busy || loadingMore !== null} onPress={() => loadMore('payments')} /> : null}
    </View>
  );

  const renderShops = () => (
    <View>
      {filtered(data?.shops || []).map(item => {
        const draft = limits[s(item.id)] || {
          branches: String(item.branch_count || 1), workers: String(item.worker_count || 1), devices: String(item.device_limit || 1)
        };
        const setDraft = (key: 'branches' | 'workers' | 'devices', value: string) => setLimits(previous => ({ ...previous, [s(item.id)]: { ...draft, [key]: value } }));
        return <View key={item.id} style={styles.card}>
          <View style={styles.rowBetween}><Text style={styles.cardTitle}>{s(item.shop_name)}</Text><Tag value={s(item.subscription_status)} /></View>
          <Text style={styles.body}>@{s(item.owner_username)} · {s(item.owner_phone)}</Text>
          <Text style={styles.rowText}>Expires: {when(item.subscription_expires_at)} · Devices {fmt(item.device_count)}/{fmt(item.device_limit)}</Text>
          <Text style={styles.rowText}>Monthly fee: {fmt(item.monthly_fee_rwf)} RWF · Branches {fmt(item.branch_count)} · Staff {fmt(item.worker_count)}</Text>
          <View style={styles.inline}>
            <Action title="+30 days" onPress={() => perform(() => extendMasterShopLicense(item, 30), 'Shop licence extended by 30 days.')} disabled={busy} />
            <Action title="Activate" secondary onPress={() => perform(() => setMasterShopStatus(item, 'ACTIVE'), 'Shop activated.')} disabled={busy} />
            <Action title="Suspend" danger onPress={() => confirm('Suspend shop?', 'Suspension expires the current licence immediately.', () => setMasterShopStatus(item, 'SUSPENDED'), 'Shop suspended.')} disabled={busy} />
          </View>
          <Action title="Reset 4-day trial" secondary onPress={() => confirm('Reset trial?', 'This sets the shop to a new four-day trial period.', () => resetMasterShopTrial(item, 4), 'Trial reset.')} disabled={busy} />
          <Action title="Delete shop registry" danger onPress={() => confirm('Delete shop registry?', 'This permanently removes the shop account registry row. It may affect related cloud records. Export a complete shop backup and confirm the intended shop before continuing.', () => deleteMasterShopAccount(item), 'Shop registry record deleted.')} disabled={busy} />
          <Text style={styles.label}>Subscription limits</Text>
          <View style={styles.inline}>
            <TextInput style={[styles.input, styles.limit]} keyboardType="number-pad" value={draft.branches} onChangeText={value => setDraft('branches', value)} placeholder="Branches" />
            <TextInput style={[styles.input, styles.limit]} keyboardType="number-pad" value={draft.workers} onChangeText={value => setDraft('workers', value)} placeholder="Staff" />
            <TextInput style={[styles.input, styles.limit]} keyboardType="number-pad" value={draft.devices} onChangeText={value => setDraft('devices', value)} placeholder="Devices" />
          </View>
          <Action title="Save limits and monthly pricing" secondary onPress={() => perform(() => updateMasterShopLimits(item, Number(draft.branches), Number(draft.workers), Number(draft.devices)), 'Shop limits and pricing updated.')} disabled={busy} />
        </View>;
      })}
      {!exhaustedLists.shops ? <Action title={loadingMore === 'shops' ? 'Loading shops…' : 'Load more shop accounts'} secondary disabled={busy || loadingMore !== null} onPress={() => loadMore('shops')} /> : null}
    </View>
  );

  const renderDevices = () => (
    <View>
      {filtered(data?.devices || []).map(item => <View key={item.id} style={styles.card}>
        <View style={styles.rowBetween}><Text style={styles.cardTitle}>{s(item.device_name || item.device_id)}</Text><Tag value={item.is_active ? 'ACTIVE' : 'DISABLED'} /></View>
        <Text style={styles.body}>{s(item.shop_name)} · @{s(item.assigned_username)} · {s(item.role)}</Text>
        <Text style={styles.rowText}>Branch: {s(item.branch_name)} · Last sync: {when(item.last_synced_at)}</Text>
        <View style={styles.inline}>
          <Action title={item.is_active ? 'Disable device' : 'Enable device'} secondary disabled={busy} onPress={() => perform(() => setMasterDeviceActive(item, !item.is_active), item.is_active ? 'Device disabled.' : 'Device enabled.')} />
          <Action title="Remove" danger disabled={busy} onPress={() => confirm('Remove device?', 'The device credential and registry entry will no longer authorize this terminal.', () => deleteMasterDevice(item), 'Device removed from shop registry.')} />
        </View>
      </View>)}
    </View>
  );

  const renderStaff = () => (
    <View>
      {filtered(data?.shopUsers || []).map(item => <View key={item.id} style={styles.card}>
        <View style={styles.rowBetween}><Text style={styles.cardTitle}>{s(item.full_name)}</Text><Tag value={item.is_active ? s(item.role) : 'SUSPENDED'} /></View>
        <Text style={styles.body}>@{s(item.username)} · {s(item.phone)} · {s(item.shop_name)}</Text>
        <Text style={styles.muted}>Branch: {s(item.assigned_branch_name)}</Text>
        <Text style={styles.label}>Role / account controls</Text>
        <View style={styles.inline}>
          {['OWNER', 'MANAGER', 'CASHIER'].map(role => <Action key={role} title={role} secondary disabled={busy || item.role === role} onPress={() => perform(() => updateMasterShopUser(item, { role }), 'Staff role updated to ' + role + '.')} />)}
        </View>
        <View style={styles.inline}>
          <Action title={item.is_active ? 'Suspend staff' : 'Reactivate staff'} secondary disabled={busy} onPress={() => perform(() => updateMasterShopUser(item, { active: !item.is_active }), 'Staff account status updated.')} />
          <Action title="Remove staff" danger disabled={busy} onPress={() => confirm('Remove staff account?', 'This removes the cloud staff directory record. Local transaction history is preserved.', () => deleteMasterShopUser(item), 'Staff record removed.')} />
        </View>
      </View>)}
    </View>
  );

  const renderTeam = () => (
    <View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Invite or assign platform administrator access</Text>
        <Text style={styles.muted}>Only an active SUPER_ADMIN can grant roles. Delegated roles receive only their defined permissions; SUPER_ADMIN grants full platform access. Invitations use Supabase Auth email delivery.</Text>
        <Text style={styles.label}>Administrator email</Text>
        <TextInput
          style={styles.input}
          value={teamEmail}
          onChangeText={setTeamEmail}
          placeholder="teammate@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Text style={styles.label}>Platform role</Text>
        <View style={styles.teamRoles}>
          {ADMIN_TEAM_ROLES.map(role => (
            <Pressable
              key={role}
              onPress={() => setTeamRole(role)}
              style={[styles.teamRole, teamRole === role && styles.teamRoleSelected]}
            >
              <Text style={[styles.teamRoleText, teamRole === role && styles.teamRoleTextSelected]}>
                {role.replace(/_/g, ' ')}
              </Text>
            </Pressable>
          ))}
        </View>
        <Action
          title={'Invite / assign ' + teamRole.replace(/_/g, ' ')}
          disabled={busy || !teamEmail.trim()}
          onPress={() => confirm(
            'Grant administrator access?',
            'This invites the email if it has no BeBoss account, or changes its current platform role. Choose SUPER_ADMIN only for a trusted administrator who needs full access.',
            async () => {
              const result = await grantMasterAdminRole(teamEmail, teamRole);
              setTeamEmail('');
              await refreshTeam();
              if (result.auditWarning) setTeamError(result.auditWarning);
              return result;
            },
            'Administrator invitation or role assignment completed.'
          )}
        />
      </View>
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Live administrator directory</Text>
          <Action title="Refresh team" secondary disabled={busy} onPress={refreshTeam} />
        </View>
        <Text style={styles.muted}>The list is read from Supabase Auth and the live administrator role/grant tables. Your current account is marked and cannot remove itself.</Text>
        {teamError ? <Text style={styles.error}>{teamError}</Text> : null}
        {teamMembers.filter(member => !search.trim() || JSON.stringify(member).toLowerCase().includes(search.trim().toLowerCase())).map(member => (
          <View key={member.userId} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{member.email}</Text>
              <Tag value={member.active ? 'ACTIVE' : 'SUSPENDED'} />
            </View>
            <Text style={styles.rowText}>{member.roleKey.replace(/_/g, ' ')} · {member.role}</Text>
            <Text style={styles.muted}>User ID: {member.userId}</Text>
            <Text style={styles.muted}>Assigned {when(member.since)} · Last sign-in {member.lastSignIn ? when(new Date(member.lastSignIn).getTime()) : 'Never'}</Text>
            <Text style={styles.muted}>Permissions: {member.permissions.length ? member.permissions.join(', ') : member.roleKey === 'SUPER_ADMIN' ? 'Full platform access' : 'None recorded'}</Text>
            {member.expiresAt ? <Text style={styles.muted}>Expires {when(member.expiresAt)}</Text> : null}
            {member.userId !== teamMe ? <Action
              title="Remove administrator access"
              danger
              disabled={busy}
              onPress={() => confirm(
                'Remove administrator access?',
                'All BeBoss platform-admin roles and delegated permissions will be revoked. The underlying Supabase account and shop records remain.',
                async () => {
                  const result = await revokeMasterAdminRole(member.userId);
                  await refreshTeam();
                  if (result.auditWarning) setTeamError(result.auditWarning);
                  return result;
                },
                'Administrator access removed.'
              )}
            /> : <Text style={styles.muted}>Current signed-in administrator</Text>}
          </View>
        ))}
        {!teamMembers.length && !teamError ? <Empty text="No administrator accounts have been assigned yet." /> : null}
      </View>
    </View>
  );

  const renderCodes = () => (
    <View>
      <Text style={styles.muted}>Only payment-linked BB3 codes are supported. Standalone unlock-code generation is disabled, matching the Android security policy.</Text>
      {filtered(data?.unlockCodes || []).map(item => <View key={item.id} style={styles.card}>
        <View style={styles.rowBetween}><Text style={styles.code}>{s(item.unlock_code)}</Text><Tag value={s(item.status)} /></View>
        <Text style={styles.rowText}>@{s(item.shop_username)} · {fmt(item.amount_rwf)} RWF · {fmt(item.plan_days)} days</Text>
        <Text style={styles.muted}>Issued {when(item.issued_at)} · {s(item.issued_by_admin)}</Text>
        {item.status === 'ISSUED' ? <Action title="Revoke code" danger disabled={busy} onPress={() => confirm('Revoke unlock code?', 'This prevents future redemption of this code.', () => revokeMasterUnlockCode(item), 'Unlock code revoked.')} /> : null}
      </View>)}
    </View>
  );

  const renderOperations = () => (
    <View>
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Supabase cloud health</Text>
          <Action title="Run diagnostics" secondary disabled={busy} onPress={runCloudDiagnostics} />
        </View>
        <Text style={styles.muted}>Live checks use the authenticated Master Admin session and probe the same snapshot, telemetry, branch and transfer tables used by Android.</Text>
        {cloudHealth ? <>
          <Text style={styles.rowText}>{cloudHealth.summaryMessage}</Text>
          <View style={styles.inline}>
            <Tag value={cloudHealth.postgrestReachable ? 'POSTGREST OK' : 'POSTGREST FAIL'} />
            <Tag value={cloudHealth.snapshotSchemaReady ? 'SNAPSHOTS OK' : 'SNAPSHOT FAIL'} />
            <Tag value={cloudHealth.telemetryTableReady ? 'TELEMETRY OK' : 'TELEMETRY FAIL'} />
            <Tag value={cloudHealth.branchesTableReady ? 'BRANCHES OK' : 'BRANCH FAIL'} />
            <Tag value={cloudHealth.transfersTableReady ? 'TRANSFERS OK' : 'TRANSFER FAIL'} />
            <Tag value={cloudHealth.adminSessionValid ? 'ADMIN OK' : 'ADMIN FAIL'} />
          </View>
          <Text style={styles.muted}>Checked {when(cloudHealth.checkedAt)} · {fmt(cloudHealth.latencyMs)} ms · session {cloudHealth.adminSessionValid ? 'valid' : 'invalid'}</Text>
        </> : <Empty text="Run diagnostics to verify PostgREST access and the required production tables." />}
      </View>
      <Text style={styles.cardTitle}>Device security telemetry</Text>
      {filtered(data?.telemetry || []).slice(0, 100).map(item => <View key={item.id} style={styles.card}>
        <View style={styles.rowBetween}><Text style={styles.cardTitle}>{s(item.device_name)}</Text><Tag value={s(item.posture_label)} /></View>
        <Text style={styles.rowText}>{s(item.shop_name)} · {s(item.device_platform)} · {s(item.model)}</Text>
        <Text style={styles.rowText}>Risk {fmt(item.risk_score)} · Rooted {String(!!item.is_rooted)} · Hooking {String(!!item.has_hooking)} · Clock rollback {String(!!item.clock_rollback_detected)}</Text>
        <Text style={styles.muted}>{s(item.tamper_reason)} · {when(item.updated_at)}</Text>
      </View>)}
      {!exhaustedLists.telemetry ? <Action title={loadingMore === 'telemetry' ? 'Loading telemetry…' : 'Load more telemetry'} secondary disabled={busy || loadingMore !== null} onPress={() => loadMore('telemetry')} /> : null}
      <Text style={styles.cardTitle}>Cloud sync events</Text>
      {filtered(data?.cloudActivity || []).slice(0, 100).map(item => <View key={item.id} style={styles.card}>
        <Text style={styles.rowText}>{s(item.shop_name)} · {s(item.entity)} / {s(item.action)}</Text>
        <Text style={styles.muted}>{s(item.actor)} · {s(item.detail)} · {when(item.created_at)}</Text>
      </View>)}
      {!exhaustedLists.cloudActivity ? <Action title={loadingMore === 'cloudActivity' ? 'Loading activity…' : 'Load more cloud activity'} secondary disabled={busy || loadingMore !== null} onPress={() => loadMore('cloudActivity')} /> : null}
      <Text style={styles.cardTitle}>Snapshots and audit log</Text>
      {filtered(data?.branchSnapshots || []).slice(0, 100).map(item => <View key={item.id} style={styles.card}>
        <Text style={styles.rowText}>{s(item.shop_name)} · {s(item.branch_name)} · chunk {fmt(Number(item.chunk_index) + 1)}/{fmt(item.chunk_count)}</Text>
        <Text style={styles.muted}>{s(item.device_id)} · {s(item.records_summary)} · {when(item.updated_at)}</Text>
        <Action title="Delete snapshot chunk" danger disabled={busy} onPress={() => confirm('Delete snapshot chunk?', 'This removes only the selected backup chunk. The shop may need a new complete sync generation.', () => deleteMasterBranchSnapshot(item), 'Snapshot chunk deleted.')} />
      </View>)}
      {filtered(data?.auditLogs || []).slice(0, 100).map(item => <View key={item.id} style={styles.card}>
        <Text style={styles.rowText}>{s(item.action)} · {s(item.target_id)}</Text>
        <Text style={styles.muted}>{s(item.admin_email)} · {s(item.details)} · {when(item.created_at)}</Text>
      </View>)}
    </View>
  );

  const renderConfig = () => (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Global payment and release configuration</Text>
      <Field label="Admin WhatsApp number" value={config.whatsapp} onChangeText={value => setConfig(previous => ({ ...previous, whatsapp: value }))} />
      <Field label="MTN MoMo merchant code" value={config.mtnCode} onChangeText={value => setConfig(previous => ({ ...previous, mtnCode: value }))} />
      <Field label="MTN MoMo phone" value={config.mtnPhone} onChangeText={value => setConfig(previous => ({ ...previous, mtnPhone: value }))} />
      <Field label="MTN recipient name" value={config.mtnName} onChangeText={value => setConfig(previous => ({ ...previous, mtnName: value }))} />
      <Field label="Airtel Money phone" value={config.airtelPhone} onChangeText={value => setConfig(previous => ({ ...previous, airtelPhone: value }))} />
      <Field label="Airtel recipient name" value={config.airtelName} onChangeText={value => setConfig(previous => ({ ...previous, airtelName: value }))} />
      <Field label="Android app download URL" value={config.apkUrl} onChangeText={value => setConfig(previous => ({ ...previous, apkUrl: value }))} />
      <Field label="Android app version" value={config.apkVersion} onChangeText={value => setConfig(previous => ({ ...previous, apkVersion: value }))} />
      <Action title="Save global configuration" disabled={busy} onPress={() => perform(() => saveMasterPaymentConfiguration(config), 'Global payment and release configuration saved.')} />
    </View>
  );

  if (!session) return (
    <View style={styles.root}>
      <View style={styles.header}><Text style={styles.title}>Master Admin</Text><Action title="Back" secondary onPress={() => { void closeConsole(); }} /></View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Secure Master Admin sign-in</Text>
        <Text style={styles.muted}>Use an existing BeBoss SUPER_ADMIN account. Shop owner PINs and staff credentials cannot access this console. Your administrator password is required every time the console is opened on this terminal.</Text>
        <Field label="Administrator email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
        <Field label="Administrator password" value={password} onChangeText={setPassword} secureTextEntry />
        <Action title="Authenticate Master Admin" onPress={signIn} disabled={busy} />
      </View>
      {busy ? <ActivityIndicator color="#ef6c1a" /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}><Text style={styles.title}>Master Admin Console</Text><Text style={styles.muted}>{session.email}</Text></View>
        <Action title="Back" secondary onPress={() => { void closeConsole(); }} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {TABS.map(item => <Pressable key={item} onPress={() => { setTab(item); setSearch(''); if (item === 'TEAM') void refreshTeam(); }} style={[styles.tab, tab === item && styles.tabSelected]}><Text style={[styles.tabText, tab === item && styles.tabTextSelected]}>{item}</Text></Pressable>)}
      </ScrollView>
      {tab !== 'OVERVIEW' && tab !== 'CONFIG' ? <TextInput style={styles.input} value={search} onChangeText={setSearch} placeholder="Search current records" /> : null}
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {tab === 'OVERVIEW' ? renderOverview() : null}
        {tab === 'PAYMENTS' ? renderPayments() : null}
        {tab === 'SHOPS' ? renderShops() : null}
        {tab === 'DEVICES' ? renderDevices() : null}
        {tab === 'STAFF' ? renderStaff() : null}
        {tab === 'TEAM' ? renderTeam() : null}
        {tab === 'CODES' ? renderCodes() : null}
        {tab === 'OPERATIONS' ? renderOperations() : null}
        {tab === 'CONFIG' ? renderConfig() : null}
        {busy ? <ActivityIndicator color="#ef6c1a" style={{ marginVertical: 12 }} /> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      </ScrollView>
      <View style={styles.footer}>
        <Action title="Refresh" secondary onPress={tab === 'TEAM' ? refreshTeam : refresh} disabled={busy} />
        <Action title="Sign out admin" danger onPress={() => confirm('Sign out?', 'The Master Admin session will be removed from this iPhone Keychain.', async () => { await signOutMasterAdmin(); setSession(null); setData(null); }, 'Master Admin signed out.')} />
      </View>
    </View>
  );
}

function Field({ label, value, onChangeText, secureTextEntry, autoCapitalize, keyboardType }: {
  label: string; value: string; onChangeText: (value: string) => void; secureTextEntry?: boolean; autoCapitalize?: any; keyboardType?: any;
}) {
  return <View style={{ marginBottom: 10 }}><Text style={styles.label}>{label}</Text><TextInput style={styles.input} value={value} onChangeText={onChangeText} secureTextEntry={secureTextEntry} autoCapitalize={autoCapitalize || 'sentences'} keyboardType={keyboardType || 'default'} placeholderTextColor="#777" /></View>;
}
function Action({ title, onPress, disabled, secondary, danger }: { title: string; onPress: () => void; disabled?: boolean; secondary?: boolean; danger?: boolean }) {
  return <Pressable disabled={disabled} onPress={onPress} style={[styles.action, secondary && styles.actionSecondary, danger && styles.actionDanger, disabled && { opacity: 0.45 }]}><Text style={[styles.actionText, secondary && styles.actionTextSecondary]}>{title}</Text></Pressable>;
}
function Tag({ value }: { value: string }) {
  return <View style={styles.tag}><Text style={styles.tagText}>{value || 'UNKNOWN'}</Text></View>;
}
function Empty({ text }: { text: string }) { return <Text style={styles.muted}>{text}</Text>; }

const styles = StyleSheet.create({
  root: { backgroundColor: '#f7f7f8', borderRadius: 16, borderWidth: 1, borderColor: '#e2e2e5', padding: 12, minHeight: 500 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  title: { color: '#171717', fontSize: 21, fontWeight: '900' },
  content: { paddingBottom: 20, gap: 10 },
  tabs: { gap: 6, paddingVertical: 8 },
  tab: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 20, backgroundColor: '#ececef' },
  tabSelected: { backgroundColor: '#ef6c1a' },
  tabText: { color: '#4c4c52', fontWeight: '800', fontSize: 11 },
  tabTextSelected: { color: '#fff' },
  card: { backgroundColor: '#fff', borderColor: '#e5e5e8', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 10, gap: 6 },
  cardTitle: { color: '#191919', fontWeight: '900', fontSize: 14, flexShrink: 1 },
  body: { color: '#333', fontSize: 12, lineHeight: 18 },
  rowText: { color: '#3c3c42', fontSize: 12, lineHeight: 18 },
  muted: { color: '#6c6c74', fontSize: 11, lineHeight: 16 },
  label: { color: '#45454a', fontWeight: '800', fontSize: 11, marginBottom: 4 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#d9d9df', borderRadius: 9, paddingVertical: 10, paddingHorizontal: 11, color: '#1b1b1d', fontSize: 13, minHeight: 42 },
  inline: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginVertical: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  kpi: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e2e5', borderRadius: 10, padding: 12, width: '48%' },
  kpiValue: { color: '#ef6c1a', fontSize: 22, fontWeight: '900' },
  action: { backgroundColor: '#ef6c1a', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 9, alignItems: 'center', marginVertical: 3 },
  actionSecondary: { backgroundColor: '#ececef' },
  actionDanger: { backgroundColor: '#9d2b29' },
  actionText: { color: '#fff', fontWeight: '900', fontSize: 11 },
  actionTextSecondary: { color: '#333' },
  tag: { backgroundColor: '#f1e8df', borderRadius: 16, paddingHorizontal: 8, paddingVertical: 5 },
  tagText: { color: '#684124', fontSize: 9, fontWeight: '900' },
  code: { color: '#222', fontSize: 12, fontWeight: '900' },
  limit: { flex: 1, minWidth: 60 },
  teamRoles: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 8 },
  teamRole: { backgroundColor: '#ececef', borderRadius: 16, paddingVertical: 8, paddingHorizontal: 10 },
  teamRoleSelected: { backgroundColor: '#ef6c1a' },
  teamRoleText: { color: '#444', fontSize: 10, fontWeight: '800' },
  teamRoleTextSelected: { color: '#fff' },
  footer: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderColor: '#dedee2', paddingTop: 8 },
  error: { color: '#b42318', fontSize: 12, fontWeight: '700', marginVertical: 8 },
  notice: { color: '#067647', fontSize: 12, fontWeight: '700', marginVertical: 8 }
});
