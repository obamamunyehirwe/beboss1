import assert from "node:assert/strict";
import test from "node:test";
import {
  deviceSyncHealth,
  formatSyncAge,
  summarizeDeviceFleet
} from "./sync-operations.ts";

const NOW = Date.UTC(2026, 10, 28, 16, 0, 0);
const ago = (minutes: number) => NOW - minutes * 60 * 1000;

test("device health distinguishes paused, pairing, never-synced and live states", () => {
  assert.equal(deviceSyncHealth({ is_active: false, device_id: "D1", last_synced_at: ago(1) }, NOW).state, "PAUSED");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "", last_synced_at: 0 }, NOW).state, "PENDING_PAIRING");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D2", last_synced_at: 0 }, NOW).state, "NEVER_SYNCED");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D3", last_synced_at: ago(2) }, NOW).state, "HEALTHY");
});

test("sync health boundaries reflect the 15-minute and 2-hour service windows", () => {
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D1", last_synced_at: ago(15) }, NOW).state, "HEALTHY");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D2", last_synced_at: ago(16) }, NOW).state, "DELAYED");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D3", last_synced_at: ago(120) }, NOW).state, "DELAYED");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D4", last_synced_at: ago(121) }, NOW).state, "STALE");
});

test("timestamps accept numeric strings and ISO values and clamp future clocks to zero age", () => {
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D1", last_synced_at: String(ago(30)) }, NOW).state, "DELAYED");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D2", last_synced_at: new Date(ago(180)).toISOString() }, NOW).state, "STALE");
  assert.equal(deviceSyncHealth({ is_active: true, device_id: "D3", last_synced_at: NOW + 60_000 }, NOW).ageMinutes, 0);
  assert.equal(formatSyncAge(null), "Never synced");
  assert.equal(formatSyncAge(0), "Just now");
  assert.equal(formatSyncAge(75), "1h 15m ago");
});

test("fleet totals are mutually consistent and paused devices do not inflate active counts", () => {
  const fleet = summarizeDeviceFleet([
    { id: "healthy", is_active: true, device_id: "D1", last_synced_at: ago(5) },
    { id: "delayed", is_active: true, device_id: "D2", last_synced_at: ago(60) },
    { id: "stale", is_active: true, device_id: "D3", last_synced_at: ago(400) },
    { id: "never", is_active: true, device_id: "D4", last_synced_at: 0 },
    { id: "pending", is_active: true, device_id: "" },
    { id: "paused", is_active: false, device_id: "D6", last_synced_at: ago(20) }
  ], NOW);

  assert.equal(fleet.total, 6);
  assert.equal(fleet.active, 5);
  assert.equal(fleet.paired, 4);
  assert.equal(fleet.paused, 1);
  assert.equal(fleet.healthy, 1);
  assert.equal(fleet.delayed, 1);
  assert.equal(fleet.stale, 1);
  assert.equal(fleet.neverSynced, 1);
  assert.equal(fleet.pendingPairing, 1);
  assert.equal(fleet.needsAttention, 4);
  assert.equal(fleet.oldestSyncAgeMinutes, 400);
});
