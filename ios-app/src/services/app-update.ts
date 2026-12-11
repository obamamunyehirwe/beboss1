export type IosAppStoreUpdate = {
  version: string;
  trackViewUrl: string;
  releaseNotes: string;
};

type AppStoreLookupResult = {
  bundleId?: unknown;
  version?: unknown;
  trackViewUrl?: unknown;
  releaseNotes?: unknown;
};

type AppStoreLookupPayload = {
  results?: unknown;
};

function parseVersion(value: string): number[] | null {
  const normalized = value.trim();
  if (!/^\d+\.\d+(?:\.\d+)?$/.test(normalized)) return null;
  const parts = normalized.split('.').map(Number);
  if (parts.some(part => !Number.isSafeInteger(part) || part < 0)) return null;
  while (parts.length < 3) parts.push(0);
  return parts;
}

/** Returns null for equal/older versions and rejects malformed App Store responses. */
export function compareIosAppVersions(candidate: string, installed: string): number | null {
  const next = parseVersion(candidate);
  const current = parseVersion(installed);
  if (!next || !current) return null;
  for (let index = 0; index < 3; index += 1) {
    if (next[index] !== current[index]) return next[index] < current[index] ? -1 : 1;
  }
  return 0;
}

/** Parses Apple's public lookup response and only accepts this exact BeBoss listing. */
export function parseIosAppStoreUpdate(
  payload: unknown,
  expectedBundleIdentifier: string,
  installedVersion: string,
): IosAppStoreUpdate | null {
  if (!payload || typeof payload !== 'object') {
    throw new Error('The App Store returned invalid update metadata.');
  }
  const results = (payload as AppStoreLookupPayload).results;
  if (!Array.isArray(results)) {
    throw new Error('The App Store response did not contain a release list.');
  }
  const entry = results.find((value): value is AppStoreLookupResult =>
    !!value && typeof value === 'object' &&
    (value as AppStoreLookupResult).bundleId === expectedBundleIdentifier
  );
  if (!entry) return null;

  const version = typeof entry.version === 'string' ? entry.version.trim() : '';
  const compared = compareIosAppVersions(version, installedVersion);
  if (compared === null) throw new Error('The App Store release contains an invalid version.');
  if (compared <= 0) return null;

  const rawUrl = typeof entry.trackViewUrl === 'string' ? entry.trackViewUrl : '';
  let storeUrl: URL;
  try {
    storeUrl = new URL(rawUrl);
  } catch {
    throw new Error('The App Store release does not contain a valid listing URL.');
  }
  if (storeUrl.protocol !== 'https:' || storeUrl.hostname !== 'apps.apple.com' || !storeUrl.pathname.includes('/app/')) {
    throw new Error('The App Store release points to an untrusted listing URL.');
  }

  return {
    version,
    trackViewUrl: storeUrl.toString(),
    releaseNotes: typeof entry.releaseNotes === 'string' ? entry.releaseNotes.slice(0, 3000) : '',
  };
}

export type IosAdminReleaseMetadata = {
  version: string;
  build?: string;
  storeUrl: string;
  releaseNotes?: string;
};

/**
 * Applies admin release notes/URL only when they identify the same version
 * and exact App Store listing returned by Apple. A mismatch fails closed.
 */
export function applyIosAdminReleaseMetadata(
  appleOffer: IosAppStoreUpdate,
  adminRelease: IosAdminReleaseMetadata | null | undefined,
): IosAppStoreUpdate | null {
  if (!adminRelease?.version) return appleOffer;
  if (compareIosAppVersions(adminRelease.version, appleOffer.version) !== 0) return null;

  let storeUrl = appleOffer.trackViewUrl;
  if (adminRelease.storeUrl) {
    let configuredUrl: URL;
    let appleUrl: URL;
    try {
      configuredUrl = new URL(adminRelease.storeUrl);
      appleUrl = new URL(appleOffer.trackViewUrl);
    } catch {
      return null;
    }

    if (
      configuredUrl.protocol !== 'https:' ||
      configuredUrl.hostname !== 'apps.apple.com' ||
      !configuredUrl.pathname.includes('/app/') ||
      configuredUrl.pathname !== appleUrl.pathname ||
      appleUrl.protocol !== 'https:' ||
      appleUrl.hostname !== 'apps.apple.com'
    ) {
      return null;
    }
    storeUrl = configuredUrl.toString();
  }

  return {
    ...appleOffer,
    trackViewUrl: storeUrl,
    releaseNotes: adminRelease.releaseNotes?.trim().slice(0, 3000) || appleOffer.releaseNotes,
  };
}
