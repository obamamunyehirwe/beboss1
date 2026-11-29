import { Buffer } from 'react-native-quick-crypto';
import * as Keychain from 'react-native-keychain';
import TcpSocket from 'react-native-tcp-socket';
import Zeroconf from 'react-native-zeroconf';
import QuickCrypto from 'react-native-quick-crypto';
import { gzipSync, gunzipSync } from 'fflate';
import type { Staff } from '../core/types';
import {
  fetchIosLanSecret, getIosDeviceCredential
} from './cloud';
import { buildIosCloudSnapshot, mergeIosCloudSnapshots } from '../storage/repository';

const PORT = 8989;
const SERVICE_TYPE = 'beboss';
const DOMAIN = 'local.';
const LAN_KEY_SERVICE = 'rw.beboss.ios.lan-secret';
const MAX_RAW_BYTES = 5 * 1024 * 1024;
const MAX_HTTP_BYTES = 5 * 1024 * 1024;
const MAX_COMPRESSED_BYTES = 5 * 1024 * 1024;
const seenNonces = new Map<string, number>();

export type BeBossLanHub = {
  id: string;
  name: string;
  host: string;
  port: number;
  shopName: string;
  branchName: string;
  productsCount: number;
  salesCount: number;
  branchesCount: number;
  lastSeenAt: number;
};

export type BeBossLanHubStatus = {
  running: boolean;
  serviceName: string;
  port: number;
  shopName: string;
  branchName: string;
};

export type BeBossLanSyncResult = {
  hubName: string;
  pushed: boolean;
  pulled: boolean;
  products: number;
  customers: number;
  sales: number;
  payments: number;
  purchases: number;
  transfers: number;
};

let activeServer: any = null;
let activeAdvertiser: any = null;
let activeHubActor: Staff | null = null;
let activeSecret = '';
let activeServiceName = '';

function assertLanRole(actor: Staff): void {
  if (!actor || !actor.isActive || !actor.canSellPOS ||
      (actor.role !== 'OWNER' && actor.role !== 'MANAGER')) {
    throw new Error('Only an active shop owner or branch manager can host or synchronize a BeBoss LAN hub.');
  }
}

function normalizeShopKey(username: string, phone: string): string {
  const user = username.trim().toLowerCase();
  const phone9 = phone.replace(/\D/g, '').slice(-9);
  if (!user || !/^\d{9}$/.test(phone9)) throw new Error('The registered shop owner identity is incomplete for LAN pairing.');
  return user + '_' + phone9;
}

async function saveSecret(shopId: string, secret: string): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('The server returned an invalid LAN pairing key.');
  const value = JSON.stringify({ shopId, secret, savedAt: Date.now() });
  const saved = await Keychain.setGenericPassword('BeBoss protected LAN pairing key', value, {
    service: LAN_KEY_SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY
  });
  if (!saved) throw new Error('The LAN pairing key could not be protected by iPhone Keychain.');
}

async function loadSecret(shopId: string): Promise<string | null> {
  const saved = await Keychain.getGenericPassword({ service: LAN_KEY_SERVICE });
  if (!saved || !saved.password) return null;
  try {
    const value = JSON.parse(saved.password) as { shopId?: string; secret?: string };
    if (value.shopId !== shopId || !/^[a-f0-9]{64}$/.test(String(value.secret || ''))) return null;
    return value.secret!;
  } catch {
    return null;
  }
}

/** Refresh the server-issued per-shop secret when online; retain only a Keychain copy for offline Wi-Fi sync. */
async function requireShopLanSecret(): Promise<{ shopId: string; secret: string }> {
  const credential = await getIosDeviceCredential();
  if (!credential) throw new Error('Enroll this iPhone with an owner-issued device invitation before using LAN sync.');

  try {
    const remote = await fetchIosLanSecret();
    if (remote.shopId !== credential.shopId) throw new Error('The LAN pairing key belongs to a different shop.');
    await saveSecret(remote.shopId, remote.secret);
    return remote;
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    const isTransportFailure = [
      'network request failed', 'network error', 'fetch failed', 'timed out',
      'timeout', 'internet connection', 'offline', 'could not connect', 'connection lost'
    ].some(part => message.includes(part));
    if (!isTransportFailure) throw error;
    const cached = await loadSecret(credential.shopId);
    if (!cached) throw error;
    return { shopId: credential.shopId, secret: cached };
  }
}

