import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, CloudDownload, CloudUpload, Database, HardDriveDownload, Laptop, LoaderCircle, RefreshCw, Search, ShieldCheck, Smartphone, Wifi, WifiOff } from "lucide-react";
import { dateTime, n, s } from "../../lib/format";
import type { CloudState, Snapshot } from "../../lib/types";
import { formatSyncAge, summarizeDeviceFleet } from "../../lib/sync-operations";
import { PageHeading, StatCard, StatusPill } from "../ui";

type Pending = { id: string; payload: any; hlc: number; expectedUpdatedAt: number; queued?: boolean };
type LanImportCandidate = {
  snapshot: Snapshot;
  peerIp: string;
  peerName: string;
  pulledRecords: number;
  latencyMs: number;
};

export function SyncHubPage({ cloud, deviceId, offline, snapshot, shopSyncKey, onRefresh, onPrepareLanPairing, onMergeLanSnapshot }: {
  cloud: CloudState; deviceId: string; offline: boolean; snapshot: Snapshot | null; shopSyncKey: string;
  onRefresh: () => Promise<void> | void;
  onPrepareLanPairing: () => Promise<string>;
  onMergeLanSnapshot: (snapshot: Snapshot) => Promise<void>;
}) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [hubs, setHubs] = useState<Array<{ id: string; shopName: string; branchName: string; ipAddress: string; port: number; productsCount: number; salesCount: number; branchesCount: number; lastSeenAt: number }>>([]);
  const [discovering, setDiscovering] = useState(false);
  const [lanSyncing, setLanSyncing] = useState(false);
  const [lanImporting, setLanImporting] = useState(false);
  const [lanCandidate, setLanCandidate] = useState<LanImportCandidate | null>(null);
  const [manualIp, setManualIp] = useState("");
  const [lanNotice, setLanNotice] = useState("");
  const [outbox, setOutbox] = useState(0);
  const [unassignedOutbox, setUnassignedOutbox] = useState(0);
  const [queueStatusVerified, setQueueStatusVerified] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [fleetFilter, setFleetFilter] = useState("ALL");
  const [fleetQuery, setFleetQuery] = useState("");

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setQueueStatusVerified(false);
    setError("");
    try {
      if (!shopSyncKey) throw new Error("The active shop identity is unavailable; local queue records were not read.");
      // All reads must succeed before this UI can claim the queue is empty.
      const [count, list, unassigned] = await Promise.all([
        window.beBossDesktop.local.outboxCount(shopSyncKey),
        window.beBossDesktop.local.pending(shopSyncKey),
        window.beBossDesktop.local.unassignedOutboxCount()
      ]);
      setOutbox(n(count));
      setPending(Array.isArray(list) ? list : []);
      setUnassignedOutbox(n(unassigned));
      setQueueStatusVerified(true);
    } catch (e) {
      setQueueStatusVerified(false);
      setError(e instanceof Error ? e.message : "Could not verify the local sync queue. No zero-pending status is assumed.");
    } finally { setLoading(false); }
  }, [shopSyncKey]);

  const fleet = useMemo(
    () => summarizeDeviceFleet(cloud.devices ?? [], cloud.serverTime || Date.now()),
    [cloud.devices, cloud.serverTime]
  );
  const visibleFleet = useMemo(() => fleet.records.filter((record) => {
    const state = record.state;
    const matchesFilter = fleetFilter === "ALL" ||
      (fleetFilter === "NEEDS_ATTENTION" && !["HEALTHY", "PAUSED"].includes(state)) ||
      state === fleetFilter;
    const device = record.device;
    const term = fleetQuery.trim().toLowerCase();
    const matchesQuery = !term || [device.device_name, device.assigned_user_name, device.assigned_username,
      device.branch_name, device.device_id, device.role].some((value) => s(value).toLowerCase().includes(term));
    return matchesFilter && matchesQuery;
  }), [fleet.records, fleetFilter, fleetQuery]);

  useEffect(() => { void loadStatus(); }, [loadStatus]);

  // Discover a paired Android LAN hub when the owner opens Sync Hub. If there
  // is exactly one phone, prepare a signed read-only preview automatically;
  // importing still requires the owner to confirm in the UI.
  const prepareLanPairingRef = useRef(onPrepareLanPairing);
  useEffect(() => { prepareLanPairingRef.current = onPrepareLanPairing; }, [onPrepareLanPairing]);

  useEffect(() => {
    if (offline || !shopSyncKey) return;
    let active = true;
    void (async () => {
      setDiscovering(true);
      try {
        const pairedShopKey = await prepareLanPairingRef.current();
        const peers = await window.beBossDesktop.lan.discoverHubs(pairedShopKey, 3500);
        if (!active) return;
        setHubs(peers);
        if (peers.length === 1) {
          setLanNotice("A paired Android phone was found. Preparing a signed, read-only preview; no records will change until you choose Import / merge.");
          const phone = peers[0];
          const result = await window.beBossDesktop.lan.pullFromHub(pairedShopKey, phone.ipAddress, phone.port);
          const remote = result.pulledSnapshot as Snapshot;
          if (!result.success || !remote || !remote.metadata || !Array.isArray(remote.products) || !Array.isArray(remote.sales)) {
            throw new Error("The phone did not return a valid authenticated shop snapshot.");
          }
          if (!active) return;
          setLanCandidate({
            snapshot: remote,
            peerIp: result.peerIp || phone.ipAddress,
            peerName: phone.shopName,
            pulledRecords: n(result.pulledRecords),
            latencyMs: n(result.latencyMs)
          });
          setLanNotice("A signed, read-only phone preview is ready. Review it and choose Import / merge to add those records to this desktop.");
        } else if (peers.length > 1) {
          setLanNotice(`Found ${peers.length} authenticated BeBoss phone hubs. Choose the phone you want to preview.`);
        } else {
          setLanNotice("Your cloud snapshot is loaded. No phone LAN hub was found; connect the Android phone to this Wi-Fi or hotspot and keep its BeBoss LAN Hub running, then choose Discover phone.");
        }
      } catch (e) {
        if (active) {
          setLanNotice("Cloud data remains loaded. Phone LAN discovery was unavailable; connect the Android phone to the same Wi-Fi or hotspot and retry Discover phone.");
          console.warn("Automatic BeBoss phone discovery did not complete.", e);
        }
      } finally {
        if (active) setDiscovering(false);
      }
    })();
    return () => { active = false; };
  }, [offline, shopSyncKey]);

  async function syncNow() {
    setSyncing(true); setError("");
    try {
      await onRefresh();
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed. Your queued changes remain saved on this device.");
    } finally { setSyncing(false); }
  }

  async function discoverLanPeers() {
    setDiscovering(true); setError(""); setLanNotice("");
    try {
      const pairedShopKey = await onPrepareLanPairing();
      const peers = await window.beBossDesktop.lan.discoverHubs(pairedShopKey, 8_000);
      setHubs(peers);
      setLanNotice(peers.length
        ? `Found ${peers.length} authenticated BeBoss phone/terminal hub(s) on this network.`
        : "No authenticated hub beacon was found. Check that both devices are on the same Wi-Fi/hotspot, that the phone LAN Hub is running, or enter its local IP below.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "LAN discovery failed. Your encrypted cloud snapshot remains unchanged.");
    } finally { setDiscovering(false); }
  }

  async function previewPhoneData(ipAddress: string, port = 8989, peerName = "Android phone") {
    setLanSyncing(true); setError(""); setLanNotice(""); setLanCandidate(null);
    try {
      const pairedShopKey = await onPrepareLanPairing();
      const result = await window.beBossDesktop.lan.pullFromHub(pairedShopKey, ipAddress, port);
      const remote = result.pulledSnapshot as Snapshot;
      if (!result.success || !remote || !remote.metadata || !Array.isArray(remote.products) || !Array.isArray(remote.sales)) {
        throw new Error("The phone did not return a valid, authenticated shop snapshot. Nothing was imported.");
      }
      setLanCandidate({
        snapshot: remote,
        peerIp: result.peerIp || ipAddress,
        peerName,
        pulledRecords: n(result.pulledRecords),
        latencyMs: n(result.latencyMs)
      });
      setLanNotice("Read-only phone preview is ready. No desktop records were sent and the phone was not changed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not safely preview phone data. The phone and desktop records remain unchanged.");
    } finally { setLanSyncing(false); }
  }

  async function applyPhoneDataPreview() {
    if (!lanCandidate || lanImporting) return;
    setLanImporting(true); setError("");
    try {
      await onMergeLanSnapshot(lanCandidate.snapshot);
      setLanCandidate(null);
      setLanNotice("The verified phone snapshot was merged into this desktop. The original phone data was not changed.");
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The phone snapshot could not be merged. The preview is retained so you can retry.");
    } finally { setLanImporting(false); }
  }

  async function syncWithLanPeer(ipAddress: string, port = 8989) {
    setLanSyncing(true); setError(""); setLanNotice(""); setLanCandidate(null);
    try {
      if (!snapshot) throw new Error("This desktop has no local snapshot. Use the read-only phone preview and import flow first.");
      const pairedShopKey = await onPrepareLanPairing();
      const result = await window.beBossDesktop.lan.syncWithHub(pairedShopKey, ipAddress, port, snapshot as unknown as Record<string, unknown>);
      await onMergeLanSnapshot(result.pulledSnapshot as Snapshot);
      setLanNotice(result.message + " The merged records were saved to the encrypted desktop outbox/cloud sync path.");
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "LAN synchronization failed. Existing local and phone data have not been deleted.");
    } finally { setLanSyncing(false); }
  }

  const phoneRecordCounts = (value: Snapshot) => [
    ["Products", value.products?.length ?? 0],
    ["Customers", value.customers?.length ?? 0],
    ["Sales", value.sales?.length ?? 0],
    ["Sale items", value.saleItems?.length ?? 0],
    ["Customer payments", value.customerPayments?.length ?? 0],
    ["Purchases", value.purchases?.length ?? 0],
    ["Stock transfers", value.stockTransfers?.length ?? 0],
    ["Branches", value.branches?.length ?? 0],
    ["Staff", value.users?.length ?? 0]
  ] as Array<[string, number]>;

  const lastSync = cloud.snapshotUpdatedAt ? dateTime(cloud.snapshotUpdatedAt) : "Not synced yet";
  const opLabel = (op: string) => {
    const clean = s(op).toUpperCase();
    if (clean === "SALE") return "New sale";
    if (clean === "LAN_IMPORT") return "Phone / LAN import";
    if (clean === "STAFF_ACCESS_UPDATE") return "Staff access update";
    if (clean.includes("CUSTOMER")) return "Customer update";
    if (clean.includes("PRODUCT")) return "Product update";
    if (clean.includes("PURCHASE")) return "Purchase";
    if (clean.includes("TRANSFER")) return "Stock transfer";
    return s(op) || "Snapshot update";
  };

  return <div className="page-stack">
    <PageHeading eyebrow="CLOUD CONNECTIVITY" title="Sync hub"
      description="Inspect this terminal's encrypted offline queue, signed cloud snapshot and upload status."
      action={<button className="btn-primary" disabled={syncing} onClick={syncNow}>{syncing ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />}Sync now</button>} />

    <div className="stat-grid four">
      <StatCard label="Connection" value={!queueStatusVerified ? "Unknown" : offline ? "Offline cache" : outbox > 0 ? "Upload pending" : cloud.verifiedChunks > 0 ? "Verified" : "Online"} sub={!queueStatusVerified ? "Local queue could not be verified. Retry before assuming this terminal is clear." : offline ? "Changes remain in the local queue" : outbox > 0 ? "Local transactions are waiting to upload" : cloud.verifiedChunks > 0 ? "A signed snapshot is verified" : "Online; no verified snapshot is available yet"} icon={!queueStatusVerified || offline ? WifiOff : Wifi} tone={!queueStatusVerified || offline || outbox > 0 ? "orange" : cloud.verifiedChunks > 0 ? "green" : "blue"} />
      <StatCard label="Outbox pending" value={queueStatusVerified ? String(outbox) : "—"} sub={!queueStatusVerified ? "Queue count unavailable; database read must succeed" : outbox ? "Transactions awaiting upload" : "No queued local transactions"} icon={CloudUpload} tone={!queueStatusVerified || outbox ? "orange" : "blue"} />
      <StatCard label="Verified chunks" value={String(cloud.verifiedChunks || 0)} sub="Signed snapshot integrity" icon={ShieldCheck} tone="purple" />
      <StatCard label="Last cloud sync" value={cloud.snapshotUpdatedAt ? "Synced" : "Never"} sub={lastSync} icon={CloudDownload} tone="blue" />
    </div>

    <section className="panel span-2 sync-fleet-panel">
      <div className="panel-heading">
        <div><span className="eyebrow muted">ENTERPRISE OPERATIONS · CLOUD DEVICE REGISTRY</span><h3>Terminal fleet health</h3><p>Fleet state is based on each registered terminal's last successful cloud sync, not an assumed live connection.</p></div>
        <span className="status-pill">{fleet.healthy} RECENTLY SYNCED</span>
      </div>
      <div className="stat-grid four">
        <StatCard label="Recently synced" value={String(fleet.healthy)} sub="Successful sync in the last 15 minutes" icon={CheckCircle2} tone="green" />
        <StatCard label="Delayed" value={String(fleet.delayed)} sub="16 minutes to 2 hours since last sync" icon={Clock3} tone="orange" />
        <StatCard label="Stale" value={String(fleet.stale)} sub="More than 2 hours since last sync" icon={WifiOff} tone={fleet.stale ? "orange" : "blue"} />
        <StatCard label="First sync / pairing" value={String(fleet.neverSynced + fleet.pendingPairing)} sub={fleet.neverSynced + " paired · " + fleet.pendingPairing + " awaiting pairing"} icon={Smartphone} />
      </div>
      <div className="enterprise-toolbar-controls">
        <label className="enterprise-search"><Search size={15} /><input value={fleetQuery} onChange={(event) => setFleetQuery(event.target.value)} placeholder="Find a terminal, operator or branch" /></label>
        <select aria-label="Filter terminal fleet by sync state" value={fleetFilter} onChange={(event) => setFleetFilter(event.target.value)}>
          <option value="ALL">All terminal states</option>
          <option value="NEEDS_ATTENTION">Needs attention</option>
          <option value="HEALTHY">Recently synced</option>
          <option value="DELAYED">Delayed</option>
          <option value="STALE">Stale</option>
          <option value="NEVER_SYNCED">Never synced</option>
          <option value="PENDING_PAIRING">Pairing pending</option>
          <option value="PAUSED">Paused</option>
        </select>
      </div>
      {visibleFleet.length ? <div className="table-wrap">
        <table><thead><tr><th>Terminal</th><th>Platform</th><th>Operator</th><th>Branch</th><th>Last successful sync</th><th>Sync health</th></tr></thead><tbody>
          {visibleFleet.map((record) => {
            const device = record.device;
            const desktop = s(device.device_id).startsWith("DESKTOP:");
            return <tr key={s(device.id) || s(device.device_id)}>
              <td><strong>{s(device.device_name) || (desktop ? "BeBoss Desktop" : "POS terminal")}</strong><small className="cell-sub mono">{s(device.device_id) || "Invitation not redeemed"}</small></td>
              <td>{desktop ? <><Laptop size={13} /> Desktop</> : <><Smartphone size={13} /> Android / POS</>}</td>
              <td>{s(device.assigned_user_name) || s(device.assigned_username) || "Unassigned"}</td>
              <td>{s(device.branch_name) || "Not assigned"}</td>
              <td>{record.lastSyncedAt ? dateTime(record.lastSyncedAt) + " · " + formatSyncAge(record.ageMinutes) : "No successful sync recorded"}</td>
              <td><StatusPill value={record.state.replaceAll("_", " ")} /></td>
            </tr>;
          })}
        </tbody></table>
      </div> : <div className="empty-state compact"><span><AlertTriangle size={20} /></span><strong>{fleet.total ? "No terminals match this filter" : "No registered terminals returned"}</strong><p>{fleet.total ? "Change the search or state filter to review another part of the fleet." : "Refresh cloud management records after the owner has registered the first terminal."}</p></div>}
      <div className="health-foot"><span>Fleet summary</span><strong>{fleet.active} active · {fleet.paired} paired · {fleet.paused} paused · {fleet.total} total</strong></div>
      <p className="panel-hint">Health thresholds: recently synced within 15 minutes; delayed up to 2 hours; stale after 2 hours. “Never synced” means the cloud device registry has no successful-sync timestamp yet.</p>
    </section>

    {queueStatusVerified && unassignedOutbox > 0 && <div className="global-alert error" role="alert">
      <AlertTriangle size={16} />
      <span>{unassignedOutbox.toLocaleString()} older offline transaction(s) were created before BeBoss added shop-scoped local storage. They have been quarantined and will not be uploaded to this account automatically. Contact BeBoss support or export a trusted recovery backup to identify their original shop before migration.</span>
    </div>}

    {error && <div className="global-alert error"><AlertTriangle size={16} /><span>{error}</span><button onClick={() => void loadStatus()}>Retry</button></div>}

    <section className="panel span-2 lan-mesh-panel">
      <div className="panel-heading">
        <div><span className="eyebrow muted">LOCAL NETWORK · WI-FI · HOTSPOT</span><h3>Android phone and desktop LAN sync</h3></div>
        <div className="row-actions">
          <button className="btn-outline small" disabled={discovering || lanSyncing || !shopSyncKey} onClick={() => void discoverLanPeers()}>
            {discovering ? <LoaderCircle className="spin" size={14} /> : <Search size={14} />}
            {discovering ? "Discovering…" : "Discover phones"}
          </button>
        </div>
      </div>
      <p className="backup-desc">Desktop pairs with the shop's server-issued 256-bit LAN credential, discovers Android hubs using signed UDP beacons, then exchanges encrypted snapshots over the local network. Internet access is not required after the key has been provisioned once.</p>
      {(lanNotice || error) && <div className={"global-alert " + (error ? "error" : "success")}><span>{error || lanNotice}</span></div>}
      {hubs.length > 0 && <div className="table-wrap"><table><thead><tr><th>Phone / hub</th><th>Local IP</th><th>Products</th><th>Sales</th><th>Branches</th><th className="right">Action</th></tr></thead><tbody>
        {hubs.map((hub) => <tr key={hub.ipAddress}><td><span className="strong">{hub.shopName}</span><br/><small>{hub.branchName}</small></td><td className="mono">{hub.ipAddress}:{hub.port}</td><td>{hub.productsCount}</td><td>{hub.salesCount}</td><td>{hub.branchesCount}</td><td className="right"><div className="row-actions"><button className="btn-outline small" disabled={lanSyncing || lanImporting} onClick={() => void previewPhoneData(hub.ipAddress, hub.port, hub.shopName)}><CloudDownload size={13}/>Preview phone</button>{snapshot && <button className="btn-primary small" disabled={lanSyncing || lanImporting} onClick={() => void syncWithLanPeer(hub.ipAddress, hub.port)}><Laptop size={13}/>2-way sync</button>}</div></td></tr>)}
      </tbody></table></div>}
      {lanCandidate && <section className="lan-import-preview" aria-live="polite" aria-label="Phone data import preview">
        <div className="lan-import-preview-head">
          <span className="lan-import-preview-icon"><ShieldCheck size={18}/></span>
          <div><strong>Verified phone snapshot preview</strong><small>{lanCandidate.peerName} · {lanCandidate.peerIp} · {lanCandidate.latencyMs.toLocaleString()} ms</small></div>
          <span className="lan-import-preview-count">{lanCandidate.pulledRecords.toLocaleString()} records</span>
        </div>
        <div className="lan-import-preview-grid">
          {phoneRecordCounts(lanCandidate.snapshot).map(([label, count]) => <div key={label}><span>{label}</span><strong>{count.toLocaleString()}</strong></div>)}
        </div>
        <p>The preview was read-only. Import merges these records with any existing desktop data using BeBoss version clocks and deletion tombstones. Nothing will be deleted from the phone.</p>
        <div className="row-actions"><button className="btn-primary small" disabled={lanImporting} onClick={() => void applyPhoneDataPreview()}>{lanImporting ? <LoaderCircle className="spin" size={14}/> : <CheckCircle2 size={14}/>}Import and merge into desktop</button><button className="btn-outline small" disabled={lanImporting} onClick={() => setLanCandidate(null)}>Cancel preview</button></div>
      </section>}
      <div className="row-actions lan-manual-row">
        <label className="lan-ip-field"><span>Enter phone local IP when discovery is blocked</span><input value={manualIp} onChange={(event) => setManualIp(event.target.value)} placeholder="192.168.43.1" inputMode="decimal" /></label>
        <button className="btn-outline small" disabled={lanSyncing || lanImporting || !manualIp.trim()} onClick={() => void previewPhoneData(manualIp.trim())}>{lanSyncing ? <LoaderCircle className="spin" size={14}/> : <CloudDownload size={14}/>}Preview phone by IP</button>
        {snapshot && <button className="btn-outline small" disabled={lanSyncing || lanImporting || !manualIp.trim()} onClick={() => void syncWithLanPeer(manualIp.trim())}><Wifi size={14}/>2-way sync</button>}
      </div>
      <div className="health-foot"><span>Security</span><strong>HMAC-authenticated · AES-256-GCM encrypted · replay protected · private IP only</strong></div>
    </section>

    <section className="panel span-2">
      <div className="panel-heading"><div><span className="eyebrow muted">OFFLINE QUEUE</span><h3>Pending transactions</h3></div><button className="btn-outline small" disabled={loading} onClick={() => void loadStatus()}><RefreshCw size={14} className={loading ? "spin" : ""} />Refresh status</button></div>
      {!queueStatusVerified ? <div className="empty-state compact"><span><AlertTriangle size={22} /></span><strong>Local queue status is not verified</strong><p>BeBoss could not confirm the encrypted outbox and pending records. Retry the status check before assuming that all changes have synchronized.</p></div>
        : pending.length === 0 ? <div className="empty-state compact"><span><CheckCircle2 size={22} /></span><strong>No pending transactions</strong><p>This terminal currently has no queued local changes. Check the last verified cloud snapshot above to confirm the remote state.</p></div>
        : <div className="table-wrap"><table><thead><tr><th>Operation</th><th>Queued</th><th>Version (HLC)</th><th className="right">Action</th></tr></thead><tbody>
          {pending.map((item) => <tr key={s(item.id) || s(item.hlc)}><td className="strong">{opLabel(s(item.payload?.__op || item.payload?.operation || ""))}</td><td><span className="status-pill warn">QUEUED</span></td><td className="mono">{s(item.hlc)}</td><td className="right"><button className="btn-outline small" disabled={syncing} onClick={syncNow}><CloudUpload size={13} />Upload</button></td></tr>)}
        </tbody></table></div>}
    </section>

    <div className="dashboard-grid">
      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow muted">THIS TERMINAL</span><h3>Device identity</h3></div><Database size={18} className="muted-icon" /></div>
        <div className="health-row"><span className="health-dot good" /><div><strong>Device ID</strong><small className="mono">{deviceId || "Not provisioned"}</small></div></div>
        <div className="health-row"><span className="health-dot good" /><div><strong>Platform</strong><small>{window.beBossDesktop.platform}</small></div></div>
        <div className="health-foot"><span>App version</span><strong>{window.beBossDesktop.version}</strong></div>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow muted">HOW SYNC WORKS</span><h3>Offline-first safety</h3></div><HardDriveDownload size={18} className="muted-icon" /></div>
        <div className="health-row"><span className="health-dot good" /><div><strong>Encrypted local queue</strong><small>Sales and stock changes are written to an encrypted SQLite transaction queue first.</small></div></div>
        <div className="health-row"><span className="health-dot good" /><div><strong>Automatic retry</strong><small>Queued changes upload automatically when the connection returns.</small></div></div>
        <div className="health-row"><span className="health-dot good" /><div><strong>Conflict-safe merge</strong><small>Concurrent edits from phone and desktop merge with version and tombstone rules.</small></div></div>
      </section>
    </div>
  </div>;
}