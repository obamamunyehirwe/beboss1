import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, AlertTriangle, CheckCircle2, Cpu, FileCode2, HardDrive, LoaderCircle, Play, RefreshCw, Square, Terminal, Wrench } from "lucide-react";
import { PageHeading, StatCard } from "../ui";

type QnxStatus = {
  hostOs: string;
  hostArch: string;
  hostSupported: boolean;
  qemuHostSupported: boolean;
  qnxBase: string | null;
  qnxHost: string | null;
  qnxTarget: string | null;
  qccPath: string | null;
  qppPath: string | null;
  mkifsPath: string | null;
  mkqnximagePath: string | null;
  qnxTargetTreePresent: boolean;
  qccFound: boolean;
  sdp8Ready: boolean;
  qccVariants: string[];
  qemuImageDir: string | null;
  qemuWorkspacePresent: boolean;
  notes: string[];
};

type QnxResult = {
  success: boolean;
  message: string;
  command: string;
  outputPath: string | null;
  sha256: string | null;
  processId: number | null;
  stdout: string;
  stderr: string;
  manifestJson: string | null;
};

type QnxEscposRoute = {
  enabled: boolean;
  targetIp: string;
  port: number;
};

type QnxLogChunk = {
  nextOffset: number;
  text: string;
  available: boolean;
};