function deriveSubkey(masterSecret: string, info: string): Buffer {
  if (!/^[a-f0-9]{64}$/.test(masterSecret)) throw new Error('The protected shop LAN key is invalid.');
  // Android stores the 64-character hex secret as UTF-8 bytes (not hex-decoded bytes).
  return QuickCrypto.createHmac('sha256', Buffer.from(masterSecret, 'utf8'))
    .update(info, 'utf8')
    .update(Buffer.from([0x01]))
    .digest();
}

function hmacHex(masterSecret: string, data: string): string {
  const key = deriveSubkey(masterSecret, 'BeBoss_LAN_HMAC_v2');
  return QuickCrypto.createHmac('sha256', key).update(data, 'utf8').digest('hex').slice(0, 32);
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  if (a.length !== b.length) return false;
  return QuickCrypto.timingSafeEqual(a, b);
}

function randomNonce(): string {
  return QuickCrypto.randomBytes(16).toString('hex');
}

function encryptLanBody(masterSecret: string, plain: string, ts: string, nonce: string): string {
  const raw = Buffer.from(plain, 'utf8');
  if (raw.length > MAX_RAW_BYTES) throw new Error('The shop snapshot exceeds the 5 MB LAN transfer limit.');
  const compressed = Buffer.from(gzipSync(raw));
  const iv = QuickCrypto.randomBytes(12);
  const aesKey = deriveSubkey(masterSecret, 'BeBoss_LAN_AES256GCM_v2');
  const cipher = QuickCrypto.createCipheriv('aes-256-gcm', aesKey, iv);
  cipher.setAAD(Buffer.from(ts + '|' + nonce, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({
    enc: 'GCM2Z:' + iv.toString('base64') + ':' + ciphertext.toString('base64'),
    ts,
    nonce
  });
}

function decryptLanBody(masterSecret: string, body: string, expectedTs: string, expectedNonce: string): string {
  if (Buffer.byteLength(body, 'utf8') > MAX_COMPRESSED_BYTES) throw new Error('The encrypted LAN package exceeds the safe size limit.');
  const envelope = JSON.parse(body) as { enc?: string; ts?: string; nonce?: string };
  if (envelope.ts !== expectedTs || envelope.nonce !== expectedNonce || typeof envelope.enc !== 'string' ||
      !envelope.enc.startsWith('GCM2Z:')) {
    throw new Error('The LAN encrypted envelope has invalid timestamp, nonce or format.');
  }
  const parts = envelope.enc.slice('GCM2Z:'.length).split(':');
  if (parts.length !== 2) throw new Error('The LAN AES-GCM envelope is malformed.');
  const iv = Buffer.from(parts[0], 'base64');
  const ciphertextAndTag = Buffer.from(parts[1], 'base64');
  if (iv.length !== 12 || ciphertextAndTag.length < 16) throw new Error('The LAN AES-GCM packet is invalid.');
  const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16);
  const tag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16);
  const decipher = QuickCrypto.createDecipheriv('aes-256-gcm', deriveSubkey(masterSecret, 'BeBoss_LAN_AES256GCM_v2'), iv);
  decipher.setAAD(Buffer.from(expectedTs + '|' + expectedNonce, 'utf8'));
  decipher.setAuthTag(tag);
  const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const plain = Buffer.from(gunzipSync(compressed));
  if (plain.length > MAX_RAW_BYTES) throw new Error('The decrypted LAN snapshot exceeds the 5 MB safety limit.');
  return plain.toString();
}

type ParsedHttp = { method: string; path: string; headers: Record<string, string>; body: string };

