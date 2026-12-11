import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity, AlertTriangle, BarChart3, Bell, Building2, Briefcase, Check, ChevronDown,
  ClipboardList, CreditCard, Database, Download, Home, LayoutDashboard, LoaderCircle, LogOut, Menu,
  Package, RefreshCw, Search, Settings, ShieldCheck, ShoppingCart, Smartphone, Truck, UserRound,
  Users, Warehouse, Wallet, X, Zap, Languages, ShieldAlert
} from "lucide-react";
import { callDesktopApi, ensureDesktopDeviceCredential, signOut, subscribeToShopChanges, OwnerAuthorizationError, DeviceFeeConfirmationRequired, type OwnerCredentials } from "./lib/cloud";
import { BrowserRuntimeNotice } from "./components/BrowserRuntimeNotice";
import { ensureSnapshot, errorText, isToday, n, rows, s } from "./lib/format";
import { mergeSnapshots } from "./lib/snapshot-merge";
import { parseDesktopUpdateOffer, type DesktopUpdateOffer } from "./lib/desktop-update";
import { resolveDesktopNavigationShortcut } from "./lib/desktop-keyboard-shortcuts";
import { DEFAULT_DESKTOP_LANGUAGE, DEFAULT_DESKTOP_THEME_PREFERENCE, INSTALLATION_SETUP_SCHEMA_VERSION, isInstallationSetupCurrent, resolveDesktopTheme, type ResolvedDesktopTheme } from "./lib/desktop-preferences";
import type { CloudState, DesktopPreferences, LanSyncResult, NavKey, ReceiptPayload, RestorePreview, Row, Snapshot } from "./lib/types";
import { AuthScreen, type AuthEntryMode } from "./components/AuthScreen";
import { DeviceRestorePrompt } from "./components/DeviceRestorePrompt";
import { DeviceRegistrationPrompt } from "./components/DeviceRegistrationPrompt";
import { ReceiptPreview } from "./components/ReceiptPreview";
import { LoginHint } from "./components/ui";
import { OverviewPage } from "./components/screens/OverviewPage";
import { CheckoutPage } from "./components/screens/CheckoutPage";
import { ProductsPage } from "./components/screens/ProductsPage";
import { SalesPage } from "./components/screens/SalesPage";
import { CustomersPage } from "./components/screens/CustomersPage";
import { PurchasesPage } from "./components/screens/PurchasesPage";
import { ReportsPage } from "./components/screens/ReportsPage";
import { FinanceControlPage } from "./components/screens/FinanceControlPage";
import { BranchesPage } from "./components/screens/BranchesPage";
import { StaffPage } from "./components/screens/StaffPage";
import { DevicesPage } from "./components/screens/DevicesPage";
import { TransfersPage } from "./components/screens/TransfersPage";
import { BillingPage } from "./components/screens/BillingPage";
import { DiagnosticsPage } from "./components/screens/DiagnosticsPage";
import { QnxDevelopmentPage } from "./components/screens/QnxDevelopmentPage";
import { SyncHubPage } from "./components/screens/SyncHubPage";
import { OwnerAccessPage } from "./components/screens/OwnerAccessPage";
import { AdminConsolePage } from "./components/screens/AdminConsolePage";
import { BackupPage } from "./components/screens/BackupPage";
import { SettingsPage } from "./components/screens/SettingsPage";
import { WelcomePage } from "./components/screens/WelcomePage";
import { ManagementPage } from "./components/screens/ManagementPage";
import { LandingPage } from "./components/LandingPage";
import { CommandPalette } from "./components/CommandPalette";
import { SetupWizard } from "./components/SetupWizard";
import { NotificationBell, NotificationBridge, NotificationToasts } from "./components/notifications/NotificationCenter";
import { applyDesktopLanguage, DESKTOP_LANGUAGES } from "./lib/i18n";
import { parseAcceptedSnapshotMarker, shouldPromptForRemoteRestore } from "./lib/device-restore";
import type { StaffUpdate } from "./components/screens/StaffPage";
import {
  callDesktopStaffAction, createDesktopBranchCashierInvite, isDesktopStaffSnapshot,
  type DesktopStaffSession
} from "./lib/staff-device-auth";

function isDesktopInstallId(value: string) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function hasBusinessData(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  return ["products", "customers", "sales", "saleItems", "customerPayments", "purchases", "stockTransfers", "branches", "users"]
    .some((key) => Array.isArray(data[key]) && (data[key] as unknown[]).length > 0);
}
function createEmptySnapshot(): Snapshot {
  return {
    metadata: { schemaVersion: 3, timestamp: 0, exportedBy: "BeBoss Desktop" },
    shopProfile: {},
    products: [], customers: [], sales: [], saleItems: [], customerPayments: [],
    purchases: [], stockTransfers: [], branches: [], users: [], tombstones: []
  };
}

function desktopStorageScope(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "-").slice(0, 100) || "default";
}

const DEFAULT_DESKTOP_PREFERENCES: DesktopPreferences = {
  theme: DEFAULT_DESKTOP_THEME_PREFERENCE, density: "comfortable", accent: "orange", defaultView: "welcome",
  language: DEFAULT_DESKTOP_LANGUAGE, autoSync: true, refreshMinutes: 5, reducedMotion: false
};

function normalizeDesktopPreferences(value: unknown): DesktopPreferences {
  const saved = value && typeof value === "object" ? value as Partial<DesktopPreferences> : {};
  const themes = ["dark", "light", "system"];
  const densities = ["comfortable", "compact"];
  const accents = ["orange", "blue", "green"];
  const views = ["welcome", "overview", "management"];
  const refreshIntervals = [0, 1, 5, 15];
  const languages = ["en", "rw", "fr", "sw"];
  return {
    language: languages.includes(String(saved.language)) ? saved.language as DesktopPreferences["language"] : DEFAULT_DESKTOP_PREFERENCES.language,
    theme: themes.includes(String(saved.theme)) ? saved.theme as DesktopPreferences["theme"] : DEFAULT_DESKTOP_PREFERENCES.theme,
    density: densities.includes(String(saved.density)) ? saved.density as DesktopPreferences["density"] : DEFAULT_DESKTOP_PREFERENCES.density,
    accent: accents.includes(String(saved.accent)) ? saved.accent as DesktopPreferences["accent"] : DEFAULT_DESKTOP_PREFERENCES.accent,
    defaultView: views.includes(String(saved.defaultView)) ? saved.defaultView as DesktopPreferences["defaultView"] : DEFAULT_DESKTOP_PREFERENCES.defaultView,
    autoSync: typeof saved.autoSync === "boolean" ? saved.autoSync : DEFAULT_DESKTOP_PREFERENCES.autoSync,
    refreshMinutes: refreshIntervals.includes(Number(saved.refreshMinutes)) ? Number(saved.refreshMinutes) as DesktopPreferences["refreshMinutes"] : DEFAULT_DESKTOP_PREFERENCES.refreshMinutes,
    reducedMotion: typeof saved.reducedMotion === "boolean" ? saved.reducedMotion : DEFAULT_DESKTOP_PREFERENCES.reducedMotion
  };
}

const NAV: { id: NavKey; label: string; icon: typeof LayoutDashboard; group: string }[] = [
  { id: "welcome", label: "Welcome", icon: Home, group: "Workspace" },
  { id: "overview", label: "Overview", icon: LayoutDashboard, group: "Workspace" },
  { id: "management", label: "Management center", icon: Briefcase, group: "Workspace" },
  { id: "checkout", label: "Point of sale", icon: ShoppingCart, group: "Workspace" },
  { id: "products", label: "Inventory", icon: Package, group: "Operations" },
  { id: "sales", label: "Sales ledger", icon: ClipboardList, group: "Operations" },
  { id: "customers", label: "Customers & credit", icon: Users, group: "Operations" },
  { id: "purchases", label: "Purchasing", icon: Truck, group: "Operations" },
  { id: "reports", label: "Reports & insights", icon: BarChart3, group: "Intelligence" },
  { id: "finance", label: "Financial control", icon: Wallet, group: "Intelligence" },
  { id: "branches", label: "Branches", icon: Building2, group: "Organization" },
  { id: "staff", label: "Staff access", icon: UserRound, group: "Organization" },
  { id: "devices", label: "POS terminals", icon: Smartphone, group: "Organization" },
  { id: "transfers", label: "Stock transfers", icon: Warehouse, group: "Organization" },
  { id: "billing", label: "Subscription", icon: CreditCard, group: "Administration" },
  { id: "diagnostics", label: "System diagnostics", icon: Activity, group: "Administration" },
  { id: "qnx", label: "QNX Development Center", icon: Activity, group: "Administration" },
  { id: "sync", label: "Sync hub", icon: RefreshCw, group: "Administration" },
  { id: "admin", label: "Owner access", icon: ShieldCheck, group: "Administration" },
  { id: "masterAdmin", label: "Master Admin Console", icon: ShieldAlert, group: "Administration" },
  { id: "backup", label: "Backup & recovery", icon: Database, group: "Administration" },
  { id: "settings", label: "Shop settings", icon: Settings, group: "Administration" }
];

type DeviceFeePromptState = {
  credentials: OwnerCredentials;
  installationId: string;
  platform: string;
  monthlyAddonRwf: number;
};

