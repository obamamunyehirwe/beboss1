export type DesktopDeviceCredential = {
  version: 1;
  shopId: string;
  deviceId: string;
  role: "OWNER";
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
};

const DEVICE_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
const DESKTOP_DEVICE_ID_PATTERN = /^DESKTOP:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseDesktopDeviceCredential(
  value: string | null,
  expectedShopId: string,
  expectedDeviceId: string,
  now = Date.now()
): DesktopDeviceCredential | null {
  if (!value || !expectedShopId || !DESKTOP_DEVICE_ID_PATTERN.test(expectedDeviceId)) return null;
  try {
    const candidate = JSON.parse(value) as Record<string, unknown>;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    const accessExpiresAt = candidate.accessExpiresAt;
    const refreshExpiresAt = candidate.refreshExpiresAt;
    if (
      candidate.version !== 1 ||
      candidate.shopId !== expectedShopId ||
      candidate.deviceId !== expectedDeviceId ||
      candidate.role !== "OWNER" ||
      typeof candidate.accessToken !== "string" ||
      !DEVICE_TOKEN_PATTERN.test(candidate.accessToken) ||
      typeof candidate.refreshToken !== "string" ||
      !DEVICE_TOKEN_PATTERN.test(candidate.refreshToken) ||
      typeof accessExpiresAt !== "number" ||
      typeof refreshExpiresAt !== "number" ||
      !Number.isSafeInteger(accessExpiresAt) ||
      !Number.isSafeInteger(refreshExpiresAt) ||
      accessExpiresAt <= 0 ||
      refreshExpiresAt <= accessExpiresAt ||
      refreshExpiresAt <= now ||
      accessExpiresAt > now + 24 * 60 * 60 * 1000 + 5 * 60 * 1000 ||
      refreshExpiresAt > now + 90 * 24 * 60 * 60 * 1000 + 5 * 60 * 1000
    ) return null;
    return {
      version: 1,
      shopId: expectedShopId,
      deviceId: expectedDeviceId,
      role: "OWNER",
      accessToken: candidate.accessToken,
      refreshToken: candidate.refreshToken,
      accessExpiresAt,
      refreshExpiresAt
    };
  } catch {
    return null;
  }
}

export function desktopDeviceCredentialNeedsRefresh(
  credential: DesktopDeviceCredential,
  now = Date.now(),
  skewMs = 2 * 60 * 1000
): boolean {
  return credential.accessExpiresAt <= now + Math.max(0, skewMs);
}

export function isDesktopDeviceCredentialResponse(
  value: unknown,
  expectedDeviceId: string,
  now = Date.now()
): value is Omit<DesktopDeviceCredential, "version" | "shopId"> & { deviceId: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  const accessExpiresAt = candidate.accessExpiresAt;
  const refreshExpiresAt = candidate.refreshExpiresAt;
  return candidate.deviceId === expectedDeviceId &&
    candidate.role === "OWNER" &&
    typeof candidate.accessToken === "string" && DEVICE_TOKEN_PATTERN.test(candidate.accessToken) &&
    typeof candidate.refreshToken === "string" && DEVICE_TOKEN_PATTERN.test(candidate.refreshToken) &&
    typeof accessExpiresAt === "number" && Number.isSafeInteger(accessExpiresAt) && accessExpiresAt > now &&
    accessExpiresAt <= now + 24 * 60 * 60 * 1000 + 5 * 60 * 1000 &&
    typeof refreshExpiresAt === "number" && Number.isSafeInteger(refreshExpiresAt) && refreshExpiresAt > accessExpiresAt &&
    refreshExpiresAt <= now + 90 * 24 * 60 * 60 * 1000 + 5 * 60 * 1000;
}