function parseHttpPacket(packet: Buffer): ParsedHttp | null {
  const splitAt = packet.indexOf('\r\n\r\n');
  if (splitAt < 0) {
    if (packet.length > 128 * 1024) throw new Error('LAN HTTP headers exceed the safe limit.');
    return null;
  }
  const headerText = packet.subarray(0, splitAt).toString();
  const rows = headerText.split('\r\n');
  const first = rows.shift() || '';
  const [method, path, version] = first.split(' ');
  if (!method || !path || !['HTTP/1.0', 'HTTP/1.1'].includes(version)) throw new Error('Invalid LAN HTTP request line.');
  const headers: Record<string, string> = {};
  for (const line of rows) {
    const colon = line.indexOf(':');
    if (colon < 1) throw new Error('Invalid LAN HTTP header.');
    const name = line.slice(0, colon).trim().toLowerCase();
    if (headers[name] !== undefined) throw new Error('Duplicate LAN HTTP headers are not accepted.');
    headers[name] = line.slice(colon + 1).trim();
  }
  if (headers['transfer-encoding']) throw new Error('Chunked LAN HTTP requests are not supported.');
  const lengthText = headers['content-length'] || '0';
  if (!/^\d{1,8}$/.test(lengthText)) throw new Error('Invalid LAN HTTP Content-Length.');
  const length = Number(lengthText);
  if (length > MAX_HTTP_BYTES) throw new Error('The LAN request exceeds the safe size limit.');
  const bodyStart = splitAt + 4;
  if (packet.length - bodyStart < length) return null;
  if (packet.length - bodyStart > length) throw new Error('Unexpected extra bytes in LAN HTTP request.');
  return { method, path, headers, body: packet.subarray(bodyStart).toString() };
}

function httpResponse(status: number, body: string, signature?: string): string {
  const phrase = status === 200 ? 'OK' : status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Bad Request';
  const length = Buffer.byteLength(body, 'utf8');
  const signatureHeader = signature ? 'X-BeBoss-Signature: ' + signature + '\r\n' : '';
  return 'HTTP/1.1 ' + status + ' ' + phrase + '\r\n' +
    'Content-Type: application/json; charset=UTF-8\r\n' +
    'Content-Length: ' + length + '\r\n' +
    signatureHeader +
    'Connection: close\r\n\r\n' + body;
}

function makeSignedJson(masterSecret: string, value: unknown, status = 200): string {
  const body = JSON.stringify(value);
  return httpResponse(status, body, hmacHex(masterSecret, body));
}

function verifyRequest(masterSecret: string, request: ParsedHttp): { ts: string; nonce: string } {
  const ts = request.headers['x-beboss-timestamp'] || '';
  const nonce = request.headers['x-beboss-nonce'] || '';
  const signature = request.headers['x-beboss-signature'] || '';
  const timestamp = Number(ts);
  if (!/^\d{13}$/.test(ts) || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 5 * 60_000) {
    throw new Error('The LAN request timestamp is stale or invalid.');
  }
  if (!/^[a-f0-9-]{16,80}$/i.test(nonce)) throw new Error('A unique LAN anti-replay nonce is required.');
  const key = request.method + '|' + request.path + '|' + ts + '|' + nonce + '|' + request.body;
  const expected = hmacHex(masterSecret, key);
  if (!safeEqual(signature, expected)) throw new Error('The LAN request HMAC signature is invalid.');
  const previous = seenNonces.get(nonce);
  if (previous && Date.now() - previous < 5 * 60_000) throw new Error('The LAN request nonce has already been used.');
  seenNonces.set(nonce, Date.now());
  for (const [nonceKey, created] of seenNonces) if (Date.now() - created > 5 * 60_000) seenNonces.delete(nonceKey);
  if (seenNonces.size > 500) seenNonces.delete(seenNonces.keys().next().value!);
  return { ts, nonce };
}