function NativeDesktopApp() {
  const [startupReady, setStartupReady] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  const [authMode, setAuthMode] = useState<AuthEntryMode>("OWNER");
  const [owner, setOwner] = useState<OwnerCredentials | null>(null);
  const [staffSession, setStaffSession] = useState<DesktopStaffSession | null>(null);
  const [cloud, setCloud] = useState<CloudState | null>(null);
  const [view, setView] = useState<NavKey>("welcome");
  const [preferences, setPreferences] = useState<DesktopPreferences>(DEFAULT_DESKTOP_PREFERENCES);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [desktopUpdateOffer, setDesktopUpdateOffer] = useState<DesktopUpdateOffer | null>(null);
  const [desktopUpdateError, setDesktopUpdateError] = useState("");
  const [dismissedDesktopUpdateVersion, setDismissedDesktopUpdateVersion] = useState("");
  const [checkingDesktopUpdate, setCheckingDesktopUpdate] = useState(false);
  const [startingDesktopUpdate, setStartingDesktopUpdate] = useState(false);
  const [deviceId, setDeviceId] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptPayload | null>(null);
  const [restorePreview, setRestorePreview] = useState<RestorePreview | null>(null);
  const [restoreCredentials, setRestoreCredentials] = useState<OwnerCredentials | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [deviceFeePrompt, setDeviceFeePrompt] = useState<DeviceFeePromptState | null>(null);
  const [deviceFeeBusy, setDeviceFeeBusy] = useState(false);
  const [deviceFeeError, setDeviceFeeError] = useState("");
  const syncProbeRef = useRef({ ownerKey: "", managementVersion: "", snapshotUpdatedAt: 0, inFlight: false });
  const [systemTheme, setSystemTheme] = useState<ResolvedDesktopTheme>(() =>
    window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  );
  const effectiveTheme = resolveDesktopTheme(preferences.theme, systemTheme);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleThemeChange = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? "dark" : "light");
    setSystemTheme(mediaQuery.matches ? "dark" : "light");
    mediaQuery.addEventListener("change", handleThemeChange);
    return () => mediaQuery.removeEventListener("change", handleThemeChange);
  }, []);

  const desktopUpdateCheckInFlight = useRef(false);
  const lastDesktopUpdateCheckAt = useRef(0);
  const checkForDesktopUpdate = useCallback(async (showResult = false) => {
    const now = Date.now();
    const updateCheckIntervalMs = 5 * 60 * 1000;
    if (!isTauri() || desktopUpdateCheckInFlight.current) return;
    if (!showResult && now - lastDesktopUpdateCheckAt.current < updateCheckIntervalMs) return;
    desktopUpdateCheckInFlight.current = true;
    setCheckingDesktopUpdate(true);
    setDesktopUpdateError("");
    try {
      const userAgent = navigator.userAgent;
      const platform = /Windows/i.test(userAgent) ? "windows"
        : /Mac OS X|Macintosh/i.test(userAgent) ? "macos"
        : /Linux/i.test(userAgent) ? "linux" : null;
      if (!platform) throw new Error("This desktop platform is not supported by the update service.");

      const endpoint = new URL("https://beboss.rw/api/public/desktop-release/latest");
      endpoint.searchParams.set("platform", platform);
      endpoint.searchParams.set("current", window.beBossDesktop.version);
      const response = await fetch(endpoint, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (response.status === 204) {
        lastDesktopUpdateCheckAt.current = Date.now();
        setDesktopUpdateOffer(null);
        if (showResult) setNotice("BeBoss Desktop is up to date.");
        return;
      }
      if (!response.ok) throw new Error("The desktop release service returned HTTP " + response.status + ".");
      const offer = parseDesktopUpdateOffer(await response.json(), window.beBossDesktop.version, platform);
      lastDesktopUpdateCheckAt.current = Date.now();
      setDesktopUpdateOffer(offer && (showResult || dismissedDesktopUpdateVersion !== offer.version) ? offer : null);
      if (showResult) {
        setNotice(offer
          ? "BeBoss Desktop " + offer.version + " is available. Download the signed installer to update."
          : "BeBoss Desktop is up to date.");
      }
    } catch (error) {
      // Permit one retry after a brief cool-down when a startup check fails
      // because the user is offline or the public release service is down.
      lastDesktopUpdateCheckAt.current = Date.now() - (5 * 60 * 1000 - 30 * 1000);
      const message = errorText(error);
      if (showResult) setDesktopUpdateError(message);
      else console.warn("[BeBoss desktop updater] Automatic update check could not complete.", message);
    } finally {
      desktopUpdateCheckInFlight.current = false;
      setCheckingDesktopUpdate(false);
    }
  }, [dismissedDesktopUpdateVersion]);

  async function startDesktopUpdate(offer: DesktopUpdateOffer) {
    setStartingDesktopUpdate(true);
    setDesktopUpdateError("");
    try {
      await window.beBossDesktop.installDesktopUpdate({
        downloadUrl: offer.downloadUrl,
        fileName: offer.fileName,
        sha256: offer.sha256,
        sizeBytes: offer.sizeBytes
      });
      setDesktopUpdateOffer(null);
      if (offer.platform === "windows") {
        setNotice(
          "The BeBoss Desktop " + offer.version + " installer passed Authenticode and SHA-256 checks and has started. Follow the installer prompts to upgrade this installation in place. Do not uninstall BeBoss; your encrypted shop data, credentials and pending sync work are preserved."
        );
      } else if (offer.platform === "macos") {
        setNotice(
          "The BeBoss Desktop " + offer.version + " disk image passed SHA-256 and macOS Gatekeeper checks and is open. Quit BeBoss, drag the new BeBoss app into Applications and choose Replace. Do not uninstall first; your app data and credentials remain in the existing user data container."
        );
      } else {
        setNotice(
          "The BeBoss Desktop " + offer.version + " AppImage passed size and SHA-256 checks. BeBoss has staged an atomic replacement beside the current AppImage; close this app to finish the update and relaunch the new version. Do not uninstall or delete application data."
        );
      }
    } catch (error) {
      setDesktopUpdateError(errorText(error));
    } finally {
      setStartingDesktopUpdate(false);
    }
  }

  async function saveCache(credentials: OwnerCredentials, data: CloudState) {
    try {
      await window.beBossDesktop.secureStore.set("shop-cache:" + credentials.username, JSON.stringify({
        savedAt: Date.now(), shop: data.shop, owner: data.owner, snapshot: data.snapshot,
        snapshotUpdatedAt: data.snapshotUpdatedAt, verifiedChunks: data.verifiedChunks,
        payments: data.payments, codes: data.codes, devices: data.devices, branches: data.branches,
        transfers: data.transfers, staff: data.staff, announcements: data.announcements, serverTime: data.serverTime
      }));
    } catch (e) { console.warn("Encrypted cache could not be updated", e); }
  }

  async function invalidateOwnerAuthorization() {
    await signOut().catch(() => undefined);
    await window.beBossDesktop.secureStore.remove("owner-identity").catch(() => false);
    setOwner(null); setCloud(null); setOffline(false); setShowAuth(true);
    setError("Owner authorization is no longer valid. Sign in again with the registered shop username, phone and password before opening cached shop data.");
  }

  async function bootstrap(credentials: OwnerCredentials, showBusy = true, confirmDeviceFee = false) {
    if (showBusy) setBusy(true);
    setError(""); setNotice("");
    try {
      let installationId = deviceId;
      if (!installationId) installationId = await window.beBossDesktop.getDeviceId().catch(() => "");
      if (!isDesktopInstallId(installationId)) {
        throw new Error("This desktop installation could not create a persistent device identity. Restart BeBoss and retry.");
      }
      if (installationId !== deviceId) setDeviceId(installationId);
      const userAgent = navigator.userAgent;
      const platform = /Windows/i.test(userAgent) ? "Windows" : /Mac OS X|Macintosh/i.test(userAgent) ? "macOS" : /Linux/i.test(userAgent) ? "Linux" : "Desktop";
      await ensureDesktopDeviceCredential(credentials, installationId, "BeBoss Desktop · " + platform);
      const response = await callDesktopApi<CloudState & { ok: true; desktopDevice: Row }>(
        "bootstrap",
        credentials,
        { deviceId: installationId, deviceName: "BeBoss Desktop · " + platform, ...(confirmDeviceFee ? { confirmDeviceFee: true } : {}) }
      );
      const shopSyncKey = s(response.shop?.id);
      if (!shopSyncKey) {
        throw new Error("BeBoss Cloud did not return a registered shop identity. Local sync data was not opened.");
      }
      const pending = await window.beBossDesktop.local.pending(shopSyncKey);
      let next = { ...response, snapshot: ensureSnapshot(response.snapshot) } as CloudState;
      const serverSubscriptionStatus = s(response.shop?.subscription_status).trim().toUpperCase();
      const serverSubscriptionExpiry = n(response.shop?.subscription_expires_at);
      const serverEntitled = (serverSubscriptionStatus === "TRIAL" || serverSubscriptionStatus === "ACTIVE") &&
        serverSubscriptionExpiry > Date.now();
      if (pending.length && serverEntitled) {
        // A phone-to-desktop LAN recovery can be queued while the cloud is
        // unreachable and the cloud has never received a snapshot. Merge that
        // full-shop payload against an empty tenant snapshot, then use the same
        // optimistic server write as every other desktop snapshot.
        const latest = ensureSnapshot(pending[pending.length - 1].payload as Snapshot);
        if (latest) {
          const merge = mergeSnapshots(next.snapshot ?? createEmptySnapshot(), latest);
          const merged = await callDesktopApi<{ ok: true; uploadedAt: number; snapshot: Snapshot }>("save_snapshot", credentials, {
            deviceId: installationId, expectedUpdatedAt: next.snapshotUpdatedAt, snapshot: merge.snapshot
          });
          next = { ...next, snapshot: ensureSnapshot(merged.snapshot), snapshotUpdatedAt: merged.uploadedAt };
          await window.beBossDesktop.local.acknowledge(shopSyncKey, pending.map((item) => item.id));
          if (merge.conflictsResolved > 0) setNotice(`Reconnected and merged ${merge.conflictsResolved} concurrent record update(s) using BeBoss version and tombstone rules.`);
        }
      } else if (pending.length && !serverEntitled) {
        setNotice("Your shop subscription has expired or is suspended. Pending offline transactions are preserved in the encrypted queue and were not uploaded. Renew the shop to resume synchronization.");
      }
      setCloud(next); setOwner(credentials); setOffline(false);
      if (next.snapshot) {
        await window.beBossDesktop.local.saveBaseline(shopSyncKey, next.snapshot as unknown as Record<string, unknown>, next.snapshotUpdatedAt)
          .catch((error) => console.warn("Tenant-scoped cloud baseline was not refreshed; the pending queue remains authoritative.", error));
      }
      await saveCache(credentials, next);
      setNotice("Shop data was loaded from BeBoss Cloud and this licensed desktop installation is synchronized.");
      window.setTimeout(() => setNotice(""), 5000);
      return true;
    } catch (e) {
      const message = errorText(e);
      if (e instanceof DeviceFeeConfirmationRequired) {
        const installationId = deviceId || await window.beBossDesktop.getDeviceId().catch(() => "");
        if (!isDesktopInstallId(installationId)) {
          setError("This desktop could not confirm its persistent device identity. Restart BeBoss and try again.");
          return false;
        }
        const platform = /Windows/i.test(navigator.userAgent) ? "Windows"
          : /Mac OS X|Macintosh/i.test(navigator.userAgent) ? "macOS"
          : /Linux/i.test(navigator.userAgent) ? "Linux" : "Desktop";
        setDeviceFeePrompt({ credentials, installationId, platform, monthlyAddonRwf: e.monthlyAddonRwf });
        setDeviceFeeError("");
        setShowAuth(false);
        return false;
      }
      if (e instanceof OwnerAuthorizationError) {
        await invalidateOwnerAuthorization();
        return false;
      }
      const cached = await window.beBossDesktop.secureStore.get("shop-cache:" + credentials.username).catch(() => null);
      if (cached) {
        try {
          const stored = JSON.parse(cached) as CloudState;
          if (stored.shop && stored.snapshotUpdatedAt !== undefined &&
              s(stored.owner?.username).trim().toLowerCase() === credentials.username.trim().toLowerCase()) {
            const shopSyncKey = s(stored.shop.id);
            const localSnapshot = shopSyncKey
              ? await window.beBossDesktop.local.load(shopSyncKey).catch(() => null)
              : null;
            setCloud({ ...stored, snapshot: ensureSnapshot(localSnapshot || stored.snapshot) });
            setOwner(credentials); setOffline(true);
            setError("BeBoss Cloud is unavailable. Showing this shop's encrypted device cache; other shop queues remain isolated and pending changes stay local until the cloud confirms them. " + message);
            return true;
          }
        } catch { /* ignore corrupt cache */ }
      }
      if (cloud?.snapshot && s(cloud.owner?.username).trim().toLowerCase() === credentials.username.trim().toLowerCase()) {
        const shopSyncKey = s(cloud.shop?.id);
        const localSnapshot = shopSyncKey
          ? await window.beBossDesktop.local.load(shopSyncKey).catch(() => null)
          : null;
        setCloud({ ...cloud, snapshot: ensureSnapshot(localSnapshot || cloud.snapshot) });
        setOwner(credentials); setOffline(true);
        setError("BeBoss Cloud is unavailable. Showing this shop's encrypted device cache; pending changes remain local until the cloud confirms them. " + message);
        return true;
      }
      setError(message);
      return false;
    } finally { if (showBusy) setBusy(false); }
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [completedAt, completedVersion, privacyConsent] = await Promise.all([
          window.beBossDesktop.secureStore.get("installation-setup-completed-at"),
          window.beBossDesktop.secureStore.get("installation-setup-version"),
          window.beBossDesktop.secureStore.get("installation-privacy-consent")
        ]);
        const setupIsCurrent = isInstallationSetupCurrent({ completedAt, completedVersion, privacyConsent });
        if (alive) setSetupRequired(!setupIsCurrent);
      } catch (e) {
        if (alive) {
          setSetupRequired(true);
          setError(errorText(e));
        }
      } finally {
        if (alive) setStartupReady(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!startupReady || setupRequired || !isTauri()) return;
    const check = () => { void checkForDesktopUpdate(false); };
    check();
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    const interval = window.setInterval(check, 5 * 60 * 1000);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      window.clearInterval(interval);
    };
  }, [startupReady, setupRequired, checkForDesktopUpdate]);

  useEffect(() => {
    const root = document.getElementById("root");
    if (!root || !preferencesReady) return;
    return applyDesktopLanguage(root, preferences.language);
  }, [preferences.language, preferencesReady, owner, view, setupRequired]);

  useEffect(() => {
    const pageContent = document.querySelector<HTMLElement>(".page-content");
    if (pageContent) pageContent.scrollTo({ top: 0, behavior: "auto" });
    else window.scrollTo({ top: 0, behavior: "auto" });
  }, [view]);

  useEffect(() => {
    if (!preferencesReady || !isTauri()) return;
    const nativeTheme = preferences.theme === "system" ? null : preferences.theme;
    void getCurrentWindow().setTheme(nativeTheme).catch((error) => {
      console.warn("[BeBoss desktop] Could not synchronize the native window theme.", error);
    });
  }, [preferences.theme, preferencesReady]);


  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const stored = await window.beBossDesktop.secureStore.get("desktop-preferences");
        if (stored && alive) {
          const next = normalizeDesktopPreferences(JSON.parse(stored));
          setPreferences(next);
          setView(next.defaultView);
        }
      } catch (e) {
        if (alive) setError("Desktop preferences could not be loaded: " + errorText(e));
      } finally {
        if (alive) setPreferencesReady(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!startupReady || setupRequired || !preferencesReady) return;
    let alive = true;
    (async () => {
      try {
        const idValue = await window.beBossDesktop.getDeviceId();
        if (alive) setDeviceId(idValue);
      } catch (e) {
        if (alive) setError("Desktop device initialization failed: " + errorText(e));
      }
    })();
    return () => { alive = false; };
  }, [startupReady, setupRequired, preferencesReady]);

  useEffect(() => {
    if (!staffSession || !offline || !preferences.autoSync) return;
    const retryStaffSync = () => {
      if (navigator.onLine && !busy) {
        void refreshStaffWorkspace(staffSession, true).catch((error) => {
          console.warn("[BeBoss desktop staff] Background branch sync will retry.", error);
        });
      }
    };
    window.addEventListener("online", retryStaffSync);
    const timer = window.setInterval(retryStaffSync, 30_000);
    return () => {
      window.removeEventListener("online", retryStaffSync);
      window.clearInterval(timer);
    };
  }, [staffSession, offline, preferences.autoSync, busy]);

  useEffect(() => {
    if (staffSession || !owner || !offline || !preferences.autoSync) return;
    const retrySync = () => { if (navigator.onLine && !busy) void bootstrap(owner, false); };
    window.addEventListener("online", retrySync);
    const retryTimer = window.setInterval(retrySync, 30_000);
    return () => { window.removeEventListener("online", retrySync); window.clearInterval(retryTimer); };
  }, [owner, offline, preferences.autoSync, busy]);

  useEffect(() => {
    if (staffSession || !owner || offline || !preferences.autoSync) return;
    const shopSyncKey = s(cloud?.shop?.id);
    if (!shopSyncKey) return;

    let disposed = false;
    let refreshTimer: number | null = null;
    const unsubscribe = subscribeToShopChanges(
      shopSyncKey,
      (change) => {
        if (disposed) return;
        // A desktop receives its own successful snapshot write through the normal
        // save response. Ignore that echo to avoid a second bootstrap cycle.
        if (change.table === "branch_sync_snapshots" &&
            change.deviceId === "DESKTOP:" + deviceId) return;

        if (refreshTimer !== null) window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => {
          if (disposed || !navigator.onLine) return;
          // Snapshot changes require a verified, chunk-complete snapshot reload.
          // Management changes refresh only the lightweight shop/device/staff lists.
          const task = change.table === "branch_sync_snapshots"
            ? bootstrap(owner, false)
            : refreshManagement();
          void task.catch((error) => {
            console.warn("BeBoss realtime refresh failed; the periodic sync probe will retry.", error);
          });
        }, 300);
      },
      (status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          console.warn("BeBoss private realtime channel is unavailable; the 30-second sync probe remains active.", status);
        }
      }
    );

    return () => {
      disposed = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      unsubscribe();
    };
  }, [owner, offline, preferences.autoSync, cloud?.shop?.id, deviceId]);

  useEffect(() => {
    if (staffSession || !owner || offline || !preferences.autoSync) return;
    const ownerKey = owner.username.trim().toLowerCase() + ":" + owner.phone.replace(/\\D/g, "");
    if (syncProbeRef.current.ownerKey !== ownerKey) {
      syncProbeRef.current = {
        ownerKey,
        managementVersion: "",
        snapshotUpdatedAt: n(cloud?.snapshotUpdatedAt),
        inFlight: false
      };
    }
    let disposed = false;
    const probeAndSync = async () => {
      const current = syncProbeRef.current;
      // Keep cross-device sync active while the desktop window is minimized.
      // The OS may throttle background timers, but focus/online events still trigger an immediate probe.
      if (disposed || current.inFlight || busy || !navigator.onLine) return;
      current.inFlight = true;
      try {
        const probe = await callDesktopApi<{
          ok: true; managementVersion: string; latestSnapshotUpdatedAt: number; serverTime: number;
        }>("management_probe", owner);
        if (disposed) return;
        const latestSnapshotAt = n(probe.latestSnapshotUpdatedAt);
        const snapshotChanged = latestSnapshotAt > Math.max(current.snapshotUpdatedAt, n(cloud?.snapshotUpdatedAt));
        const managementChanged = current.managementVersion === "" || probe.managementVersion !== current.managementVersion;
        if (snapshotChanged) {
          const refreshed = await bootstrap(owner, false);
          if (refreshed) current.snapshotUpdatedAt = latestSnapshotAt;
        } else if (managementChanged) {
          await refreshManagement();
        }
        current.managementVersion = probe.managementVersion;
      } catch (e) {
        // Probe failures are non-destructive: local work stays in the encrypted outbox
        // and the next connectivity/focus/interval probe retries without spamming alerts.
        console.warn("BeBoss change probe failed; the next sync cycle will retry.", e);
      } finally {
        current.inFlight = false;
      }
    };
    const handleFocus = () => { void probeAndSync(); };
    const handleOnline = () => { void probeAndSync(); };
    void probeAndSync();
    const timer = window.setInterval(() => { void probeAndSync(); }, 30_000);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("online", handleOnline);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("online", handleOnline);
    };
  }, [owner, offline, preferences.autoSync, busy, cloud?.snapshotUpdatedAt]);

  useEffect(() => {
    if (staffSession || !owner || offline || !preferences.autoSync || preferences.refreshMinutes === 0) return;
    const timer = window.setInterval(() => {
      if (navigator.onLine && !busy) void bootstrap(owner, false);
    }, preferences.refreshMinutes * 60_000);
    return () => window.clearInterval(timer);
  }, [owner, offline, preferences.autoSync, preferences.refreshMinutes, busy]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setPaletteOpen(false);
        return;
      }
      const modifierPressed = event.ctrlKey || event.metaKey;
      if (!modifierPressed) return;
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      const target = event.target;
      const isEditing = target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const destination = resolveDesktopNavigationShortcut(event.key, modifierPressed, event.shiftKey, isEditing);
      if (!destination) return;
      event.preventDefault();
      setView(destination);
      setMenuOpen(false);
      setPaletteOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function continueAfterDeviceRegistration(
    credentials: OwnerCredentials,
    installationId: string,
    platform: string,
  ) {
    // Registration must be confirmed by the server before even exposing the
    // verified shop snapshot. This protects the device-fee and tenant boundary.
    try {
      const cachedValue = await window.beBossDesktop.secureStore.get("shop-cache:" + credentials.username).catch(() => null);
      let cachedState: CloudState | null = null;
      if (cachedValue) {
        try {
          const parsed = JSON.parse(cachedValue) as CloudState;
          if (s(parsed.owner?.username).trim().toLowerCase() === credentials.username.trim().toLowerCase()) {
            cachedState = parsed;
          }
        } catch { cachedState = null; }
      }

      const preview = await callDesktopApi<RestorePreview>("restore_preview", credentials, {
        deviceId: installationId,
        deviceName: "BeBoss Desktop · " + platform
      });
      const shopSyncKey = s(preview.shopSyncKey);
      if (!shopSyncKey) throw new Error("The verified restore response did not include a shop identity.");
      if (cachedState?.shop?.id && s(cachedState.shop.id) !== shopSyncKey) {
        throw new Error("The saved desktop cache belongs to a different shop. BeBoss has not merged or opened that cache.");
      }

      const localSnapshot = await window.beBossDesktop.local.load(shopSyncKey).catch(() => null);
      const cachedSnapshot = cachedState?.snapshot ?? null;
      const localHasData = hasBusinessData(localSnapshot) || hasBusinessData(cachedSnapshot);
      const localUpdatedAt = Math.max(
        n((localSnapshot as Snapshot | null)?.metadata?.timestamp),
        n(cachedState?.snapshotUpdatedAt),
        n((cachedSnapshot as Snapshot | null)?.metadata?.timestamp),
      );

      const scopedMarkerKey = "desktop-restore-accepted:" + installationId + ":" + shopSyncKey;
      const [scopedMarker, legacyMarker] = await Promise.all([
        window.beBossDesktop.secureStore.get(scopedMarkerKey).catch(() => null),
        window.beBossDesktop.secureStore.get("desktop-restore-accepted:" + installationId).catch(() => null)
      ]);
      const lastAcceptedSnapshotAt = Math.max(
        parseAcceptedSnapshotMarker(scopedMarker),
        parseAcceptedSnapshotMarker(legacyMarker),
      );

      if (shouldPromptForRemoteRestore(preview, {
        installationId,
        hasLocalBusinessData: localHasData,
        localUpdatedAt,
        lastAcceptedSnapshotAt
      })) {
        setRestorePreview(preview);
        setRestoreCredentials(credentials);
        setShowAuth(false);
        setError("");
        return;
      }
    } catch (e) {
      if (e instanceof OwnerAuthorizationError) throw e;
      // Existing installations may sign in from their encrypted last-known cache.
      // The server still enforces the device registration and fee before any writes.
      console.warn("Verified restore preview unavailable; using the authenticated bootstrap path.", e);
    }

    const ready = await bootstrap(credentials);
    if (ready) {
      setShowAuth(false);
      setView("overview");
    } else {
      setShowAuth(true);
    }
  }

  function staffCloudState(session: DesktopStaffSession, snapshot: Snapshot, snapshotUpdatedAt: number, verifiedChunks: number): CloudState {
    const branches = rows(snapshot.branches);
    const branch = branches.find((item) => s(item.id) === session.branchId);
    if (!branch || branch.isActive === false || branch.is_active === false) {
      throw new Error("The enrolled staff member's assigned branch is missing or inactive in the verified cloud snapshot.");
    }
    if (branches.some((item) => s(item.id) !== session.branchId)) {
      throw new Error("The server returned records outside this staff member's assigned branch. The desktop refused to open the unscoped snapshot.");
    }
    const users = rows(snapshot.users);
    if (session.role === "MANAGER" && users.some((user) =>
      s(user.role).toUpperCase() !== "CASHIER" || s(user.branchId || user.branch_id || user.assigned_branch_id) !== session.branchId
    )) {
      throw new Error("The manager snapshot contains a user outside the permitted Cashier scope. No data was opened.");
    }
    const staffRows = users.map((user) => ({
      user_id: s(user.id || user.user_id),
      full_name: s(user.name || user.fullName || user.full_name),
      username: s(user.username),
      phone: s(user.phone),
      role: s(user.role).toUpperCase(),
      assigned_branch_id: s(user.branchId || user.branch_id || user.assigned_branch_id),
      assigned_branch_name: s(user.branchName || user.branch_name || user.assigned_branch_name || branch.name),
      is_active: user.isActive !== false && user.is_active !== false,
      updated_at: user.updatedAt || user.updated_at || Date.now()
    }));
    return {
      shop: {
        id: session.shopId,
        shop_name: session.shopName,
        owner_username: session.ownerUsername,
        owner_phone: session.ownerPhone,
        subscription_status: s(snapshot.shopProfile.subscriptionStatus || snapshot.shopProfile.subscription_status).toUpperCase(),
        subscription_expires_at: n(snapshot.shopProfile.subscriptionExpiresAt || snapshot.shopProfile.subscription_expires_at)
      },
      owner: {
        username: session.assignedUsername,
        full_name: session.assignedUserName,
        role: session.role,
        branch_id: session.branchId,
        branch_name: session.branchName
      },
      snapshot,
      snapshotUpdatedAt,
      verifiedChunks,
      payments: [],
      codes: [],
      devices: [],
      branches,
      transfers: rows(snapshot.stockTransfers),
      staff: staffRows,
      announcements: [],
      serverTime: Date.now()
    };
  }

  async function refreshStaffWorkspace(current: DesktopStaffSession, showBusy = false): Promise<DesktopStaffSession> {
    if (showBusy) setBusy(true);
    try {
      const response = await callDesktopStaffAction<{ ok: true; snapshots: Snapshot[]; latestUpdatedAt: number; snapshotCount: number }>(
        current, "sync_download"
      );
      const rawSnapshot = rows(response.data.snapshots)[0] as Snapshot | undefined;
      if (!rawSnapshot || !isDesktopStaffSnapshot(rawSnapshot)) {
        throw new Error("The shop has no complete signed cloud snapshot yet. Ask the business owner to synchronize the primary BeBoss terminal before joining this desktop.");
      }
      let latest = response.session;
      let normalized = ensureSnapshot(rawSnapshot) ?? rawSnapshot;
      let snapshotUpdatedAt = Number(response.data.latestUpdatedAt) || 0;
      const pending = await window.beBossDesktop.local.pending(latest.shopId);
      if (pending.length) {
        for (const queued of pending) {
          const queuedSnapshot = ensureSnapshot(queued.payload as Snapshot) ?? normalized;
          normalized = mergeSnapshots(normalized, queuedSnapshot).snapshot as Snapshot;
        }
        normalized.metadata = { ...normalized.metadata, schemaVersion: 3, timestamp: Math.max(Date.now(), n(normalized.metadata?.timestamp)), exportedBy: "BeBoss Desktop · Branch Staff" };
        const uploaded = await callDesktopStaffAction(latest, "sync_upload", {
          deviceId: latest.deviceId, expectedUpdatedAt: snapshotUpdatedAt, snapshot: normalized
        });
        if (uploaded.data.accepted !== true) {
          throw new Error(s(uploaded.data.message) || "Newer branch data exists in BeBoss Cloud. The encrypted desktop outbox was preserved; refresh again to reconcile.");
        }
        await window.beBossDesktop.local.acknowledge(latest.shopId, pending.map((item) => item.id));
        snapshotUpdatedAt = n(uploaded.data.uploadedAt || uploaded.data.latestUpdatedAt) || Date.now();
        latest = uploaded.session;
      }
      const nextCloud = staffCloudState(latest, normalized, snapshotUpdatedAt, Number(response.data.snapshotCount) || 0);
      setStaffSession(latest);
      setCloud(nextCloud);
      setOffline(false);
      const identity = { username: latest.assignedUsername, phone: latest.assignedPhone || latest.ownerPhone };
      setOwner(identity);
      setView(latest.role === "CASHIER" ? "checkout" : (view === "staff" ? "staff" : "overview"));
      await window.beBossDesktop.local.saveBaseline(
        latest.shopId, normalized as unknown as Record<string, unknown>, nextCloud.snapshotUpdatedAt
      ).catch((error) => console.warn("[BeBoss desktop staff] Local baseline update failed.", error));
      await saveCache(identity, nextCloud);
      return latest;
    } finally {
      if (showBusy) setBusy(false);
    }
  }

  async function authenticatedStaff(session: DesktopStaffSession) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setOwner({ username: session.assignedUsername, phone: session.assignedPhone || session.ownerPhone });
      setStaffSession(session);
      await refreshStaffWorkspace(session);
      setShowAuth(false);
      setNotice("Signed in as " + session.role.toLowerCase() + " · " + session.branchName + ". BeBoss has verified this desktop's active staff assignment and branch scope.");
    } catch (error) {
      setOwner(null);
      setStaffSession(null);
      setCloud(null);
      setError(errorText(error));
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function authenticated(credentials: OwnerCredentials) {
    setStaffSession(null);
    setError("");
    const installationId = deviceId || await window.beBossDesktop.getDeviceId().catch(() => "");
    if (!isDesktopInstallId(installationId)) {
      throw new Error("This desktop installation could not create a persistent device identity. Restart BeBoss and retry.");
    }
    if (installationId !== deviceId) setDeviceId(installationId);
    const platform = /Windows/i.test(navigator.userAgent) ? "Windows"
      : /Mac OS X|Macintosh/i.test(navigator.userAgent) ? "macOS"
      : /Linux/i.test(navigator.userAgent) ? "Linux" : "Desktop";
    const deviceName = "BeBoss Desktop · " + platform;

    try {
      await callDesktopApi("register_desktop", credentials, {
        deviceId: installationId,
        deviceName
      });
    } catch (e) {
      if (e instanceof DeviceFeeConfirmationRequired) {
        setDeviceFeePrompt({ credentials, installationId, platform, monthlyAddonRwf: e.monthlyAddonRwf });
        setDeviceFeeError("");
        setShowAuth(false);
        return;
      }
      if (e instanceof OwnerAuthorizationError) {
        await invalidateOwnerAuthorization();
        throw e;
      }
      // Continue only through the same secure bootstrap endpoint. If this is a
      // genuinely new device, the backend will return the same fee requirement
      // and the user will see the explicit registration screen.
      console.warn("Dedicated device registration was unavailable; checking the guarded bootstrap path.", e);
    }

    try {
      await ensureDesktopDeviceCredential(credentials, installationId, deviceName);
      await continueAfterDeviceRegistration(credentials, installationId, platform);
    } catch (e) {
      if (e instanceof OwnerAuthorizationError) await invalidateOwnerAuthorization();
      throw e;
    }
  }

  async function confirmDeviceRegistration() {
    if (!deviceFeePrompt || deviceFeeBusy) return;
    const prompt = deviceFeePrompt;
    setDeviceFeeBusy(true);
    setDeviceFeeError("");
    try {
      await callDesktopApi("register_desktop", prompt.credentials, {
        deviceId: prompt.installationId,
        deviceName: "BeBoss Desktop · " + prompt.platform,
        confirmDeviceFee: true
      });
      setDeviceFeePrompt(null);
      setDeviceFeeError("");
      await ensureDesktopDeviceCredential(
        prompt.credentials,
        prompt.installationId,
        "BeBoss Desktop · " + prompt.platform
      );
      await continueAfterDeviceRegistration(prompt.credentials, prompt.installationId, prompt.platform);
    } catch (e) {
      if (e instanceof OwnerAuthorizationError) {
        setDeviceFeePrompt(null);
        await invalidateOwnerAuthorization();
      } else {
        setDeviceFeeError(errorText(e));
      }
    } finally {
      setDeviceFeeBusy(false);
    }
  }

  function cancelDeviceRegistration() {
    if (deviceFeeBusy) return;
    setDeviceFeePrompt(null);
    setDeviceFeeError("");
    setShowAuth(true);
    setError("Desktop registration was cancelled. This installation has not been added to the shop device fleet.");
  }

  async function acceptRemoteRestore() {
    const previewToAccept = restorePreview;
    if (!restoreCredentials || !previewToAccept) return;
    setRestoreBusy(true);
    setError("");
    try {
      const ready = await bootstrap(restoreCredentials);
      if (!ready) return;
      const latestPreview = await callDesktopApi<RestorePreview>("restore_preview", restoreCredentials, { deviceId });
      await window.beBossDesktop.secureStore.set(
        "desktop-restore-accepted:" + deviceId + ":" + previewToAccept.shopSyncKey,
        JSON.stringify({
          snapshotUpdatedAt: latestPreview.snapshotUpdatedAt,
          acceptedAt: new Date().toISOString()
        })
      );
      setRestorePreview(null);
      setRestoreCredentials(null);
      setShowAuth(false);
      setView("overview");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }

  async function postponeRemoteRestore() {
    setRestoreBusy(true);
    try {
      // Close the verified session so the cached auto-login path cannot skip this prompt.
      await signOut();
      setRestorePreview(null);
      setRestoreCredentials(null);
      setOwner(null);
      setCloud(null);
      setOffline(false);
      setShowAuth(false);
      setView("welcome");
      setError("");
    } catch (e) {
      setError("Could not safely close the owner session. Your remote shop data remains unchanged. " + errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }
  function enterSignIn(mode: AuthEntryMode = "OWNER") {
    // Open the exact verified owner, staff or invitation flow selected on the landing screen.
    // A cached identity never substitutes for the credentials required by that flow.
    setAuthMode(mode);
    setError("");
    setNotice("");
    setShowAuth(true);
  }
  async function refresh() {
    if (staffSession) {
      await refreshStaffWorkspace(staffSession, true);
      return;
    }
    if (owner) await bootstrap(owner);
  }
  async function saveDesktopPreferences(value: DesktopPreferences) {
    const next = normalizeDesktopPreferences(value);
    await window.beBossDesktop.secureStore.set("desktop-preferences", JSON.stringify(next));
    await window.beBossDesktop.secureStore.set("ui-language", next.language.toUpperCase());
    setPreferences(next);
  }

  async function commitSnapshot(mutator: (next: Snapshot) => void, operation = "SNAPSHOT_MUTATION") {
    if (!owner || !cloud) return;
    if (!cloud.snapshot) throw new Error("Sync the registered Android terminal once to initialize the shop business snapshot.");
    const next = structuredClone(cloud.snapshot);
    mutator(next);
    const subscriptionStatus = s(cloud.shop.subscription_status || next.shopProfile.subscriptionStatus).toUpperCase();
    const subscriptionExpiresAt = n(cloud.shop.subscription_expires_at || next.shopProfile.subscriptionExpiresAt);
    // Every snapshot mutation is a paid business operation, not sales alone.
    // The native SQLCipher outbox validates the current server entitlement before accepting it.
    const requiresActiveSubscription = true;
    const shopSyncKey = s(cloud.shop?.id);
    if (!shopSyncKey) throw new Error("The registered shop identity is missing; this change was not written to local storage.");
    if (offline) {
      const localTransaction = await window.beBossDesktop.local.queue(shopSyncKey, operation, next, deviceId, cloud.snapshotUpdatedAt, requiresActiveSubscription, subscriptionExpiresAt, subscriptionStatus);
      setCloud({ ...cloud, snapshot: ensureSnapshot(localTransaction.payload as Snapshot) });
      setNotice("Saved to the encrypted retry queue on this device. It is not cloud-committed yet and will retry when the connection returns.");
      return;
    }
    const localTransaction = await window.beBossDesktop.local.queue(shopSyncKey, operation, next, deviceId, cloud.snapshotUpdatedAt, requiresActiveSubscription, subscriptionExpiresAt, subscriptionStatus);
    setBusy(true); setError(""); setNotice("");
    try {
      if (staffSession) {
        const upload = await callDesktopStaffAction(staffSession, "sync_upload", {
          deviceId: staffSession.deviceId,
          expectedUpdatedAt: cloud.snapshotUpdatedAt,
          snapshot: localTransaction.payload
        });
        setStaffSession(upload.session);
        if (upload.data.accepted !== true) {
          throw new Error(s(upload.data.message) || "BeBoss Cloud did not accept the branch-scoped snapshot. Your transaction remains queued for conflict resolution.");
        }
        const updated = { ...cloud, snapshot: ensureSnapshot(localTransaction.payload as Snapshot),
          snapshotUpdatedAt: n(upload.data.uploadedAt || upload.data.latestUpdatedAt) || Date.now() };
        setCloud(updated);
        await window.beBossDesktop.local.acknowledge(shopSyncKey, [localTransaction.id]);
        await saveCache({ username: staffSession.assignedUsername, phone: staffSession.assignedPhone || staffSession.ownerPhone }, updated);
        setNotice("Branch-scoped change accepted by BeBoss Cloud. The server retained only records permitted for your " + staffSession.role.toLowerCase() + " role.");
        window.setTimeout(() => setNotice(""), 4500);
        return;
      }
      const response = await callDesktopApi<{ ok: true; uploadedAt: number; snapshot: Snapshot }>(
        "save_snapshot", owner, { deviceId, expectedUpdatedAt: cloud.snapshotUpdatedAt, snapshot: localTransaction.payload }
      );
      const updated = { ...cloud, snapshot: ensureSnapshot(response.snapshot), snapshotUpdatedAt: response.uploadedAt };
      setCloud(updated);
      await window.beBossDesktop.local.acknowledge(shopSyncKey, [localTransaction.id]);
      await saveCache(owner, updated);
      setNotice("Changes were accepted by BeBoss Cloud and saved to the shared shop snapshot.");
      setTimeout(() => setNotice(""), 4500);
    } catch (e) {
      const message = errorText(e);
      if (e instanceof OwnerAuthorizationError) {
        await invalidateOwnerAuthorization();
        throw e;
      }
      if (!navigator.onLine || /failed to fetch|network|timeout|connection|offline/i.test(message)) {
        setCloud({ ...cloud, snapshot: ensureSnapshot(localTransaction.payload as Snapshot) }); setOffline(true); setError("");
        setNotice("Saved to the encrypted retry queue on this device. It is not cloud-committed yet and will retry when the connection returns."); return;
      }
      if (/newer shop data|snapshot/i.test(message)) {
        setCloud({ ...cloud, snapshot: ensureSnapshot(localTransaction.payload as Snapshot) });
        setOffline(true);
        setError("");
        if (navigator.onLine) {
          // A single bounded retry: bootstrap reloads the latest signed snapshot and
          // merges the encrypted outbox using HLC/version/tombstone rules.
          const reconciled = staffSession
            ? await refreshStaffWorkspace(staffSession, false).then(() => true).catch(() => false)
            : await bootstrap(owner, false);
          const remaining = await window.beBossDesktop.local.pending(shopSyncKey);
          if (reconciled && !remaining.some((item) => item.id === localTransaction.id)) {
            setNotice("Concurrent phone/desktop changes were merged and the transaction was accepted by BeBoss Cloud.");
            return;
          }
        }
        setNotice("Cloud data changed during this save. Your transaction remains in the encrypted outbox and will retry when the latest snapshot is available.");
        return;
      }
      setError(message);
      if (message.toLowerCase().includes("newer shop data") || message.toLowerCase().includes("snapshot")) {
        setNotice("Refresh the shop to merge the latest phone and desktop updates before retrying.");
      }
      throw e;
    } finally { setBusy(false); }
  }

  async function prepareDesktopLanPairing(): Promise<string> {
    if (staffSession) throw new Error("LAN owner-pairing controls are reserved for the business owner.");
    if (!owner || !cloud) throw new Error("Sign in to the registered shop owner before pairing the desktop LAN.");
    const shopSyncKey = s(cloud.shop?.id);
    if (!shopSyncKey) throw new Error("The current shop identity is unavailable.");
    // Offline mode can use a previously provisioned OS-vault key. New key provisioning
    // is performed only while the authenticated owner session is online.
    if (!offline) {
      const credentials = await callDesktopApi<{ ok: true; shopSyncKey: string; secret: string }>(
        "lan_pairing_credentials", owner, { deviceId }
      );
      if (credentials.shopSyncKey !== shopSyncKey || !/^[a-f0-9]{64}$/i.test(credentials.secret)) {
        throw new Error("The server returned a LAN credential for a different shop or an invalid key.");
      }
      await window.beBossDesktop.lan.storeShopSecret(shopSyncKey, credentials.secret);
    }
    return shopSyncKey;
  }

  async function mergeLanSnapshot(remoteSnapshot: Snapshot) {
    if (staffSession) throw new Error("Whole-shop LAN recovery is reserved for the business owner.");
    if (!owner || !cloud) throw new Error("Sign in to the registered shop owner before importing phone data.");
    const shopSyncKey = s(cloud.shop?.id);
    if (!shopSyncKey) throw new Error("The current shop identity is unavailable. The phone data was not imported.");
    if (!remoteSnapshot || typeof remoteSnapshot !== "object" || !remoteSnapshot.metadata ||
        !Array.isArray(remoteSnapshot.products) || !Array.isArray(remoteSnapshot.sales)) {
      throw new Error("The phone returned an incomplete shop snapshot. No local or cloud records were changed.");
    }

    // The LAN pull is signed by the shop-only pairing key. Merge the phone
    // snapshot with the latest cloud baseline AND all already queued work.
    // Queue the merged result before a cloud write, even when online: an
    // interrupted request must never turn a verified phone import into
    // volatile, untracked desktop state.
    const pendingBeforeImport = await window.beBossDesktop.local.pending(shopSyncKey);
    const cloudBase = ensureSnapshot(cloud.snapshot);
    const queuedBase = pendingBeforeImport.length
      ? ensureSnapshot(pendingBeforeImport[pendingBeforeImport.length - 1].payload as Snapshot)
      : null;
    const base = cloudBase && queuedBase
      ? mergeSnapshots(cloudBase, queuedBase).snapshot as Snapshot
      : cloudBase ?? queuedBase ?? createEmptySnapshot();
    const merged = mergeSnapshots(base, remoteSnapshot).snapshot as Snapshot;
    if (JSON.stringify(merged) === JSON.stringify(base)) {
      setNotice("Your Android phone and BeBoss Cloud are already synchronized. No duplicate snapshot upload was needed.");
      return;
    }
    merged.metadata = {
      ...merged.metadata,
      schemaVersion: 3,
      timestamp: Math.max(Date.now(), n(merged.metadata?.timestamp)),
      exportedBy: "BeBoss Desktop · Android LAN recovery"
    };

    const subscriptionStatus = s(cloud.shop.subscription_status || merged.shopProfile.subscriptionStatus).toUpperCase();
    const subscriptionExpiresAt = n(cloud.shop.subscription_expires_at || merged.shopProfile.subscriptionExpiresAt);

    // Persist to the encrypted, shop-scoped SQLCipher outbox first. This
    // transaction is acknowledged only after cloud acceptance or retained
    // for automatic retry; the phone is never modified by this import.
    const transaction = await window.beBossDesktop.local.queue(
      shopSyncKey, "LAN_IMPORT", merged, deviceId, cloud.snapshotUpdatedAt,
      false, subscriptionExpiresAt, subscriptionStatus
    );
    const queuedSnapshot = ensureSnapshot(transaction.payload as Snapshot);
    const queuedCloud = { ...cloud, snapshot: queuedSnapshot };

    if (offline) {
      setCloud(queuedCloud);
      await saveCache(owner, queuedCloud);
      setNotice("Phone records were merged into this desktop's encrypted local queue. Nothing was sent to the phone. The merge will upload when BeBoss Cloud is reachable.");
      return;
    }

    try {
      const saved = await callDesktopApi<{ ok: true; uploadedAt: number; snapshot: Snapshot }>(
        "save_snapshot", owner, {
          deviceId,
          expectedUpdatedAt: cloud.snapshotUpdatedAt,
          snapshot: transaction.payload
        }
      );
      const updated = { ...cloud, snapshot: ensureSnapshot(saved.snapshot), snapshotUpdatedAt: saved.uploadedAt };
      setCloud(updated);
      setOffline(false);
      const acknowledgedIds = [...new Set([
        ...pendingBeforeImport.map((item) => item.id),
        transaction.id
      ])];
      await window.beBossDesktop.local.acknowledge(shopSyncKey, acknowledgedIds);
      await window.beBossDesktop.local.saveBaseline(
        shopSyncKey, saved.snapshot as unknown as Record<string, unknown>, saved.uploadedAt
      ).catch((error) => console.warn("LAN recovery was cloud-accepted, but the local baseline refresh failed.", error));
      await saveCache(owner, updated);
      setNotice("Phone records were merged with this desktop and accepted by BeBoss Cloud. The phone was only read; its original records remain intact.");
    } catch (saveError) {
      if (saveError instanceof OwnerAuthorizationError) {
        await invalidateOwnerAuthorization();
        throw saveError;
      }

      const message = errorText(saveError);
      if (/newer shop data|snapshot/i.test(message)) {
        // A concurrent phone/desktop save may have won the snapshot race.
        // Bootstrap attempts a bounded merge/retry against the latest cloud
        // snapshot and acknowledges the outbox only if the server accepted it.
        const reconciled = await bootstrap(owner, false).catch(() => false);
        const remaining = await window.beBossDesktop.local.pending(shopSyncKey).catch(() => [transaction]);
        if (reconciled && !remaining.some((item) => item.id === transaction.id)) {
          setNotice("Phone records were merged with the latest cloud snapshot and accepted after conflict reconciliation.");
          return;
        }
      }

      setCloud(queuedCloud);
      await saveCache(owner, queuedCloud);
      if (!navigator.onLine || /failed to fetch|network|timeout|connection|offline/i.test(message)) {
        setOffline(true);
        setNotice("Phone records are safely stored in the encrypted desktop outbox. They will upload automatically when BeBoss Cloud is reachable.");
        return;
      }

      setNotice("The phone import is safely queued on this desktop, but BeBoss Cloud has not accepted it yet. Review the sync hub and retry after resolving the reported issue.");
      throw saveError;
    }
  }

  // After a successful cloud bootstrap, automatically recover a single paired
  // Android phone on the local network. The native LAN bridge verifies the
  // shop-key signature; mergeLanSnapshot persists an encrypted outbox record
  // before attempting the cloud write. Multiple phones require owner selection
  // in Sync Hub, and an absent phone never blocks opening the dashboard.
  const autoLanOpsRef = useRef<{
    prepare: typeof prepareDesktopLanPairing;
    merge: typeof mergeLanSnapshot;
  } | null>(null);
  autoLanOpsRef.current = {
    prepare: prepareDesktopLanPairing,
    merge: mergeLanSnapshot,
  };
  const autoPhoneSyncStartedRef = useRef("");

  useEffect(() => {
    const shopSyncKey = s(cloud?.shop?.id);
    if (staffSession || !owner || !cloud || !shopSyncKey || offline || showAuth || !isTauri()) {
      if (!owner) autoPhoneSyncStartedRef.current = "";
      return;
    }

    const sessionKey = [
      owner.username.trim().toLowerCase(),
      owner.phone.replace(/\D/g, ""),
      shopSyncKey,
      deviceId
    ].join(":");
    if (autoPhoneSyncStartedRef.current === sessionKey) return;
    autoPhoneSyncStartedRef.current = sessionKey;

    let active = true;
    void (async () => {
      try {
        const pairedShopKey = await autoLanOpsRef.current?.prepare();
        if (!pairedShopKey || !active) return;
        const peers = await window.beBossDesktop.lan.discoverHubs(pairedShopKey, 3500);
        if (!active) return;

        if (peers.length === 0) {
          setNotice("Your cloud data is loaded. No paired Android phone was found on this Wi-Fi or hotspot; connect the phone and keep its BeBoss LAN Hub running, then use Sync Hub to retry.");
          return;
        }
        if (peers.length > 1) {
          setNotice("Your cloud data is loaded. Multiple paired BeBoss phones were found; open Sync Hub and choose which phone to merge.");
          return;
        }

        const phone = peers[0];
        const result = await window.beBossDesktop.lan.pullFromHub(
          pairedShopKey, phone.ipAddress, phone.port
        );
        const remote = result.pulledSnapshot as Snapshot;
        if (!result.success || !remote || !remote.metadata ||
            !Array.isArray(remote.products) || !Array.isArray(remote.sales)) {
          throw new Error("The paired phone did not return a valid authenticated shop snapshot.");
        }
        if (!active) return;

        await autoLanOpsRef.current?.merge(remote);
      } catch (error) {
        if (active) {
          console.warn("[BeBoss desktop] Automatic phone recovery did not complete.", error);
          setNotice("Your verified cloud data is loaded. Phone recovery could not complete automatically; connect the Android phone to the same Wi-Fi or hotspot and retry from Sync Hub.");
        }
      }
    })();

    return () => { active = false; };
  }, [owner, cloud?.shop?.id, offline, showAuth, deviceId]);

  async function refreshManagement() {
    if (staffSession) {
      if (offline) throw new Error("Reconnect this assigned staff device before refreshing branch records.");
      await refreshStaffWorkspace(staffSession, true);
      return;
    }
    if (!owner || offline) throw new Error("Reconnect the owner account before refreshing cloud management records.");
    const management = await callDesktopApi<{
      ok: true; shop: Row; devices: Row[]; branches: Row[]; transfers: Row[];
      staff: Row[]; announcements: Row[]; payments: Row[]; codes: Row[]; activity: Row[]; serverTime: number;
    }>("management_refresh", owner);
    if (!cloud) return;
    const updated: CloudState = {
      ...cloud,
      shop: management.shop,
      devices: rows(management.devices),
      branches: rows(management.branches),
      transfers: rows(management.transfers),
      staff: rows(management.staff),
      announcements: rows(management.announcements),
      activity: rows(management.activity),
      payments: rows(management.payments),
      codes: rows(management.codes),
      serverTime: management.serverTime
    };
    setCloud(updated);
    setOffline(false);
    await saveCache(owner, updated);
  }

  async function callAction(action: Parameters<typeof callDesktopApi>[0], payload: Record<string, unknown>) {
    if (staffSession) throw new Error("This action is reserved for the business owner. Your staff role can operate only within its assigned branch.");
    if (!owner || offline) throw new Error("Reconnect and verify the shop owner before changing cloud management records.");
    setBusy(true); setError(""); setNotice("");
    try {
      const currentActorDeviceId = "DESKTOP:" + deviceId;
      const result = await callDesktopApi(action, owner, {
        ...payload,
        actorDeviceId: currentActorDeviceId,
        currentDeviceId: currentActorDeviceId
      });
      await refreshManagement();
      if (result.auditLogged === false) {
        setError("The management change was applied, but its audit event could not be saved. Do not repeat the operation. Refresh the activity log and contact the owner before making further changes.");
      } else {
        setNotice("Shop management changes and audit records are saved to BeBoss Cloud.");
        window.setTimeout(() => setNotice(""), 4500);
      }
      return result as Record<string, any>;
    } catch (e) {
      if (e instanceof OwnerAuthorizationError) await invalidateOwnerAuthorization();
      else setError(errorText(e));
      throw e;
    } finally { setBusy(false); }
  }

  async function createBranchCashierInvite(input: { fullName: string; username: string; phone: string; deviceName?: string }): Promise<Row> {
    if (!staffSession || staffSession.role !== "MANAGER" || !cloud?.snapshot || offline) {
      throw new Error("Only an online, enrolled branch manager can create a Cashier and issue a one-time invitation.");
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const issued = await createDesktopBranchCashierInvite(staffSession, input);
      const data = issued.data;
      const staff = data.staff as Row | undefined;
      const device = data.device as Row | undefined;
      if (data.ok !== true || !staff?.userId || !s(data.invitation?.joinCode)) {
        throw new Error("The server did not return a complete worker and device invitation.");
      }
      const nextSnapshot = structuredClone(cloud.snapshot);
      const user = {
        id: s(staff.userId), name: s(staff.fullName), username: s(staff.username),
        phone: s(staff.phone), role: "CASHIER", branchId: staffSession.branchId,
        branchName: staffSession.branchName, isActive: true, updatedAt: Date.now(),
        canSellPOS: true, canApplyDiscounts: false, canManageInventory: false,
        canViewCostAndProfit: false, canViewAnalytics: false, canManageCustomers: true,
        canCollectDebt: false, canDeleteRecords: false, canExportReports: false,
        canManageCollaborators: false, canManageShopSettings: false, canExportImportData: false
      };
      nextSnapshot.users = [...rows(nextSnapshot.users).filter((row) => s(row.id) !== user.id), user];
      nextSnapshot.metadata = { ...nextSnapshot.metadata, timestamp: Date.now(), exportedBy: staffSession.assignedUsername };
      const staffDirectoryRow = {
        user_id: user.id, full_name: user.name, username: user.username, phone: user.phone,
        role: "CASHIER", assigned_branch_id: staffSession.branchId,
        assigned_branch_name: staffSession.branchName, is_active: true, updated_at: Date.now()
      };
      const currentIdentity = { username: staffSession.assignedUsername, phone: staffSession.assignedPhone || staffSession.ownerPhone };
      const queued = await window.beBossDesktop.local.queue(
        staffSession.shopId, "STAFF_INVITE_CREATED", nextSnapshot, deviceId,
        cloud.snapshotUpdatedAt, false, n(cloud.shop.subscription_expires_at),
        s(cloud.shop.subscription_status).toUpperCase()
      ).catch((error) => {
        console.warn("[BeBoss desktop] Could not queue the new staff mirror locally.", error);
        return null;
      });
      const optimisticCloud = {
        ...cloud,
        snapshot: nextSnapshot,
        staff: [...rows(cloud.staff).filter((row) => s(row.user_id) !== user.id), staffDirectoryRow],
        devices: [...rows(cloud.devices), {
          id: s(device?.deviceRecordId), device_id: "", device_name: s(device?.deviceName),
          assigned_user_id: user.id, assigned_username: user.username,
          assigned_user_name: user.name, role: "CASHIER", branch_id: staffSession.branchId,
          branch_name: staffSession.branchName, is_active: true, monthly_fee_addon_rwf: 1000
        }]
      };
      setStaffSession(issued.session);
      setCloud(optimisticCloud);
      let synced = false;
      if (queued) {
        try {
          const uploaded = await callDesktopStaffAction(issued.session, "sync_upload", {
            deviceId: issued.session.deviceId,
            expectedUpdatedAt: cloud.snapshotUpdatedAt,
            snapshot: queued.payload
          });
          setStaffSession(uploaded.session);
          if (uploaded.data.accepted === true) {
            await window.beBossDesktop.local.acknowledge(staffSession.shopId, [queued.id]);
            const latestAt = n(uploaded.data.uploadedAt || uploaded.data.latestUpdatedAt) || Date.now();
            const updated = { ...optimisticCloud, snapshotUpdatedAt: latestAt };
            setCloud(updated);
            await window.beBossDesktop.local.saveBaseline(
              staffSession.shopId, nextSnapshot as unknown as Record<string, unknown>, latestAt
            ).catch(() => undefined);
            await saveCache(currentIdentity, updated);
            synced = true;
          }
        } catch (syncError) {
          console.warn("[BeBoss desktop] Staff account was created but its snapshot mirror remains queued.", syncError);
        }
      }
      setNotice(synced
        ? "Cashier created and the branch staff directory was synchronized. Give the one-time code to the worker; the business owner retains billing and device oversight."
        : "The Cashier and one-time device invitation were created in BeBoss Cloud. The staff-directory snapshot remains in the encrypted desktop outbox and will retry on the next successful sync.");
      return { ...data, snapshotSynced: synced };
    } finally {
      setBusy(false);
    }
  }

  async function openAnnouncementAction(urlValue: string) {
    const url = urlValue.trim();
    const internal: Record<string, NavKey> = {
      "/": "welcome", "/inventory": "products", "/products": "products",
      "/sales": "sales", "/customers": "customers", "/purchases": "purchases",
      "/branches": "branches", "/devices": "devices", "/staff": "staff",
      "/billing": "billing", "/reports": "reports", "/sync": "sync",
      "/settings": "settings", "/management": "management"
    };
    const path = url.split("?")[0].split("#")[0];
    const route = internal[path];
    if (route) { setView(route); setMenuOpen(false); return; }
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.protocol !== "https:") throw new Error("Announcement links must use HTTPS.");
      await window.beBossDesktop.openExternal(parsed.toString());
    } catch (e) { setError(errorText(e)); }
  }

  async function saveStaffAccess(input: StaffUpdate) {
    if (staffSession) throw new Error("Branch staff privileges do not allow changing role policies from the desktop staff workspace. Use the manager's worker invitation controls or ask the business owner.");
    if (!owner || offline) throw new Error("Reconnect the owner account before editing staff access.");
    if (!input.userId.trim()) throw new Error("A staff account identifier is required.");
    setBusy(true); setError(""); setNotice("");
    try {
      // Read the latest signed snapshot before changing the staff mirror so permission
      // changes merge against current Android edits, never the desktop's stale cache.
      const latest = await callDesktopApi<CloudState & { ok: true }>("bootstrap", owner);
      const base = ensureSnapshot(latest.snapshot);
      const targetStaff = rows(latest.staff).find((staff) => s(staff.user_id) === input.userId);
      const targetUsername = s(targetStaff?.username).toLowerCase();
      const users = rows(base?.users);
      const index = users.findIndex((item) =>
        s(item.id) === input.userId ||
        (targetUsername && s(item.username).toLowerCase() === targetUsername)
      );
      if (input.permissions && index < 0) {
        throw new Error("This staff member's permission profile is not in the latest signed mobile snapshot. Synchronize the Android owner terminal before editing granular permissions.");
      }

      const staffUpdateResult = await callDesktopApi<{ ok: true; auditLogged?: boolean }>("staff_update", owner, {
        userId: input.userId, role: input.role, branchId: input.branchId, isActive: input.isActive
      });

      if (base && index >= 0) {
        const next = structuredClone(base);
        const now = Date.now();
        next.users[index] = {
          ...next.users[index],
          ...(input.permissions ?? {}),
          role: input.role,
          assignedBranchId: input.branchId,
          isActive: input.isActive,
          updatedAt: now,
          hlcTimestamp: now,
          lastModifiedDeviceId: "DESKTOP"
        };
        const shopSyncKey = s(latest.shop?.id);
        if (!shopSyncKey) throw new Error("The registered shop identity is unavailable; staff changes were not queued.");
        const queued = await window.beBossDesktop.local.queue(
          shopSyncKey, "STAFF_ACCESS_UPDATE", next, deviceId, latest.snapshotUpdatedAt, false,
          n(latest.shop.subscription_expires_at), s(latest.shop.subscription_status).toUpperCase()
        );
        try {
          const saved = await callDesktopApi<{ ok: true; uploadedAt: number; snapshot: Snapshot }>(
            "save_snapshot", owner, { deviceId, expectedUpdatedAt: latest.snapshotUpdatedAt, snapshot: queued.payload }
          );
          await window.beBossDesktop.local.acknowledge(shopSyncKey, [queued.id]);
          const updated: CloudState = {
            ...latest,
            snapshot: ensureSnapshot(saved.snapshot),
            snapshotUpdatedAt: saved.uploadedAt,
            staff: rows(latest.staff).map((staff) => s(staff.user_id) === input.userId
              ? { ...staff, role: input.role, assigned_branch_id: input.branchId,
                  assigned_branch_name: rows(latest.branches).find((branch) => s(branch.id) === input.branchId)?.name || "All Branches",
                  is_active: input.isActive }
              : staff)
          };
          setCloud(updated); setOffline(false);
          await saveCache(owner, updated);
        } catch (saveError) {
          const message = errorText(saveError);
          if (/newer shop data|snapshot/i.test(message)) {
            const recovered = await bootstrap(owner, false);
            if (recovered) {
              setNotice(staffUpdateResult.auditLogged === false
                ? "Staff access was saved and merged, but its audit event could not be written. Do not repeat the change; review cloud activity before proceeding."
                : "Staff access was saved. BeBoss refreshed and merged it with the latest mobile and desktop snapshot.");
              return;
            }
          }
          if (!navigator.onLine || /failed to fetch|network|timeout|connection|offline/i.test(message)) {
            const updated: CloudState = {
              ...latest,
              snapshot: ensureSnapshot(queued.payload as Snapshot),
              staff: rows(latest.staff).map((staff) => s(staff.user_id) === input.userId
                ? { ...staff, role: input.role, assigned_branch_id: input.branchId,
                    assigned_branch_name: rows(latest.branches).find((branch) => s(branch.id) === input.branchId)?.name || "All Branches",
                    is_active: input.isActive }
                : staff)
            };
            setCloud(updated); setOffline(true);
            setNotice(staffUpdateResult.auditLogged === false
              ? "Staff access is queued locally, but its cloud audit event could not be written. Do not repeat the change; resolve the audit warning when online."
              : "Staff access is saved to the encrypted local outbox and will synchronize when the connection returns.");
            return;
          }
          throw saveError;
        }
      } else {
        // The staff cloud mirror may exist before its first mobile snapshot enrollment.
        // Basic access changes remain available, but granular permission writes do not.
        const updated: CloudState = {
          ...latest,
          staff: rows(latest.staff).map((staff) => s(staff.user_id) === input.userId
            ? { ...staff, role: input.role, assigned_branch_id: input.branchId,
                assigned_branch_name: rows(latest.branches).find((branch) => s(branch.id) === input.branchId)?.name || "All Branches",
                is_active: input.isActive }
            : staff)
        };
        setCloud(updated);
        await saveCache(owner, updated);
      }
      await bootstrap(owner, false);
      setNotice(staffUpdateResult.auditLogged === false
        ? "Staff role and permissions were synchronized, but the cloud audit event could not be written. Do not repeat the change; review the audit journal before proceeding."
        : "Staff role, branch, operating state and available mobile permissions were synchronized.");
    } catch (e) {
      if (e instanceof OwnerAuthorizationError) await invalidateOwnerAuthorization();
      else setError(errorText(e));
      throw e;
    } finally { setBusy(false); }
  }

  async function logout() {
    setBusy(true);
    try {
      if (!staffSession) {
        await signOut();
        await window.beBossDesktop.secureStore.remove("owner-identity");
      }
      setStaffSession(null);
      setOwner(null); setCloud(null); setOffline(false); setView("welcome"); setShowAuth(false); setError(""); setNotice("");
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  if (!startupReady || !preferencesReady) {
    return <div className="setup-loading"><LoaderCircle className="spin" size={28} /><span>Preparing BeBoss Desktop…</span></div>;
  }

  if (deviceFeePrompt) {
    return <DeviceRegistrationPrompt
      monthlyFeeRwf={deviceFeePrompt.monthlyAddonRwf}
      platform={deviceFeePrompt.platform}
      theme={effectiveTheme}
      language={preferences.language}
      busy={deviceFeeBusy}
      error={deviceFeeError}
      onConfirm={() => void confirmDeviceRegistration()}
      onCancel={cancelDeviceRegistration}
    />;
  }

  if (restorePreview && restoreCredentials) {
    return <DeviceRestorePrompt
      preview={restorePreview}
      theme={effectiveTheme}
      language={preferences.language}
      busy={restoreBusy || busy}
      error={error}
      onRestore={() => void acceptRemoteRestore()}
      onNotNow={() => void postponeRemoteRestore()}
    />;
  }

  if (setupRequired) {
    return <SetupWizard
      initialPreferences={preferences}
      onRecoverLocalDatabase={() => window.beBossDesktop.recoverLocalDatabase()}
      onComplete={async (nextPreferences, privacyAccepted) => {
        if (!privacyAccepted) throw new Error("Privacy and device-access acknowledgement is required.");
        await saveDesktopPreferences(nextPreferences);
        await window.beBossDesktop.secureStore.set("installation-privacy-consent", "v1:" + new Date().toISOString());
        await window.beBossDesktop.secureStore.set("installation-setup-version", INSTALLATION_SETUP_SCHEMA_VERSION);
        await window.beBossDesktop.secureStore.set("installation-setup-completed-at", new Date().toISOString());
        setError(""); setSetupRequired(false); setShowAuth(false);
      }}
    />;
  }

  const visibleNav = staffSession
    ? NAV.filter((item) => (staffSession.role === "MANAGER"
      ? ["welcome", "overview", "checkout", "products", "sales", "customers", "purchases", "reports", "staff", "transfers"].includes(item.id)
      : ["welcome", "overview", "checkout", "sales", "customers"].includes(item.id)))
    : NAV;

  if (staffSession && !visibleNav.some((item) => item.id === view)) {
    return <div className="setup-loading">
      <ShieldAlert size={24} />
      <strong>Access restricted</strong>
      <span>Your {staffSession.role.toLowerCase()} account can only open the modules assigned to your {staffSession.branchName} branch.</span>
      <button className="btn-primary" onClick={() => setView(staffSession.role === "CASHIER" ? "checkout" : "overview")}>Return to your workspace</button>
    </div>;
  }

  if ((!owner || !cloud) && view === "masterAdmin") {
    return <AdminConsolePage theme={effectiveTheme} onExit={() => setView("welcome")} />;
  }

  if (!owner || !cloud) {
    if (!showAuth) {
      return <>
        <LandingPage
          language={preferences.language}
          theme={effectiveTheme}
          onLanguageChange={(language: DesktopPreferences["language"]) => void saveDesktopPreferences({ ...preferences, language })}
          onThemeChange={(theme: DesktopPreferences["theme"]) => void saveDesktopPreferences({ ...preferences, theme })}
          onSignIn={(mode: AuthEntryMode) => void enterSignIn(mode)}
          onOpenAdmin={() => setView("masterAdmin")}
        />
        {busy && <div className="global-loading"><LoaderCircle className="spin" size={26} /><span>Checking your owner session…</span></div>}
        {error && <div className="login-error">{error}<button onClick={() => setError("")}><X size={15} /></button></div>}
      </>;
    }
    return <>
      <AuthScreen onAuthenticated={authenticated} onStaffAuthenticated={authenticatedStaff}
        initialMode={authMode} onBack={() => { setShowAuth(false); setError(""); }} theme={effectiveTheme} />
      {busy && <div className="global-loading"><LoaderCircle className="spin" size={26} /><span>Connecting to BeBoss Cloud…</span></div>}
      {error && <div className="login-error">{error}<button onClick={() => setError("")}><X size={15} /></button></div>}
    </>;
  }

  const snapshot = ensureSnapshot(cloud.snapshot);
  const checkoutStorageKey = "checkout:" + desktopStorageScope(s(cloud.shop.id) || owner.username);
  const entitlementStatus = s(cloud.shop.subscription_status).trim().toUpperCase();
  const entitlementExpiry = Number(cloud.shop.subscription_expires_at);
  const hasActiveEntitlement = (entitlementStatus === "TRIAL" || entitlementStatus === "ACTIVE") &&
    Number.isFinite(entitlementExpiry) && entitlementExpiry > Date.now();
  const permittedRecoveryViews = new Set<NavKey>(["backup", "sync", "diagnostics", "masterAdmin"]);
  if (!staffSession) permittedRecoveryViews.add("billing");
  const desktopSubscriptionLocked = !hasActiveEntitlement && !permittedRecoveryViews.has(view);
  const pageTitle = visibleNav.find((item) => item.id === view)?.label ?? "Overview";
  const products = rows(snapshot?.products).filter((p) => p.isDeleted !== true);
  const sales = rows(snapshot?.sales).sort((a, b) => n(b.saleDate) - n(a.saleDate));
  const customers = rows(snapshot?.customers).filter((c) => c.isDeleted !== true);
  const todaysSales = sales.filter((sale) => isToday(sale.saleDate));
  const revenueToday = todaysSales.reduce((sum, sale) => sum + n(sale.totalAmount), 0);
  const profitToday = todaysSales.reduce((sum, sale) => sum + n(sale.totalProfit), 0);
  const stockCost = products.reduce((sum, p) => sum + n(p.costPrice) * n(p.quantityInStock), 0);
  const receivables = customers.reduce((sum, c) => sum + n(c.debtBalance), 0);
  const lowStock = products.filter((p) => n(p.quantityInStock) <= n(p.lowStockThreshold)).length;

  function openReceipt(sale: Record<string, any>, saleItems?: Record<string, any>[]) {
    setReceipt({
      sale,
      items: saleItems ?? rows(snapshot?.saleItems).filter((item) => s(item.saleId) === s(sale.id)),
      profile: snapshot?.shopProfile ?? {}
    });
  }

  return <div className="app-shell" data-theme={effectiveTheme} data-density={preferences.density} data-accent={preferences.accent} data-motion={preferences.reducedMotion ? "reduced" : "full"} data-language={preferences.language}>
    {menuOpen && <button type="button" className="sidebar-backdrop" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} />}
    <aside className={"sidebar " + (menuOpen ? "open" : "")} id="desktop-navigation">
      <div className="brand-row"><span className="brand-mark brand-logo-mark"><img src="/beboss-app-icon.png" alt="BeBoss" /></span><div><strong>BeBoss</strong><small>RETAIL COMMAND</small></div><span className="desktop-tag">DESKTOP</span></div>
      <div className="shop-switcher"><span className="shop-avatar">{s(cloud.shop.shop_name).slice(0, 1).toUpperCase() || "B"}</span><div><strong>{s(cloud.shop.shop_name) || "My Shop"}</strong><small>@{owner.username}</small></div><ChevronDown size={15} /></div>
      <nav className="side-nav" aria-label="Primary navigation">
        {["Workspace", "Operations", "Intelligence", "Organization", "Administration"].map((group) => <div className="nav-group" key={group}>
          <span className="nav-label">{group}</span>
          {visibleNav.filter((item) => item.group === group).map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={"nav-link " + (view === item.id ? "selected" : "")} aria-current={view === item.id ? "page" : undefined} onClick={() => { setView(item.id); setMenuOpen(false); }}>
              <Icon size={17} /><span>{item.label}</span>
              {item.id === "products" && lowStock > 0 && <em>{lowStock}</em>}
            </button>;
          })}
        </div>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="support-card"><span><Zap size={15} /></span><strong>BeBoss sync</strong><small>{offline ? "Offline · local changes queued" : cloud.verifiedChunks ? "Snapshot integrity verified" : "No signed snapshot uploaded yet"}</small></div>
        {!staffSession && <button className="nav-link" onClick={() => setView("settings")}><Settings size={17} /><span>Shop settings</span></button>}
        <button className="profile-row" onClick={logout}><span className="profile-avatar">{owner.username.slice(0, 1).toUpperCase()}</span><span><strong>{owner.username}</strong><small>{staffSession ? (staffSession.role + " · " + staffSession.branchName) : "Shop owner"}</small></span><LogOut size={16} /></button>
      </div>
    </aside>

    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="mobile-menu icon-btn" aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={menuOpen} aria-controls="desktop-navigation" onClick={() => setMenuOpen((v) => !v)}><Menu size={20} /></button>
          <div className="topbar-brand"><img src="/beboss-app-icon.png" alt="" /><span>BeBoss</span></div>
          <div className="topbar-context">
            <span className="topbar-kicker">SHOP WORKSPACE</span>
            <strong>{pageTitle}</strong>
            <small>{s(cloud.shop.shop_name) || "Retail operations"}</small>
          </div>
        </div>
        <div className="topbar-right">
          <button className="command-btn" onClick={() => setPaletteOpen(true)} title="Command menu (Ctrl+K)" aria-label="Open command menu"><Search size={16} /><span>Search commands</span><kbd>Ctrl K</kbd></button>
          <label className="desktop-language-control"><Languages size={16} /><select aria-label="Interface language" value={preferences.language} onChange={(event) => void saveDesktopPreferences({ ...preferences, language: event.target.value as DesktopPreferences["language"] })}>{DESKTOP_LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.short}</option>)}</select></label>
          <label className="global-search"><Search size={17} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products, sales, customers…" /></label>
          <button type="button" className="topbar-quick-action" onClick={() => { setView("checkout"); setMenuOpen(false); }} title="Open point of sale checkout"><ShoppingCart size={17} /><span>New sale</span></button>
          <button type="button" className={"connection-chip " + (offline ? "offline" : "online")} onClick={refresh} title="Refresh verified cloud data"><span className="connection-dot" /><span>{offline ? "Offline cache" : "Cloud connected"}</span></button>
          <button className="icon-btn topbar-refresh" onClick={refresh} title="Refresh workspace data" aria-label="Refresh workspace data"><RefreshCw size={17} className={busy ? "spin" : ""} /></button>
          <button className="icon-btn" onClick={() => void checkForDesktopUpdate(true)} disabled={checkingDesktopUpdate} title="Check for desktop updates" aria-label="Check for desktop updates"><Download size={17} className={checkingDesktopUpdate ? "spin" : ""} /></button>
          <NotificationBell />
          {!staffSession && <button className="icon-btn" onClick={() => setView("billing")} title="Announcements and billing" aria-label="Open announcements and billing"><Bell size={17} /></button>}
        </div>
      </header>

      <div className="page-content">
        {error && <div className="global-alert error"><AlertTriangle size={16} /><span>{error}</span><button onClick={() => setError("")}><X size={15} /></button></div>}
        {notice && <div className="global-alert success"><Check size={16} /><span>{notice}</span><button onClick={() => setNotice("")}><X size={15} /></button></div>}
        {desktopUpdateError && <div className="global-alert error"><AlertTriangle size={16} /><span>{desktopUpdateError}</span><button onClick={() => setDesktopUpdateError("")}><X size={15} /></button></div>}
        {desktopUpdateOffer && <div className="global-alert success desktop-update-banner" role="status">
          <Download size={17} />
          <span><strong>BeBoss Desktop {desktopUpdateOffer.version} is available.</strong> {desktopUpdateOffer.releaseNotes || "A verified platform update is ready."} {desktopUpdateOffer.platform === "windows"
            ? "BeBoss verifies the Windows publisher signature and SHA-256 before starting an in-place installer upgrade. Your existing app data and pending sync work stay in place."
            : desktopUpdateOffer.platform === "macos"
              ? "BeBoss verifies the DMG SHA-256 and macOS Gatekeeper assessment before opening it. Replace the existing app in Applications; do not uninstall or remove app data."
              : "BeBoss verifies the AppImage size and SHA-256. AppImage installations can be replaced atomically after you close BeBoss; Debian/RPM installations must be updated with their Linux package manager. Your app data and pending sync work stay in place."}</span>
          <button type="button" disabled={startingDesktopUpdate} onClick={() => void startDesktopUpdate(desktopUpdateOffer)}>{startingDesktopUpdate ? "Preparing update…" : "Update now"}</button>
          <button type="button" disabled={startingDesktopUpdate} aria-label="Later: dismiss desktop update" title="Later" onClick={() => { setDismissedDesktopUpdateVersion(desktopUpdateOffer.version); setDesktopUpdateOffer(null); }}><X size={15} /></button>
        </div>}
        {offline && <div className="offline-banner"><AlertTriangle size={17} /><span>Offline-first mode. Sales and stock changes are saved in an encrypted SQLite transaction queue and will sync when the connection returns.</span></div>}
        {!snapshot && <LoginHint />}
        {view === "welcome" && <WelcomePage cloud={cloud} snapshot={snapshot} offline={offline} revenueToday={revenueToday} profitToday={profitToday} lowStock={lowStock} onNavigate={setView} onReceipt={openReceipt} onAnnouncementAction={openAnnouncementAction} onRefresh={refresh} refreshing={busy} onOpenCommand={() => setPaletteOpen(true)} language={preferences.language} />}
        {view === "management" && <ManagementPage cloud={cloud} snapshot={snapshot} offline={offline} onNavigate={setView} onRefresh={refreshManagement} onAnnouncementAction={openAnnouncementAction} language={preferences.language} />}
        {view === "overview" && <OverviewPage cloud={cloud} snapshot={snapshot} offline={offline} revenueToday={revenueToday} profitToday={profitToday} stockCost={stockCost} receivables={receivables} lowStock={lowStock} onNavigate={setView} onOpenCommand={() => setPaletteOpen(true)} />}
        {view === "checkout" && <CheckoutPage key={checkoutStorageKey} storageKey={checkoutStorageKey} snapshot={snapshot} onCommit={commitSnapshot} onReceipt={openReceipt} offline={offline} busy={busy} cashierName={owner.username} />}
        {view === "products" && <ProductsPage snapshot={snapshot} onCommit={commitSnapshot} offline={offline} query={search} />}
        {view === "sales" && <SalesPage snapshot={snapshot} query={search} onReceipt={openReceipt} />}
        {view === "customers" && <CustomersPage snapshot={snapshot} onCommit={commitSnapshot} offline={offline} query={search} onReceipt={openReceipt} />}
        {view === "purchases" && <PurchasesPage snapshot={snapshot} onCommit={commitSnapshot} offline={offline} />}
        {view === "reports" && <ReportsPage snapshot={snapshot} />}
        {view === "finance" && <FinanceControlPage cloud={cloud} snapshot={snapshot} onAction={callAction} offline={offline} />}
        {view === "branches" && <BranchesPage cloud={cloud} snapshot={snapshot} onAction={callAction} onRefresh={refreshManagement} onNavigate={setView} offline={offline} />}
        {view === "staff" && <StaffPage cloud={cloud} snapshot={snapshot} onSaveStaff={saveStaffAccess} offline={offline}
          canInviteBranchCashier={staffSession?.role === "MANAGER"} managerBranchName={staffSession?.branchName || ""}
          onCreateStaffInvite={staffSession?.role === "MANAGER" ? createBranchCashierInvite : undefined} />}
        {view === "devices" && <DevicesPage cloud={cloud} onAction={callAction} onRefresh={refreshManagement} offline={offline} currentDeviceId={"DESKTOP:" + deviceId} />}
        {view === "transfers" && <TransfersPage cloud={cloud} snapshot={snapshot} onAction={callAction} onRefresh={refreshManagement} offline={offline} />}
        {view === "billing" && <BillingPage cloud={cloud} onNavigate={setView} onCheckout={async (payload) => {
          const result = await callAction("create_checkout", payload);
          if (result.checkoutUrl) {
            await window.beBossDesktop.openExternal(s(result.checkoutUrl));
            setNotice("Secure hosted checkout opened in your browser. BeBoss will activate the plan only after the provider confirms payment.");
          } else if (result.pending) {
            setNotice(s(result.message) || "The provider response is being reconciled. Review the payment queue before retrying.");
          }
        }} onPaymentProof={async (payload) => {
          const result = await callAction("submit_payment_proof", payload);
          setNotice("Mobile Money claim saved as pending verification. BeBoss will not activate the subscription until an administrator independently verifies the payment.");
          return result as Row;
        }} onRedeemCode={async (code) => {
          const result = await callAction("redeem_unlock_code", { code });
          if (owner) {
            const refreshed = await bootstrap(owner, false);
            if (!refreshed) throw new Error("The unlock code was redeemed, but this desktop could not refresh the cloud subscription state. Reconnect and refresh before recording business operations.");
          }
          return result as Row;
        }} />}
        {view === "diagnostics" && <DiagnosticsPage cloud={cloud} snapshot={snapshot} onRefresh={refresh} />}
        {view === "qnx" && <QnxDevelopmentPage />}
        {view === "sync" && <SyncHubPage
          cloud={cloud}
          deviceId={deviceId}
          offline={offline}
          snapshot={snapshot}
          shopSyncKey={s(cloud.shop?.id)}
          onRefresh={refresh}
          onPrepareLanPairing={prepareDesktopLanPairing}
          onMergeLanSnapshot={mergeLanSnapshot}
        />}
        {view === "admin" && <OwnerAccessPage cloud={cloud} />}
        {view === "masterAdmin" && <AdminConsolePage />}
        {view === "backup" && <BackupPage snapshot={snapshot} cloud={cloud} offline={offline} onCommit={commitSnapshot}
          onCreateBranchShare={async (branchIdFilter) => {
            const result = await callAction("create_branch_share", { snapshot, branchIdFilter });
            if (typeof result.token !== "string") throw new Error("The server did not return a signed DataShare package.");
            return {
              token: result.token,
              tokenLength: n(result.tokenLength),
              expiresAt: n(result.expiresAt),
              scope: s(result.scope) || "All branches",
              counts: result.counts && typeof result.counts === "object" ? result.counts : {}
            };
          }}
          onVerifyBranchShare={async (token) => {
            const result = await callAction("verify_branch_share", { token });
            if (!result.snapshot || typeof result.snapshot !== "object") throw new Error("The server did not return a verified branch snapshot.");
            return {
              snapshot: result.snapshot as Snapshot,
              scope: s(result.scope) || "All branches",
              expiresAt: n(result.expiresAt),
              counts: result.counts && typeof result.counts === "object" ? result.counts : {}
            };
          }}
        />}
        {view === "settings" && <SettingsPage snapshot={snapshot} cloud={cloud} onCommit={commitSnapshot} offline={offline} preferences={preferences} onSavePreferences={saveDesktopPreferences} onNavigate={setView} onRefresh={refresh} version={window.beBossDesktop.version} />}
        {desktopSubscriptionLocked && <div role="dialog" aria-modal="true" aria-labelledby="desktop-subscription-lock-title" style={{
           position: "fixed", inset: 0, zIndex: 12000, display: "grid", placeItems: "center",
           padding: 24, background: "rgba(12, 18, 28, 0.78)", backdropFilter: "blur(8px)"
         }}>
           <section className="panel" style={{ width: "min(560px, 100%)", padding: 28, boxShadow: "0 24px 80px rgba(0,0,0,.35)" }}>
             <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
               <span className="stat-icon orange"><ShieldAlert size={22} /></span>
               <div><span className="eyebrow">SHOP LICENCE</span><h2 id="desktop-subscription-lock-title">Subscription required</h2></div>
             </div>
             <p>{entitlementStatus === "SUSPENDED"
               ? "This shop subscription is suspended. Contact the registered owner or BeBoss support."
               : "The four-day trial or paid subscription has expired. Renew to resume sales, inventory, purchasing, staff administration and other business operations."}</p>
             <div className="info-note"><ShieldCheck size={17} /> Your encrypted local database, OS credential vault, receipts and pending synchronization queue are retained. BeBoss does not uninstall the app or delete your business records.</div>
             {staffSession
               ? <p className="muted">Ask the registered shop owner to renew the subscription. You can still sign out or use the permitted recovery modules.</p>
               : <div className="modal-actions" style={{ justifyContent: "flex-start", flexWrap: "wrap", marginTop: 20 }}>
                   <button className="btn-primary" onClick={() => setView("billing")}><CreditCard size={16} /> Renew / activate</button>
                   <button className="btn-outline" onClick={() => setView("backup")}><Database size={16} /> Backup & recovery</button>
                   <button className="btn-outline" onClick={() => setView("sync")}><RefreshCw size={16} /> Cloud recovery</button>
                 </div>}
             {staffSession && <button className="btn-outline" onClick={logout}>Lock / sign out</button>}
           </section>
         </div>}
         <footer className="app-footer"><span>BeBoss Desktop · Version {window.beBossDesktop.version}</span><span>Last cloud snapshot {new Date(cloud.snapshotUpdatedAt || 0).toLocaleString()} · {cloud.verifiedChunks} verified chunks</span></footer>
      </div>
    </main>
    {receipt && <ReceiptPreview receipt={receipt} onClose={() => setReceipt(null)} />}
    <NotificationBridge offline={offline} lowStock={lowStock} ownerName={owner.username} announcements={cloud.announcements} />
    <NotificationToasts />
    {paletteOpen && <CommandPalette
      cloud={cloud}
      snapshot={snapshot}
      nav={NAV}
      onClose={() => setPaletteOpen(false)}
      onNavigate={(nextView) => { setSearch(""); setView(nextView); }}
      onQuickSearch={(nextView, term) => { setSearch(term); setView(nextView); }}
      onRefresh={() => { void refresh(); }}
    />}
  </div>;
}

/** Keep native-only setup, storage and device services out of ordinary browser previews. */
export default function App() {
  if (!window.beBossDesktop?.isNative) return <BrowserRuntimeNotice />;
  return <NativeDesktopApp />;
}
