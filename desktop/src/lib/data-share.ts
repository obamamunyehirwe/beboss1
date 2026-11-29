import { mergeSnapshots } from "./snapshot-merge.ts";
import type { Snapshot } from "./types";

export type ShareRecordCounts = {
  branches: number;
  users: number;
  products: number;
  customers: number;
  sales: number;
  saleItems: number;
  customerPayments: number;
  purchases: number;
  stockTransfers: number;
  tombstones: number;
};

export type BranchShareHistoryEntry = {
  nonce: string;
  importedAt: number;
  scope?: string;
  expiresAt?: number;
  recordCount?: number;
  conflictsResolved?: number;
};

export type BranchSharePreview = {
  snapshot: Snapshot;
  mergedSnapshot: Snapshot;
  nonce: string;
  scope: string;
  expiresAt: number;
  incomingCounts: ShareRecordCounts;
  currentCounts: ShareRecordCounts;
  mergedCounts: ShareRecordCounts;
  conflictsResolved: number;
  sourceShop: string;
};

export const BRANCH_SHARE_HISTORY_KEY = "branch-share-imports";
export const BRANCH_SHARE_COLLECTIONS: Array<[keyof ShareRecordCounts, string]> = [
  ["branches", "Branches"],
  ["users", "Staff records"],
  ["products", "Products"],
  ["customers", "Customers"],
  ["sales", "Sales"],
  ["saleItems", "Sale items"],
  ["customerPayments", "Customer payments"],
  ["purchases", "Purchases"],
  ["stockTransfers", "Stock transfers"],
  ["tombstones", "Deletion tombstones"]
];

export function snapshotRecordCounts(snapshot: Snapshot | null): ShareRecordCounts {
  return {
    branches: Array.isArray(snapshot?.branches) ? snapshot.branches.length : 0,
    users: Array.isArray(snapshot?.users) ? snapshot.users.length : 0,
    products: Array.isArray(snapshot?.products) ? snapshot.products.length : 0,
    customers: Array.isArray(snapshot?.customers) ? snapshot.customers.length : 0,
    sales: Array.isArray(snapshot?.sales) ? snapshot.sales.length : 0,
    saleItems: Array.isArray(snapshot?.saleItems) ? snapshot.saleItems.length : 0,
    customerPayments: Array.isArray(snapshot?.customerPayments) ? snapshot.customerPayments.length : 0,
    purchases: Array.isArray(snapshot?.purchases) ? snapshot.purchases.length : 0,
    stockTransfers: Array.isArray(snapshot?.stockTransfers) ? snapshot.stockTransfers.length : 0,
    tombstones: Array.isArray(snapshot?.tombstones) ? snapshot.tombstones.length : 0
  };
}

export function totalShareRecords(counts: ShareRecordCounts): number {
  return BRANCH_SHARE_COLLECTIONS.reduce((sum, [key]) => sum + counts[key], 0);
}

export function formatShareExpiry(value: number): string {
  return value > 0 && Number.isFinite(value) ? new Date(value).toLocaleString() : "Expiry not supplied";
}

