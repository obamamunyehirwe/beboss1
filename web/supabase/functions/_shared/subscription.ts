export type ShopSubscriptionState = "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";

export function isShopSubscriptionActive(
  status: unknown,
  expiresAt: unknown,
  now = Date.now()
): boolean {
  const normalized = String(status ?? "").trim().toUpperCase();
  const expiry = Number(expiresAt);
  return (normalized === "TRIAL" || normalized === "ACTIVE") &&
    Number.isFinite(expiry) && expiry > 0 &&
    Number.isFinite(now) && expiry > now;
}

export function shopSubscriptionLockMessage(status: unknown, expiresAt: unknown, now = Date.now()): string {
  const normalized = String(status ?? "").trim().toUpperCase();
  if (normalized === "SUSPENDED") {
    return "This BeBoss subscription is suspended. Contact the registered owner or BeBoss support.";
  }
  if (normalized === "TRIAL" || normalized === "ACTIVE") {
    const expiry = Number(expiresAt);
    if (Number.isFinite(expiry) && expiry > now) {
      return "An active BeBoss subscription is required for this operation.";
    }
  }
  return "The four-day BeBoss trial or paid subscription has expired. Renew the shop subscription to resume business operations. Your existing business data and pending synchronization records are retained.";
}
