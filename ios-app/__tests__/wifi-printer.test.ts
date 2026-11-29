jest.mock('react-native-tcp-socket', () => ({ createConnection: jest.fn() }));

import { validateWifiPrinterTarget } from '../src/services/wifi-printer';

describe('Wi-Fi ESC/POS printer target validation', () => {
  it('accepts a local IPv4 printer address and default RAW TCP port', () => {
    expect(validateWifiPrinterTarget({ host: '192.168.1.45' })).toEqual({ host: '192.168.1.45', port: 9100 });
  });
  it('accepts a local Bonjour hostname and explicit printer port', () => {
    expect(validateWifiPrinterTarget({ host: 'receipt-printer.local', port: 9100 })).toEqual({ host: 'receipt-printer.local', port: 9100 });
  });
  it('rejects invalid IPv4 octets, URLs and privileged ports', () => {
    expect(() => validateWifiPrinterTarget({ host: '300.1.1.1' })).toThrow();
    expect(() => validateWifiPrinterTarget({ host: 'https://192.168.1.45' })).toThrow();
    expect(() => validateWifiPrinterTarget({ host: '192.168.1.45', port: 80 })).toThrow();
  });
});
