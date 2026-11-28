import type { Row } from "./types";

export type DeviceSyncState =
  | "PAUSED"
  | "PENDING_PAIRING"
  | "NEVER_SYNCED"
  | "HEALTHY"
  | "DELAYED"
  | "STALE";

export type DeviceSyncHealth = {
  device: Row;
  state: DeviceSyncState;
  lastSyncedAt: number;
  ageMinutes: number | null;
};

const MINUTE_MS = 60 * 1000;
export const DEVICE_SYNC_HEALTHY_WINDOW_MS = 15 * MINUTE_MS;
export const DEVICE_SYNC_DELAYED_WINDOW_MS = 2 * 60 * MINUTE_MS;

export function syncTimestamp(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
  if (typeof value !== "string") return 0;
  const raw = value.trim();
  if (!raw) return 0;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const numeric = Number(raw);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function deviceSyncHealth(device: Row, now = Date.now()): DeviceSyncHealth {
  const lastSyncedAt = syncTimestamp(device.last_synced_at ?? device.lastSyncedAt);
  if (device.is_active === false) {
    return { device, state: "PAUSED", lastSyncedAt, ageMinutes: lastSyncedAt ? Math.max(0, Math.floor((now - lastSyncedAt) / MINUTE_MS)) : null };
  }
  if (!String(device.device_id ?? device.deviceId ?? "").trim()) {
    return { device, state: "PENDING_PAIRING", lastSyncedAt, ageMinutes: lastSyncedAt ? Math.max(0, Math.floor((now - lastSyncedAt) / MINUTE_MS)) : null };
  }
  if (!lastSyncedAt) return { device, state: "NEVER_SYNCED", lastSyncedAt: 0, ageMinutes: null };

  const ageMinutes = Math.max(0, Math.floor((now - lastSyncedAt) / MINUTE_MS));
  const state: DeviceSyncState = ageMinutes * MINUTE_MS <= DEVICE_SYNC_HEALTHY_WINDOW_MS
    ? "HEALTHY"
    : ageMinutes * MINUTE_MS <= DEVICE_SYNC_DELAYED_WINDOW_MS
      ? "DELAYED"
      : "STALE";
  return { device, state, lastSyncedAt, ageMinutes };
}

export type DeviceFleetSummary = {
  total: number;
  active: number;
  paired: number;
  paused: number;
  pendingPairing: number;
  neverSynced: number;
  healthy: number;
  delayed: number;
  stale: number;
  needsAttention: number;
  oldestSyncAgeMinutes: number;
  records: DeviceSyncHealth[];
  healthyRecords: DeviceSyncHealth[];
  delayedRecords: DeviceSyncHealth[];
  staleRecords: DeviceSyncHealth[];
  neverSyncedRecords: DeviceSyncHealth[];
};

export function summarizeDeviceFleet(devices: readonly Row[], now = Date.now()): DeviceFleetSummary {
  const records = devices.map((device) => deviceSyncHealth(device, now));
  const count = (state: DeviceSyncState) => records.filter((record) => record.state === state).length;
  const active = records.filter((record) => record.state !== "PAUSED");
  const ages = records.map((record) => record.ageMinutes).filter((age): age is number => age !== null);

  return {
    total: records.length,
    active: active.length,
    paired: active.filter((record) => record.state !== "PENDING_PAIRING").length,
    paused: count("PAUSED"),
    pendingPairing: count("PENDING_PAIRING"),
    neverSynced: count("NEVER_SYNCED"),
    healthy: count("HEALTHY"),
    delayed: count("DELAYED"),
    stale: count("STALE"),
    needsAttention: count("DELAYED") + count("STALE") + count("NEVER_SYNCED") + count("PENDING_PAIRING"),
    oldestSyncAgeMinutes: ages.reduce((oldest, age) => Math.max(oldest, age), 0),
    records,
    healthyRecords: records.filter((record) => record.state === "HEALTHY"),
    delayedRecords: records.filter((record) => record.state === "DELAYED"),
    staleRecords: records.filter((record) => record.state === "STALE"),
    neverSyncedRecords: records.filter((record) => record.state === "NEVER_SYNCED")
  };
}

export function formatSyncAge(ageMinutes: number | null): string {
  if (ageMinutes === null) return "Never synced";
  if (ageMinutes < 1) return "Just now";
  if (ageMinutes < 60) return ageMinutes + " min ago";
  const hours = Math.floor(ageMinutes / 60);
  if (hours < 48) return hours + "h " + (ageMinutes % 60) + "m ago";
  return Math.floor(hours / 24) + "d " + (hours % 24) + "h ago";
}