function scopeForBranch(snapshot: Record<string, any>, actor: Staff): Record<string, any> {
  if (actor.role === 'OWNER') return snapshot;
  const branchId = actor.branchId;
  if (!branchId) throw new Error('This manager account has no assigned branch and cannot share shop records over LAN.');
  const branches = Array.isArray(snapshot.branches) ? snapshot.branches.filter((row: any) => row.id === branchId) : [];
  const products = Array.isArray(snapshot.products) ? snapshot.products.filter((row: any) => (row.branchId || row.branch_id) === branchId) : [];
  const sales = Array.isArray(snapshot.sales) ? snapshot.sales.filter((row: any) => (row.branchId || row.branch_id) === branchId) : [];
  const saleIds = new Set(sales.map((row: any) => String(row.id)));
  const purchases = Array.isArray(snapshot.purchases) ? snapshot.purchases.filter((row: any) => (row.branchId || row.branch_id) === branchId) : [];
  const transfers = Array.isArray(snapshot.stockTransfers) ? snapshot.stockTransfers.filter((row: any) =>
    (row.fromBranchId || row.from_branch_id) === branchId || (row.toBranchId || row.to_branch_id) === branchId
  ) : [];
  const users = Array.isArray(snapshot.users) ? snapshot.users.filter((row: any) =>
    (row.id || row.user_id) === actor.id || String(row.username || '').toLowerCase() === actor.username.toLowerCase()
  ) : [];
  const customerPayments = Array.isArray(snapshot.customerPayments) ? snapshot.customerPayments.filter((row: any) =>
    (row.branchId || row.branch_id) === branchId
  ) : [];
  return {
    ...snapshot,
    branches,
    products,
    sales,
    saleItems: (snapshot.saleItems || []).filter((row: any) => saleIds.has(String(row.saleId || row.sale_id))),
    purchases,
    stockTransfers: transfers,
    users,
    customerPayments,
    payments: customerPayments,
    tombstones: []
  };
}

function normalizeIncomingAndroidPackage(value: unknown, actor: Staff, shopSyncKey: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The peer returned an invalid BeBoss package.');
  const source = value as Record<string, any>;
  const metadata = source.metadata && typeof source.metadata === 'object' ? source.metadata : {};
  const profile = source.shopProfile && typeof source.shopProfile === 'object' ? source.shopProfile : {};
  if (metadata.app !== 'BeBoss' || Number(metadata.schemaVersion) !== 3 ||
      metadata.format !== 'beboss_branch_datashare_v3') {
    throw new Error('Only Android-compatible BeBoss DataShare v3 packages can be synchronized over LAN.');
  }
  if (String(metadata.shopSyncKey || '').trim().toLowerCase() !== shopSyncKey.toLowerCase()) {
    throw new Error('This BeBoss LAN hub belongs to a different shop. No records were imported.');
  }
  const snapshot = {
    ...source,
    metadata,
    shopProfile: profile,
    products: Array.isArray(source.products) ? source.products : [],
    customers: Array.isArray(source.customers) ? source.customers : [],
    sales: Array.isArray(source.sales) ? source.sales : [],
    saleItems: Array.isArray(source.saleItems) ? source.saleItems : [],
    customerPayments: Array.isArray(source.customerPayments) ? source.customerPayments :
      Array.isArray(source.payments) ? source.payments : [],
    purchases: Array.isArray(source.purchases) ? source.purchases : [],
    stockTransfers: Array.isArray(source.stockTransfers) ? source.stockTransfers : [],
    branches: Array.isArray(source.branches) ? source.branches : [],
    users: Array.isArray(source.users) ? source.users : [],
    tombstones: Array.isArray(source.tombstones) ? source.tombstones : []
  };
  if (actor.role === 'OWNER') return snapshot;
  const scoped = scopeForBranch(snapshot, actor);
  return scoped;
}

function toAndroidCompatiblePackage(snapshot: Record<string, any>, actor: Staff): Record<string, any> {
  const scoped = scopeForBranch(snapshot, actor);
  const users = (scoped.users || []).map((user: Record<string, any>) => ({
    ...user,
    pinHash: '',
    passwordHash: '',
    password: ''
  }));
  const metadata = {
    ...(scoped.metadata || {}),
    app: 'BeBoss',
    schemaVersion: 3,
    format: 'beboss_branch_datashare_v3',
    exportedBy: actor.username,
    exportedByRole: actor.role,
    exportedAt: Date.now()
  };
  const customerPayments = Array.isArray(scoped.customerPayments) ? scoped.customerPayments : [];
  return {
    ...scoped,
    metadata,
    users,
    payments: customerPayments,
    customerPayments: undefined
  };
}

