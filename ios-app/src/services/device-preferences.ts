import * as Keychain from 'react-native-keychain';

const SERVICE = 'rw.beboss.ios.device-preferences';

export type IdleLockMinutes = 0 | 1 | 5 | 15 | 30;
export type ReceiptPaperWidthMm = 58 | 80;

export type IosDevicePreferences = {
  idleLockMinutes: IdleLockMinutes;
  receiptPaperWidthMm: ReceiptPaperWidthMm;
};

export const DEFAULT_IOS_DEVICE_PREFERENCES: IosDevicePreferences = {
  idleLockMinutes: 5,
  receiptPaperWidthMm: 58
};

export function normalizeIosDevicePreferences(value: unknown): IosDevicePreferences {
  if (!value || typeof value !== 'object') return { ...DEFAULT_IOS_DEVICE_PREFERENCES };
  const source = value as Record<string, unknown>;
  const idle = Number(source.idleLockMinutes);
  const width = Number(source.receiptPaperWidthMm);
  return {
    idleLockMinutes: ([0, 1, 5, 15, 30] as number[]).includes(idle)
      ? idle as IdleLockMinutes
      : DEFAULT_IOS_DEVICE_PREFERENCES.idleLockMinutes,
    receiptPaperWidthMm: width === 80 ? 80 : 58
  };
}

/** Preferences are local to this iPhone and never enter shop snapshots or DataShare files. */
export async function loadIosDevicePreferences(): Promise<IosDevicePreferences> {
  try {
    const stored = await Keychain.getGenericPassword({ service: SERVICE });
    if (!stored || !stored.password) return { ...DEFAULT_IOS_DEVICE_PREFERENCES };
    return normalizeIosDevicePreferences(JSON.parse(stored.password));
  } catch {
    // A damaged preference record must not block POS startup or unlock.
    return { ...DEFAULT_IOS_DEVICE_PREFERENCES };
  }
}

export async function saveIosDevicePreferences(value: IosDevicePreferences): Promise<void> {
  const normalized = normalizeIosDevicePreferences(value);
  const saved = await Keychain.setGenericPassword(
    'BeBoss iPhone device preferences',
    JSON.stringify(normalized),
    {
      service: SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY
    }
  );
  if (!saved) throw new Error('iPhone device preferences could not be saved to Keychain.');
}
