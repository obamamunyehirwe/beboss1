import assert from "node:assert/strict";
import test from "node:test";
import { summarizeOpenTransfers, transferAgeHours } from "./transfer-operations.ts";

const NOW = Date.UTC(2026, 10, 28, 16, 0, 0);
const hoursAgo = (hours: number) => NOW - hours * 60 * 60 * 1000;

test("all unresolved transfer states remain open, including cancellation requests", () => {
  const result = summarizeOpenTransfers([
    { id: "requested", status: "REQUESTED", transfer_date: hoursAgo(1) },
    { id: "transit", status: "IN_TRANSIT", transfer_date: hoursAgo(1) },
    { id: "receipt", status: "RECEIPT_REQUESTED", transfer_date: hoursAgo(1) },
    { id: "cancel", status: "CANCEL_REQUESTED", transfer_date: hoursAgo(1) },
    { id: "received", status: "RECEIVED", transfer_date: hoursAgo(100) },
    { id: "cancelled", status: "CANCELLED", transfer_date: hoursAgo(100) }
  ], NOW);
  assert.deepEqual(result.openTransfers.map((item) => item.id), ["requested", "transit", "receipt", "cancel"]);
});

test("24-hour and 72-hour boundaries are classified without double-counting", () => {
  const result = summarizeOpenTransfers([
    { id: "fresh", status: "REQUESTED", transfer_date: hoursAgo(23) },
    { id: "overdue", status: "IN_TRANSIT", transfer_date: hoursAgo(24) },
    { id: "late", status: "RECEIPT_REQUESTED", transfer_date: hoursAgo(71) },
    { id: "critical", status: "CANCEL_REQUESTED", transfer_date: hoursAgo(72) },
    { id: "very-critical", status: "REQUESTED", transfer_date: hoursAgo(120) }
  ], NOW);
  assert.deepEqual(result.warningTransfers.map((item) => item.id), ["overdue", "late"]);
  assert.deepEqual(result.overdueTransfers.map((item) => item.id), ["overdue", "late", "critical", "very-critical"]);
  assert.deepEqual(result.criticalTransfers.map((item) => item.id), ["critical", "very-critical"]);
  assert.equal(result.oldestAgeHours, 120);
});

test("numeric and ISO timestamps are supported while missing timestamps are reported", () => {
  const result = summarizeOpenTransfers([
    { id: "numeric", status: "REQUESTED", transfer_date: String(hoursAgo(30)) },
    { id: "iso", status: "IN_TRANSIT", created_at: new Date(hoursAgo(80)).toISOString() },
    { id: "missing", status: "RECEIPT_REQUESTED" },
    { id: "invalid", status: "CANCEL_REQUESTED", transfer_date: "not-a-date" }
  ], NOW);
  assert.deepEqual(result.warningTransfers.map((item) => item.id), ["numeric"]);
  assert.deepEqual(result.overdueTransfers.map((item) => item.id), ["numeric", "iso"]);
  assert.deepEqual(result.criticalTransfers.map((item) => item.id), ["iso"]);
  assert.deepEqual(result.missingTimestamp.map((item) => item.id), ["missing", "invalid"]);
  assert.equal(transferAgeHours({ transfer_date: "not-a-date" }, NOW), null);
});

test("future-dated transfer requests never appear overdue", () => {
  const result = summarizeOpenTransfers([
    { id: "future", status: "REQUESTED", transfer_date: NOW + 60_000 }
  ], NOW);
  assert.equal(transferAgeHours({ transfer_date: NOW + 60_000 }, NOW), 0);
  assert.equal(result.overdueTransfers.length, 0);
  assert.equal(result.criticalTransfers.length, 0);
});