function readResponseHead(buffer: Buffer): { length: number; signature: string; status: number; bodyStart: number } | null {
  const splitAt = buffer.indexOf('\r\n\r\n');
  if (splitAt < 0) return null;
  const rows = buffer.subarray(0, splitAt).toString().split('\r\n');
  const statusLine = rows.shift() || '';
  const statusMatch = statusLine.match(/^HTTP\/1\.[01] (\d{3}) /);
  if (!statusMatch) throw new Error('The BeBoss LAN hub returned an invalid HTTP response.');
  const headers: Record<string, string> = {};
  for (const line of rows) {
    const colon = line.indexOf(':');
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  const lengthText = headers['content-length'] || '';
  if (!/^\d{1,8}$/.test(lengthText)) throw new Error('The BeBoss LAN hub returned an invalid Content-Length.');
  const length = Number(lengthText);
  if (length > MAX_HTTP_BYTES) throw new Error('The BeBoss LAN hub response exceeds the safe size limit.');
  return { length, signature: headers['x-beboss-signature'] || '', status: Number(statusMatch[1]), bodyStart: splitAt + 4 };
}

function sendLanHttpRequest(
  host: string,
  port: number,
  method: string,
  path: string,
  body: string,
  ts: string,
  nonce: string,
  masterSecret: string
): Promise<{ status: number; body: string; signature: string }> {
  return new Promise((resolve, reject) => {
    const signature = hmacHex(masterSecret, method + '|' + path + '|' + ts + '|' + nonce + '|' + body);
    const bodyBytes = Buffer.from(body, 'utf8');
    const request = method + ' ' + path + ' HTTP/1.1\r\n' +
      'Host: ' + host + ':' + port + '\r\n' +
      'Content-Type: application/json; charset=UTF-8\r\n' +
      'Content-Length: ' + bodyBytes.length + '\r\n' +
      'Connection: close\r\n' +
      'X-BeBoss-Timestamp: ' + ts + '\r\n' +
      'X-BeBoss-Nonce: ' + nonce + '\r\n' +
      'X-BeBoss-Signature: ' + signature + '\r\n\r\n' + body;

    let completed = false;
    let buffer = Buffer.alloc(0);
    const socket: any = TcpSocket.createConnection({ host, port, connectTimeout: 12_000 }, () => {
      socket.write(request);
    });
    const finish = (error?: Error, value?: { status: number; body: string; signature: string }) => {
      if (completed) return;
      completed = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(value!);
    };
    socket.setTimeout(25_000, () => finish(new Error('The BeBoss LAN hub did not respond before the timeout.')));
    socket.on('data', (part: any) => {
      try {
        buffer = Buffer.concat([buffer, Buffer.from(part)]);
        if (buffer.length > MAX_HTTP_BYTES + 128 * 1024) throw new Error('The LAN hub response exceeded the safe size limit.');
        const head = readResponseHead(buffer);
        if (!head || buffer.length - head.bodyStart < head.length) return;
        if (buffer.length - head.bodyStart > head.length) throw new Error('The LAN hub sent unexpected trailing response data.');
        finish(undefined, {
          status: head.status,
          body: buffer.subarray(head.bodyStart).toString(),
          signature: head.signature
        });
      } catch (error) {
        finish(error instanceof Error ? error : new Error('Invalid LAN response.'));
      }
    });
    socket.on('error', (error: Error) => finish(error));
    socket.on('close', () => {
      if (!completed) finish(new Error('The LAN hub closed the connection before completing its response.'));
    });
  });
}

async function handleHubRequest(socket: any, packet: Buffer): Promise<void> {
  let response: string;
  try {
    const request = parseHttpPacket(packet);
    if (!request) throw new Error('The LAN request is incomplete.');
    const masterSecret = activeSecret;
    if (!masterSecret) throw new Error('The iPhone LAN hub has no active protected shop pairing key.');
    const { ts, nonce } = verifyRequest(masterSecret, request);

    if (request.method === 'GET' && request.path === '/api/info') {
      const local = await buildIosCloudSnapshot(activeHubActor!);
      const snapshot = local.snapshot as Record<string, any>;
      response = makeSignedJson(masterSecret, {
        status: 'ONLINE',
        hubName: String(snapshot.shopProfile?.shopName || 'BeBoss'),
        branchName: activeHubActor!.branchName || 'Master Hub',
        hubId: String(snapshot.shopProfile?.id || activeHubActor!.id),
        currency: String(snapshot.shopProfile?.currencyCode || 'RWF'),
        productsCount: (snapshot.products || []).length,
        salesCount: (snapshot.sales || []).length,
        branchesCount: (snapshot.branches || []).length,
        timestamp: Date.now()
      });
    } else if (request.method === 'GET' && request.path === '/api/sync/pull') {
      const local = await buildIosCloudSnapshot(activeHubActor!);
      const payload = toAndroidCompatiblePackage(local.snapshot as Record<string, any>, activeHubActor!);
      const encrypted = encryptLanBody(masterSecret, JSON.stringify(payload), ts, nonce);
      response = httpResponse(200, encrypted, hmacHex(masterSecret, encrypted));
    } else if (request.method === 'POST' && request.path === '/api/sync/push') {
      if (!request.body.trim()) throw new Error('The LAN sync package is empty.');
      const plain = decryptLanBody(masterSecret, request.body, ts, nonce);
      const local = await buildIosCloudSnapshot(activeHubActor!);
      const localMetadata = local.snapshot.metadata as Record<string, any>;
      const shopKey = String(localMetadata.shopSyncKey || '').toLowerCase();
      const incoming = normalizeIncomingAndroidPackage(JSON.parse(plain), activeHubActor!, shopKey);
      const result = await mergeIosCloudSnapshots([incoming], activeHubActor!);
      response = makeSignedJson(masterSecret, {
        success: true,
        message: 'BeBoss iPhone hub merged the authenticated peer package.',
        mergedCount: result.products + result.customers + result.sales + result.payments + result.purchases + result.transfers,
        conflictsResolved: 0,
        receivedAt: Date.now()
      });
    } else {
      response = httpResponse(404, JSON.stringify({ error: 'Not Found' }));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The LAN request was rejected.';
    response = httpResponse(403, JSON.stringify({ error: message }));
  }
  socket.end(response);
}

export async function discoverBeBossHubs(timeoutMs = 6500): Promise<BeBossLanHub[]> {
  const zeroconf: any = new (Zeroconf as any)();
  const hubs = new Map<string, BeBossLanHub>();
  const resolved = (service: any) => {
    const addresses: string[] = Array.isArray(service.addresses) ? service.addresses :
      Array.isArray(service.ipv4) ? service.ipv4 : [];
    const host = addresses.find(value => /^\d{1,3}(\.\d{1,3}){3}$/.test(value)) ||
      String(service.host || '').replace(/\.$/, '');
    const port = Number(service.port || PORT);
    if (!host || port < 1 || port > 65535) return;
    const id = String(service.fullName || service.name || host);
    hubs.set(id, {
      id, name: String(service.name || 'BeBoss Branch Hub'),
      host, port, shopName: String(service.txt?.shopName || 'BeBoss shop'),
      branchName: String(service.txt?.branchName || 'Branch hub'),
      productsCount: Number(service.txt?.productsCount || 0),
      salesCount: Number(service.txt?.salesCount || 0),
      branchesCount: Number(service.txt?.branchesCount || 0),
      lastSeenAt: Date.now()
    });
  };
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try { zeroconf.stop(); } catch { /* No active scan. */ }
      try { zeroconf.removeDeviceListeners?.(); } catch { /* No registered listener. */ }
      resolve([...hubs.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt));
    };
    zeroconf.on('resolved', resolved);
    zeroconf.on('error', (error: any) => {
      if (!settled) {
        settled = true;
        try { zeroconf.stop(); } catch { /* ignore */ }
        reject(new Error(error?.message || 'Bonjour discovery failed. Check Local Network permission and Wi-Fi.'));
      }
    });
    try {
      zeroconf.scan('beboss', 'tcp', DOMAIN);
      setTimeout(finish, timeoutMs);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('Could not start Bonjour discovery.'));
    }
  });
}

