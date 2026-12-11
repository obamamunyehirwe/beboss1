import assert from "node:assert/strict";
import test from "node:test";
import { resolveTargetBuild } from "./build-platform.mjs";

test("macOS builds target a DMG on macOS", () => {
  assert.deepEqual(resolveTargetBuild("mac", "darwin"), {
    platform: "darwin",
    label: "macOS",
    bundles: "dmg",
    command: "npm run dist:mac"
  });
});

test("Linux builds AppImage and Debian packages on Linux", () => {
  assert.deepEqual(resolveTargetBuild("linux", "linux"), {
    platform: "linux",
    label: "Linux",
    bundles: "appimage,deb",
    command: "npm run dist:linux"
  });
});

test("macOS packaging rejects Windows hosts with an actionable message", () => {
  assert.throws(
    () => resolveTargetBuild("mac", "win32"),
    /must be built on macOS, not Windows/
  );
});

test("Linux packaging rejects Windows hosts with an actionable message", () => {
  assert.throws(
    () => resolveTargetBuild("linux", "win32"),
    /must be built on Linux, not Windows/
  );
});

test("unknown targets are rejected", () => {
  assert.throws(() => resolveTargetBuild("android", "linux"), /Unknown desktop build target/);
});
