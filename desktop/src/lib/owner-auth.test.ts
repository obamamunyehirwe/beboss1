import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeDesktopOwnerCredentials,
  normalizeDesktopOwnerPassword,
  normalizeOwnerPhoneE164,
} from "./owner-auth.ts";

test("normalizes accepted Rwanda mobile phone formats", () => {
  assert.equal(normalizeOwnerPhoneE164("+250 788 123 456"), "+250788123456");
  assert.equal(normalizeOwnerPhoneE164("0788123456"), "+250788123456");
  assert.equal(normalizeOwnerPhoneE164("788123456"), "+250788123456");
});

test("rejects invalid or non-Rwanda owner phones", () => {
  assert.throws(() => normalizeOwnerPhoneE164("123456789"));
  assert.throws(() => normalizeOwnerPhoneE164("+254712345678"));
  assert.throws(() => normalizeOwnerPhoneE164("+25078812345"));
});

test("normalizes owner username and validates the phone together", () => {
  assert.deepEqual(
    normalizeDesktopOwnerCredentials("  SHOP.Owner  ", "0788123456"),
    { username: "shop.owner", phone: "+250788123456" },
  );
  assert.throws(() => normalizeDesktopOwnerCredentials("x", "0788123456"));
});

test("desktop password accepts current Android owner passwords and rejects weak inputs", () => {
  assert.equal(normalizeDesktopOwnerPassword("  owner123  "), "owner123");
  assert.throws(() => normalizeDesktopOwnerPassword("12345"));
  assert.throws(() => normalizeDesktopOwnerPassword("x".repeat(129)));
});
