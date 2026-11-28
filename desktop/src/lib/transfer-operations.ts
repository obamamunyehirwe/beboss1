import type { Row } from "./types";

const OPEN_STATUSES = new Set([
  "REQUESTED",
  "IN_TRANSIT",
  "RECEIPT_REQUESTED",
  "CANCEL_REQUESTED"
]);

const HOUR_MS = 60 * 60 * 1000;

function timestamp(value: unknown): number {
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

export function transferAgeHours(transfer: Row, now = Date.now()): number | null {
  const requestedAt = timestamp(transfer.transfer_date) || timestamp(transfer.created_at);
  if (!requestedAt) return null;
  return Math.max(0, Math.floor((now - requestedAt) / HOUR_MS));
}

export type OpenTransferSummary = {
  openTransfers: Row[];
  overdueTransfers: Row[];
  warningTransfers: Row[];
  criticalTransfers: Row[];
  missingTimestamp: Row[];
  oldestAgeHours: number;
};

/** Cancellation requests remain open until a terminal confirms the final transition. */
export function summarizeOpenTransfers(transfers: readonly Row[], now = Date.now()): OpenTransferSummary {
  const openTransfers = transfers.filter((transfer) =>
    OPEN_STATUSES.has(String(transfer.status ?? "").trim().toUpperCase())
  );
  const aged = openTransfers
    .map((transfer) => ({ transfer, ageHours: transferAgeHours(transfer, now) }))
    .filter((item): item is { transfer: Row; ageHours: number } => item.ageHours !== null);

  return {
    openTransfers,
    overdueTransfers: aged.filter((item) => item.ageHours >= 24).map((item) => item.transfer),
    warningTransfers: aged.filter((item) => item.ageHours >= 24 && item.ageHours < 72).map((item) => item.transfer),
    criticalTransfers: aged.filter((item) => item.ageHours >= 72).map((item) => item.transfer),
    missingTimestamp: openTransfers.filter((transfer) => transferAgeHours(transfer, now) === null),
    oldestAgeHours: aged.reduce((oldest, item) => Math.max(oldest, item.ageHours), 0)
  };
}
