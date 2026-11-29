jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' }
}));

import * as Keychain from 'react-native-keychain';
import {
  DEFAULT_IOS_DEVICE_PREFERENCES,
  loadIosDevicePreferences,
  normalizeIosDevicePreferences,
  saveIosDevicePreferences
} from '../src/services/device-preferences';

describe('iPhone device preferences', () => {
  beforeEach(() => jest.clearAllMocks());

  it('uses safe defaults when Keychain has no preference record', async () => {
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValue(false);
    await expect(loadIosDevicePreferences()).resolves.toEqual(DEFAULT_IOS_DEVICE_PREFERENCES);
  });

  it('normalizes corrupt or unsupported values to supported device options', () => {
    expect(normalizeIosDevicePreferences({ idleLockMinutes: 999, receiptPaperWidthMm: 100, language: 'xx', theme: 'neon', notificationsEnabled: 'yes', backgroundSyncEnabled: 'no' }))
      .toEqual(DEFAULT_IOS_DEVICE_PREFERENCES);
  });

  it('loads a saved device-local preference record', async () => {
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValue({
      username: 'BeBoss iPhone device preferences',
      password: JSON.stringify({ ...DEFAULT_IOS_DEVICE_PREFERENCES, idleLockMinutes: 15, receiptPaperWidthMm: 80, language: 'rw', theme: 'DARK', notificationsEnabled: true, backgroundSyncEnabled: false, wifiPrinterHost: '192.168.1.45', wifiPrinterPort: 9100 })
    });
    await expect(loadIosDevicePreferences()).resolves.toEqual({
      idleLockMinutes: 15,
      receiptPaperWidthMm: 80, language: 'rw', theme: 'DARK', notificationsEnabled: true, backgroundSyncEnabled: false,
      wifiPrinterHost: '192.168.1.45', wifiPrinterPort: 9100
    });
  });

  it('saves preferences using device-only Keychain accessibility', async () => {
    (Keychain.setGenericPassword as jest.Mock).mockResolvedValue(true);
    await saveIosDevicePreferences({ ...DEFAULT_IOS_DEVICE_PREFERENCES, idleLockMinutes: 1 });
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'BeBoss iPhone device preferences',
      JSON.stringify({ ...DEFAULT_IOS_DEVICE_PREFERENCES, idleLockMinutes: 1 }),
      expect.objectContaining({
        service: 'rw.beboss.ios.device-preferences',
        accessible: 'device-only'
      })
    );
  });
});
