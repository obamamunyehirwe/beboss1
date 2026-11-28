export type GatewayPaymentRecord = {
  gateway_provider?: unknown;
  gateway_verified_at?: unknown;
  gateway_currency?: unknown;
  gateway_amount_rwf?: unknown;
  gateway_reference?: unknown;
  gateway_transaction_id?: unknown;
  amount_rwf?: unknown;
};

export function getVerifiedGatewaySettlementNote(request: GatewayPaymentRecord): string | null {
  const provider = String(request.gateway_provider ?? '').trim().toUpperCase();
  const verifiedAt = Number(request.gateway_verified_at ?? 0);
  const amount = Number(request.gateway_amount_rwf ?? 0);
  const requestedAmount = Number(request.amount_rwf ?? 0);
  const currency = String(request.gateway_currency ?? '').trim().toUpperCase();
  const reference = String(request.gateway_reference ?? '').trim();
  const transactionId = String(request.gateway_transaction_id ?? '').trim();

  if (!['FLUTTERWAVE', 'STRIPE', 'MTN_MOMO'].includes(provider) ||
      !Number.isFinite(verifiedAt) || verifiedAt <= 0 ||
      currency !== 'RWF' ||
      !Number.isFinite(amount) || amount <= 0 ||
      !Number.isFinite(requestedAmount) || requestedAmount <= 0 ||
      amount !== requestedAmount ||
      !reference || !transactionId) {
    return null;
  }

  return `Automated ${provider} settlement verified: reference ${reference}; transaction ${transactionId}; amount ${amount} RWF; verified ${verifiedAt}.`;
}

export const ADMIN_TEAM_ROLES = [
  'SUPPORT',
  'RELEASE_MANAGER',
  'ANNOUNCEMENT_MANAGER',
  'DEVICE_AUDITOR',
  'FINANCE_REVIEWER',
  'ANALYST',
  'OPERATIONS_MANAGER',
  'STAFF_MANAGER',
  'SUPER_ADMIN'
] as const;

export type AdminTeamRole = typeof ADMIN_TEAM_ROLES[number];
