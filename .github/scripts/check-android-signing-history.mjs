import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "buffer" })
  .toString("utf8")
  .split("\0")
  .filter(Boolean);
const forbidden = tracked.filter((path) => /\.(?:keystore|jks|p12|pfx)$/i.test(path));
if (forbidden.length) {
  throw new Error("Private Android signing material must never be tracked: " + forbidden.join(", "));
}

const purge = readFileSync(".github/workflows/purge-android-keystore-history.yml", "utf8");
const publisher = readFileSync("scripts/publish-android-signing-secrets.ps1", "utf8");
const trigger = purge.split("\njobs:", 1)[0];
if (!trigger.includes("workflow_dispatch:") || /^\s*(?:push|pull_request|schedule):/m.test(trigger)) {
  throw new Error("The destructive history rewrite must remain manual-only.");
}
for (const required of [
  "ROTATED_AND_READY_FOR_ALL_REF_REWRITE",
  "contents: write",
  "release.keystore",
  "--strip-blobs-with-ids",
  "git fetch origin '+refs/heads/*:refs/heads/*'",
  "git push --atomic",
  "force-with-lease",
  "git ls-remote --heads --tags origin",
  "An exposed keystore blob is still reachable after publishing",
]) {
  if (!purge.includes(required)) throw new Error("History purge workflow is missing guard: " + required);
}
for (const secret of [
  "ANDROID_RELEASE_KEYSTORE_BASE64",
  "ANDROID_RELEASE_STORE_PASSWORD",
  "ANDROID_RELEASE_KEY_PASSWORD",
  "ANDROID_RELEASE_KEY_ALIAS",
  "ANDROID_RELEASE_CERT_SHA256",
]) {
  if (!publisher.includes(secret)) throw new Error("Signing secret publisher is missing: " + secret);
}
for (const required of ["RedirectStandardInput", "StandardInput.Write", "StandardInput.Close", "HasPrivateKey"]) {
  if (!publisher.includes(required)) throw new Error("Signing secret publisher is missing protected input/certificate check: " + required);
}
if (publisher.includes("--body")) throw new Error("Signing secrets must not be supplied through CLI body arguments.");
console.log("Android signing material tracking, guarded all-ref purge, and protected secret publisher checks passed.");