export function parseBranchShareHistory(value: string | null): BranchShareHistoryEntry[] {
  if (!value) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("The local DataShare replay history is damaged. Do not import packages until the desktop security store is repaired.");
  }
  if (!Array.isArray(parsed)) throw new Error("The local DataShare replay history has an unsupported format.");
  // Never silently discard a malformed record: doing so could forget a nonce
  // that was already imported and permit a package replay on this installation.
  const entries = parsed.map((item, index): BranchShareHistoryEntry => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("The local DataShare replay history contains an invalid record at position " + index + ".");
    }
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.nonce !== "string" || candidate.nonce.length < 8 || candidate.nonce.length > 128 ||
        typeof candidate.importedAt !== "number" || !Number.isFinite(candidate.importedAt) || candidate.importedAt <= 0) {
      throw new Error("The local DataShare replay history contains an incomplete record at position " + index + ".");
    }
    if (candidate.scope !== undefined && typeof candidate.scope !== "string") {
      throw new Error("The local DataShare replay history contains an invalid scope at position " + index + ".");
    }
    for (const key of ["expiresAt", "recordCount", "conflictsResolved"] as const) {
      const value = candidate[key];
      if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
        throw new Error("The local DataShare replay history contains invalid " + key + " metadata at position " + index + ".");
      }
    }
    return {
      nonce: candidate.nonce,
      importedAt: candidate.importedAt,
      ...(typeof candidate.scope === "string" ? { scope: candidate.scope } : {}),
      ...(typeof candidate.expiresAt === "number" ? { expiresAt: candidate.expiresAt } : {}),
      ...(typeof candidate.recordCount === "number" ? { recordCount: candidate.recordCount } : {}),
      ...(typeof candidate.conflictsResolved === "number" ? { conflictsResolved: candidate.conflictsResolved } : {})
    };
  });
  return entries.slice(-1000);
}

export function buildBranchSharePreview(
  current: Snapshot,
  incoming: Snapshot,
  scope: string,
  expiresAt: number,
  now = Date.now()
): BranchSharePreview {
  if (!current || typeof current !== "object" || !incoming || typeof incoming !== "object" ||
      !incoming.metadata || typeof incoming.metadata !== "object") {
    throw new Error("The incoming DataShare snapshot is incomplete.");
  }
  if (String(incoming.metadata.format ?? "") !== "beboss_branch_datashare_v3") {
    throw new Error("The package format is not supported by the current enterprise DataShare workflow.");
  }

  const nonce = String(incoming.metadata.nonce ?? "").trim();
  if (nonce.length < 8 || nonce.length > 128) {
    throw new Error("The verified branch package is missing its unique replay-protection nonce.");
  }

  const issuedAt = Number(incoming.metadata.issuedAt ?? incoming.metadata.timestamp);
  const validExpiry = Number(expiresAt || incoming.metadata.expiresAt);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0 || issuedAt > now + 5 * 60 * 1000 ||
      !Number.isFinite(validExpiry) || validExpiry <= now ||
      validExpiry - issuedAt > 30 * 24 * 60 * 60 * 1000) {
    throw new Error("The signed branch package has expired or has an invalid issue time.");
  }

  for (const [key] of BRANCH_SHARE_COLLECTIONS) {
    const collection = incoming[key];
    if (!Array.isArray(collection) || collection.length > 25_000) {
      throw new Error("The verified DataShare package is missing or exceeds the safe " + key + " collection limit.");
    }
  }

  const merged = mergeSnapshots(current, incoming);
  return {
    snapshot: incoming,
    mergedSnapshot: merged.snapshot as Snapshot,
    nonce,
    scope: scope.trim() || String(incoming.metadata.branchScopeName ?? "All branches"),
    expiresAt: validExpiry,
    incomingCounts: snapshotRecordCounts(incoming),
    currentCounts: snapshotRecordCounts(current),
    mergedCounts: snapshotRecordCounts(merged.snapshot as Snapshot),
    conflictsResolved: merged.conflictsResolved,
    sourceShop: String(incoming.shopProfile?.shopName ?? "")
  };
}

export function branchShareWasImported(history: readonly BranchShareHistoryEntry[], nonce: string): boolean {
  return history.some((entry) => entry.nonce === nonce);
}

export function appendBranchShareHistory(
  history: readonly BranchShareHistoryEntry[],
  preview: BranchSharePreview,
  importedAt = Date.now()
): BranchShareHistoryEntry[] {
  if (branchShareWasImported(history, preview.nonce)) {
    throw new Error("This signed branch package has already been imported on this desktop installation.");
  }
  const entry: BranchShareHistoryEntry = {
    nonce: preview.nonce,
    importedAt,
    scope: preview.scope,
    expiresAt: preview.expiresAt,
    recordCount: totalShareRecords(preview.incomingCounts),
    conflictsResolved: preview.conflictsResolved
  };
  return [...history, entry].slice(-1000);
}