export async function startIosLanHub(actor: Staff): Promise<BeBossLanHubStatus> {
  assertLanRole(actor);
  if (activeServer?.listening) {
    return {
      running: true, serviceName: activeServiceName, port: PORT,
      shopName: activeHubActor?.name || 'BeBoss', branchName: actor.branchName || 'Master Hub'
    };
  }
  const { shopId, secret } = await requireShopLanSecret();
  activeSecret = secret;
  activeHubActor = actor;
  const local = await buildIosCloudSnapshot(actor);
  const localSnapshot = local.snapshot as Record<string, any>;
  const metadata = localSnapshot.metadata as Record<string, any>;
  const shopKey = String(metadata.shopSyncKey || '').trim().toLowerCase();
  if (!shopKey || !/^[a-z0-9._-]{2,80}_\d{9}$/.test(shopKey)) {
    activeSecret = '';
    activeHubActor = null;
    throw new Error('The iPhone shop identity is not valid for BeBoss LAN pairing.');
  }
  activeServiceName = 'BeBossBranchHub-' + actor.id.slice(0, 8);
  const server = TcpSocket.createServer((socket: any) => {
    let packet = Buffer.alloc(0);
    let handled = false;
    socket.setTimeout(20_000, () => socket.destroy());
    socket.on('data', async (part: any) => {
      if (handled) return;
      try {
        packet = Buffer.concat([packet, Buffer.from(part)]);
        if (packet.length > MAX_HTTP_BYTES + 128 * 1024) throw new Error('The LAN request exceeds the safe size limit.');
        const parsed = parseHttpPacket(packet);
        if (!parsed) return;
        handled = true;
        await handleHubRequest(socket, packet);
      } catch (error) {
        handled = true;
        socket.end(httpResponse(400, JSON.stringify({ error: error instanceof Error ? error.message : 'Invalid request.' })));
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { server.close(); } catch { /* Listener never became active. */ }
      reject(new Error('The iPhone LAN hub did not start listening on TCP port 8989.'));
    }, 10000);
    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error(error.message || 'The iPhone could not start its local LAN hub.'));
    };
    server.once('error', onError);
    server.listen({ port: PORT, host: '0.0.0.0' }, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      server.removeListener('error', onError);
      resolve();
    });
  });
  activeServer = server;
  activeServer.on('error', (_error: Error) => {
    activeServer = null;
    activeSecret = '';
    activeHubActor = null;
    activeServiceName = '';
  });

  activeAdvertiser = new (Zeroconf as any)();
  activeAdvertiser.publishService(SERVICE_TYPE, 'tcp', DOMAIN, activeServiceName, PORT, {
    shopName: String(localSnapshot.shopProfile?.shopName || 'BeBoss'),
    branchName: actor.branchName || 'Master Hub',
    role: actor.role
  });
  return {
    running: true,
    serviceName: activeServiceName,
    port: PORT,
    shopName: String(localSnapshot.shopProfile?.shopName || 'BeBoss'),
    branchName: actor.branchName || 'Master Hub'
  };
}

