import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_DESKTOP_LANGUAGE,
  DEFAULT_DESKTOP_THEME_PREFERENCE,
  INSTALLATION_SETUP_SCHEMA_VERSION,
  isInstallationSetupCurrent,
  resolveDesktopTheme,
} from "./desktop-preferences.ts";

test("fresh desktop preferences default to dark appearance and English", () => {
  assert.equal(DEFAULT_DESKTOP_THEME_PREFERENCE, "dark");
  assert.equal(DEFAULT_DESKTOP_LANGUAGE, "en");
});

test("system appearance resolves from the operating-system theme", () => {
  assert.equal(resolveDesktopTheme("system", "light"), "light");
  assert.equal(resolveDesktopTheme("system", "dark"), "dark");
});

test("explicit light and dark preferences override the operating-system theme", () => {
  assert.equal(resolveDesktopTheme("light", "dark"), "light");
  assert.equal(resolveDesktopTheme("dark", "light"), "dark");
});

test("current setup schema requires completion and accepted privacy notice", () => {
  assert.equal(isInstallationSetupCurrent({
    completedAt: "2026-11-29T10:00:00.000Z",
    completedVersion: INSTALLATION_SETUP_SCHEMA_VERSION,
    privacyConsent: "v1:2026-11-29T10:00:00.000Z",
  }), true);
  assert.equal(isInstallationSetupCurrent({
    completedAt: "2026-11-29T10:00:00.000Z",
    completedVersion: INSTALLATION_SETUP_SCHEMA_VERSION,
    privacyConsent: null,
  }), false);
});

test("legacy completed app versions migrate without repeating first-run setup", () => {
  assert.equal(isInstallationSetupCurrent({
    completedAt: "2026-11-29T10:00:00.000Z",
    completedVersion: "1.4.2",
    privacyConsent: "v1:2026-11-29T10:00:00.000Z",
  }), true);
});

test("missing, incomplete, or unknown setup metadata requires setup", () => {
  const consent = "v1:2026-11-29T10:00:00.000Z";
  assert.equal(isInstallationSetupCurrent({ completedAt: null, completedVersion: "1", privacyConsent: consent }), false);
  assert.equal(isInstallationSetupCurrent({ completedAt: "2026-11-29", completedVersion: null, privacyConsent: consent }), false);
  assert.equal(isInstallationSetupCurrent({ completedAt: "2026-11-29", completedVersion: "future-format", privacyConsent: consent }), false);
});
