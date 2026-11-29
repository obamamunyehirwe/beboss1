#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const authUi = read("desktop/src/components/AuthScreen.tsx");
const cloud = read("desktop/src/lib/cloud.ts");
const ownerNormalizer = read("desktop/src/lib/owner-auth.ts");
const server = read("web/supabase/functions/beboss-desktop/index.ts");
const app = read("desktop/src/App.tsx");
const failures = [];

function fail(message) {
  failures.push(message);
}

for (const [field, label] of [
  ["username", "shop owner username"],
  ["phone", "registered shop phone"],
  ["password", "shop owner password"],
]) {
  if (!authUi.includes("value={" + field + "}") ||
      !authUi.includes(field + "Label")) {
    fail("The desktop sign-in form must collect the " + label + ".");
  }
}

if (!authUi.includes("onSubmit={handleSignIn}") ||
    !authUi.includes("signInOwnerWithPassword(owner, password)")) {
  fail("The desktop form must submit username, registered phone and password to password authentication.");
}

const forbidden = [
  "requestOwnerOtp",
  "verifyOwnerOtp",
  "setOwnerPassword",
  "sendSetupCode",
  "verifySetupCode",
  "saveNewPassword",
  "one-time-code",
  "request-desktop-owner-otp",
];
for (const token of forbidden) {
  if (authUi.includes(token)) fail("The desktop sign-in UI must not contain OTP/password-setup flow: " + token);
  if (cloud.includes(token)) fail("The desktop cloud client must not contain OTP/password-setup flow: " + token);
}

if (!cloud.includes("authClient.auth.signInWithPassword({") ||
    !cloud.includes("phone: normalized.phone") ||
    !cloud.includes("password: secret")) {
  fail("Desktop authentication must use Supabase phone + password credentials.");
}

const signInStart = cloud.indexOf("export async function signInOwnerWithPassword(");
const signInEnd = cloud.indexOf("export async function callDesktopApi", signInStart);
const signInImplementation = signInStart >= 0 && signInEnd > signInStart
  ? cloud.slice(signInStart, signInEnd)
  : "";
const localSignOut = signInImplementation.indexOf('authClient.auth.signOut({ scope: "local" })');
const passwordAttempt = signInImplementation.indexOf("authClient.auth.signInWithPassword({");
if (localSignOut < 0 || passwordAttempt < 0 || localSignOut > passwordAttempt ||
    !signInImplementation.includes("let signedInPhone =") ||
    !signInImplementation.includes("catch {")) {
  fail("A new sign-in must clear the previous local session and sign out on malformed or mismatched Auth phone identity.");
}

if (!ownerNormalizer.includes("normalizeDesktopOwnerCredentials") ||
    !ownerNormalizer.includes("normalizeOwnerPhoneE164") ||
    !ownerNormalizer.includes("normalizeDesktopOwnerPassword")) {
  fail("Username, Rwanda phone and password must be normalized/validated before authentication.");
}

const passwordHelperStart = server.indexOf("function validatedJwtPasswordAuthTimeSeconds(");
const passwordHelperEnd = server.indexOf("\nfunction ", passwordHelperStart + 1);
const passwordHelper = passwordHelperStart >= 0
  ? server.slice(passwordHelperStart, passwordHelperEnd > passwordHelperStart ? passwordHelperEnd : server.length)
  : "";
if (!passwordHelper.includes("claims.amr") ||
    !/methods\[0\]/.test(passwordHelper) ||
    !/latest\.method\).*password/.test(passwordHelper)) {
  fail("New desktop enrollment must verify that the newest signed Supabase JWT method is password.");
}

const enrollStart = server.indexOf('if (action === "bootstrap" || action === "register_desktop")');
const enrollEnd = server.indexOf('if (action === "save_snapshot")', enrollStart);
const enroll = enrollStart >= 0 && enrollEnd > enrollStart ? server.slice(enrollStart, enrollEnd) : "";
if (!enroll.includes("validatedJwtPasswordAuthTimeSeconds(req)") ||
    !enroll.includes("passwordAuthTime > nowSeconds + 60") ||
    !enroll.includes("nowSeconds - passwordAuthTime > 15 * 60")) {
  fail("First-time desktop enrollment must require a password-authenticated session no older than 15 minutes.");
}
if (enroll.includes("validatedJwtAuthTimeSeconds") || enroll.includes("fresh owner SMS verification")) {
  fail("New desktop enrollment must not be gated by an SMS/OTP-authenticated session.");
}

const ownerStart = server.indexOf("async function requireOwner(");
const ownerEnd = server.indexOf("\nasync function getShopDataShareSecret", ownerStart);
const ownerGuard = ownerStart >= 0 && ownerEnd > ownerStart ? server.slice(ownerStart, ownerEnd) : "";
for (const required of [
  "userClient.auth.getUser(token)",
  "user.phone_confirmed_at",
  'normalizePhone(text(user.phone)) !== normalizePhone(phone)',
  '.eq("id", shopId)',
  'text(shop.owner_username).trim().toLowerCase() !== username',
  'normalizePhone(text(shop.owner_phone)) !== normalizePhone(phone)',
  'from("shop_owner_memberships")',
]) {
  if (!ownerGuard.includes(required)) fail("The server owner guard is missing its shared-shop identity check: " + required);
}

const authenticatedStart = app.indexOf("async function authenticated(");
const authenticatedEnd = app.indexOf("async function confirmDeviceRegistration", authenticatedStart);
const authenticated = authenticatedStart >= 0 && authenticatedEnd > authenticatedStart
  ? app.slice(authenticatedStart, authenticatedEnd)
  : "";
if (!authenticated.includes("e instanceof OwnerAuthorizationError") ||
    (authenticated.split("invalidateOwnerAuthorization()").length - 1) < 2) {
  fail("Rejected shop-owner or device authorization must clear the authenticated session and stored owner identity.");
}

if (failures.length) {
  for (const message of failures) console.error("[desktop-password-only-auth] " + message);
  process.exit(1);
}

console.log("[desktop-password-only-auth] Passed: desktop UI uses username + registered phone + password only; server verifies the same shop owner and recent password authentication for new desktop enrollment.");
