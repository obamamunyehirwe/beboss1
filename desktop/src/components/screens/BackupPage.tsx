import type React from "react";
import { useEffect, useState } from "react";
import { AlertTriangle, Archive, Check, Clipboard, CloudDownload, Database, Download, FileCheck2, Save, Share2, ShieldCheck, Upload } from "lucide-react";
import { errorText, rows, s } from "../../lib/format";
import { mergeSnapshots } from "../../lib/snapshot-merge";
import {
  appendBranchShareHistory,
  BRANCH_SHARE_COLLECTIONS,
  BRANCH_SHARE_HISTORY_KEY,
  buildBranchSharePreview,
  formatShareExpiry,
  parseBranchShareHistory,
  snapshotRecordCounts,
  totalShareRecords,
  type BranchShareHistoryEntry,
  type BranchSharePreview,
  type ShareRecordCounts
} from "../../lib/data-share";
import type { CloudState, CommitSnapshot, Snapshot } from "../../lib/types";
import { PageHeading, StatCard, StatusPill } from "../ui";

const PORTABLE_PREFIX = "BBPORTABLE1:";
const PORTABLE_KDF_ITERATIONS = 310_000;
function base64Encode(bytes: Uint8Array): string { let binary = ""; for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)); return btoa(binary); }
function base64Decode(value: string): Uint8Array { const binary = atob(value); return Uint8Array.from(binary, (character) => character.charCodeAt(0)); }
async function derivePortableKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> { const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase) as BufferSource, "PBKDF2", false, ["deriveKey"]); return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations: PORTABLE_KDF_ITERATIONS, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]); }
async function encryptPortableBackup(cleartext: string, passphrase: string): Promise<string> { if (passphrase.length < 12) throw new Error("Choose a backup passphrase with at least 12 characters."); const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12)); const key = await derivePortableKey(passphrase, salt); const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, new TextEncoder().encode(cleartext) as BufferSource); return PORTABLE_PREFIX + JSON.stringify({ version: 1, kdf: "PBKDF2-SHA256", iterations: PORTABLE_KDF_ITERATIONS, salt: base64Encode(salt), iv: base64Encode(iv), ciphertext: base64Encode(new Uint8Array(ciphertext)) }); }
async function decryptPortableBackup(stored: string, passphrase: string): Promise<string> { if (!stored.startsWith(PORTABLE_PREFIX)) return stored; if (passphrase.length < 12) throw new Error("Enter the passphrase used when this backup was created."); let envelope: { version: number; kdf: string; iterations: number; salt: string; iv: string; ciphertext: string }; try { envelope = JSON.parse(stored.slice(PORTABLE_PREFIX.length)); } catch { throw new Error("The encrypted backup envelope is damaged."); } if (envelope.version !== 1 || envelope.kdf !== "PBKDF2-SHA256" || envelope.iterations !== PORTABLE_KDF_ITERATIONS) throw new Error("Unsupported backup encryption version."); const salt = base64Decode(envelope.salt), iv = base64Decode(envelope.iv), ciphertext = base64Decode(envelope.ciphertext); if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 17) throw new Error("The encrypted backup is incomplete."); const key = await derivePortableKey(passphrase, salt); try { const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, ciphertext as BufferSource); return new TextDecoder().decode(clear); } catch { throw new Error("The backup passphrase is incorrect or the file has been modified."); } }
export type BranchShareCreateResult = {
  token: string; tokenLength?: number; expiresAt: number; scope: string; counts?: Partial<ShareRecordCounts>;
};
export type BranchShareVerifyResult = {
  snapshot: Snapshot; scope: string; expiresAt: number; counts?: Partial<ShareRecordCounts>;
};

