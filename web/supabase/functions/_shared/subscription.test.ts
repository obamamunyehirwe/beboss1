import { assertEquals } from "jsr:@std/assert@1";
import { isShopSubscriptionActive, shopSubscriptionLockMessage } from "./subscription.ts";

Deno.test("only unexpired TRIAL and ACTIVE subscriptions are entitled", () => {
  const now = 1_800_000_000_000;
  assertEquals(isShopSubscriptionActive("TRIAL", now + 1, now), true);
  assertEquals(isShopSubscriptionActive("ACTIVE", now + 1, now), true);
  assertEquals(isShopSubscriptionActive("EXPIRED", now + 1, now), false);
  assertEquals(isShopSubscriptionActive("SUSPENDED", now + 1, now), false);
  assertEquals(isShopSubscriptionActive("CANCELLED", now + 1, now), false);
  assertEquals(isShopSubscriptionActive("UNKNOWN", now + 1, now), false);
});

Deno.test("expired, zero and malformed expiry timestamps fail closed", () => {
  const now = 1_800_000_000_000;
  assertEquals(isShopSubscriptionActive("ACTIVE", now, now), false);
  assertEquals(isShopSubscriptionActive("ACTIVE", 0, now), false);
  assertEquals(isShopSubscriptionActive("TRIAL", Number.NaN, now), false);
  assertEquals(isShopSubscriptionActive("TRIAL", "not-a-date", now), false);
});

Deno.test("renewal message preserves support and recovery context", () => {
  assertEquals(shopSubscriptionLockMessage("SUSPENDED", 0).includes("support"), true);
  assertEquals(shopSubscriptionLockMessage("EXPIRED", 0).includes("pending synchronization"), true);
});
