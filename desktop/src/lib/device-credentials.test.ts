import assert from "node:assert/strict";
import test from "node:test";
import {
  desktopDeviceCredentialNeedsRefresh,
  isDesktopDeviceCredentialResponse,
  parseDesktopDeviceCredential
} from "./device-credentials.ts";

const NOW = Date.UTC(2026, 10, 29, 15, 0, 0);
const SHOP = "owner_123456789";
const DEVICE = "DESKTOP:123e4567-e89b-42d3-a456-426614174000";
const TOKEN = "a".repeat(64);
function record(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    shopId: SHOP,
    deviceId: DEVICE,
    role: "OWNER",
    accessToken: TOKEN,
    refreshToken: "b".repeat(64),
    accessExpiresAt: NOW + 60 * 60_000,
    refreshExpiresAt: NOW + 30 * 24 * 60 * 60_000,
    ...overrides
  };
}

test("desktop credential parser binds tokens to the exact shop and installation", () => {
  const parsed = parseDesktopDeviceCredential(JSON.stringify(record()), SHOP, DEVICE, NOW);
  assert.equal(parsed?.shopId, SHOP);
  assert.equal(parsed?.deviceId, DEVICE);
  assert.equal(parsed?.role, "OWNER");
  assert.equal(parseDesktopDeviceCredential(JSON.stringify(record()), "another_shop", DEVICE, NOW), null);
  assert.equal(parseDesktopDeviceCredential(JSON.stringify(record()), SHOP, "DESKTOP:not-a-uuid", NOW), null);
});

test("desktop credential parser rejects malformed, expired and implausible tokens", () => {
  assert.equal(parseDesktopDeviceCredential("{bad json", SHOP, DEVICE, NOW), null);
  assert.equal(parseDesktopDeviceCredential(JSON.stringify(record({ accessToken: "short" })), SHOP, DEVICE, NOW), null);
  assert.equal(parseDesktopDeviceCredential(JSON.stringify(record({ refreshExpiresAt: NOW - 1 })), SHOP, DEVICE, NOW), null);
  assert.equal(parseDesktopDeviceCredential(JSON.stringify(record({
    refreshExpiresAt: NOW + 90 * 24 * 60 * 60 * 1000 + 5 * 60 * 1000 + 1
  })), SHOP, DEVICE, NOW), null);
  assert.equal(parseDesktopDeviceCredential(JSON.stringify(record({
    accessExpiresAt: NOW + 24 * 60 * 60 * 1000 + 5 * 60 * 1000 + 1
  })), SHOP, DEVICE, NOW), null);
  assert.equal(parseDesktopDeviceCredential(JSON.stringify(record({ accessExpiresAt: String(NOW + 60 * 60_000) })), SHOP, DEVICE, NOW), null);
});

test("desktop credential refresh threshold prevents expiry during a request", () => {
  const credential = parseDesktopDeviceCredential(JSON.stringify(record()), SHOP, DEVICE, NOW)!;
  assert.equal(desktopDeviceCredentialNeedsRefresh(credential, NOW), false);
  assert.equal(desktopDeviceCredentialNeedsRefresh(credential, NOW + 59 * 60_000), true);
});

test("enrollment response must bind the token pair to this desktop installation", () => {
  const response = record();
  assert.equal(isDesktopDeviceCredentialResponse(response, DEVICE, NOW), true);
  assert.equal(isDesktopDeviceCredentialResponse({ ...response, deviceId: "DESKTOP:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, DEVICE, NOW), false);
  assert.equal(isDesktopDeviceCredentialResponse({ ...response, refreshToken: "invalid" }, DEVICE, NOW), false);
});