export function BackupPage({ snapshot, cloud, offline, onCommit, onCreateBranchShare, onVerifyBranchShare }: {
  snapshot: Snapshot | null;
  cloud: CloudState;
  offline: boolean;
  onCommit: CommitSnapshot;
  onCreateBranchShare: (branchIdFilter: string) => Promise<BranchShareCreateResult>;
  onVerifyBranchShare: (token: string) => Promise<BranchShareVerifyResult>;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [paste, setPaste] = useState("");
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [shareBranchId, setShareBranchId] = useState("ALL");
  const [shareToken, setShareToken] = useState("");
  const [importToken, setImportToken] = useState("");
  const [shareFile, setShareFile] = useState<File | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareMessage, setShareMessage] = useState("");
  const [shareError, setShareError] = useState("");
  const [shareManifest, setShareManifest] = useState<(BranchShareCreateResult & { counts: ShareRecordCounts }) | null>(null);
  const [sharePreview, setSharePreview] = useState<BranchSharePreview | null>(null);
  const [shareHistory, setShareHistory] = useState<BranchShareHistoryEntry[]>([]);
  const [shareHistoryReady, setShareHistoryReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void window.beBossDesktop.secureStore.get(BRANCH_SHARE_HISTORY_KEY)
      .then((stored) => {
        const history = parseBranchShareHistory(stored);
        if (!cancelled) {
          setShareHistory(history);
          setShareHistoryReady(true);
          setShareError("");
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setShareHistoryReady(false);
          setShareError("Protected DataShare replay history could not be verified. Imports remain disabled until the history store is readable: " + errorText(e));
        }
      });
    return () => { cancelled = true; };
  }, []);

  async function retryShareHistory() {
    setShareHistoryReady(false);
    setShareError("");
    try {
      const history = parseBranchShareHistory(await window.beBossDesktop.secureStore.get(BRANCH_SHARE_HISTORY_KEY));
      setShareHistory(history);
      setShareHistoryReady(true);
    } catch (e) {
      setShareError("Protected DataShare replay history could not be verified. Imports remain disabled: " + errorText(e));
    }
  }

  async function exportSnapshot() {
    setBusy(true); setError(""); setNotice("");
    try {
      if (!snapshot) throw new Error("Sync the shop snapshot before exporting a backup.");
      const payload = {
        format: "BBSHARE1-BACKUP", app: "BeBoss Desktop", version: window.beBossDesktop.version,
        exportedAt: Date.now(), shop: s(cloud.shop?.shop_name), owner: s(cloud.shop?.owner_username),
        tableCounts: {
          products: rows(snapshot.products).length, sales: rows(snapshot.sales).length,
          customers: rows(snapshot.customers).length, branches: rows(snapshot.branches).length
        },
        snapshot
      };
      if (passphrase !== confirmPassphrase) throw new Error("The backup passphrases do not match.");
      const encrypted = await encryptPortableBackup(JSON.stringify(payload), passphrase);
      const result = await window.beBossDesktop.exportBackupFile(encrypted);
      setNotice("Portable AES-256-GCM backup saved to " + result.filePath + " · SHA-256 " + result.sha256.slice(0, 16) + "…");
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function restoreFromText() {
    setBusy(true); setError(""); setNotice("");
    try {
      if (!paste.trim()) throw new Error("Paste a BeBoss backup JSON first.");
      if (!snapshot) throw new Error("Initialize the shop snapshot before restoring.");
      const parsed = JSON.parse(await decryptPortableBackup(paste.trim(), passphrase));
      const imported = (parsed.snapshot ?? parsed) as Snapshot;
      if (!imported || typeof imported !== "object" || (!Array.isArray(imported.products) && !imported.shopProfile)) {
        throw new Error("This JSON is not a valid BeBoss snapshot backup.");
      }
      const merged = mergeSnapshots(snapshot, imported).snapshot as Snapshot;
      await onCommit((next) => { Object.assign(next, merged); }, "RESTORE");
      setNotice("Backup merged into the shop snapshot and queued for secure cloud synchronization.");
      setPaste("");
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function restoreFromFile() {
    setBusy(true); setError(""); setNotice("");
    try {
      if (!backupFile) throw new Error("Choose a BeBoss backup file first.");
      if (backupFile.size > 70_000_000) throw new Error("Backup exceeds the 70 MB safety limit.");
      if (!/\.(bbbackup|json)$/i.test(backupFile.name)) throw new Error("Choose a .bbbackup or .json backup file.");
      if (!snapshot) throw new Error("Initialize the shop snapshot before restoring.");
      // File.text() only reads the file explicitly selected by the local user.
      // No native command accepts arbitrary filesystem paths from the renderer.
      const stored = await backupFile.text();
      const parsed = JSON.parse(await decryptPortableBackup(stored, passphrase));
      const imported = (parsed.snapshot ?? parsed) as Snapshot;
      const merged = mergeSnapshots(snapshot, imported).snapshot as Snapshot;
      await onCommit((next) => { Object.assign(next, merged); }, "RESTORE");
      setNotice("Backup file merged into the shop snapshot and queued for cloud synchronization.");
      setBackupFile(null);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  async function createBranchShare() {
    setShareBusy(true); setShareError(""); setShareMessage("");
    try {
      if (!snapshot) throw new Error("Sync the shop snapshot before creating a branch share package.");
      const created = await onCreateBranchShare(shareBranchId);
      const token = created.token;
      if (!token.startsWith("BBSHARE2:")) throw new Error("The server did not return a shop-scoped BBSHARE2 token.");
      const counts = { ...snapshotRecordCounts(snapshot), ...(created.counts ?? {}) };
      setShareToken(token);
      setShareManifest({ ...created, counts });
      setSharePreview(null);
      setShareMessage("Signed DataShare package created. Review the scope, record manifest and expiry before sending it to the intended terminal.");
    } catch (e) { setShareError(errorText(e)); }
    finally { setShareBusy(false); }
  }

  async function copyBranchShare() {
    if (!shareToken) return;
    try {
      await navigator.clipboard.writeText(shareToken);
      setShareMessage("Branch share token copied. Send it only to the intended BeBoss shop terminal.");
    } catch { setShareError("Clipboard access is unavailable. Select the token and copy it manually."); }
  }

  function downloadBranchShare() {
    if (!shareToken) return;
    const url = URL.createObjectURL(new Blob([shareToken], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "BeBoss-Branch-Share.beboss";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function importBranchShare() {
    setShareBusy(true); setShareError(""); setShareMessage(""); setSharePreview(null);
    try {
      if (!shareHistoryReady) throw new Error("The protected DataShare replay history is unavailable. Retry the history check before verifying an import.");
      if (!snapshot) throw new Error("Initialize the shop snapshot before importing a branch package.");
      if (shareFile && shareFile.size > 4 * 1024 * 1024) {
        throw new Error("The selected branch package exceeds the 4 MB Android DataShare limit.");
      }
      const fileToken = shareFile ? await shareFile.text() : "";
      const token = importToken.trim() || fileToken.trim();
      if (!token.startsWith("BBSHARE2:") && !token.startsWith("BBSHARE1:")) {
        throw new Error("Choose a .beboss package or paste a valid BBSHARE2 token (legacy BBSHARE1 is accepted only during migration).");
      }
      if (token.length > 4 * 1024 * 1024) throw new Error("The branch share package exceeds the 4 MB Android DataShare limit.");

      // Read-only server verification checks the signature, tenant, package format and expiry.
      const verified = await onVerifyBranchShare(token);
      const preview = buildBranchSharePreview(snapshot, verified.snapshot, verified.scope, verified.expiresAt);
      const history = parseBranchShareHistory(await window.beBossDesktop.secureStore.get(BRANCH_SHARE_HISTORY_KEY));
      if (history.some((item) => item.nonce === preview.nonce)) {
        throw new Error("This signed branch package has already been imported on this desktop installation.");
      }
      setSharePreview(preview);
      setShareMessage("Signature, shop identity, package format, expiry and replay nonce verified. Review the record manifest before importing.");
      setShareToken("");
    } catch (e) { setShareError(errorText(e)); }
    finally { setShareBusy(false); }
  }

  async function confirmBranchShareImport() {
    if (!sharePreview || shareBusy) return;
    setShareBusy(true); setShareError(""); setShareMessage("");
    try {
      if (!shareHistoryReady) throw new Error("The protected DataShare replay history is unavailable. The import was not committed.");
      if (sharePreview.expiresAt <= Date.now()) {
        throw new Error("This DataShare preview expired before confirmation. Verify a newly generated package.");
      }
      const history = parseBranchShareHistory(await window.beBossDesktop.secureStore.get(BRANCH_SHARE_HISTORY_KEY));
      const nextHistory = appendBranchShareHistory(history, sharePreview);
      await onCommit((next) => { Object.assign(next, sharePreview.mergedSnapshot); }, "DATASHARE_IMPORT");
      setShareHistory(nextHistory);
      setSharePreview(null);
      setImportToken("");
      setShareFile(null);
      setShareToken("");
      setShareManifest(null);
      setShareMessage(offline
        ? "Verified DataShare merged into the encrypted local outbox. Cloud acceptance is pending until this desktop reconnects."
        : "Verified DataShare merged using HLC and deletion-tombstone rules. The change was accepted through the normal cloud synchronization path.");
      try {
        await window.beBossDesktop.secureStore.set(BRANCH_SHARE_HISTORY_KEY, JSON.stringify(nextHistory));
      } catch (historyError) {
        setShareError("The merge completed, but the local replay-history write failed: " + errorText(historyError) + " Do not import this package again.");
      }
    } catch (e) { setShareError(errorText(e)); }
    finally { setShareBusy(false); }
  }

  return <div className="page-stack">
    <PageHeading eyebrow="ENTERPRISE DATA GOVERNANCE" title="DataShare & recovery" description="Control signed branch-to-branch data exchange, review incoming record manifests, prevent duplicate imports and maintain encrypted disaster-recovery backups." />

    {error && <div className="global-alert error"><AlertTriangle size={16} /><span>{error}</span></div>}
    {notice && <div className="global-alert success"><Check size={16} /><span>{notice}</span></div>}

    <div className="backup-grid">
      <section className="panel backup-card">
        <div className="panel-heading"><div><span className="eyebrow muted">EXPORT</span><h3>Encrypted snapshot backup</h3></div><Archive size={18} className="muted-icon" /></div>
        <p className="backup-desc">Writes a signed, checksummed BBSHARE1 snapshot of the current shop data to the app's secure backups folder. The file captures products, sales, customers, branches and the profile.</p>
        <label className="backup-field">Backup passphrase (minimum 12 characters)<input type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} placeholder="Create a strong backup passphrase" /></label>
        <label className="backup-field">Confirm backup passphrase<input type="password" autoComplete="new-password" value={confirmPassphrase} onChange={(event) => setConfirmPassphrase(event.target.value)} placeholder="Confirm the passphrase" /></label>
        <p className="backup-desc">The passphrase is used locally and is never uploaded to Supabase. You must remember it to restore this file on another device.</p>
        <div className="backup-counts">
          <div><span>Products</span><strong>{rows(snapshot?.products).length}</strong></div>
          <div><span>Sales</span><strong>{rows(snapshot?.sales).length}</strong></div>
          <div><span>Customers</span><strong>{rows(snapshot?.customers).length}</strong></div>
        </div>
        <button className="btn-primary" onClick={exportSnapshot} disabled={busy || !snapshot || passphrase.length < 12 || passphrase !== confirmPassphrase}><Download size={16} /> Export encrypted backup</button>
      </section>

      <section className="panel backup-card">
        <div className="panel-heading"><div><span className="eyebrow muted">RESTORE</span><h3>Merge a BeBoss backup</h3></div><Upload size={18} className="muted-icon" /></div>
        <p className="backup-desc">Restore decrypts a portable backup and merges it using BeBoss version and tombstone rules, then queues accepted changes for Supabase synchronization.</p>
        <label className="backup-field">Choose a backup file<input type="file" accept=".bbbackup,.json,application/json" onChange={(event) => setBackupFile(event.target.files?.[0] ?? null)} /><small>{backupFile ? `Selected: ${backupFile.name}` : "Select a .bbbackup or legacy .json file from this computer."}</small></label>
        <label className="backup-field">Or paste backup JSON<textarea value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste an encrypted backup or legacy JSON…" rows={4} /></label>
        <div className="backup-actions"><button className="btn-outline" onClick={restoreFromFile} disabled={busy || !backupFile || !snapshot}><Save size={15} /> Restore selected file</button><button className="btn-primary" onClick={restoreFromText} disabled={busy || !paste.trim() || !snapshot}><Upload size={15} /> Merge pasted backup</button></div>
      </section>


    </div>
    <section className="panel backup-card enterprise-datashare-panel">
      <div className="panel-heading"><div><span className="eyebrow muted">SIGNED · SHOP-SCOPED · REPLAY-PROTECTED</span><h3>Enterprise DataShare center</h3><p>Prepare controlled branch packages and review imports before changing business records.</p></div><Share2 size={18} className="muted-icon" /></div>
      <div className="info-note"><ShieldCheck size={16} /> Every import is verified by the authenticated cloud service against the current shop identity and server-held signing key. This desktop never receives or stores the DataShare signing secret.</div>
      <label className="backup-field">Export scope<select value={shareBranchId} onChange={(event) => setShareBranchId(event.target.value)} disabled={shareBusy}><option value="ALL">Entire shop · all branches</option>{rows(snapshot?.branches).map((branch) => <option key={s(branch.id)} value={s(branch.id)}>{s(branch.name) || s(branch.id)}</option>)}</select></label>
      <div className="backup-actions">
        <button className="btn-primary" onClick={() => void createBranchShare()} disabled={shareBusy || offline || !snapshot}><Share2 size={15} /> {shareBusy ? "Preparing package…" : "Create signed package"}</button>
        {shareToken && <><button className="btn-outline" onClick={() => void copyBranchShare()}><Clipboard size={15} /> Copy token</button><button className="btn-outline" onClick={downloadBranchShare}><Download size={15} /> Download .beboss</button></>}
      </div>
      {shareManifest && <section className="panel" aria-label="Generated DataShare manifest">
        <div className="panel-heading"><div><span className="eyebrow muted">EXPORT MANIFEST</span><h3>{shareManifest.scope} · {totalShareRecords(shareManifest.counts).toLocaleString()} records</h3><p>Package expires {formatShareExpiry(shareManifest.expiresAt)} · {shareManifest.tokenLength || shareToken.length} characters</p></div><StatusPill value="SIGNED PACKAGE" /></div>
        <div className="backup-counts">{BRANCH_SHARE_COLLECTIONS.map(([key, label]) => <div key={key}><span>{label}</span><strong>{shareManifest.counts[key].toLocaleString()}</strong></div>)}</div>
        {shareToken && <label className="backup-field">Generated BBSHARE2 token<textarea readOnly value={shareToken} rows={4} /></label>}
        <p className="panel-hint">Send the package only to the intended BeBoss terminal or shop owner. It is shop-bound and time-limited; import history on this desktop prevents replay.</p>
      </section>}
      <div className="divider" />
      <div className="panel-heading"><div><span className="eyebrow muted">INBOUND EXCHANGE</span><h3>Verify an incoming package</h3><p>Verification is read-only. No records are changed until you review and confirm the merge below.</p></div><FileCheck2 size={18} className="muted-icon" /></div>
      <label className="backup-field">Choose a signed .beboss package<input type="file" accept=".beboss,.txt,text/plain" onChange={(event) => { setShareFile(event.target.files?.[0] ?? null); setSharePreview(null); }} disabled={shareBusy} /><small>{shareFile ? `Selected: ${shareFile.name}` : "Select a .beboss package received from another BeBoss terminal."}</small></label>
      <label className="backup-field">Or paste BBSHARE2 token (legacy BBSHARE1 supported for migration)<textarea value={importToken} onChange={(event) => { setImportToken(event.target.value); setSharePreview(null); }} placeholder="Paste the signed branch package token…" rows={4} disabled={shareBusy} /></label>
      <div className="backup-actions"><button className="btn-outline" onClick={() => void importBranchShare()} disabled={shareBusy || !snapshot || (!importToken.trim() && !shareFile) || !shareHistoryReady || offline}>{shareBusy ? "Verifying…" : "Verify package & preview"}</button></div>
      {sharePreview && <section className="panel datashare-preview" aria-live="polite">
        <div className="panel-heading"><div><span className="eyebrow muted">OWNER REVIEW REQUIRED · NO DATA CHANGED YET</span><h3>Import preview · {sharePreview.scope}</h3><p>Source shop: {sharePreview.sourceShop || s(cloud.shop?.shop_name)} · Expires {formatShareExpiry(sharePreview.expiresAt)}</p></div><StatusPill value="VERIFIED" /></div>
        <div className="stat-grid four">
          <StatCard label="Incoming records" value={totalShareRecords(sharePreview.incomingCounts).toLocaleString()} sub="Signed package manifest" icon={CloudDownload} />
          <StatCard label="Current records" value={totalShareRecords(sharePreview.currentCounts).toLocaleString()} sub="Records on this desktop" icon={Database} />
          <StatCard label="After merge" value={totalShareRecords(sharePreview.mergedCounts).toLocaleString()} sub="Estimated merged snapshot" icon={Check} tone="green" />
          <StatCard label="Conflict resolutions" value={String(sharePreview.conflictsResolved)} sub="Version and tombstone decisions" icon={ShieldCheck} tone="purple" />
        </div>
        <div className="table-wrap"><table><thead><tr><th>Collection</th><th>Incoming</th><th>Current</th><th>After merge</th></tr></thead><tbody>
          {BRANCH_SHARE_COLLECTIONS.map(([key, label]) => <tr key={key}><td>{label}</td><td>{sharePreview.incomingCounts[key].toLocaleString()}</td><td>{sharePreview.currentCounts[key].toLocaleString()}</td><td><strong>{sharePreview.mergedCounts[key].toLocaleString()}</strong></td></tr>)}
        </tbody></table></div>
        <div className="info-note"><ShieldCheck size={16} /> Import uses the shared HLC/version conflict resolver and deletion tombstones. Missing records in a branch package do not replace the complete shop snapshot; the package is merged, not used as a destructive overwrite.</div>
        <div className="backup-actions"><button className="btn-primary" onClick={() => void confirmBranchShareImport()} disabled={shareBusy || sharePreview.expiresAt <= Date.now()}>{shareBusy ? "Merging…" : offline ? "Confirm merge to encrypted offline queue" : "Confirm and merge signed package"}</button><button className="btn-outline" disabled={shareBusy} onClick={() => setSharePreview(null)}>Cancel import</button></div>
      </section>}
      {shareError && <div className="inline-alert error"><AlertTriangle size={15} />{shareError}</div>}
      {shareMessage && <div className="inline-alert info"><Check size={15} />{shareMessage}</div>}
      <section className="panel">
        <div className="panel-heading"><div><span className="eyebrow muted">LOCAL SECURITY AUDIT</span><h3>Recent DataShare imports</h3><p>Replay nonces are held in this installation's operating-system protected store. No package contents or share tokens are stored in this history.</p></div><span className="management-module-count">{shareHistory.length} recorded</span></div>
        {!shareHistoryReady ? <div className="panel-hint"><p>{shareError ? "Protected import history is unavailable. Package verification and import remain disabled." : "Loading protected import history…"}</p>{shareError && <button className="btn-outline small" disabled={shareBusy} onClick={() => void retryShareHistory()}>Retry history check</button>}</div> : shareHistory.length ? <div className="table-wrap"><table><thead><tr><th>Imported</th><th>Scope</th><th>Records</th><th>Merge decisions</th><th>Package expiry</th></tr></thead><tbody>
          {[...shareHistory].reverse().slice(0, 12).map((item) => <tr key={item.nonce}><td>{new Date(item.importedAt).toLocaleString()}</td><td>{item.scope || "Historical import"}</td><td>{(item.recordCount ?? 0).toLocaleString()}</td><td>{(item.conflictsResolved ?? 0).toLocaleString()}</td><td>{item.expiresAt ? formatShareExpiry(item.expiresAt) : "Legacy import"}</td></tr>)}
        </tbody></table></div> : <div className="empty-state compact"><span><ShieldCheck size={20} /></span><strong>No DataShare imports on this installation</strong><p>Verified package imports will be recorded here after the owner confirms a merge.</p></div>}
      </section>
    </section>
    <p className="panel-hint">Portable backups use AES-256-GCM with a PBKDF2-SHA-256 passphrase-derived key, unique random salt and nonce. The passphrase never leaves this device.</p>
  </div>;
}