export function isIosLanHubRunning(): boolean {
  return !!activeServer?.listening;
}

export function stopIosLanHub(): void {
  try { activeAdvertiser?.unpublishService(activeServiceName); } catch { /* Already stopped. */ }
  try { activeAdvertiser?.stop?.(); } catch { /* No scan. */ }
  try { activeServer?.close?.(); } catch { /* Already closed. */ }
  activeServer = null;
  activeAdvertiser = null;
  activeHubActor = null;
  activeSecret = '';
  activeServiceName = '';
}

export async function synchronizeWithBeBossHub(
  hostInput: string,
  portInput: number,
  actor: Staff
): Promise<BeBossLanSyncResult> {
  assertLanRole(actor);
  const host = hostInput.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const port = Math.floor(Number(portInput) || PORT);
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || port < 1024 || port > 65535) {
    throw new Error('Enter a valid local hub IPv4 address and TCP port.');
  }
  const { secret } = await requireShopLanSecret();
  const local = await buildIosCloudSnapshot(actor);
  const localSnapshot = local.snapshot as Record<string, any>;
  const metadata = localSnapshot.metadata as Record<string, any>;
  const shopKey = String(metadata.shopSyncKey || '').toLowerCase();
  const scoped = toAndroidCompatiblePackage(localSnapshot, actor);

  const pushTs = String(Date.now());
  const pushNonce = randomNonce();
  const pushBody = encryptLanBody(secret, JSON.stringify(scoped), pushTs, pushNonce);
  const pushed = await sendLanHttpRequest(host, port, 'POST', '/api/sync/push', pushBody, pushTs, pushNonce, secret);
  if (pushed.status < 200 || pushed.status > 299) {
    const error = (() => { try { return JSON.parse(pushed.body).error; } catch { return ''; } })();
    throw new Error(error || 'The BeBoss hub rejected the encrypted LAN upload.');
  }
  const expectedPushSignature = hmacHex(secret, pushed.body);
  if (!pushed.signature || !safeEqual(pushed.signature, expectedPushSignature)) {
    throw new Error('The BeBoss hub response HMAC did not verify. The peer upload was not acknowledged.');
  }

  const pullTs = String(Date.now());
  const pullNonce = randomNonce();
  const pulled = await sendLanHttpRequest(host, port, 'GET', '/api/sync/pull', '', pullTs, pullNonce, secret);
  if (pulled.status < 200 || pulled.status > 299) {
    throw new Error('The BeBoss hub rejected the encrypted LAN download.');
  }
  const expectedPullSignature = hmacHex(secret, pulled.body);
  if (!pulled.signature || !safeEqual(pulled.signature, expectedPullSignature)) {
    throw new Error('The BeBoss hub download signature did not verify; no remote records were imported.');
  }
  const plain = decryptLanBody(secret, pulled.body, pullTs, pullNonce);
  const incoming = normalizeIncomingAndroidPackage(JSON.parse(plain), actor, shopKey);
  const merge = await mergeIosCloudSnapshots([incoming], actor);
  return {
    hubName: 'BeBoss hub at ' + host,
    pushed: true,
    pulled: true,
    products: merge.products,
    customers: merge.customers,
    sales: merge.sales,
    payments: merge.payments,
    purchases: merge.purchases,
    transfers: merge.transfers
  };
}

export async function fetchBeBossHubInfo(host: string, port = PORT): Promise<BeBossLanHub> {
  const { secret } = await requireShopLanSecret();
  const ts = String(Date.now());
  const nonce = randomNonce();
  const response = await sendLanHttpRequest(host, port, 'GET', '/api/info', '', ts, nonce, secret);
  if (response.status !== 200) throw new Error('The selected LAN endpoint is not an active BeBoss hub.');
  if (!safeEqual(response.signature, hmacHex(secret, response.body))) {
    throw new Error('The BeBoss hub information signature did not verify.');
  }
  const info = JSON.parse(response.body);
  if (info.status !== 'ONLINE') throw new Error('The selected BeBoss hub is not online.');
  return {
    id: String(info.hubId || host),
    name: String(info.hubName || 'BeBoss hub'),
    host,
    port,
    shopName: String(info.hubName || 'BeBoss shop'),
    branchName: String(info.branchName || 'Branch hub'),
    productsCount: Number(info.productsCount || 0),
    salesCount: Number(info.salesCount || 0),
    branchesCount: Number(info.branchesCount || 0),
    lastSeenAt: Date.now()
  };
}
