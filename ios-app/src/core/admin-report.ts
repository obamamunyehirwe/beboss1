import { Buffer } from 'buffer';

/**
 * Generate a self-contained, shareable PDF report without native PDF dependencies.
 * Text is normalized to WinAnsi-compatible ASCII for the built-in Helvetica font.
 */
type ExecutiveAdminRow = Record<string, any>;
type ExecutiveAdminReportData = {
  refreshedAt: number;
  paymentRequests: ExecutiveAdminRow[];
  shops: ExecutiveAdminRow[];
  devices: ExecutiveAdminRow[];
  shopUsers: ExecutiveAdminRow[];
  unlockCodes: ExecutiveAdminRow[];
  branchSnapshots: ExecutiveAdminRow[];
  auditLogs: ExecutiveAdminRow[];
  telemetry: ExecutiveAdminRow[];
  cloudActivity: ExecutiveAdminRow[];
};

export function masterAdminExecutivePdf(data: ExecutiveAdminReportData): string {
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

