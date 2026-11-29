import TcpSocket from 'react-native-tcp-socket';
import Zeroconf from 'react-native-zeroconf';

export type WifiPrinterTarget = { host: string; port?: number };

export function validateWifiPrinterTarget(target: WifiPrinterTarget): { host: string; port: number } {
  const host = target.host.trim().replace(/^\[|\]$/g, '');
  const port = Math.floor(Number(target.port || 9100));
  const validHost = /^(?:(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\.local)$/i.test(host);
  if (!validHost || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Enter a local printer IPv4 address or .local hostname and a valid TCP port (default 9100).');
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) &&
      host.split('.').some(octet => Number(octet) < 0 || Number(octet) > 255)) {
    throw new Error('The Wi-Fi printer IPv4 address is invalid.');
  }
  return { host, port };
}

/** Send text to network printers exposing a RAW ESC/POS TCP socket (commonly port 9100). */
export async function sendEscPosToWifiPrinter(target: WifiPrinterTarget, text: string): Promise<void> {
  const { host, port } = validateWifiPrinterTarget(target);
  const bytes = '\u001b@' + text + '\n\n\u001dV\u0000';
  if (bytes.length > 256 * 1024) throw new Error('The Wi-Fi receipt exceeds the 256 KB safe print limit.');
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let socket: any;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch { /* Already closed. */ }
      if (error) reject(error); else resolve();
    };
    socket = TcpSocket.createConnection({ host, port, connectTimeout: 6000 }, () => {
      socket.write(bytes);
      socket.end();
    });
    socket.setTimeout(12000, () => finish(new Error('The Wi-Fi printer did not finish receiving the receipt before timeout.')));
    socket.on('error', (error: Error) => finish(new Error(error.message || 'Could not connect to the Wi-Fi printer.')));
    socket.on('close', () => finish());
  });
}

export type DiscoveredWifiPrinter = {
  id: string;
  name: string;
  host: string;
  port: number;
  lastSeenAt: number;
};

/** Discover RAW ESC/POS printers advertising the standard PDL data-stream Bonjour service. */
export async function discoverWifiEscPosPrinters(timeoutMs = 6000): Promise<DiscoveredWifiPrinter[]> {
  const zeroconf: any = new (Zeroconf as any)();
  const results = new Map<string, DiscoveredWifiPrinter>();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try { zeroconf.stop(); } catch { /* Discovery already stopped. */ }
      try { zeroconf.removeDeviceListeners?.(); } catch { /* No listener support. */ }
      resolve([...results.values()].sort((a,b)=>a.name.localeCompare(b.name)));
    };
    zeroconf.on('resolved', (service: any) => {
      const addresses: string[] = Array.isArray(service.addresses) ? service.addresses :
        Array.isArray(service.ipv4) ? service.ipv4 : [];
      const host = addresses.find(value => /^\d{1,3}(\.\d{1,3}){3}$/.test(value)) ||
        String(service.host || '').replace(/\.$/, '');
      const port = Number(service.port || 9100);
      if (!host || port < 1024 || port > 65535) return;
      const id = String(service.fullName || service.name || host);
      results.set(id, { id, name: String(service.name || 'Wi-Fi ESC/POS printer'), host, port, lastSeenAt: Date.now() });
    });
    zeroconf.on('error', (error: any) => {
      if (settled) return;
      settled = true;
      try { zeroconf.stop(); } catch { /* No active scan. */ }
      reject(new Error(error?.message || 'Wi-Fi printer discovery failed. Check Local Network permission.'));
    });
    try {
      zeroconf.scan('pdl-datastream', 'tcp', 'local.');
      setTimeout(finish, timeoutMs);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('Could not start Wi-Fi printer discovery.'));
    }
  });
}
