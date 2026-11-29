import assert from "node:assert/strict";
import test from "node:test";
import {
  appendBranchShareHistory,
  branchShareWasImported,
  buildBranchSharePreview,
  parseBranchShareHistory,
  snapshotRecordCounts,
  totalShareRecords
} from "./data-share.ts";
import type { Snapshot } from "./types";

const NOW = Date.UTC(2026, 10, 28, 16, 0, 0);
function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    metadata: { schemaVersion: 3, timestamp: NOW, format: "beboss_branch_datashare_v3", nonce: "nonce-12345678", issuedAt: NOW - 1000, expiresAt: NOW + 60 * 60_000 },
    shopProfile: { shopName: "Example shop" },
    products: [], customers: [], sales: [], saleItems: [], customerPayments: [],
    purchases: [], stockTransfers: [], branches: [], users: [], tombstones: [],
    ...overrides
  };
}

test("DataShare preview produces collection counts and a non-destructive conflict-safe merge", () => {
  const current = snapshot({ products: [{ id: "p1", name: "Current", hlcTimestamp: 10 }] });
  const incoming = snapshot({
    metadata: { ...snapshot().metadata, nonce: "incoming-nonce-1234" },
    products: [
      { id: "p1", name: "Newer", hlcTimestamp: 20 },
      { id: "p2", name: "Incoming", hlcTimestamp: 21 }
    ],
    sales: [{ id: "sale-1" }]
  });
  const preview = buildBranchSharePreview(current, incoming, "Downtown", NOW + 60 * 60_000, NOW);

  assert.equal(preview.scope, "Downtown");
  assert.equal(preview.incomingCounts.products, 2);
  assert.equal(preview.incomingCounts.sales, 1);
  assert.equal(preview.currentCounts.products, 1);
  assert.equal(preview.mergedCounts.products, 2);
  assert.equal(preview.mergedSnapshot.products.find((row) => row.id === "p1")?.name, "Newer");
  assert.equal(current.products[0].name, "Current");
  assert.equal(preview.nonce, "incoming-nonce-1234");
  assert.equal(preview.conflictsResolved, 1);
});

test("DataShare preview rejects bad format, malformed collections and expired packages", () => {
  const current = snapshot();
  assert.throws(() => buildBranchSharePreview(current, snapshot({ metadata: { format: "unknown" } }), "All", NOW + 1000, NOW), /format/);
  assert.throws(() => buildBranchSharePreview(current, snapshot({ products: null as unknown as Snapshot["products"] }), "All", NOW + 1000, NOW), /products/);
  assert.throws(() => buildBranchSharePreview(current, snapshot(), "All", NOW - 1, NOW), /expired/);
  assert.throws(() => buildBranchSharePreview(current, snapshot({ metadata: { ...snapshot().metadata, nonce: "short" } }), "All", NOW + 1000, NOW), /nonce/);
});

test("secure DataShare history reads legacy rows and prevents nonce replay", () => {
  const history = parseBranchShareHistory(JSON.stringify([{ nonce: "legacy-nonce-123", importedAt: NOW }]));
  assert.equal(history.length, 1);
  assert.equal(branchShareWasImported(history, "legacy-nonce-123"), true);
  assert.equal(branchShareWasImported(history, "new-nonce-12345"), false);
  assert.throws(() => parseBranchShareHistory("{bad json"), /damaged/);
  assert.throws(() => parseBranchShareHistory(JSON.stringify({ nope: true })), /unsupported/);
  assert.throws(
    () => parseBranchShareHistory(JSON.stringify([
      { nonce: "valid-nonce-123", importedAt: NOW },
      { nonce: "broken" }
    ])),
    /incomplete record/
  );
});

test("confirmed imports produce bounded audit-safe history without package payloads", () => {
  const incoming = snapshot({ metadata: { ...snapshot().metadata, nonce: "audit-nonce-12345" }, products: [{ id: "p1" }] });
  const preview = buildBranchSharePreview(snapshot(), incoming, "Main Store", NOW + 60_000, NOW);
  const history = appendBranchShareHistory([], preview, NOW + 10);
  assert.equal(history.length, 1);
  assert.equal(history[0].recordCount, totalShareRecords(snapshotRecordCounts(incoming)));
  assert.equal(history[0].conflictsResolved, preview.conflictsResolved);
  assert.equal("snapshot" in history[0], false);
  assert.throws(() => appendBranchShareHistory(history, preview, NOW + 20), /already been imported/);
});

test("DataShare history keeps only the newest thousand replay records", () => {
  const preview = buildBranchSharePreview(snapshot(), snapshot({ metadata: { ...snapshot().metadata, nonce: "bound-nonce-123456" } }), "All", NOW + 60_000, NOW);
  const existing = Array.from({ length: 1000 }, (_, index) => ({ nonce: "historic-" + index + "-nonce", importedAt: NOW }));
  const result = appendBranchShareHistory(existing, preview, NOW + 1);
  assert.equal(result.length, 1000);
  assert.equal(result[999].nonce, "bound-nonce-123456");
});
