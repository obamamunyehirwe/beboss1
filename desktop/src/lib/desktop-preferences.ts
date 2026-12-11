export type ResolvedDesktopTheme = "light" | "dark";
export type DesktopThemePreference = ResolvedDesktopTheme | "system";

export const DEFAULT_DESKTOP_THEME_PREFERENCE: DesktopThemePreference = "dark";
export const DEFAULT_DESKTOP_LANGUAGE = "en" as const;

/**
 * Keep first-run consent tied to the setup/privacy schema, not the application
 * release number. Older installations stored the app semver in this key;
 * accept a valid legacy semver once and migrate it to the schema version.
 */
export const INSTALLATION_SETUP_SCHEMA_VERSION = "1";

export function resolveDesktopTheme(
  preference: DesktopThemePreference,
  systemTheme: ResolvedDesktopTheme,
): ResolvedDesktopTheme {
  return preference === "system" ? systemTheme : preference;
}

export function isInstallationSetupCurrent(input: {
  completedAt: string | null;
  completedVersion: string | null;
  privacyConsent: string | null;
}): boolean {
  const { completedAt, completedVersion, privacyConsent } = input;
  if (!completedAt || !privacyConsent?.startsWith("v1:")) return false;

  if (completedVersion === INSTALLATION_SETUP_SCHEMA_VERSION) return true;

  // Previous releases stored values such as "1.4.2" in this field. Treat
  // those completed installations as schema v1 so updating the app does not
  // force the owner through the first-run wizard on every release.
  return INSTALLATION_SETUP_SCHEMA_VERSION === "1" &&
    /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(completedVersion ?? "");
}
