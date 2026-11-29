import { ADMIN_TEAM_ROLES, getVerifiedGatewaySettlementNote } from '../src/core/admin';
import { Buffer } from 'buffer';
import { masterAdminExecutivePdf } from '../src/core/admin-report';

describe('Master Admin verified settlement gate', () => {
  const valid = {
    gateway_provider: 'FLUTTERWAVE',
    gateway_verified_at: 1795880000000,
    gateway_currency: 'RWF',
    gateway_amount_rwf: 12000,
    gateway_reference: 'BEBOSS-REF-1001',
    gateway_transaction_id: 'TXN-2001',
    amount_rwf: 12000
  };

  it('creates an auditable note only for a complete matching verified settlement', () => {
    expect(getVerifiedGatewaySettlementNote(valid)).toContain('FLUTTERWAVE settlement verified');
    expect(getVerifiedGatewaySettlementNote(valid)).toContain('12000 RWF');
  });

  it.each([
    ['missing provider', { gateway_provider: '' }],
    ['unsupported provider', { gateway_provider: 'AIRTEL_MANUAL' }],
    ['missing verification timestamp', { gateway_verified_at: 0 }],
    ['wrong currency', { gateway_currency: 'USD' }],
    ['amount mismatch', { gateway_amount_rwf: 11999 }],
    ['missing provider reference', { gateway_reference: '' }],
    ['missing transaction id', { gateway_transaction_id: '' }]
  ])('rejects %s', (_label, override) => {
    expect(getVerifiedGatewaySettlementNote({ ...valid, ...override })).toBeNull();
  });
});

describe('Master Admin delegated roles', () => {
  it('offers the least-privilege roles supported by the admin-team Edge Function', () => {
    expect(ADMIN_TEAM_ROLES).toEqual([
      'SUPPORT', 'RELEASE_MANAGER', 'ANNOUNCEMENT_MANAGER', 'DEVICE_AUDITOR',
      'FINANCE_REVIEWER', 'ANALYST', 'OPERATIONS_MANAGER', 'STAFF_MANAGER', 'SUPER_ADMIN'
    ]);
  });
});

describe('Master Admin executive PDF export', () => {
  it('creates a valid PDF data stream with executive totals and section headings', () => {
    const pdf = Buffer.from(masterAdminExecutivePdf({
      paymentRequests: [{ id: 'p1', status: 'PENDING_VERIFICATION', shop_name: 'Test Shop', owner_username: 'owner', amount_rwf: 5000, provider: 'MTN_MOMO', created_at: 1795880000000 }],
      shops: [{ id: 's1', shop_name: 'Test Shop', owner_username: 'owner', subscription_status: 'ACTIVE', subscription_expires_at: Date.now() + 86400000, monthly_fee_rwf: 5000, branch_count: 1, worker_count: 1, device_count: 1 }],
      devices: [], shopUsers: [], unlockCodes: [], branchSnapshots: [], auditLogs: [], telemetry: [], cloudActivity: [],
      paymentConfig: null, refreshedAt: Date.now()
    }), 'base64').toString('ascii');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('BEBOSS RETAIL - EXECUTIVE ADMIN REPORT');
    expect(pdf).toContain('PAYMENT VERIFICATION QUEUE');
    expect(pdf).toContain('SHOP LICENSING DIRECTORY');
    expect(pdf.endsWith('%%EOF')).toBe(true);
  });
});
