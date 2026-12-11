import { applyIosAdminReleaseMetadata, compareIosAppVersions, parseIosAppStoreUpdate } from '../src/services/app-update';

describe('iOS App Store update metadata', () => {
  const bundleId = 'rw.beboss.ios';

  it('compares marketing versions numerically and pads omitted patch versions', () => {
    expect(compareIosAppVersions('1.10', '1.9.9')).toBe(1);
    expect(compareIosAppVersions('1.0.1', '1.0')).toBe(1);
    expect(compareIosAppVersions('1.0', '1.0.0')).toBe(0);
  });

  it('returns an offer only for a newer release of the expected bundle', () => {
    const offer = parseIosAppStoreUpdate({
      results: [{
        bundleId,
        version: '1.1.0',
        trackViewUrl: 'https://apps.apple.com/rw/app/beboss-pos/id123456789',
        releaseNotes: 'Improvements and fixes',
      }],
    }, bundleId, '1.0.0');
    expect(offer?.version).toBe('1.1.0');
    expect(offer?.trackViewUrl).toContain('apps.apple.com');
  });

  it('does not offer an equal or older release', () => {
    expect(parseIosAppStoreUpdate({
      results: [{ bundleId, version: '1.0', trackViewUrl: 'https://apps.apple.com/rw/app/beboss/id123456789' }],
    }, bundleId, '1.0.0')).toBeNull();
  });

  it('rejects links outside the official App Store domain', () => {
    expect(() => parseIosAppStoreUpdate({
      results: [{ bundleId, version: '1.1.0', trackViewUrl: 'https://example.com/app' }],
    }, bundleId, '1.0.0')).toThrow('untrusted listing URL');
  });

  it('uses admin release notes only when version and exact App Store listing match Apple metadata', () => {
    const appleOffer = {
      version: '1.1.0',
      trackViewUrl: 'https://apps.apple.com/rw/app/beboss/id123456789',
      releaseNotes: 'Apple notes',
    };
    const merged = applyIosAdminReleaseMetadata(appleOffer, {
      version: '1.1',
      build: '12',
      storeUrl: 'https://apps.apple.com/rw/app/beboss/id123456789',
      releaseNotes: 'Admin release notes',
    });
    expect(merged?.releaseNotes).toBe('Admin release notes');
    expect(merged?.version).toBe('1.1.0');
  });

  it('fails closed when admin release version or App Store listing does not match', () => {
    const appleOffer = {
      version: '1.1.0',
      trackViewUrl: 'https://apps.apple.com/rw/app/beboss/id123456789',
      releaseNotes: 'Apple notes',
    };
    expect(applyIosAdminReleaseMetadata(appleOffer, {
      version: '1.2.0',
      storeUrl: 'https://apps.apple.com/rw/app/beboss/id123456789',
    })).toBeNull();
    expect(applyIosAdminReleaseMetadata(appleOffer, {
      version: '1.1.0',
      storeUrl: 'https://apps.apple.com/rw/app/another-app/id999999999',
    })).toBeNull();
  });

  it('falls back to Apple metadata when the admin iOS channel is not configured', () => {
    const offer = {
      version: '1.1.0',
      trackViewUrl: 'https://apps.apple.com/rw/app/beboss/id123456789',
      releaseNotes: 'Apple notes',
    };
    expect(applyIosAdminReleaseMetadata(offer, null)).toEqual(offer);
  });
});