function DetailRow({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return <div className="diag-row">
    <span>{label}</span>
    <strong className={ok === undefined ? "mono diag-path" : ok ? "qnx-ok" : "qnx-warn"}>{value}</strong>
  </div>;
}

export function QnxDevelopmentPage() {
  const [installRoot, setInstallRoot] = useState("");
  const [targetArch, setTargetArch] = useState("x86_64");
  const [ifsBuildFile, setIfsBuildFile] = useState("");
  const [ifsOutputFile, setIfsOutputFile] = useState("");
  const [status, setStatus] = useState<QnxStatus | null>(null);
  const [result, setResult] = useState<QnxResult | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [lastChecked, setLastChecked] = useState<number | null>(null);
  const [stagedArchitecture, setStagedArchitecture] = useState("");
  const [builtArchitecture, setBuiltArchitecture] = useState("");
  const [qemuLogActive, setQemuLogActive] = useState(false);
  const [acceptanceValidated, setAcceptanceValidated] = useState(false);
  const [qemuLog, setQemuLog] = useState("");
  const [qemuLogOffset, setQemuLogOffset] = useState(0);
  const qemuLogOffsetRef = useRef(0);
  const [escposRoute, setEscposRoute] = useState<QnxEscposRoute>({ enabled: false, targetIp: "", port: 8799 });
  const [routeNotice, setRouteNotice] = useState("");


  const refresh = useCallback(async () => {
    setBusy("probe");
    setError("");
    try {
      const next = await invoke<QnxStatus>("qnx_probe", {
        installRoot: installRoot.trim() || null
      });
      setStatus(next);
      setLastChecked(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  }, [installRoot]);

  useEffect(() => {
    let active = true;
    invoke<QnxEscposRoute>("qnx_get_escpos_route")
      .then((route) => { if (active) setEscposRoute(route); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    invoke<QnxStatus>("qnx_probe", { installRoot: null })
      .then((next) => {
        if (active) {
          setStatus(next);
          setLastChecked(Date.now());
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => { active = false; };
  }, []);

  async function discoverQemuGuestIp() {
    setBusy("qemu-ip");
    setError("");
    setRouteNotice("");
    try {
      const next = await invoke<QnxResult>("qnx_get_qemu_ip", {
        installRoot: installRoot.trim() || null,
        architecture: effectiveTargetArch
      });
      const match = next.stdout.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
      if (!match) throw new Error("QNX did not return a guest IPv4 address.");
      setEscposRoute((current) => ({ ...current, targetIp: match[0] }));
      setResult(next);
      setRouteNotice("QEMU guest IP detected. Save the route to enable receipt forwarding.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  }

  async function saveEscposRoute() {
    setBusy("route-save");
    setError("");
    setRouteNotice("");
    try {
      const next = await invoke<QnxEscposRoute>("qnx_set_escpos_route", {
        enabled: escposRoute.enabled,
        targetIp: escposRoute.targetIp.trim(),
        port: escposRoute.port
      });
      setEscposRoute(next);
      setRouteNotice(next.enabled
        ? "QNX ESC/POS routing is enabled. The next BeBoss thermal receipt will be sent to the guest and requires a Neutrino acknowledgement."
        : "QNX ESC/POS routing is disabled. Thermal receipts use the normal host printer queue.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  }

  async function runOperation(name: string, operation: () => Promise<QnxResult>): Promise<QnxResult | null> {
    setBusy(name);
    setError("");
    setResult(null);
    if (["build-suite", "agent", "client", "resmgr", "resmgr-test", "tcp-bridge", "qemu-stage", "qemu-build", "qemu-run", "route-test"].includes(name)) {
      setAcceptanceValidated(false);
    }
    if (["build-suite", "agent", "client", "resmgr", "resmgr-test", "tcp-bridge", "qemu-stage"].includes(name)) {
      setStagedArchitecture("");
      setBuiltArchitecture("");
    }
    if (name === "qemu-build") setBuiltArchitecture("");
    try {
      const next = await operation();
      setResult(next);
      if (name === "evidence") setAcceptanceValidated(true);
      if (name === "qemu-stage") {
        setStagedArchitecture(effectiveTargetArch);
        setBuiltArchitecture("");
      }
      if (name === "qemu-build") setBuiltArchitecture(effectiveTargetArch);
      await refresh();
      return next;
    } catch (cause) {
      if (name === "qemu-run") setQemuLogActive(false);
      setError(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      setBusy("");
    }
  }

  const sdkReady = Boolean(status?.sdp8Ready);
  const targetVariant = targetArch === "x86_64" ? "gcc_ntox86_64" : "gcc_ntoaarch64le";
  const effectiveTargetArch = status?.qccVariants.includes(targetVariant)
    ? targetArch
    : status?.qccVariants.includes("gcc_ntox86_64")
      ? "x86_64"
      : status?.qccVariants.includes("gcc_ntoaarch64le")
        ? "aarch64le"
        : targetArch;
  const selectedVariant = effectiveTargetArch === "x86_64" ? "gcc_ntox86_64" : "gcc_ntoaarch64le";
  const selectedTargetVerified = Boolean(status?.qccVariants.includes(selectedVariant));
  const canStageQemu = sdkReady && selectedTargetVerified && Boolean(status?.qemuHostSupported)
    && Boolean(status?.mkqnximagePath);
  const qemuStageReady = stagedArchitecture === effectiveTargetArch;
  const qemuImageReady = builtArchitecture === effectiveTargetArch;
  const canBuildQemu = canStageQemu && qemuStageReady;
  const canRunQemu = canBuildQemu && qemuImageReady;

  useEffect(() => {
    if (!qemuLogActive) return;
    let disposed = false;
    let inFlight = false;

    const readChunk = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      try {
        const chunk = await invoke<QnxLogChunk>("qnx_read_qemu_log", {
          architecture: effectiveTargetArch,
          offset: qemuLogOffsetRef.current
        });
        if (disposed) return;
        if (chunk.nextOffset < qemuLogOffsetRef.current) {
          qemuLogOffsetRef.current = 0;
          setQemuLogOffset(0);
          setQemuLog("");
          return;
        }
        qemuLogOffsetRef.current = chunk.nextOffset;
        setQemuLogOffset(chunk.nextOffset);
        if (chunk.text) {
          setAcceptanceValidated(false);
          setQemuLog((current) => (current + chunk.text).slice(-200000));
        }
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        inFlight = false;
      }
    };

    void readChunk();
    const timer = window.setInterval(() => void readChunk(), 750);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [qemuLogActive, effectiveTargetArch]);

  return <div className="page-stack">
    <PageHeading eyebrow="DEVELOPER TOOLING · QNX SDP 8.0" title="QNX Development Center"
      description="A host-side QNX workbench for SDK detection, Neutrino cross-compilation, IFS image creation and QEMU target management. This does not claim the BeBoss retail desktop itself runs on QNX."
      action={<button className="btn-primary" onClick={() => void refresh()} disabled={Boolean(busy)}><RefreshCw size={15} className={busy === "probe" ? "spin" : ""} /> Refresh status</button>} />

    <section className="panel settings-form">
      <div className="panel-heading"><div><span className="eyebrow muted">SDK CONFIGURATION</span><h3>QNX SDP installation</h3></div><Wrench size={18} className="muted-icon" /></div>
      <p className="settings-section-description">Select the QNX SDP 8.0 base directory or leave it empty to use QNX_BASE, QNX_HOST and QNX_TARGET from the desktop process environment.</p>
      <div className="form-grid">
        <label className="field-wide">QNX installation root
          <input value={installRoot} maxLength={1000} onChange={(event) => setInstallRoot(event.target.value)} placeholder="Example: C:\qnx800 or /home/user/qnx800" />
        </label>
      </div>
      <div className="form-footer">
        <span className="muted small-text">{lastChecked ? "Last checked " + new Date(lastChecked).toLocaleString() : "SDK not yet checked"}</span>
        <button className="btn-outline" onClick={() => void refresh()} disabled={Boolean(busy)}><Activity size={15} /> Detect toolchain</button>
      </div>
    </section>

    <div className="stat-grid four">
      <StatCard label="QNX SDP 8.0" value={sdkReady ? "Ready" : status ? "Not ready" : "Checking"} sub={status?.hostSupported ? status.hostOs + " · " + status.hostArch : "Supported x86-64 Windows/Linux host required"} icon={Cpu} tone={sdkReady ? "green" : "orange"} />
      <StatCard label="qcc compiler" value={status?.qccVariants.length ? "Compile-tested" : status?.qccFound ? "Detected only" : "Missing"} sub={status?.qccVariants.length ? "Verified: " + status.qccVariants.join(", ") : status?.qccPath || "Install QNX SDP 8.0"} icon={Terminal} tone={status?.qccVariants.length ? "green" : status?.qccFound ? "orange" : "red"} />
      <StatCard label="mkifs" value={status?.mkifsPath ? "Detected" : "Missing"} sub="QNX OS image filesystem builder" icon={FileCode2} tone={status?.mkifsPath ? "green" : "orange"} />
      <StatCard label="QEMU workspace" value={status?.qemuWorkspacePresent ? "Created" : "Will be created"} sub={status?.qemuImageDir || "Per-user BeBoss QNX workspace"} icon={HardDrive} tone={status?.qemuWorkspacePresent ? "green" : "orange"} />
    </div>

    {error && <div className="global-alert error"><AlertTriangle size={16} /><span>{error}</span></div>}
    {result && <div className="global-alert success"><CheckCircle2 size={16} /><span>{result.message}{result.processId ? " Process ID: " + result.processId : ""}</span></div>}

    <div className="diag-grid">
      <section className="panel diag-card">
        <div className="panel-heading"><div><span className="eyebrow muted">TOOLCHAIN PROBE</span><h3>Detected QNX tools</h3></div><Cpu size={18} className="muted-icon" /></div>
        <DetailRow label="QNX_BASE" value={status?.qnxBase || "Not detected"} />
        <DetailRow label="QNX_HOST" value={status?.qnxHost || "Not detected"} />
        <DetailRow label="QNX_TARGET" value={status?.qnxTarget || "Not detected"} />
        <DetailRow label="qcc" value={status?.qccPath || "Not found"} ok={Boolean(status?.qccFound)} />
        <DetailRow label="q++" value={status?.qppPath || "Not found"} ok={Boolean(status?.qppPath)} />
        <DetailRow label="mkifs" value={status?.mkifsPath || "Not found"} ok={Boolean(status?.mkifsPath)} />
        <DetailRow label="mkqnximage" value={status?.mkqnximagePath || "Not found"} ok={Boolean(status?.mkqnximagePath)} />
        <DetailRow label="QEMU host" value={status?.qemuHostSupported ? "Ubuntu 22.04 / 24.04 x86-64" : "Unsupported for QNX QEMU quick-start"} ok={Boolean(status?.qemuHostSupported)} />
        <DetailRow label="target/qnx8 headers" value={status?.qnxTargetTreePresent ? "Found" : "Missing"} ok={Boolean(status?.qnxTargetTreePresent)} />
        <DetailRow label="Compiler variants" value={status?.qccVariants.join(", ") || "Not verified"} />
      </section>

      <section className="panel diag-card">
        <div className="panel-heading"><div><span className="eyebrow muted">NEUTRINO SAMPLE</span><h3>Build BeBoss edge agent</h3></div><Terminal size={18} className="muted-icon" /></div>
        <p className="settings-section-description">Compile a native QNX Neutrino service that registers beboss/edge_agent and processes health, echo and receipt messages with name_attach, MsgReceive and MsgReply.</p>
        <label className="field-wide">Target architecture
          <select value={effectiveTargetArch} disabled={Boolean(busy) || qemuLogActive} onChange={(event) => setTargetArch(event.target.value)}>
            <option value="x86_64" disabled={!status?.qccVariants.includes("gcc_ntox86_64")}>QNX x86-64{status?.qccVariants.includes("gcc_ntox86_64") ? "" : " · compiler not verified"}</option>
            <option value="aarch64le" disabled={!status?.qccVariants.includes("gcc_ntoaarch64le")}>QNX AArch64 little-endian{status?.qccVariants.includes("gcc_ntoaarch64le") ? "" : " · compiler not verified"}</option>
          </select>
        </label>
        <div className="form-footer">
          <span className="muted small-text">One-click reproducible five-program build · qcc · SHA-256 sidecars</span>
          <button className="btn-primary" disabled={!sdkReady || !selectedTargetVerified || Boolean(busy)} onClick={() => void runOperation("build-suite", () => invoke<QnxResult>("qnx_build_all_artifacts", { installRoot: installRoot.trim() || null, targetArch: effectiveTargetArch }))}>
            {busy === "build-suite" ? <LoaderCircle size={15} className="spin" /> : <CheckCircle2 size={15} />} Build all five QNX programs
          </button>
          <button className="btn-outline" disabled={!sdkReady || !selectedTargetVerified || Boolean(busy)} onClick={() => void runOperation("agent", () => invoke<QnxResult>("qnx_build_agent", { installRoot: installRoot.trim() || null, targetArch: effectiveTargetArch }))}>
            {busy === "agent" ? <LoaderCircle size={15} className="spin" /> : <Wrench size={15} />} Build edge agent
          </button>
          <button className="btn-outline" disabled={!sdkReady || !selectedTargetVerified || Boolean(busy)} onClick={() => void runOperation("client", () => invoke<QnxResult>("qnx_build_ipc_client", { installRoot: installRoot.trim() || null, targetArch: effectiveTargetArch }))}>
            {busy === "client" ? <LoaderCircle size={15} className="spin" /> : <Terminal size={15} />} Build IPC client
          </button>
          <button className="btn-outline" disabled={!sdkReady || !selectedTargetVerified || Boolean(busy)} onClick={() => void runOperation("resmgr", () => invoke<QnxResult>("qnx_build_pos_resource_manager", { installRoot: installRoot.trim() || null, targetArch: effectiveTargetArch }))}>
            {busy === "resmgr" ? <LoaderCircle size={15} className="spin" /> : <Wrench size={15} />} Build POS resource manager
          </button>
          <button className="btn-outline" disabled={!sdkReady || !selectedTargetVerified || Boolean(busy)} onClick={() => void runOperation("resmgr-test", () => invoke<QnxResult>("qnx_build_pos_resource_manager_test", { installRoot: installRoot.trim() || null, targetArch: effectiveTargetArch }))}>
            {busy === "resmgr-test" ? <LoaderCircle size={15} className="spin" /> : <Terminal size={15} />} Build POS test client
          </button>
          <button className="btn-outline" disabled={!sdkReady || !selectedTargetVerified || Boolean(busy)} onClick={() => void runOperation("tcp-bridge", () => invoke<QnxResult>("qnx_build_tcp_pos_bridge", { installRoot: installRoot.trim() || null, targetArch: effectiveTargetArch }))}>
            {busy === "tcp-bridge" ? <LoaderCircle size={15} className="spin" /> : <Activity size={15} />} Build TCP POS bridge
          </button>
        </div>
      </section>

      <section className="panel diag-card">
        <div className="panel-heading"><div><span className="eyebrow muted">IMAGE BUILD</span><h3>Create custom IFS</h3></div><FileCode2 size={18} className="muted-icon" /></div>
        <p className="settings-section-description">Use a board- or QEMU-specific QNX buildfile. The workbench never overwrites an existing output file.</p>
        <label>QNX mkifs buildfile<input value={ifsBuildFile} onChange={(event) => setIfsBuildFile(event.target.value)} placeholder="Path to a .build file" /></label>
        <label>New output image path<input value={ifsOutputFile} onChange={(event) => setIfsOutputFile(event.target.value)} placeholder="Path for a new IFS image" /></label>
        <div className="form-footer">
          <span className="muted small-text">mkifs -v · output verified · SHA-256</span>
          <button className="btn-primary" disabled={!sdkReady || !status?.mkifsPath || !ifsBuildFile.trim() || !ifsOutputFile.trim() || Boolean(busy)} onClick={() => void runOperation("ifs", () => invoke<QnxResult>("qnx_build_ifs", { installRoot: installRoot.trim() || null, buildFile: ifsBuildFile.trim(), outputFile: ifsOutputFile.trim() }))}>
            {busy === "ifs" ? <LoaderCircle size={15} className="spin" /> : <FileCode2 size={15} />} Build IFS
          </button>
        </div>
      </section>

      <section className="panel diag-card">
        <div className="panel-heading"><div><span className="eyebrow muted">VIRTUAL TARGET</span><h3>QNX QEMU deployment</h3></div><Activity size={18} className="muted-icon" /></div>
        <p className="settings-section-description">Build the Neutrino agent, benchmark client, POS resource manager and test client, then link the verified executables into a per-architecture mkqnximage workspace without copying host file data. At guest boot, the acceptance sequence runs a 1,000-call MsgSend latency benchmark, a controlled heartbeat-loss/recovery test and the POS resource-manager smoke test. The IFS build still embeds the executables in the guest image.</p>
        <DetailRow label="QEMU host" value={status?.qemuHostSupported ? "Ubuntu 22.04 / 24.04 x86-64" : "Unsupported host for this QEMU workflow"} ok={Boolean(status?.qemuHostSupported)} />
        <DetailRow label="Workspace" value={status?.qemuImageDir || "Not created"} />
        <DetailRow label="Staged architecture" value={qemuStageReady ? effectiveTargetArch + " · hard links and hashes verified" : "Not staged for selected architecture"} ok={qemuStageReady} />
        <DetailRow label="QEMU image" value={qemuImageReady ? "Build command succeeded" : "Not built for selected architecture"} ok={qemuImageReady} />
        <div className="form-footer">
          <span className="muted small-text">All five binaries need valid SHA-256 sidecars. Build outputs and the QEMU workspace must share one filesystem for hard links.</span>
          <button className="btn-primary" disabled={!canStageQemu || Boolean(busy)} onClick={() => void runOperation("qemu-stage", () => invoke<QnxResult>("qnx_stage_qemu_overlay", { installRoot: installRoot.trim() || null, architecture: effectiveTargetArch }))}>
            {busy === "qemu-stage" ? <LoaderCircle size={15} className="spin" /> : <HardDrive size={15} />} Link verified binaries (no copy)
          </button>
        </div>
        <div className="form-footer">
          <span className="muted small-text">mkqnximage --type=qemu --arch={effectiveTargetArch} --build</span>
          <button className="btn-outline" disabled={!canBuildQemu || Boolean(busy)} onClick={() => void runOperation("qemu-build", () => invoke<QnxResult>("qnx_build_qemu_image", { installRoot: installRoot.trim() || null, architecture: effectiveTargetArch }))}>
            {busy === "qemu-build" ? <LoaderCircle size={15} className="spin" /> : <Wrench size={15} />} Prepare QEMU image
          </button>
        </div>
        <div className="form-footer">
          <span className="muted small-text">{qemuLogActive ? "Headless QEMU console polling" : "Guest console is available after launch"}</span>
          <div className="heading-actions">
            <button className="btn-primary" disabled={!canRunQemu || Boolean(busy) || qemuLogActive} onClick={() => {
              qemuLogOffsetRef.current = 0;
              setQemuLogOffset(0);
              setQemuLog("");
              void runOperation("qemu-run", () => invoke<QnxResult>("qnx_run_qemu", { installRoot: installRoot.trim() || null, architecture: effectiveTargetArch }))
                .then((next) => { if (next) setQemuLogActive(true); });
            }}><Play size={15} /> Launch headless QEMU</button>
            <button className="btn-outline" disabled={!canRunQemu || Boolean(busy)} onClick={() => {
              setQemuLogActive(false);
              void runOperation("qemu-stop", () => invoke<QnxResult>("qnx_stop_qemu", { installRoot: installRoot.trim() || null, architecture: effectiveTargetArch }));
            }}><Square size={15} /> Stop QEMU</button>
          </div>
        </div>
        <div className="panel-heading"><div><span className="eyebrow muted">POS TELEMETRY BRIDGE</span><h3>Route ESC/POS receipts to QNX</h3></div><Activity size={18} className="muted-icon" /></div>
        <p className="settings-section-description">When enabled, the existing BeBoss thermal receipt encoder sends the exact ESC/POS bytes to the QNX TCP bridge (port 8799). The guest bridge forwards each receipt through Neutrino MsgSend and must return an accepted acknowledgement. When disabled, the normal host printer queue is used.</p>
        <label className="field-wide">
          <input type="checkbox" checked={escposRoute.enabled} onChange={(event) => setEscposRoute((current) => ({ ...current, enabled: event.target.checked }))} />
          Enable QNX receipt routing for BeBoss thermal printing
        </label>
        <label className="field-wide">QNX QEMU guest IP address
          <input value={escposRoute.targetIp} onChange={(event) => setEscposRoute((current) => ({ ...current, targetIp: event.target.value }))} placeholder="Example: 10.0.2.15" />
        </label>
        <div className="form-footer">
          <span className="muted small-text">TCP port 8799 · private-network addresses only</span>
          <div className="heading-actions">
            <button className="btn-outline" disabled={!qemuImageReady || !qemuLogActive || Boolean(busy)} onClick={() => void discoverQemuGuestIp()}>
              {busy === "qemu-ip" ? <LoaderCircle size={15} className="spin" /> : <Activity size={15} />} Detect guest IP
            </button>
            <button className="btn-primary" disabled={Boolean(busy) || (escposRoute.enabled && !escposRoute.targetIp.trim())} onClick={() => void saveEscposRoute()}>
              {busy === "route-save" ? <LoaderCircle size={15} className="spin" /> : <Wrench size={15} />} Save POS route
            </button>
          </div>
        </div>
        {routeNotice && <div className="global-alert success"><CheckCircle2 size={16} /><span>{routeNotice}</span></div>}
        <DetailRow label="Receipt route" value={escposRoute.enabled ? "QNX edge agent · enabled" : "Host printer queue · default"} ok={escposRoute.enabled} />
        <div className="form-footer">
          <span className="muted small-text">Sends a TEST ONLY — NO SALE diagnostic frame over TCP 8799. The desktop verifies the Neutrino byte count and checksum, then records a host-verified acknowledgement tied to the guest log. Required before QNX acceptance validation. No sale is created and no physical print is claimed.</span>
          <button className="btn-outline" disabled={!escposRoute.enabled || !qemuLogActive || Boolean(busy)} onClick={() => void runOperation("route-test", () => invoke<QnxResult>("qnx_send_diagnostic_receipt", { architecture: effectiveTargetArch }))}>
            {busy === "route-test" ? <LoaderCircle size={15} className="spin" /> : <Activity size={15} />} Send diagnostic receipt to QNX
          </button>
        </div>
        <div className="panel-heading">
          <div><span className="eyebrow muted">LIVE GUEST OUTPUT</span><h3>QNX serial console</h3></div>
          <div className="heading-actions">
            <button className="btn-primary" disabled={!qemuLog || Boolean(busy)} onClick={() => void runOperation("evidence", () => invoke<QnxResult>("qnx_validate_qemu_evidence", { architecture: effectiveTargetArch }))}>
              {busy === "evidence" ? <LoaderCircle size={15} className="spin" /> : <CheckCircle2 size={15} />} Validate QNX acceptance
            </button>
            <button className="btn-outline" disabled={!acceptanceValidated || Boolean(busy)} onClick={() => void runOperation("evidence-export", () => invoke<QnxResult>("qnx_export_evidence_bundle", { architecture: effectiveTargetArch }))}>
              {busy === "evidence-export" ? <LoaderCircle size={15} className="spin" /> : <HardDrive size={15} />} Export judge evidence bundle
            </button>
          </div>
        </div>
        <p className="settings-section-description">Validation reads the complete QEMU guest log—not the browser preview—and requires the edge-agent, POS resource-manager and TCP bridge startup markers, a checksum-verified host receipt, IPC and POS smoke tests, watchdog timeout plus recovery, and a valid 1,000-iteration benchmark. A passing report is saved beside the guest log with its SHA-256 digest. The export action is enabled only while that validated report still matches the current guest log and source-bound build/staging manifests.</p>
        <pre className="qnx-output" aria-label="QNX QEMU console output">{qemuLog || "Waiting for output/qemu.out. Launch the headless QEMU image to stream boot, Neutrino IPC benchmark and watchdog test output here."}</pre>
        <div className="form-footer">
          <span className="muted small-text">Read offset: {qemuLogOffset.toLocaleString()} bytes · {qemuLogActive ? "Streaming" : "Paused"}</span>
          <button className="btn-outline" disabled={!qemuLog} onClick={() => { qemuLogOffsetRef.current = 0; setQemuLogOffset(0); setQemuLog(""); }}>Clear console</button>
        </div>
      </section>
    </div>

    {status?.notes?.length ? <section className="panel settings-form">
      <div className="panel-heading"><div><span className="eyebrow muted">REQUIREMENTS & BLOCKERS</span><h3>Toolchain readiness checks</h3></div><AlertTriangle size={18} className="muted-icon" /></div>
      <ul className="qnx-notes">{status.notes.map((note) => <li key={note}>{note}</li>)}</ul>
    </section> : null}

    {result ? <section className="panel settings-form">
      <div className="panel-heading"><div><span className="eyebrow muted">BUILD EVIDENCE</span><h3>Latest operation output</h3></div><Terminal size={18} className="muted-icon" /></div>
      <DetailRow label="Command" value={result.command} />
      {result.outputPath && <DetailRow label="Output" value={result.outputPath} />}
      {result.sha256 && <DetailRow label="SHA-256" value={result.sha256} />}
      {result.stdout && <pre className="qnx-output">{result.stdout}</pre>}
      {result.stderr && <pre className="qnx-output">{result.stderr}</pre>}
      {result.manifestJson && <pre className="qnx-output">{result.manifestJson}</pre>}
    </section> : null}
  </div>;
}
