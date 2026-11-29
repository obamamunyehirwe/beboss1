import * as Keychain from 'react-native-keychain';
import type { BeBossLanguage, BeBossTheme } from './localization';

const SERVICE = 'rw.beboss.ios.device-preferences';

export type IdleLockMinutes = 0 | 1 | 5 | 15 | 30;
export type ReceiptPaperWidthMm = 58 | 80;
export type IosDevicePreferences = {
  idleLockMinutes: IdleLockMinutes;
  receiptPaperWidthMm: ReceiptPaperWidthMm;
  language: BeBossLanguage;
  theme: BeBossTheme;
  notificationsEnabled: boolean;
  backgroundSyncEnabled: boolean;
  wifiPrinterHost: string;
  wifiPrinterPort: number;
};

export const DEFAULT_IOS_DEVICE_PREFERENCES: IosDevicePreferences = {
  idleLockMinutes: 5, receiptPaperWidthMm: 58, language: 'en',
  theme: 'SYSTEM', notificationsEnabled: false, backgroundSyncEnabled: true,
  wifiPrinterHost: '', wifiPrinterPort: 9100
};

export function normalizeIosDevicePreferences(value: unknown): IosDevicePreferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_IOS_DEVICE_PREFERENCES };
  const source = value as Record<string, unknown>;
  const idle = Number(source.idleLockMinutes);
  return {
    idleLockMinutes: ([0, 1, 5, 15, 30] as number[]).includes(idle)
      ? idle as IdleLockMinutes : DEFAULT_IOS_DEVICE_PREFERENCES.idleLockMinutes,
    receiptPaperWidthMm: Number(source.receiptPaperWidthMm) === 80 ? 80 : 58,
    language: source.language === 'rw' || source.language === 'fr' || source.language === 'sw' ? source.language : 'en',
    theme: source.theme === 'LIGHT' || source.theme === 'DARK' || source.theme === 'SYSTEM' ? source.theme : 'SYSTEM',
    notificationsEnabled: source.notificationsEnabled === true,
    backgroundSyncEnabled: source.backgroundSyncEnabled !== false,
    wifiPrinterHost: typeof source.wifiPrinterHost === 'string' ? source.wifiPrinterHost.trim().slice(0, 253) : '',
    wifiPrinterPort: Number.isInteger(Number(source.wifiPrinterPort)) && Number(source.wifiPrinterPort) >= 1024 && Number(source.wifiPrinterPort) <= 65535
      ? Number(source.wifiPrinterPort) : 9100
  };
}

/** Device preferences are Keychain-local and never enter shop snapshots or DataShare packages. */
export async function loadIosDevicePreferences(): Promise<IosDevicePreferences> {
  try {
    const stored = await Keychain.getGenericPassword({ service: SERVICE });
    if (!stored || !stored.password) return { ...DEFAULT_IOS_DEVICE_PREFERENCES };
    return normalizeIosDevicePreferences(JSON.parse(stored.password));
  } catch { return { ...DEFAULT_IOS_DEVICE_PREFERENCES }; }
}

export async function saveIosDevicePreferences(value: IosDevicePreferences): Promise<void> {
  const saved = await Keychain.setGenericPassword(
    'BeBoss iPhone device preferences',
    JSON.stringify(normalizeIosDevicePreferences(value)),
    { service: SERVICE, accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
  );
  if (!saved) throw new Error('iPhone device preferences could not be saved to Keychain.');
}
