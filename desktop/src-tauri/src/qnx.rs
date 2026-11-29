use flate2::{write::GzEncoder, Compression};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    net::{IpAddr, SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use uuid::Uuid;

const EDGE_AGENT_SOURCE: &str = include_str!("../../../qnx/edge-agent/main.c");
const EDGE_CLIENT_SOURCE: &str = include_str!("../../../qnx/edge-agent/client.c");
const EDGE_PROTOCOL_HEADER: &str = include_str!("../../../qnx/edge-agent/protocol.h");
const POS_RESMGR_SOURCE: &str = include_str!("../../../qnx/edge-agent/pos_resmgr.c");
const POS_RESMGR_TEST_SOURCE: &str = include_str!("../../../qnx/edge-agent/pos_resmgr_test.c");
const POS_TCP_BRIDGE_SOURCE: &str = include_str!("../../../qnx/edge-agent/tcp_bridge.c");
const QNX_README_SOURCE: &str = include_str!("../../../qnx/README.md");
const QNX_JUDGE_GUIDE_SOURCE: &str = include_str!("../../../qnx/HACKATHON_JUDGE_GUIDE.md");
const QNX_COMPILER_PROBE_SOURCE: &str =
    "#include <sys/neutrino.h>\nint main(void) { return 0; }\n";
const QNX_POS_TCP_PORT: u16 = 8799;
const QNX_TEST_RECEIPT_BYTES: &[u8] =
    b"\x1b@\nBeBoss QNX EDGE TEST\nTEST ONLY - NO SALE\nNeutrino TCP bridge acceptance check\n\n";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QnxEscposRoute {
    pub enabled: bool,
    pub target_ip: String,
    pub port: u16,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QnxEscposDelivery {
    pub target: String,
    pub payload_bytes: usize,
    pub sha256: String,
    pub acknowledgement: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QnxToolchainStatus {
    pub host_os: String,
    pub host_arch: String,
    pub host_supported: bool,
    pub qemu_host_supported: bool,
    pub qnx_base: Option<String>,
    pub qnx_host: Option<String>,
    pub qnx_target: Option<String>,
    pub qcc_path: Option<String>,
    pub qpp_path: Option<String>,
    pub mkifs_path: Option<String>,
    pub mkqnximage_path: Option<String>,
    pub qnx_target_tree_present: bool,
    pub qcc_found: bool,
    pub sdp8_ready: bool,
    pub qcc_variants: Vec<String>,
    pub qemu_image_dir: Option<String>,
    pub qemu_workspace_present: bool,
    pub notes: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QnxOperationResult {
    pub success: bool,
    pub message: String,
    pub command: String,
    pub output_path: Option<String>,
    pub sha256: Option<String>,
    pub process_id: Option<u32>,
    pub stdout: String,
    pub stderr: String,
    pub manifest_json: Option<String>,
}

fn canonical_dir(path: impl AsRef<Path>) -> Option<PathBuf> {
    let path = path.as_ref();
    path.is_dir().then(|| path.canonicalize().ok()).flatten()
}

fn qnx_root_from_environment() -> Option<PathBuf> {
    if let Some(base) = env::var_os("QNX_BASE").and_then(|value| canonical_dir(PathBuf::from(value))) {
        return Some(base);
    }

    if let Some(target) = env::var_os("QNX_TARGET").and_then(|value| canonical_dir(PathBuf::from(value))) {
        if target.file_name().is_some_and(|name| name == "qnx8") {
            if let Some(base) = target.parent().and_then(Path::parent) {
                if let Some(base) = canonical_dir(base) {
                    return Some(base);
                }
            }
        }
    }

    if let Some(host) = env::var_os("QNX_HOST").and_then(|value| canonical_dir(PathBuf::from(value))) {
        if let Some(base) = host.parent().and_then(Path::parent).and_then(Path::parent) {
            if let Some(base) = canonical_dir(base) {
                return Some(base);
            }
        }
    }

    None
}

fn resolve_qnx_root(selected: Option<String>) -> Result<Option<PathBuf>, String> {
    if let Some(selected) = selected {
        let value = selected.trim();
        if value.is_empty() {
            return Ok(qnx_root_from_environment());
        }
        let path = PathBuf::from(value);
        if !path.is_dir() {
            return Err("The selected QNX installation directory does not exist.".into());
        }
        return path.canonicalize().map(Some).map_err(|error| error.to_string());
    }
    Ok(qnx_root_from_environment())
}

fn host_directory(root: Option<&Path>) -> Option<PathBuf> {
    if let Some(root) = root {
        let candidates = [
            root.join("host/win64/x86_64"),
            root.join("host/linux/x86_64"),
            root.join("host/win64"),
            root.join("host/linux"),
        ];
        return candidates.into_iter().find_map(canonical_dir);
    }

    env::var_os("QNX_HOST").and_then(|value| canonical_dir(PathBuf::from(value)))
}

fn target_directory(root: Option<&Path>) -> Option<PathBuf> {
    if let Some(root) = root {
        return canonical_dir(root.join("target/qnx8"));
    }
    env::var_os("QNX_TARGET").and_then(|value| canonical_dir(PathBuf::from(value)))
}

fn executable_names(name: &str) -> Vec<String> {
    if cfg!(target_os = "windows") {
        vec![format!("{name}.exe"), name.to_string()]
    } else {
        vec![name.to_string()]
    }
}

fn find_tool(name: &str, host: Option<&Path>) -> Option<PathBuf> {
    if let Some(host) = host {
        for bin in [host.join("usr/bin"), host.join("bin")] {
            for file in executable_names(name) {
                let candidate = bin.join(file);
                if candidate.is_file() {
                    return candidate.canonicalize().ok().or(Some(candidate));
                }
            }
        }
        return None;
    }

    let path_value = env::var_os("PATH")?;
    for directory in env::split_paths(&path_value) {
        for file in executable_names(name) {
            let candidate = directory.join(file);
            if candidate.is_file() {
                return candidate.canonicalize().ok().or(Some(candidate));
            }
        }
    }
    None
}

fn configured_command(executable: &Path, host: Option<&Path>, target: Option<&Path>) -> Command {
    let mut command = Command::new(executable);
    if let Some(host) = host {
        command.env("QNX_HOST", host);
        let bin_directories = [host.join("usr/bin"), host.join("bin")];
        let mut paths: Vec<PathBuf> = bin_directories.into_iter().filter(|path| path.is_dir()).collect();
        if let Some(existing) = env::var_os("PATH") {
            paths.extend(env::split_paths(&existing));
        }
        if let Ok(path_value) = env::join_paths(paths) {
            command.env("PATH", path_value);
        }
        let qcc_config = host.join("etc/qcc");
        if qcc_config.is_dir() {
            command.env("QCC_CONF_PATH", qcc_config);
        }
        if let Some(base) = host.parent().and_then(Path::parent).and_then(Path::parent) {
            command.env("QNX_BASE", base);
        }
    }
    if let Some(target) = target {
        command.env("QNX_TARGET", target);
    }
    command
}

fn escpos_route_config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(application_data_directory(app)?.join("qnx-workbench").join("escpos-route.json"))
}

fn default_escpos_route() -> QnxEscposRoute {
    QnxEscposRoute {
        enabled: false,
        target_ip: String::new(),
        port: 8799,
    }
}

fn validate_private_route_ip(value: &str) -> Result<IpAddr, String> {
    let address: IpAddr = value.trim().parse()
        .map_err(|_| "Enter a valid private IPv4 address for the QNX target.".to_string())?;
    match address {
        IpAddr::V4(ip) if ip.is_private() || ip.is_loopback() || ip.is_link_local() => {
            Ok(IpAddr::V4(ip))
        }
        IpAddr::V4(_) => Err("The QNX POS bridge only accepts private, link-local or loopback IPv4 addresses.".into()),
        IpAddr::V6(_) => Err("The QNX POS bridge currently listens on IPv4 only. Use the guest's private IPv4 address.".into()),
    }
}

fn load_escpos_route(app: &tauri::AppHandle) -> Result<QnxEscposRoute, String> {
    let path = escpos_route_config_path(app)?;
    if !path.is_file() {
        return Ok(default_escpos_route());
    }
    let text = fs::read_to_string(&path).map_err(|error| format!("Could not read the QNX POS bridge settings: {error}"))?;
    let route: QnxEscposRoute = serde_json::from_str(&text)
        .map_err(|error| format!("The QNX POS bridge settings are invalid: {error}"))?;
    if route.enabled {
        let _ = validate_private_route_ip(&route.target_ip)?;
        if route.port != QNX_POS_TCP_PORT {
            return Err(format!("The saved QNX POS route uses an unsupported port; the guest bridge listens on {}.", QNX_POS_TCP_PORT));
        }
    }
    Ok(route)
}

#[tauri::command]
pub fn qnx_get_escpos_route(app: tauri::AppHandle) -> Result<QnxEscposRoute, String> {
    load_escpos_route(&app)
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_set_escpos_route(
    app: tauri::AppHandle,
    enabled: bool,
    target_ip: String,
    port: u16,
) -> Result<QnxEscposRoute, String> {
    if port != QNX_POS_TCP_PORT {
        return Err(format!("The QNX POS bridge currently listens on TCP port {}.", QNX_POS_TCP_PORT));
    }
    if enabled {
        let _ = validate_private_route_ip(&target_ip)?;
    }
    let route = QnxEscposRoute {
        enabled,
        target_ip: target_ip.trim().to_string(),
        port,
    };
    let path = escpos_route_config_path(&app)?;
    let directory = path.parent().ok_or("Could not resolve the QNX settings directory.")?;
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let serialized = serde_json::to_vec_pretty(&route).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, serialized).map_err(|error| format!("Could not save the QNX POS bridge settings: {error}"))?;
    if path.exists() {
        fs::remove_file(&path).map_err(|error| format!("Could not replace the QNX POS bridge settings: {error}"))?;
    }
    fs::rename(&temporary, &path).map_err(|error| format!("Could not finalize the QNX POS bridge settings: {error}"))?;
    Ok(route)
}

pub fn route_escpos_receipt_if_enabled(
    app: &tauri::AppHandle,
    payload: &[u8],
) -> Result<Option<QnxEscposDelivery>, String> {
    let route = load_escpos_route(app)?;
    if !route.enabled {
        return Ok(None);
    }
    if payload.is_empty() || payload.len() > 16384 {
        return Err("QNX POS bridge receipt payload must contain between 1 and 16384 bytes.".into());
    }
    if route.port != QNX_POS_TCP_PORT {
        return Err(format!("The QNX POS bridge must use TCP port {}.", QNX_POS_TCP_PORT));
    }
    let ip = validate_private_route_ip(&route.target_ip)?;
    let address = SocketAddr::new(ip, route.port);
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(5))
        .map_err(|error| format!("Could not connect to the QNX POS bridge at {address}: {error}"))?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).map_err(|error| error.to_string())?;
    stream.set_write_timeout(Some(Duration::from_secs(5))).map_err(|error| error.to_string())?;
    let length = (payload.len() as u32).to_be_bytes();
    stream.write_all(&length).map_err(|error| format!("Could not send the ESC/POS frame length: {error}"))?;
    stream.write_all(payload).map_err(|error| format!("Could not send the ESC/POS receipt to QNX: {error}"))?;
    stream.flush().map_err(|error| error.to_string())?;

    let mut reader = BufReader::new(stream);
    let mut acknowledgement = String::new();
    reader.take(8192).read_line(&mut acknowledgement)
        .map_err(|error| format!("Could not read the QNX Neutrino receipt acknowledgement: {error}"))?;
    validate_escpos_acknowledgement(&acknowledgement, payload)?;
    Ok(Some(QnxEscposDelivery {
        target: address.to_string(),
        payload_bytes: payload.len(),
        sha256: sha256_hex(payload),
        acknowledgement: acknowledgement.trim().to_string(),
    }))
}


#[tauri::command(rename_all = "camelCase")]
pub fn qnx_send_diagnostic_receipt(
    app: tauri::AppHandle,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let delivery = route_escpos_receipt_if_enabled(&app, QNX_TEST_RECEIPT_BYTES)?
        .ok_or("Enable and save QNX receipt routing before sending the diagnostic receipt.")?;
    let acknowledgement: serde_json::Value = serde_json::from_str(&delivery.acknowledgement)
        .map_err(|error| format!("Could not parse the validated QNX receipt acknowledgement: {error}"))?;
    let sequence = acknowledgement.get("sequence")
        .and_then(serde_json::Value::as_u64)
        .filter(|value| *value > 0)
        .ok_or("The validated QNX receipt acknowledgement has no sequence number.")?;
    let agent_checksum = acknowledgement.get("agentReply")
        .and_then(|value| value.get("fnv1a32"))
        .and_then(serde_json::Value::as_str)
        .ok_or("The validated QNX receipt acknowledgement has no agent checksum.")?
        .to_string();
    let guest_marker = format!(
        "TCP_RECEIPT_ACCEPTED sequence={sequence} bytes={}",
        QNX_TEST_RECEIPT_BYTES.len()
    );

    let qemu_directory = qemu_image_directory(&app, &architecture)?;
    let output_directory = qemu_directory.join("output");
    let guest_log_path = output_directory.join("qemu.out");
    if !output_directory.is_dir() || !guest_log_path.is_file() {
        return Err("Launch the QNX QEMU guest before sending the diagnostic receipt.".into());
    }

    // The bridge sends its reply immediately before logging the acceptance
    // marker. Wait briefly for that flushed guest-side evidence before storing
    // the desktop's checksum-verified receipt record.
    let mut guest_log_text = String::new();
    let mut marker_seen = false;
    for _ in 0..20 {
        let bytes = fs::read(&guest_log_path)
            .map_err(|error| format!("Could not read the QNX guest log after receipt delivery: {error}"))?;
        guest_log_text = String::from_utf8_lossy(&bytes).to_string();
        if guest_log_text.contains(&guest_marker) {
            marker_seen = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    if !marker_seen {
        return Err("The Neutrino reply was received, but the QNX guest did not record the matching TCP_RECEIPT_ACCEPTED marker. Check the guest console before accepting this demonstration.".into());
    }

    let verified_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before UNIX epoch: {error}"))?
        .as_millis();
    let receipt_record = serde_json::json!({
        "schemaVersion": 1,
        "verified": true,
        "targetArchitecture": architecture,
        "target": delivery.target,
        "guestMarker": guest_marker,
        "sequence": sequence,
        "payloadBytes": QNX_TEST_RECEIPT_BYTES.len(),
        "payloadHex": QNX_TEST_RECEIPT_BYTES.iter().map(|byte| format!("{byte:02x}")).collect::<String>(),
        "payloadSha256": delivery.sha256,
        "agentChecksum": agent_checksum,
        "acknowledgement": acknowledgement,
        "verifiedAtUnixMilliseconds": verified_at_ms
    });
    validate_host_receipt_evidence(&receipt_record, &architecture, &guest_log_text)?;
    let receipt_json = serde_json::to_vec_pretty(&receipt_record)
        .map_err(|error| format!("Could not serialize the host-verified QNX receipt record: {error}"))?;
    let record_path = output_directory.join("host-receipt-ack.json");
    let temporary_path = record_path.with_extension("json.tmp");
    fs::write(&temporary_path, &receipt_json)
        .map_err(|error| format!("Could not write the host-verified QNX receipt record: {error}"))?;
    if record_path.exists() {
        fs::remove_file(&record_path)
            .map_err(|error| format!("Could not replace the previous QNX receipt record: {error}"))?;
    }
    fs::rename(&temporary_path, &record_path)
        .map_err(|error| format!("Could not publish the host-verified QNX receipt record: {error}"))?;
    let record_sha256 = sha256_file(&record_path)?;
    write_sha256_sidecar(&record_path, &record_sha256)?;

    Ok(QnxOperationResult {
        success: true,
        message: format!(
            "QNX Neutrino accepted the {}-byte TEST ONLY diagnostic receipt. The desktop verified the exact byte count and FNV-1a checksum and saved a host-verification record tied to guest sequence {sequence}. No sale or physical print is claimed.",
            delivery.payload_bytes
        ),
        command: "Send diagnostic ESC/POS frame, verify Neutrino checksum, and record host-confirmed guest evidence".into(),
        output_path: Some(record_path.display().to_string()),
        sha256: Some(record_sha256),
        process_id: None,
        stdout: serde_json::to_string_pretty(&receipt_record).unwrap_or_default(),
        stderr: String::new(),
        manifest_json: Some(String::from_utf8_lossy(&receipt_json).to_string()),
    })
}

fn fnv1a32_hex(bytes: &[u8]) -> String {
    let mut hash = 2166136261u32;
    for byte in bytes {
        hash ^= u32::from(*byte);
        hash = hash.wrapping_mul(16777619);
    }
    format!("{hash:08x}")
}

fn validate_escpos_acknowledgement(
    acknowledgement: &str,
    payload: &[u8],
) -> Result<serde_json::Value, String> {
    let response: serde_json::Value = serde_json::from_str(acknowledgement.trim())
        .map_err(|error| format!("The QNX POS bridge returned an invalid acknowledgement: {error}"))?;
    if response.get("accepted").and_then(serde_json::Value::as_bool) != Some(true) {
        return Err(format!("The QNX edge agent rejected the ESC/POS receipt: {}", acknowledgement.trim()));
    }

    let sequence = response.get("sequence").and_then(serde_json::Value::as_u64)
        .filter(|value| *value > 0)
        .ok_or("The QNX POS bridge acknowledgement has no valid receipt sequence.")?;
    let agent_reply = response.get("agentReply")
        .ok_or("The QNX POS bridge acknowledgement is missing the Neutrino agent reply.")?;
    if agent_reply.get("accepted").and_then(serde_json::Value::as_bool) != Some(true)
        || agent_reply.get("kind").and_then(serde_json::Value::as_str) != Some("escpos")
    {
        return Err("The Neutrino edge agent did not return an accepted ESC/POS acknowledgement.".into());
    }

    let acknowledged_bytes = agent_reply.get("bytes").and_then(serde_json::Value::as_u64)
        .ok_or("The Neutrino edge agent acknowledgement has no valid payload byte count.")?;
    if acknowledged_bytes != payload.len() as u64 {
        return Err(format!(
            "The Neutrino edge agent acknowledged {acknowledged_bytes} bytes, but BeBoss sent {} bytes.",
            payload.len()
        ));
    }

    let acknowledged_checksum = agent_reply.get("fnv1a32").and_then(serde_json::Value::as_str)
        .ok_or("The Neutrino edge agent acknowledgement has no FNV-1a payload checksum.")?;
    let expected_checksum = fnv1a32_hex(payload);
    if acknowledged_checksum != expected_checksum {
        return Err("The Neutrino edge agent receipt checksum does not match the ESC/POS payload sent by BeBoss.".into());
    }

    let _ = sequence;
    Ok(response)
}

fn output_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).trim().to_string()
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect::<String>()
}


fn parse_qnx_benchmark_line(line: &str) -> Result<serde_json::Value, String> {
    let prefix = "QNX_BENCHMARK ";
    let fields = line.strip_prefix(prefix)
        .ok_or("The QNX benchmark marker is missing.")?
        .split_whitespace()
        .filter_map(|entry| entry.split_once('='))
        .collect::<std::collections::BTreeMap<_, _>>();

    let get = |key: &str| fields.get(key).copied()
        .ok_or_else(|| format!("QNX benchmark field '{key}' is missing."));
    let protocol = get("protocol")?;
    if protocol != "neutrino_msgsnd" {
        return Err(format!("Unsupported QNX benchmark protocol '{protocol}'."));
    }

    let iterations = get("iterations")?.parse::<u64>()
        .map_err(|_| "QNX benchmark iterations is not an integer.")?;
    let payload_bytes = get("payload_bytes")?.parse::<u64>()
        .map_err(|_| "QNX benchmark payload_bytes is not an integer.")?;
    let request_bytes = get("request_bytes")?.parse::<u64>()
        .map_err(|_| "QNX benchmark request_bytes is not an integer.")?;
    let reply_bytes = get("reply_bytes")?.parse::<u64>()
        .map_err(|_| "QNX benchmark reply_bytes is not an integer.")?;
    let avg_us = get("avg_us")?.parse::<f64>()
        .map_err(|_| "QNX benchmark avg_us is not numeric.")?;
    let p50_us = get("p50_us")?.parse::<f64>()
        .map_err(|_| "QNX benchmark p50_us is not numeric.")?;
    let p95_us = get("p95_us")?.parse::<f64>()
        .map_err(|_| "QNX benchmark p95_us is not numeric.")?;
    let p99_us = get("p99_us")?.parse::<f64>()
        .map_err(|_| "QNX benchmark p99_us is not numeric.")?;
    let max_us = get("max_us")?.parse::<f64>()
        .map_err(|_| "QNX benchmark max_us is not numeric.")?;
    let ops_per_sec = get("ops_per_sec")?.parse::<f64>()
        .map_err(|_| "QNX benchmark ops_per_sec is not numeric.")?;

    const REQUEST_HEADER_BYTES: u64 = 16;
    const REPLY_HEADER_BYTES: u64 = 12;
    if iterations < 1000 || payload_bytes == 0 || payload_bytes > 16_384
        || request_bytes != REQUEST_HEADER_BYTES + payload_bytes
        || reply_bytes != REPLY_HEADER_BYTES + payload_bytes
    {
        return Err("QNX benchmark must contain at least 1,000 iterations and exact header-plus-payload Neutrino message lengths.".into());
    }
    if ![avg_us, p50_us, p95_us, p99_us, max_us, ops_per_sec].iter().all(|value| value.is_finite() && *value > 0.0) {
        return Err("QNX benchmark metrics must be finite, positive measurements.".into());
    }
    if p50_us > p95_us || p95_us > p99_us || p99_us > max_us || avg_us > max_us {
        return Err("QNX benchmark percentile ordering is invalid.".into());
    }

    Ok(serde_json::json!({
        "protocol": protocol,
        "iterations": iterations,
        "payloadBytes": payload_bytes,
        "requestBytes": request_bytes,
        "replyBytes": reply_bytes,
        "averageMicroseconds": avg_us,
        "p50Microseconds": p50_us,
        "p95Microseconds": p95_us,
        "p99Microseconds": p99_us,
        "maxMicroseconds": max_us,
        "operationsPerSecond": ops_per_sec
    }))
}

fn validate_qnx_guest_log(log: &str) -> Result<(serde_json::Value, Vec<serde_json::Value>), String> {
    let required_markers = [
        ("edge_agent_ready", "READY service=beboss/edge_agent"),
        ("pos_resource_manager_ready", "READY resource_manager=/dev/beboss/pos0"),
        ("tcp_bridge_ready", "TCP_READY port=8799"),
        ("host_tcp_receipt_to_guest", "TCP_RECEIPT_ACCEPTED"),
        ("ipc_health_echo", "PASS BeBoss QNX IPC and heartbeat smoke test completed."),
        ("watchdog_timeout", "WATCHDOG timeout=client-heartbeat"),
        ("watchdog_recovery", "WATCHDOG recovered=client-heartbeat"),
        ("watchdog_fault_test", "PASS watchdog_fault_injection silence_ms=4500 expected=timeout,recovery"),
        ("pos_resource_manager_test", "PASS BeBoss QNX POS resource-manager test completed")
    ];
    let missing = required_markers.iter()
        .filter(|(_, marker)| !log.contains(marker))
        .map(|(name, _)| *name)
        .collect::<Vec<_>>();
    if !missing.is_empty() {
        return Err(format!(
            "QNX guest acceptance evidence is incomplete. Missing runtime markers: {}. Keep the guest running until all post-start tests finish, then validate again.",
            missing.join(", ")
        ));
    }

    let benchmark_lines = log.lines()
        .filter(|line| line.starts_with("QNX_BENCHMARK "))
        .collect::<Vec<_>>();
    if benchmark_lines.len() != 1 {
        return Err(format!(
            "QNX guest acceptance requires exactly one complete Neutrino MsgSend benchmark record; found {}.",
            benchmark_lines.len()
        ));
    }
    let benchmark = parse_qnx_benchmark_line(benchmark_lines[0])?;
    let checks = required_markers.iter()
        .map(|(name, marker)| serde_json::json!({
            "name": name,
            "passed": true,
            "evidence": marker
        }))
        .collect::<Vec<_>>();
    Ok((benchmark, checks))
}


fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    Ok(sha256_hex(&bytes))
}

fn write_sha256_sidecar(path: &Path, digest: &str) -> Result<(), String> {
    let file_name = path.file_name().and_then(|value| value.to_str())
        .ok_or("The generated QNX artifact has an invalid filename.")?;
    let sidecar = path.with_file_name(format!("{file_name}.sha256"));
    fs::write(sidecar, format!("{digest}  {file_name}\n")).map_err(|error| error.to_string())
}

fn verify_sha256_sidecar(path: &Path) -> Result<(String, u64), String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format!("Required QNX binary is missing: {} ({error})", path.display()))?;
    if !metadata.is_file() || metadata.len() == 0 {
        return Err(format!("QNX binary is empty or not a regular file: {}", path.display()));
    }
    let file_name = path.file_name().and_then(|value| value.to_str())
        .ok_or("The generated QNX artifact has an invalid filename.")?;
    let actual = sha256_file(path)?;
    let sidecar = path.with_file_name(format!("{file_name}.sha256"));
    let recorded = fs::read_to_string(&sidecar)
        .map_err(|error| format!("The recorded SHA-256 file is missing for {}: {error}", path.display()))?;
    let recorded_hash = recorded.split_whitespace().next().unwrap_or_default();
    if recorded_hash != actual {
        return Err(format!(
            "SHA-256 verification failed for {}. Rebuild the artifact before staging it.",
            path.display()
        ));
    }
    Ok((actual, metadata.len()))
}

/// Replace a file without mutating its existing inode. QEMU staging hard links
/// continue to reference the previous build until the user stages again.
fn replace_file_safely(source: &Path, destination: &Path) -> Result<(), String> {
    let file_name = destination.file_name()
        .and_then(|value| value.to_str())
        .ok_or("The destination file has an invalid filename.")?;
    let backup = destination.with_file_name(format!(
        ".{file_name}.{}.previous",
        Uuid::new_v4().simple()
    ));
    let had_destination = destination.exists();
    if had_destination {
        fs::rename(destination, &backup)
            .map_err(|error| format!("Could not preserve the previous artifact before replacement: {error}"))?;
    }
    if let Err(error) = fs::rename(source, destination) {
        if had_destination {
            let _ = fs::rename(&backup, destination);
        }
        return Err(format!("Could not publish the new artifact: {error}"));
    }
    if had_destination {
        let _ = fs::remove_file(backup);
    }
    Ok(())
}

fn target_variant(target_arch: &str) -> Result<&'static str, String> {
    match target_arch {
        "x86_64" => Ok("gcc_ntox86_64"),
        "aarch64le" => Ok("gcc_ntoaarch64le"),
        _ => Err("Choose x86_64 or aarch64le as the QNX target architecture.".into()),
    }
}

fn compile_artifact(
    app: &tauri::AppHandle,
    status: &QnxToolchainStatus,
    target_arch: &str,
    source_file_name: &str,
    source_text: &str,
    output_file_name: &str,
    description: &str,
) -> Result<QnxOperationResult, String> {
    let variant = target_variant(target_arch)?;
    if !status.qcc_variants.iter().any(|available| available == variant) {
        return Err(format!("The installed qcc toolchain did not pass compile/link verification for {variant}."));
    }
    let qcc = PathBuf::from(status.qcc_path.as_deref().ok_or("qcc is unavailable.")?);
    let (host, target) = status_paths(status);
    let build_directory = application_data_directory(app)?
        .join("qnx-workbench")
        .join("edge-agent");
    fs::create_dir_all(&build_directory).map_err(|error| error.to_string())?;
    fs::write(build_directory.join("protocol.h"), EDGE_PROTOCOL_HEADER)
        .map_err(|error| error.to_string())?;

    let source = build_directory.join(source_file_name);
    let output = build_directory.join(format!("{output_file_name}-{target_arch}"));
    let temporary_output = build_directory.join(format!(
        ".{output_file_name}-{target_arch}-{}.tmp",
        Uuid::new_v4().simple()
    ));
    fs::write(&source, source_text).map_err(|error| error.to_string())?;

    let args = vec![
        format!("-V{variant}"),
        "-Wall".into(), "-Wextra".into(), "-O2".into(),
        source.display().to_string(),
        "-o".into(), temporary_output.display().to_string(),
    ];
    let (stdout, stderr) = match run_checked(&qcc, &host, &target, &args, Some(&build_directory)) {
        Ok(output) => output,
        Err(error) => {
            let _ = fs::remove_file(&temporary_output);
            return Err(error);
        }
    };
    let (sha256, _) = match verify_nonempty_output(&temporary_output) {
        Ok(verified) => verified,
        Err(error) => {
            let _ = fs::remove_file(&temporary_output);
            return Err(error);
        }
    };
    // Publish a new inode so an existing QEMU hard link remains tied to the
    // previous build and becomes detectably stale until the user stages again.
    replace_file_safely(&temporary_output, &output)?;
    write_sha256_sidecar(&output, &sha256)?;

    Ok(QnxOperationResult {
        success: true,
        message: format!("Compiled {description} for {target_arch}."),
        command: format!("qcc -V{variant} -Wall -Wextra -O2 <source> -o <binary>"),
        output_path: Some(output.display().to_string()),
        sha256: Some(sha256),
        process_id: None,
        stdout,
        stderr,
        manifest_json: None,
    })
}

fn verify_nonempty_output(path: &Path) -> Result<(String, u64), String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format!("qcc reported success but the output binary could not be read: {error}"))?;
    if !metadata.is_file() || metadata.len() == 0 {
        return Err("The QNX compiler did not produce a non-empty output file.".into());
    }
    Ok((sha256_file(path)?, metadata.len()))
}

fn known_variants(qcc_output: &str) -> Vec<String> {
    ["gcc_ntox86_64", "gcc_ntoaarch64le"]
        .into_iter()
        .filter(|variant| qcc_output.contains(variant))
        .map(str::to_string)
        .collect()
}

fn application_data_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|error| error.to_string())
}

fn qemu_workspace_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(application_data_directory(app)?
        .join("qnx-workbench")
        .join("qemu"))
}

fn qemu_arch_directory(root: &Path, architecture: &str) -> Result<PathBuf, String> {
    if !["x86_64", "aarch64le"].contains(&architecture) {
        return Err("Choose x86_64 or aarch64le for the QEMU target.".into());
    }
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let root = root.canonicalize().map_err(|error| error.to_string())?;
    let image = root.join(architecture);
    fs::create_dir_all(&image).map_err(|error| error.to_string())?;
    let image = image.canonicalize().map_err(|error| error.to_string())?;
    if !image.starts_with(&root) {
        return Err("The QEMU image directory resolved outside the BeBoss workbench workspace.".into());
    }
    Ok(image)
}

fn qemu_image_directory(app: &tauri::AppHandle, architecture: &str) -> Result<PathBuf, String> {
    qemu_arch_directory(&qemu_workspace_root(app)?, architecture)
}

fn supports_qemu_host_os(release: &str) -> bool {
    let mut distribution_id = "";
    let mut version_id = "";
    for line in release.lines() {
        let Some((name, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"').trim_matches('\'');
        match name {
            "ID" => distribution_id = value,
            "VERSION_ID" => version_id = value,
            _ => {}
        }
    }
    distribution_id == "ubuntu" && matches!(version_id, "22.04" | "24.04")
}

fn qemu_host_supported() -> bool {
    #[cfg(target_os = "linux")]
    {
        env::consts::ARCH == "x86_64"
            && fs::read_to_string("/etc/os-release")
                .ok()
                .is_some_and(|release| supports_qemu_host_os(&release))
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

fn qemu_workspace_has_build(image_directory: Option<&Path>) -> bool {
    image_directory.is_some_and(|directory| {
        directory.join("local").is_dir() && directory.join("output").is_dir()
    })
}

/// Compile and link a tiny target program so "ready" means more than finding
/// qcc on disk. This also catches missing target packages and rejected licenses.
fn verify_qcc_variants(
    qcc: &Path,
    host: &Path,
    target: &Path,
    listed_variants: &[String],
) -> (Vec<String>, Vec<String>) {
    let probe_directory = env::temp_dir().join(format!(
        "beboss-qnx-qcc-probe-{}",
        Uuid::new_v4().simple()
    ));
    if let Err(error) = fs::create_dir_all(&probe_directory) {
        return (Vec::new(), vec![format!("Could not create a temporary compiler-test directory: {error}")]);
    }

    let source = probe_directory.join("qnx-toolchain-probe.c");
    if let Err(error) = fs::write(&source, QNX_COMPILER_PROBE_SOURCE) {
        let _ = fs::remove_dir_all(&probe_directory);
        return (Vec::new(), vec![format!("Could not write the temporary compiler-test source: {error}")]);
    }

    let mut verified = Vec::new();
    let mut diagnostics = Vec::new();
    for variant in ["gcc_ntox86_64", "gcc_ntoaarch64le"] {
        if !listed_variants.iter().any(|candidate| candidate == variant) {
            continue;
        }
        let output = probe_directory.join(format!("qnx-toolchain-probe-{variant}"));
        let args = vec![
            format!("-V{variant}"),
            "-Wall".into(),
            "-Wextra".into(),
            source.display().to_string(),
            "-o".into(),
            output.display().to_string(),
        ];
        match run_checked(qcc, host, target, &args, Some(&probe_directory)) {
            Ok((_stdout, _stderr)) => match fs::metadata(&output) {
                Ok(metadata) if metadata.is_file() && metadata.len() > 0 => {
                    verified.push(variant.to_string());
                }
                _ => diagnostics.push(format!(
                    "{variant}: qcc returned success but did not create a non-empty test executable."
                )),
            },
            Err(error) => diagnostics.push(format!("{variant}: {error}")),
        }
    }

    let _ = fs::remove_dir_all(&probe_directory);
    (verified, diagnostics)
}

fn probe(app: &tauri::AppHandle, install_root: Option<String>) -> Result<QnxToolchainStatus, String> {
    let root = resolve_qnx_root(install_root)?;
    let host = host_directory(root.as_deref());
    let target = target_directory(root.as_deref());

    let qcc = find_tool("qcc", host.as_deref());
    let qpp = find_tool("q++", host.as_deref());
    let mkifs = find_tool("mkifs", host.as_deref());
    let mkqnximage = find_tool("mkqnximage", host.as_deref());

    let qcc_output = if let Some(tool) = qcc.as_deref() {
        configured_command(tool, host.as_deref(), target.as_deref())
            .arg("-Vgcc,")
            .output()
            .ok()
            .filter(|result| result.status.success())
            .map(|result| format!("{}\n{}", output_text(&result.stdout), output_text(&result.stderr)))
            .unwrap_or_default()
    } else {
        String::new()
    };

    let listed_variants = known_variants(&qcc_output);
    let (variants, compiler_diagnostics) = match (qcc.as_deref(), host.as_deref(), target.as_deref()) {
        (Some(qcc), Some(host), Some(target)) => {
            verify_qcc_variants(qcc, host, target, &listed_variants)
        }
        _ => (Vec::new(), Vec::new()),
    };
    let target_tree_present = target
        .as_deref()
        .is_some_and(|path| path.join("usr/include/sys/neutrino.h").is_file());

    let host_supported = (cfg!(target_os = "windows") || cfg!(target_os = "linux"))
        && env::consts::ARCH == "x86_64";
    let qemu_host_supported = host_supported && qemu_host_supported();

    let workspace_root = qemu_workspace_root(app).ok();
    let qemu_workspace_present = workspace_root.as_deref().is_some_and(Path::is_dir);

    let mut notes = compiler_diagnostics
        .into_iter()
        .map(|detail| format!("qcc compile/link check: {detail}"))
        .collect::<Vec<_>>();
    if !host_supported {
        notes.push("QNX SDP 8.0 development requires a supported x86-64 Windows or Linux host.".into());
    }
    if root.is_none() {
        notes.push("Set QNX_BASE or select the QNX SDP 8.0 installation directory to locate the SDK.".into());
    }
    if qcc.is_none() {
        notes.push("QNX qcc was not found. Install QNX SDP 8.0 and make its host tools available.".into());
    }
    if !target_tree_present {
        notes.push("The QNX target headers were not found at target/qnx8/usr/include/sys/neutrino.h.".into());
    }
    if listed_variants.is_empty() && qcc.is_some() {
        notes.push("qcc was found, but it did not report the supported x86-64 or AArch64 compiler variants.".into());
    } else if variants.is_empty() && qcc.is_some() {
        notes.push("qcc reported target variants, but neither passed a compile-and-link smoke test. Check the QNX license, target packages and SDK environment.".into());
    } else if variants.len() < listed_variants.len() {
        notes.push("Only the listed compiler variants passed the compile-and-link smoke test; unverified architectures are disabled.".into());
    }
    if mkifs.is_none() {
        notes.push("mkifs was not found; custom IFS image creation is unavailable.".into());
    }
    if mkqnximage.is_none() {
        notes.push("mkqnximage was not found; QEMU image management is unavailable.".into());
    }
    if !qemu_host_supported {
        notes.push("The QNX SDP 8.0 QEMU quick-start image workflow requires an x86-64 Ubuntu 22.04 or 24.04 host. qcc cross-compilation and mkifs remain separate host-tool workflows.".into());
    }
    if !qemu_workspace_present {
        notes.push("The BeBoss QEMU workspace will be created in the current user's application-data directory when a target is staged.".into());
    }

    let host_tree_present = host.is_some();
    let target_path_present = target.is_some();
    if !host_tree_present {
        notes.push("The QNX host tool directory could not be resolved from the selected installation.".into());
    }
    if !target_path_present {
        notes.push("The QNX target directory could not be resolved from the selected installation.".into());
    }

    let sdp8_ready = host_supported
        && host_tree_present
        && target_path_present
        && qcc.is_some()
        && target_tree_present
        && !variants.is_empty();

    Ok(QnxToolchainStatus {
        host_os: env::consts::OS.to_string(),
        host_arch: env::consts::ARCH.to_string(),
        host_supported,
        qemu_host_supported,
        qnx_base: root.as_ref().map(|path| path.display().to_string()),
        qnx_host: host.as_ref().map(|path| path.display().to_string()),
        qnx_target: target.as_ref().map(|path| path.display().to_string()),
        qcc_path: qcc.as_ref().map(|path| path.display().to_string()),
        qpp_path: qpp.as_ref().map(|path| path.display().to_string()),
        mkifs_path: mkifs.as_ref().map(|path| path.display().to_string()),
        mkqnximage_path: mkqnximage.as_ref().map(|path| path.display().to_string()),
        qnx_target_tree_present: target_tree_present,
        qcc_found: qcc.is_some(),
        sdp8_ready,
        qcc_variants: variants,
        qemu_image_dir: workspace_root.as_ref().map(|path| path.display().to_string()),
        qemu_workspace_present,
        notes,
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_probe(app: tauri::AppHandle, install_root: Option<String>) -> Result<QnxToolchainStatus, String> {
    probe(&app, install_root)
}

fn required_status(app: &tauri::AppHandle, install_root: Option<String>) -> Result<QnxToolchainStatus, String> {
    let status = probe(app, install_root)?;
    if !status.host_supported {
        return Err("QNX SDP 8.0 tools require a supported x86-64 Windows or Linux development host.".into());
    }
    if !status.sdp8_ready {
        return Err("QNX SDP 8.0 is not ready. Confirm QNX_BASE, target/qnx8 headers and qcc compiler variants, then refresh status.".into());
    }
    Ok(status)
}

fn status_paths(status: &QnxToolchainStatus) -> (PathBuf, PathBuf) {
    (
        PathBuf::from(status.qnx_host.as_deref().unwrap_or_default()),
        PathBuf::from(status.qnx_target.as_deref().unwrap_or_default()),
    )
}

fn run_checked(
    executable: &Path,
    host: &Path,
    target: &Path,
    args: &[String],
    working_directory: Option<&Path>,
) -> Result<(String, String), String> {
    let mut command = configured_command(executable, Some(host), Some(target));
    command.args(args);
    if let Some(directory) = working_directory {
        command.current_dir(directory);
    }
    let result = command.output().map_err(|error| {
        format!("Could not start {}: {error}", executable.display())
    })?;
    let stdout = output_text(&result.stdout);
    let stderr = output_text(&result.stderr);
    if !result.status.success() {
        return Err(format!(
            "{} failed ({}).\n{}\n{}",
            executable.file_name().and_then(|name| name.to_str()).unwrap_or("QNX tool"),
            result.status,
            stdout,
            stderr
        ));
    }
    Ok((stdout, stderr))
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_all_artifacts(
    app: tauri::AppHandle,
    install_root: Option<String>,
    target_arch: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    let variant = target_variant(&target_arch)?;
    if !status.qcc_variants.iter().any(|available| available == variant) {
        return Err(format!("The installed qcc toolchain did not pass compile/link verification for {variant}."));
    }

    let build_directory = edge_build_directory(&app)?;
    fs::create_dir_all(&build_directory).map_err(|error| error.to_string())?;
    let report_path = build_directory.join("beboss-qnx-build-report.json");
    let report_sidecar = report_path.with_file_name("beboss-qnx-build-report.json.sha256");
    // A failed new suite must not leave an older report available to authorize
    // staging artifacts from a different source revision or architecture.
    for previous in [&report_path, &report_sidecar] {
        if previous.is_file() {
            fs::remove_file(previous)
                .map_err(|error| format!("Could not invalidate the previous QNX build report: {error}"))?;
        }
    }

    let artifacts = [
        (
            "beboss-qnx-edge-agent.c",
            EDGE_AGENT_SOURCE,
            "beboss-qnx-edge-agent",
            "Neutrino edge agent",
        ),
        (
            "beboss-qnx-ipc-client.c",
            EDGE_CLIENT_SOURCE,
            "beboss-qnx-ipc-client",
            "IPC benchmark and watchdog client",
        ),
        (
            "beboss-qnx-pos-resmgr.c",
            POS_RESMGR_SOURCE,
            "beboss-qnx-pos-resmgr",
            "POS resource manager",
        ),
        (
            "beboss-qnx-pos-resmgr-test.c",
            POS_RESMGR_TEST_SOURCE,
            "beboss-qnx-pos-resmgr-test",
            "POS resource-manager test client",
        ),
        (
            "beboss-qnx-tcp-pos-bridge.c",
            POS_TCP_BRIDGE_SOURCE,
            "beboss-qnx-tcp-pos-bridge",
            "Private-network TCP POS bridge",
        ),
    ];

    let mut report_artifacts = Vec::with_capacity(artifacts.len());
    let mut stdout = String::new();
    let mut stderr = String::new();
    for (source_file, source_text, output_name, description) in artifacts {
        let result = compile_artifact(
            &app,
            &status,
            &target_arch,
            source_file,
            source_text,
            output_name,
            description,
        ).map_err(|error| format!("QNX build suite stopped while compiling {description}: {error}"))?;

        let output_path = result.output_path.as_deref()
            .ok_or_else(|| format!("QNX compiler did not report the output path for {description}."))?;
        let (binary_sha256, binary_size_bytes) = verify_sha256_sidecar(Path::new(output_path))
            .map_err(|error| format!("QNX build suite could not verify {description}: {error}"))?;
        if result.sha256.as_deref() != Some(binary_sha256.as_str()) {
            return Err(format!("QNX build suite detected an inconsistent SHA-256 result for {description}."));
        }

        let source_path = build_directory.join(source_file);
        let source_metadata = fs::metadata(&source_path)
            .map_err(|error| format!("Could not inspect source file for {description}: {error}"))?;
        let source_sha256 = sha256_file(&source_path)?;
        let binary_file = format!("{output_name}-{target_arch}");

        report_artifacts.push(serde_json::json!({
            "name": output_name,
            "description": description,
            "sourceFile": source_file,
            "sourceSha256": source_sha256,
            "sourceSizeBytes": source_metadata.len(),
            "binaryFile": binary_file,
            "targetArchitecture": target_arch,
            "compilerVariant": variant,
            "outputPath": output_path,
            "sizeBytes": binary_size_bytes,
            "sha256": binary_sha256,
            "verified": true
        }));
        stdout.push_str(&format!(
            "PASS {description}: {output_path} SHA-256 {binary_sha256} ({binary_size_bytes} bytes); source SHA-256 {source_sha256}\n"
        ));
        if !result.stdout.is_empty() {
            stdout.push_str(&result.stdout);
            stdout.push('\n');
        }
        if !result.stderr.is_empty() {
            stderr.push_str(&result.stderr);
            stderr.push('\n');
        }
    }

    if report_artifacts.len() != 5 {
        return Err("QNX build suite did not produce exactly five verified artifacts.".into());
    }
    let report = serde_json::json!({
        "schemaVersion": 1,
        "target": "QNX SDP 8.0 / Neutrino",
        "targetArchitecture": target_arch,
        "compilerVariant": variant,
        "artifactCount": report_artifacts.len(),
        "allArtifactsVerified": true,
        "artifacts": report_artifacts
    });
    let report_json = serde_json::to_string_pretty(&report)
        .map_err(|error| format!("Could not serialize the QNX build report: {error}"))?;
    let report_sha256 = sha256_hex(report_json.as_bytes());
    let temporary_report = report_path.with_extension("json.tmp");
    fs::write(&temporary_report, &report_json)
        .map_err(|error| format!("Could not write the QNX build report: {error}"))?;
    fs::rename(&temporary_report, &report_path)
        .map_err(|error| format!("Could not publish the QNX build report: {error}"))?;
    write_sha256_sidecar(&report_path, &report_sha256)?;

    stdout.push_str(&format!(
        "PASS five-artifact build report: {} SHA-256 {}\n",
        report_path.display(),
        report_sha256
    ));

    Ok(QnxOperationResult {
        success: true,
        message: format!(
            "qcc compiled all five QNX SDP 8.0 programs for {target_arch}; every output was matched to its source and SHA-256 sidecar. A SHA-256-checked build report was saved. Re-stage the binaries before preparing QEMU."
        ),
        command: format!("qcc -V{variant} -Wall -Wextra -O2 <five QNX C sources>"),
        output_path: Some(report_path.display().to_string()),
        sha256: Some(report_sha256),
        process_id: None,
        stdout,
        stderr,
        manifest_json: Some(report_json),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_agent(
    app: tauri::AppHandle,
    install_root: Option<String>,
    target_arch: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    compile_artifact(
        &app,
        &status,
        &target_arch,
        "beboss-qnx-edge-agent.c",
        EDGE_AGENT_SOURCE,
        "beboss-qnx-edge-agent",
        "BeBoss Neutrino edge agent",
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_ipc_client(
    app: tauri::AppHandle,
    install_root: Option<String>,
    target_arch: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    compile_artifact(
        &app,
        &status,
        &target_arch,
        "beboss-qnx-ipc-client.c",
        EDGE_CLIENT_SOURCE,
        "beboss-qnx-ipc-client",
        "BeBoss Neutrino IPC smoke-test client",
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_pos_resource_manager(
    app: tauri::AppHandle,
    install_root: Option<String>,
    target_arch: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    compile_artifact(
        &app,
        &status,
        &target_arch,
        "beboss-qnx-pos-resmgr.c",
        POS_RESMGR_SOURCE,
        "beboss-qnx-pos-resmgr",
        "BeBoss QNX POS resource manager",
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_pos_resource_manager_test(
    app: tauri::AppHandle,
    install_root: Option<String>,
    target_arch: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    compile_artifact(
        &app,
        &status,
        &target_arch,
        "beboss-qnx-pos-resmgr-test.c",
        POS_RESMGR_TEST_SOURCE,
        "beboss-qnx-pos-resmgr-test",
        "BeBoss QNX POS resource-manager test client",
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_tcp_pos_bridge(
    app: tauri::AppHandle,
    install_root: Option<String>,
    target_arch: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    compile_artifact(
        &app,
        &status,
        &target_arch,
        "beboss-qnx-tcp-pos-bridge.c",
        POS_TCP_BRIDGE_SOURCE,
        "beboss-qnx-tcp-pos-bridge",
        "BeBoss QNX private-network POS bridge",
    )
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_ifs(
    app: tauri::AppHandle,
    install_root: Option<String>,
    build_file: String,
    output_file: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    let mkifs = PathBuf::from(status.mkifs_path.as_deref().ok_or("mkifs is unavailable.")?);
    let (host, target) = status_paths(&status);

    let build_path = PathBuf::from(build_file.trim()).canonicalize()
        .map_err(|error| format!("The selected mkifs buildfile could not be opened: {error}"))?;
    if !build_path.is_file() {
        return Err("The selected mkifs buildfile is not a file.".into());
    }
    let requested_output = PathBuf::from(output_file.trim());
    if requested_output.as_os_str().is_empty() {
        return Err("Enter an output path for the QNX IFS image.".into());
    }
    let output_parent = requested_output.parent().filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(output_parent).map_err(|error| error.to_string())?;
    let output_parent = output_parent.canonicalize().map_err(|error| error.to_string())?;
    let file_name = requested_output.file_name().ok_or("The output path must include a filename.")?;
    let output = output_parent.join(file_name);
    if output.exists() {
        return Err("The output file already exists. Choose a new filename so an existing image is not overwritten.".into());
    }

    let source_directory = build_path.parent().ok_or("The buildfile has no parent directory.")?;
    let args = vec![
        "-v".into(),
        build_path.display().to_string(),
        source_directory.display().to_string(),
        output.display().to_string(),
    ];
    let (stdout, stderr) = run_checked(&mkifs, &host, &target, &args, Some(source_directory))?;
    let (sha256, _) = verify_nonempty_output(&output)?;
    write_sha256_sidecar(&output, &sha256)?;

    Ok(QnxOperationResult {
        success: true,
        message: "QNX IFS image created successfully with mkifs.".into(),
        command: "mkifs -v <buildfile> <source-directory> <output-image>".into(),
        output_path: Some(output.display().to_string()),
        sha256: Some(sha256),
        process_id: None,
        stdout,
        stderr,
        manifest_json: None,
    })
}

fn edge_build_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(application_data_directory(app)?
        .join("qnx-workbench")
        .join("edge-agent"))
}

fn stage_artifact(
    build_directory: &Path,
    stage_directory: &Path,
    artifact_stem: &str,
    architecture: &str,
) -> Result<serde_json::Value, String> {
    let file_name = format!("{artifact_stem}-{architecture}");
    let source = build_directory.join(&file_name);
    let (sha256, size_bytes) = verify_sha256_sidecar(&source)?;
    let staged_name = artifact_stem.to_string();
    let destination = stage_directory.join(&staged_name);
    let temporary_link = stage_directory.join(format!(
        ".{staged_name}.{}.link",
        Uuid::new_v4().simple()
    ));

    // Refuse copy fallbacks: host staging must remain a real same-file link.
    fs::hard_link(&source, &temporary_link).map_err(|error| {
        format!(
            "Zero-copy host staging requires the QNX build outputs and QEMU workspace to share one filesystem with hard-link support. Move the BeBoss app-data workspace to one volume and rebuild the artifacts there. {error}"
        )
    })?;
    let same_file = same_file::is_same_file(&source, &temporary_link)
        .map_err(|error| format!("Could not verify the QNX staging hard link: {error}"))?;
    let (linked_sha256, linked_size) = verify_nonempty_output(&temporary_link)?;
    if !same_file || linked_sha256 != sha256 || linked_size != size_bytes {
        let _ = fs::remove_file(&temporary_link);
        return Err(format!("Zero-copy hard-link verification failed for {file_name}."));
    }
    replace_file_safely(&temporary_link, &destination)?;

    Ok(serde_json::json!({
        "name": staged_name,
        "sourceFile": file_name,
        "imagePath": format!("/usr/bin/{staged_name}"),
        "linkMode": "same-filesystem-hard-link",
        "sha256": sha256,
        "sizeBytes": size_bytes
    }))
}

fn validate_qnx_build_report(
    build_directory: &Path,
    architecture: &str,
) -> Result<(String, String), String> {
    let report_path = build_directory.join("beboss-qnx-build-report.json");
    let (report_sha256, _) = verify_sha256_sidecar(&report_path)
        .map_err(|error| format!("Run Build all five QNX programs before staging: {error}"))?;
    let report_text = fs::read_to_string(&report_path)
        .map_err(|error| format!("Could not read the QNX build report: {error}"))?;
    if sha256_hex(report_text.as_bytes()) != report_sha256 {
        return Err("The QNX build report digest does not match its SHA-256 sidecar.".into());
    }
    let report: serde_json::Value = serde_json::from_str(&report_text)
        .map_err(|error| format!("The QNX build report is invalid JSON: {error}"))?;
    let expected_variant = target_variant(architecture)?;
    if report.get("schemaVersion").and_then(serde_json::Value::as_u64) != Some(1)
        || report.get("target").and_then(serde_json::Value::as_str) != Some("QNX SDP 8.0 / Neutrino")
        || report.get("targetArchitecture").and_then(serde_json::Value::as_str) != Some(architecture)
        || report.get("compilerVariant").and_then(serde_json::Value::as_str) != Some(expected_variant)
        || report.get("artifactCount").and_then(serde_json::Value::as_u64) != Some(5)
        || report.get("allArtifactsVerified").and_then(serde_json::Value::as_bool) != Some(true)
    {
        return Err("The QNX build report does not describe a complete verified build for the selected target architecture.".into());
    }

    let expected_artifacts = [
        ("beboss-qnx-edge-agent", "beboss-qnx-edge-agent.c"),
        ("beboss-qnx-ipc-client", "beboss-qnx-ipc-client.c"),
        ("beboss-qnx-pos-resmgr", "beboss-qnx-pos-resmgr.c"),
        ("beboss-qnx-pos-resmgr-test", "beboss-qnx-pos-resmgr-test.c"),
        ("beboss-qnx-tcp-pos-bridge", "beboss-qnx-tcp-pos-bridge.c"),
    ];
    let reported = report.get("artifacts").and_then(serde_json::Value::as_array)
        .ok_or("The QNX build report has no artifact list.")?;
    if reported.len() != expected_artifacts.len() {
        return Err("The QNX build report must contain exactly five native artifacts.".into());
    }

    for (entry, (expected_name, expected_source)) in reported.iter().zip(expected_artifacts) {
        let name = entry.get("name").and_then(serde_json::Value::as_str);
        let source_file = entry.get("sourceFile").and_then(serde_json::Value::as_str);
        let binary_file = entry.get("binaryFile").and_then(serde_json::Value::as_str);
        let expected_binary_file = format!("{expected_name}-{architecture}");
        if name != Some(expected_name)
            || source_file != Some(expected_source)
            || binary_file != Some(expected_binary_file.as_str())
            || entry.get("targetArchitecture").and_then(serde_json::Value::as_str) != Some(architecture)
            || entry.get("compilerVariant").and_then(serde_json::Value::as_str) != Some(expected_variant)
            || entry.get("verified").and_then(serde_json::Value::as_bool) != Some(true)
        {
            return Err(format!("The QNX build report contains an unexpected or unverified artifact entry for {expected_name}."));
        }

        let source_path = build_directory.join(expected_source);
        let source_metadata = fs::metadata(&source_path)
            .map_err(|error| format!("The QNX source for {expected_name} is missing: {error}"))?;
        let current_source_sha256 = sha256_file(&source_path)?;
        if entry.get("sourceSha256").and_then(serde_json::Value::as_str) != Some(current_source_sha256.as_str())
            || entry.get("sourceSizeBytes").and_then(serde_json::Value::as_u64) != Some(source_metadata.len())
        {
            return Err(format!("The source file for {expected_name} changed after the verified QNX build. Run the five-program build again."));
        }

        let binary_path = build_directory.join(format!("{expected_name}-{architecture}"));
        let (current_binary_sha256, current_binary_size) = verify_sha256_sidecar(&binary_path)
            .map_err(|error| format!("The verified QNX binary for {expected_name} is missing: {error}"))?;
        if entry.get("sha256").and_then(serde_json::Value::as_str) != Some(current_binary_sha256.as_str())
            || entry.get("sizeBytes").and_then(serde_json::Value::as_u64) != Some(current_binary_size)
        {
            return Err(format!("The QNX binary for {expected_name} changed after the verified build. Run the five-program build again."));
        }
    }

    Ok((report_sha256, report_text))
}

fn validate_qemu_stage(directory: &Path, build_directory: &Path, architecture: &str) -> Result<(String, String), String> {
    let edge_dir = directory.join("local").join("beboss-edge");
    let manifest_path = edge_dir.join("manifest.json");
    let manifest_hash_path = edge_dir.join("manifest.sha256");
    let (build_report_sha256, _build_report_text) = validate_qnx_build_report(build_directory, architecture)?;
    let manifest_text = fs::read_to_string(&manifest_path)
        .map_err(|error| format!("Stage the QNX binaries before building the QEMU image: {error}"))?;
    let recorded_hash = fs::read_to_string(&manifest_hash_path)
        .map_err(|error| format!("The staged binary manifest hash is missing: {error}"))?;
    let actual_hash = sha256_hex(manifest_text.as_bytes());
    if recorded_hash.trim() != actual_hash {
        return Err("The QEMU staging manifest has changed. Stage the binaries again before building.".into());
    }
    let manifest: serde_json::Value = serde_json::from_str(&manifest_text)
        .map_err(|error| format!("The QEMU staging manifest is invalid: {error}"))?;
    if manifest.get("targetArchitecture").and_then(serde_json::Value::as_str) != Some(architecture) {
        return Err("The staged QNX binaries do not match the selected QEMU architecture. Stage them again.".into());
    }
    if manifest.get("stagingMode").and_then(serde_json::Value::as_str)
        != Some("same-filesystem-hard-link")
    {
        return Err("The QEMU stage is not a verified same-filesystem hard-link stage. Re-stage the binaries.".into());
    }
    if manifest.get("buildReportSha256").and_then(serde_json::Value::as_str)
        != Some(build_report_sha256.as_str())
    {
        return Err("The staged QEMU manifest does not match the current source-to-binary build report. Re-stage the current verified build.".into());
    }
    let expected_names = [
        "beboss-qnx-edge-agent",
        "beboss-qnx-ipc-client",
        "beboss-qnx-pos-resmgr",
        "beboss-qnx-pos-resmgr-test",
        "beboss-qnx-tcp-pos-bridge",
    ];
    let files = manifest.get("artifacts").and_then(serde_json::Value::as_array)
        .ok_or("The QEMU staging manifest has no artifact list.")?;
    if files.len() != expected_names.len() {
        return Err("The QEMU stage must contain the edge agent, IPC client, POS resource manager, POS test client and TCP POS bridge.".into());
    }
    let canonical_edge_dir = edge_dir.canonicalize()
        .map_err(|error| format!("Could not resolve the QEMU staging directory: {error}"))?;
    for (artifact, expected_name) in files.iter().zip(expected_names) {
        let name = artifact.get("name").and_then(serde_json::Value::as_str)
            .ok_or("A staged QNX artifact is missing its name.")?;
        if name != expected_name {
            return Err(format!("Unexpected QNX staged artifact name '{name}'. Re-stage the complete set."));
        }
        if artifact.get("linkMode").and_then(serde_json::Value::as_str)
            != Some("same-filesystem-hard-link")
        {
            return Err(format!("Staged QNX artifact {name} is not a same-filesystem hard link."));
        }
        let expected = artifact.get("sha256").and_then(serde_json::Value::as_str)
            .ok_or("A staged QNX artifact is missing its SHA-256 hash.")?;
        let source_file = format!("{name}-{architecture}");
        if artifact.get("sourceFile").and_then(serde_json::Value::as_str) != Some(source_file.as_str()) {
            return Err(format!("Staged QNX artifact {name} has an unexpected source-file identity."));
        }
        let canonical_build_directory = build_directory.canonicalize()
            .map_err(|error| format!("Could not resolve the QNX build directory: {error}"))?;
        let source = canonical_build_directory.join(&source_file).canonicalize()
            .map_err(|error| format!("QNX source artifact {source_file} is missing: {error}"))?;
        if !source.starts_with(&canonical_build_directory) || !source.is_file() {
            return Err(format!("QNX source artifact {source_file} resolves outside the build directory."));
        }
        let (source_sha256, source_size) = verify_sha256_sidecar(&source)?;
        if source_sha256 != expected
            || artifact.get("sizeBytes").and_then(serde_json::Value::as_u64) != Some(source_size)
        {
            return Err(format!("QNX source artifact {source_file} changed after staging. Re-stage the current build."));
        }
        let path = canonical_edge_dir.join(name).canonicalize()
            .map_err(|error| format!("Staged QNX artifact {name} is missing: {error}"))?;
        if !path.starts_with(&canonical_edge_dir) || !path.is_file() {
            return Err(format!("Staged QNX artifact {name} resolves outside the staging directory."));
        }
        if !same_file::is_same_file(&source, &path)
            .map_err(|error| format!("Could not verify the host staging hard link for {name}: {error}"))?
        {
            return Err(format!("Staged QNX artifact {name} is no longer linked to its current build. Re-stage the binaries."));
        }
        let actual = sha256_file(&path)?;
        if actual != expected {
            return Err(format!("Staged QNX artifact {name} failed SHA-256 verification. Stage the binaries again."));
        }
    }
    Ok((actual_hash, manifest_text))
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_stage_qemu_overlay(
    app: tauri::AppHandle,
    install_root: Option<String>,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    if !status.qemu_host_supported {
        return Err("The QNX SDP 8.0 QEMU workflow requires an x86-64 Ubuntu 22.04 or 24.04 host.".into());
    }
    if !["x86_64", "aarch64le"].contains(&architecture.as_str()) {
        return Err("Choose x86_64 or aarch64le for QEMU staging.".into());
    }

    let build_directory = edge_build_directory(&app)?;
    let (build_report_sha256, _build_report_text) = validate_qnx_build_report(&build_directory, &architecture)?;
    let image_directory = qemu_image_directory(&app, &architecture)?;
    let snippet_directory = image_directory.join("local").join("snippets");
    let stage_directory = image_directory.join("local").join("beboss-edge");
    fs::create_dir_all(&snippet_directory).map_err(|error| error.to_string())?;
    fs::create_dir_all(&stage_directory).map_err(|error| error.to_string())?;
    // Invalidate an old manifest before any link is changed; partial re-staging
    // can never leave a valid manifest authorizing a mixed artifact set.
    for manifest_name in ["manifest.json", "manifest.sha256"] {
        let path = stage_directory.join(manifest_name);
        if path.exists() {
            fs::remove_file(path)
                .map_err(|error| format!("Could not invalidate the previous QNX staging manifest: {error}"))?;
        }
    }

    let artifacts = vec![
        stage_artifact(&build_directory, &stage_directory, "beboss-qnx-edge-agent", &architecture)?,
        stage_artifact(&build_directory, &stage_directory, "beboss-qnx-ipc-client", &architecture)?,
        stage_artifact(&build_directory, &stage_directory, "beboss-qnx-pos-resmgr", &architecture)?,
        stage_artifact(&build_directory, &stage_directory, "beboss-qnx-pos-resmgr-test", &architecture)?,
        stage_artifact(&build_directory, &stage_directory, "beboss-qnx-tcp-pos-bridge", &architecture)?,
    ];
    let manifest = serde_json::json!({
        "schemaVersion": 1,
        "stagingMode": "same-filesystem-hard-link",
        "targetArchitecture": architecture,
        "targetOs": "QNX SDP 8.0 / Neutrino",
        "buildReportSha256": build_report_sha256,
        "artifacts": artifacts,
        "ifsSnippet": "local/snippets/ifs_files.beboss",
        "postStartSnippet": "local/snippets/post_start.beboss",
        "bootSequence": [
            "start /usr/bin/beboss-qnx-edge-agent",
            "start /usr/bin/beboss-qnx-pos-resmgr",
            "start /usr/bin/beboss-qnx-tcp-pos-bridge",
            "run /usr/bin/beboss-qnx-ipc-client --watchdog-fault-test",
            "run /usr/bin/beboss-qnx-pos-resmgr-test"
        ]
    });
    let manifest_json = serde_json::to_string_pretty(&manifest).map_err(|error| error.to_string())?;
    let manifest_sha256 = sha256_hex(manifest_json.as_bytes());

    let canonical_stage_directory = stage_directory.canonicalize()
        .map_err(|error| format!("Could not resolve the staged QNX binary directory: {error}"))?;
    let staged_files = [
        "beboss-qnx-edge-agent",
        "beboss-qnx-ipc-client",
        "beboss-qnx-pos-resmgr",
        "beboss-qnx-pos-resmgr-test",
        "beboss-qnx-tcp-pos-bridge",
    ];
    let mut ifs_snippet = String::new();
    for file_name in staged_files {
        let host_path = canonical_stage_directory.join(file_name);
        if !host_path.is_file() {
            return Err(format!("The staged QNX binary is missing: {}", host_path.display()));
        }
        let host_path_text = host_path.to_string_lossy();
        if host_path_text.contains('"') || host_path_text.contains('\n') || host_path_text.contains('\r') {
            return Err("The QNX staging path contains unsupported quote or newline characters.".into());
        }
        ifs_snippet.push_str(&format!(
            "[perms=0755] /usr/bin/{file_name} = \"{}\"\n",
            host_path_text
        ));
    }

    let post_start = String::from(
        "# BeBoss QNX demo services and smoke tests; this file is a mkqnximage post_start snippet.\n\
         /usr/bin/beboss-qnx-edge-agent &\n\
         sleep 2\n\
         /usr/bin/beboss-qnx-pos-resmgr &\n\
         /usr/bin/beboss-qnx-tcp-pos-bridge &\n\
         sleep 2\n\
         /usr/bin/beboss-qnx-ipc-client --watchdog-fault-test\n\
         /usr/bin/beboss-qnx-pos-resmgr-test\n"
    );

    fs::write(&snippet_directory.join("ifs_files.beboss"), ifs_snippet)
        .map_err(|error| format!("Could not write the mkqnximage IFS files snippet: {error}"))?;
    fs::write(&snippet_directory.join("post_start.beboss"), post_start)
        .map_err(|error| format!("Could not write the mkqnximage post-start snippet: {error}"))?;
    fs::write(stage_directory.join("manifest.json"), &manifest_json)
        .map_err(|error| error.to_string())?;
    fs::write(stage_directory.join("manifest.sha256"), format!("{manifest_sha256}\n"))
        .map_err(|error| error.to_string())?;

    Ok(QnxOperationResult {
        success: true,
        message: format!("Verified five same-filesystem hard links for {architecture}; no executable bytes were copied during host staging. mkqnximage embeds them in the guest image and runs the IPC benchmark, watchdog fault/recovery and POS smoke tests at boot."),
        command: "BeBoss staging: verify SHA-256, create same-filesystem hard links, write ifs_files and post_start snippets".into(),
        output_path: Some(image_directory.display().to_string()),
        sha256: Some(manifest_sha256),
        process_id: None,
        stdout: "Created five verified same-filesystem hard links. The QNX image build still embeds their bytes in the guest filesystem. The post-start script runs the 1,000-call MsgSend benchmark, watchdog timeout/recovery test, POSIX resource-manager test and private-network TCP bridge.".into(),
        stderr: String::new(),
        manifest_json: Some(manifest_json),
    })
}

fn qemu_directory(
    app: &tauri::AppHandle,
    status: &QnxToolchainStatus,
    architecture: &str,
) -> Result<PathBuf, String> {
    if !status.qemu_host_supported {
        return Err("The QNX SDP 8.0 QEMU workflow requires an x86-64 Ubuntu 22.04 or 24.04 host.".into());
    }
    qemu_image_directory(app, architecture)
}

fn sha256_directory_tree(directory: &Path) -> Result<String, String> {
    fn collect(root: &Path, current: &Path, entries: &mut Vec<(String, String, u64)>) -> Result<(), String> {
        for item in fs::read_dir(current).map_err(|error| error.to_string())? {
            let item = item.map_err(|error| error.to_string())?;
            let path = item.path();
            let file_type = item.file_type().map_err(|error| error.to_string())?;
            if file_type.is_dir() {
                collect(root, &path, entries)?;
            } else if file_type.is_file() {
                let relative = path.strip_prefix(root).map_err(|error| error.to_string())?;
                let relative_text = relative.to_string_lossy().replace('\\', "/");
                let metadata = item.metadata().map_err(|error| error.to_string())?;
                entries.push((relative_text, sha256_file(&path)?, metadata.len()));
            }
        }
        Ok(())
    }

    if !directory.is_dir() {
        return Err(format!("QNX image output directory is missing: {}", directory.display()));
    }
    let mut entries = Vec::new();
    collect(directory, directory, &mut entries)?;
    entries.sort_by(|left, right| left.0.cmp(&right.0));
    if entries.is_empty() {
        return Err("mkqnximage did not produce any image output files.".into());
    }
    let mut digest = Sha256::new();
    for (relative, file_hash, size) in entries {
        digest.update(relative.as_bytes());
        digest.update(b"\0");
        digest.update(file_hash.as_bytes());
        digest.update(b"\0");
        digest.update(size.to_le_bytes());
        digest.update(b"\n");
    }
    let value = digest.finalize();
    Ok(value.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_build_qemu_image(
    app: tauri::AppHandle,
    install_root: Option<String>,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    if !["x86_64", "aarch64le"].contains(&architecture.as_str()) {
        return Err("Choose x86_64 or aarch64le for the QEMU target.".into());
    }
    let mkqnximage = PathBuf::from(status.mkqnximage_path.as_deref().ok_or("mkqnximage is unavailable.")?);
    let (host, target) = status_paths(&status);
    let directory = qemu_directory(&app, &status, &architecture)?;
    let build_directory = edge_build_directory(&app)?;
    let (manifest_hash, manifest_json) = validate_qemu_stage(&directory, &build_directory, &architecture)?;
    // A rebuilt guest image invalidates any acceptance report from the prior image.
    archive_previous_qemu_evidence(&directory)?;
    let args = vec![
        "--type=qemu".into(),
        format!("--arch={architecture}"),
        "--build".into(),
    ];
    let (stdout, stderr) = run_checked(&mkqnximage, &host, &target, &args, Some(&directory))?;
    let output_directory = directory.join("output");
    let image_tree_hash = sha256_directory_tree(&output_directory)?;

    Ok(QnxOperationResult {
        success: true,
        message: format!("mkqnximage built the staged QNX {architecture} image. Image output-tree SHA-256 is {image_tree_hash}; staged-manifest SHA-256 is {manifest_hash}."),
        command: format!("mkqnximage --type=qemu --arch={architecture} --build"),
        output_path: Some(output_directory.display().to_string()),
        sha256: Some(image_tree_hash),
        process_id: None,
        stdout,
        stderr,
        manifest_json: Some(manifest_json),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_get_qemu_ip(
    app: tauri::AppHandle,
    install_root: Option<String>,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    let mkqnximage = PathBuf::from(status.mkqnximage_path.as_deref().ok_or("mkqnximage is unavailable.")?);
    let (host, target) = status_paths(&status);
    let directory = qemu_directory(&app, &status, &architecture)?;
    let (stdout, stderr) = run_checked(&mkqnximage, &host, &target, &["--getip".into()], Some(&directory))?;
    let ip = stdout.lines()
        .flat_map(|line| line.split_whitespace())
        .map(|token| token.trim_matches(|character: char| !character.is_ascii_alphanumeric() && character != '.' && character != ':'))
        .find(|token| token.parse::<IpAddr>().is_ok())
        .ok_or("mkqnximage --getip returned no valid IP address. Confirm the QEMU guest is booted and its network is ready.")?
        .to_string();
    let _ = validate_private_route_ip(&ip)?;

    Ok(QnxOperationResult {
        success: true,
        message: format!("QNX QEMU guest address detected: {ip}. The POS bridge listens on TCP port 8799."),
        command: "mkqnximage --getip".into(),
        output_path: Some(directory.display().to_string()),
        sha256: None,
        process_id: None,
        stdout: ip,
        stderr,
        manifest_json: None,
    })
}

#[tauri::command(rename_all = "camelCase")]

fn archive_previous_qemu_evidence(directory: &Path) -> Result<(), String> {
    let output_directory = directory.join("output");
    // On the first QEMU image build, the output directory does not exist yet.
    // There is simply no previous guest evidence to archive in that case.
    if !output_directory.is_dir() {
        return Ok(());
    }

    let files = [
        ("qemu.out", "guest-console", "out"),
        ("beboss-qnx-acceptance-report.json", "acceptance-report", "json"),
        ("host-receipt-ack.json", "host-receipt-ack", "json"),
        ("host-receipt-ack.json.sha256", "host-receipt-ack-sha256", "sha256"),
    ];
    if !files.iter().any(|(name, _, _)| output_directory.join(name).is_file()) {
        return Ok(());
    }

    let history_directory = output_directory.join("history");
    fs::create_dir_all(&history_directory)
        .map_err(|error| format!("Could not create QNX evidence history: {error}"))?;
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before UNIX epoch: {error}"))?
        .as_millis();

    for (file_name, label, extension) in files {
        let source = output_directory.join(file_name);
        if !source.is_file() {
            continue;
        }
        let archive = history_directory.join(format!(
            "{label}-{timestamp}-{}.{}",
            Uuid::new_v4().simple(),
            extension
        ));
        fs::rename(&source, &archive)
            .map_err(|error| format!("Could not archive previous QNX evidence {}: {error}", source.display()))?;
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_run_qemu(
    app: tauri::AppHandle,
    install_root: Option<String>,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    let mkqnximage = PathBuf::from(status.mkqnximage_path.as_deref().ok_or("mkqnximage is unavailable.")?);
    let (host, target) = status_paths(&status);
    let directory = qemu_directory(&app, &status, &architecture)?;
    let build_directory = edge_build_directory(&app)?;
    let _ = validate_qemu_stage(&directory, &build_directory, &architecture)?;
    if !directory.join("output").is_dir() {
        return Err("Build the staged QEMU image before launching it.".into());
    }

    // Each QEMU launch gets a fresh guest log. Previous logs and acceptance
    // reports are retained under output/history so stale PASS markers cannot
    // be reused as evidence for the newly launched image.
    archive_previous_qemu_evidence(&directory)?;

    let args = vec!["--run=-h".into()];
    let (stdout, stderr) = run_checked(&mkqnximage, &host, &target, &args, Some(&directory))?;
    let log_path = directory.join("output").join("qemu.out");

    Ok(QnxOperationResult {
        success: true,
        message: "mkqnximage --run=-h returned successfully with a fresh guest console log. Guest boot is not assumed; watch output/qemu.out for the benchmark, watchdog, POS and host-receipt acceptance lines.".into(),
        command: "mkqnximage --run=-h".into(),
        output_path: Some(log_path.display().to_string()),
        sha256: None,
        process_id: None,
        stdout,
        stderr,
        manifest_json: None,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QnxLogChunk {
    pub next_offset: u64,
    pub text: String,
    pub available: bool,
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_read_qemu_log(
    app: tauri::AppHandle,
    architecture: String,
    offset: u64,
) -> Result<QnxLogChunk, String> {
    let directory = qemu_image_directory(&app, &architecture)?;
    let log_path = directory.join("output").join("qemu.out");
    if !log_path.is_file() {
        return Ok(QnxLogChunk {
            next_offset: 0,
            text: "QEMU console log has not been created yet. Start the headless QEMU target first.\n".into(),
            available: false,
        });
    }

    let mut file = fs::File::open(&log_path).map_err(|error| error.to_string())?;
    let length = file.metadata().map_err(|error| error.to_string())?.len();
    let start = if offset > length { 0 } else { offset };
    file.seek(SeekFrom::Start(start)).map_err(|error| error.to_string())?;

    const MAX_LOG_CHUNK_BYTES: usize = 64 * 1024;
    let mut bytes = Vec::new();
    file.take(MAX_LOG_CHUNK_BYTES as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    let next_offset = start.saturating_add(bytes.len() as u64);

    Ok(QnxLogChunk {
        next_offset,
        text: String::from_utf8_lossy(&bytes).to_string(),
        available: true,
    })
}


fn write_tar_octal(field: &mut [u8], value: u64) -> Result<(), String> {
    if field.len() < 2 {
        return Err("TAR numeric header field is too small.".into());
    }
    let encoded = format!("{:0width$o}\0", value, width = field.len() - 1);
    if encoded.len() > field.len() {
        return Err("Evidence file is too large for the TAR header format.".into());
    }
    field.fill(0);
    field[..encoded.len()].copy_from_slice(encoded.as_bytes());
    Ok(())
}

fn append_tar_entry(archive: &mut Vec<u8>, name: &str, data: &[u8]) -> Result<(), String> {
    if name.is_empty()
        || name.starts_with('/')
        || name.contains('\\')
        || name.split('/').any(|part| part.is_empty() || part == "." || part == "..")
        || name.as_bytes().len() > 100
    {
        return Err(format!("Unsafe or unsupported evidence archive path: {name}"));
    }

    let mut header = [0u8; 512];
    header[..name.len()].copy_from_slice(name.as_bytes());
    write_tar_octal(&mut header[100..108], 0o644)?;
    write_tar_octal(&mut header[108..116], 0)?;
    write_tar_octal(&mut header[116..124], 0)?;
    write_tar_octal(&mut header[124..136], data.len() as u64)?;
    write_tar_octal(&mut header[136..148], 0)?;
    header[148..156].fill(b' ');
    header[156] = b'0';
    header[257..263].copy_from_slice(b"ustar\0");
    header[263..265].copy_from_slice(b"00");

    let checksum = header.iter().map(|byte| u64::from(*byte)).sum::<u64>();
    let checksum_text = format!("{checksum:06o}\0 ");
    if checksum_text.len() != 8 {
        return Err("Could not encode the evidence archive TAR checksum.".into());
    }
    header[148..156].copy_from_slice(checksum_text.as_bytes());

    archive.extend_from_slice(&header);
    archive.extend_from_slice(data);
    let padding = (512 - (data.len() % 512)) % 512;
    if padding > 0 {
        archive.resize(archive.len() + padding, 0);
    }
    Ok(())
}

fn add_evidence_file(
    entries: &mut Vec<(String, Vec<u8>)>,
    archive_path: &str,
    source_path: &Path,
) -> Result<(), String> {
    let bytes = fs::read(source_path)
        .map_err(|error| format!("Could not read evidence file {}: {error}", source_path.display()))?;
    entries.push((archive_path.to_string(), bytes));
    Ok(())
}

fn add_evidence_source(
    entries: &mut Vec<(String, Vec<u8>)>,
    archive_path: &str,
    content: &str,
) {
    entries.push((archive_path.to_string(), content.as_bytes().to_vec()));
}

fn build_evidence_tar_gz(entries: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let mut tar_bytes = Vec::new();
    for (name, data) in entries {
        append_tar_entry(&mut tar_bytes, name, data)?;
    }
    tar_bytes.extend_from_slice(&[0u8; 1024]);

    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(&tar_bytes)
        .map_err(|error| format!("Could not compress the QNX evidence archive: {error}"))?;
    encoder.finish()
        .map_err(|error| format!("Could not finish the QNX evidence archive: {error}"))
}

fn validate_host_receipt_evidence(
    record: &serde_json::Value,
    architecture: &str,
    guest_log: &str,
) -> Result<(), String> {
    let expected_hex = QNX_TEST_RECEIPT_BYTES.iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let expected_sha256 = sha256_hex(QNX_TEST_RECEIPT_BYTES);
    let expected_agent_checksum = fnv1a32_hex(QNX_TEST_RECEIPT_BYTES);

    if record.get("schemaVersion").and_then(serde_json::Value::as_u64) != Some(1)
        || record.get("verified").and_then(serde_json::Value::as_bool) != Some(true)
        || record.get("targetArchitecture").and_then(serde_json::Value::as_str) != Some(architecture)
        || record.get("payloadBytes").and_then(serde_json::Value::as_u64)
            != Some(QNX_TEST_RECEIPT_BYTES.len() as u64)
        || record.get("payloadHex").and_then(serde_json::Value::as_str)
            != Some(expected_hex.as_str())
        || record.get("payloadSha256").and_then(serde_json::Value::as_str)
            != Some(expected_sha256.as_str())
        || record.get("agentChecksum").and_then(serde_json::Value::as_str)
            != Some(expected_agent_checksum.as_str())
    {
        return Err("The host receipt verification record does not match the expected diagnostic ESC/POS payload.".into());
    }

    let sequence = record.get("sequence").and_then(serde_json::Value::as_u64)
        .filter(|value| *value > 0)
        .ok_or("The host receipt verification record has no valid Neutrino sequence.")?;
    let expected_marker = format!(
        "TCP_RECEIPT_ACCEPTED sequence={sequence} bytes={}",
        QNX_TEST_RECEIPT_BYTES.len()
    );
    if record.get("guestMarker").and_then(serde_json::Value::as_str)
        != Some(expected_marker.as_str())
        || !guest_log.contains(&expected_marker)
    {
        return Err("The host receipt record is not tied to the matching guest TCP_RECEIPT_ACCEPTED log marker.".into());
    }

    let acknowledgement = record.get("acknowledgement")
        .ok_or("The host receipt record is missing its Neutrino acknowledgement.")?;
    let acknowledgement_text = serde_json::to_string(acknowledgement)
        .map_err(|error| format!("Could not serialize the stored Neutrino acknowledgement: {error}"))?;
    validate_escpos_acknowledgement(&acknowledgement_text, QNX_TEST_RECEIPT_BYTES)?;

    if acknowledgement.get("sequence").and_then(serde_json::Value::as_u64) != Some(sequence) {
        return Err("The stored Neutrino acknowledgement sequence does not match its host receipt record.".into());
    }
    let target = record.get("target").and_then(serde_json::Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or("The host receipt record has no QNX target address.")?;
    let _ = target;
    Ok(())
}

fn validate_qnx_evidence_binding(
    report: &serde_json::Value,
    architecture: &str,
    guest_log_sha256: &str,
    build_report_sha256: &str,
    staging_manifest_sha256: &str,
    host_receipt_evidence_sha256: &str,
) -> Result<(), String> {
    if report.get("validated").and_then(serde_json::Value::as_bool) != Some(true)
        || report.get("targetArchitecture").and_then(serde_json::Value::as_str) != Some(architecture)
    {
        return Err("The QNX acceptance report is not valid for the selected target architecture.".into());
    }
    let recorded_log = report.get("guestConsole")
        .and_then(|value| value.get("sha256"))
        .and_then(serde_json::Value::as_str);
    if recorded_log != Some(guest_log_sha256) {
        return Err("The QNX guest console changed after acceptance validation. Validate the current log again before exporting.".into());
    }
    if report.get("buildReportSha256").and_then(serde_json::Value::as_str)
        != Some(build_report_sha256)
    {
        return Err("The QNX build attestation changed after guest validation. Reboot and validate the current image before exporting.".into());
    }
    if report.get("stagingManifestSha256").and_then(serde_json::Value::as_str)
        != Some(staging_manifest_sha256)
    {
        return Err("The QNX staged binaries changed after guest validation. Rebuild, reboot and validate before exporting.".into());
    }
    if report.get("hostReceiptEvidenceSha256").and_then(serde_json::Value::as_str)
        != Some(host_receipt_evidence_sha256)
    {
        return Err("The desktop-verified QNX receipt record changed after acceptance validation. Send the diagnostic receipt again and revalidate.".into());
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_validate_qemu_evidence(
    app: tauri::AppHandle,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let directory = qemu_image_directory(&app, &architecture)?;
    let log_path = directory.join("output").join("qemu.out");
    let log_bytes = fs::read(&log_path)
        .map_err(|error| format!("Could not read the QNX guest console log at {}: {error}", log_path.display()))?;
    let log = String::from_utf8_lossy(&log_bytes);
    let (benchmark, checks) = validate_qnx_guest_log(&log)?;
    let log_sha256 = sha256_hex(&log_bytes);
    let build_directory = edge_build_directory(&app)?;
    let (build_report_sha256, _) = validate_qnx_build_report(&build_directory, &architecture)?;
    let (staging_manifest_sha256, _) =
        validate_qemu_stage(&directory, &build_directory, &architecture)?;
    let receipt_path = directory.join("output").join("host-receipt-ack.json");
    let (host_receipt_evidence_sha256, _) = verify_sha256_sidecar(&receipt_path)
        .map_err(|error| format!("Send the checksum-verified TEST ONLY receipt from the BeBoss desktop before acceptance: {error}"))?;
    let receipt_bytes = fs::read(&receipt_path)
        .map_err(|error| format!("Could not read the host-verified QNX receipt record: {error}"))?;
    let receipt_record: serde_json::Value = serde_json::from_slice(&receipt_bytes)
        .map_err(|error| format!("The host-verified QNX receipt record is invalid JSON: {error}"))?;
    validate_host_receipt_evidence(&receipt_record, &architecture, &log)?;
    let verified_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before UNIX epoch: {error}"))?
        .as_millis();

    let report = serde_json::json!({
        "schemaVersion": 1,
        "project": "BeBoss QNX Development Center",
        "target": "QNX 8.0 Neutrino guest under QEMU",
        "targetArchitecture": architecture,
        "validated": true,
        "verifiedAtUnixMilliseconds": verified_at_ms,
        "guestConsole": {
            "path": log_path.display().to_string(),
            "sha256": log_sha256,
            "bytes": log_bytes.len()
        },
        "buildReportSha256": build_report_sha256,
        "stagingManifestSha256": staging_manifest_sha256,
        "hostReceiptEvidenceSha256": host_receipt_evidence_sha256,
        "checks": checks,
        "benchmark": benchmark,
        "interpretation": {
            "scope": "Measured Neutrino MsgSend round-trip behavior in this QEMU guest session.",
            "notAClaim": "QEMU measurements are not target-hardware timing guarantees, safety certification, or a physical printer test."
        }
    });
    let report_json = serde_json::to_string_pretty(&report)
        .map_err(|error| format!("Could not serialize the QNX acceptance report: {error}"))?;
    let report_path = directory.join("output").join("beboss-qnx-acceptance-report.json");
    let temporary_path = report_path.with_extension("json.tmp");
    fs::write(&temporary_path, &report_json)
        .map_err(|error| format!("Could not write the QNX acceptance report: {error}"))?;
    if report_path.exists() {
        fs::remove_file(&report_path)
            .map_err(|error| format!("Could not replace the previous QNX acceptance report: {error}"))?;
    }
    fs::rename(&temporary_path, &report_path)
        .map_err(|error| format!("Could not publish the QNX acceptance report: {error}"))?;
    let report_sha256 = sha256_file(&report_path)?;

    Ok(QnxOperationResult {
        success: true,
        message: format!(
            "QNX guest acceptance passed: {} runtime checks and a {}-iteration Neutrino MsgSend benchmark. The evidence report is saved with the QEMU output.",
            checks.len(),
            benchmark.get("iterations").and_then(serde_json::Value::as_u64).unwrap_or_default()
        ),
        command: "Validate QNX QEMU guest log and write SHA-256-linked acceptance report".into(),
        output_path: Some(report_path.display().to_string()),
        sha256: Some(report_sha256),
        process_id: None,
        stdout: format!(
            "Guest log SHA-256: {log_sha256}\nBenchmark: {}\n",
            serde_json::to_string(&benchmark).unwrap_or_default()
        ),
        stderr: String::new(),
        manifest_json: Some(report_json),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_export_evidence_bundle(
    app: tauri::AppHandle,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let qemu_directory = qemu_image_directory(&app, &architecture)?;
    let output_directory = qemu_directory.join("output");
    let guest_log_path = output_directory.join("qemu.out");
    let acceptance_path = output_directory.join("beboss-qnx-acceptance-report.json");
    let acceptance_bytes = fs::read(&acceptance_path)
        .map_err(|error| format!("Validate QNX acceptance before exporting evidence: {error}"))?;
    let acceptance: serde_json::Value = serde_json::from_slice(&acceptance_bytes)
        .map_err(|error| format!("The QNX acceptance report is invalid JSON: {error}"))?;
    let guest_log = fs::read(&guest_log_path)
        .map_err(|error| format!("The current QNX guest console log is unavailable: {error}"))?;
    let guest_log_sha256 = sha256_hex(&guest_log);

    let build_directory = edge_build_directory(&app)?;
    let (build_report_sha256, _) = validate_qnx_build_report(&build_directory, &architecture)?;
    let (stage_manifest_sha256, _stage_manifest_text) =
        validate_qemu_stage(&qemu_directory, &build_directory, &architecture)?;
    let receipt_path = output_directory.join("host-receipt-ack.json");
    let (host_receipt_evidence_sha256, _) = verify_sha256_sidecar(&receipt_path)
        .map_err(|error| format!("The host-verified receipt record is missing or changed: {error}"))?;
    let receipt_bytes = fs::read(&receipt_path)
        .map_err(|error| format!("Could not read the host-verified QNX receipt record: {error}"))?;
    let receipt_record: serde_json::Value = serde_json::from_slice(&receipt_bytes)
        .map_err(|error| format!("The host-verified QNX receipt record is invalid JSON: {error}"))?;
    let guest_log_text = String::from_utf8_lossy(&guest_log);
    validate_host_receipt_evidence(&receipt_record, &architecture, &guest_log_text)?;
    validate_qnx_evidence_binding(
        &acceptance,
        &architecture,
        &guest_log_sha256,
        &build_report_sha256,
        &stage_manifest_sha256,
        &host_receipt_evidence_sha256,
    )?;

    let stage_directory = qemu_directory.join("local").join("beboss-edge");
    let snippets_directory = qemu_directory.join("local").join("snippets");
    let mut entries = Vec::<(String, Vec<u8>)>::new();

    add_evidence_file(&mut entries, "runtime/qemu.out", &guest_log_path)?;
    add_evidence_file(&mut entries, "runtime/acceptance-report.json", &acceptance_path)?;
    add_evidence_file(&mut entries, "runtime/host-receipt-ack.json", &receipt_path)?;
    add_evidence_file(&mut entries, "runtime/host-receipt-ack.json.sha256", &receipt_path.with_file_name("host-receipt-ack.json.sha256"))?;
    add_evidence_file(&mut entries, "build/build-report.json", &build_directory.join("beboss-qnx-build-report.json"))?;
    add_evidence_file(&mut entries, "build/build-report.json.sha256", &build_directory.join("beboss-qnx-build-report.json.sha256"))?;
    add_evidence_file(&mut entries, "build/qnx-edge-agent", &build_directory.join(format!("beboss-qnx-edge-agent-{architecture}")))?;
    add_evidence_file(&mut entries, "build/qnx-edge-agent.sha256", &build_directory.join(format!("beboss-qnx-edge-agent-{architecture}.sha256")))?;
    add_evidence_file(&mut entries, "build/qnx-ipc-client", &build_directory.join(format!("beboss-qnx-ipc-client-{architecture}")))?;
    add_evidence_file(&mut entries, "build/qnx-ipc-client.sha256", &build_directory.join(format!("beboss-qnx-ipc-client-{architecture}.sha256")))?;
    add_evidence_file(&mut entries, "build/qnx-pos-resmgr", &build_directory.join(format!("beboss-qnx-pos-resmgr-{architecture}")))?;
    add_evidence_file(&mut entries, "build/qnx-pos-resmgr.sha256", &build_directory.join(format!("beboss-qnx-pos-resmgr-{architecture}.sha256")))?;
    add_evidence_file(&mut entries, "build/qnx-pos-resmgr-test", &build_directory.join(format!("beboss-qnx-pos-resmgr-test-{architecture}")))?;
    add_evidence_file(&mut entries, "build/qnx-pos-resmgr-test.sha256", &build_directory.join(format!("beboss-qnx-pos-resmgr-test-{architecture}.sha256")))?;
    add_evidence_file(&mut entries, "build/qnx-tcp-pos-bridge", &build_directory.join(format!("beboss-qnx-tcp-pos-bridge-{architecture}")))?;
    add_evidence_file(&mut entries, "build/qnx-tcp-pos-bridge.sha256", &build_directory.join(format!("beboss-qnx-tcp-pos-bridge-{architecture}.sha256")))?;
    add_evidence_file(&mut entries, "staging/manifest.json", &stage_directory.join("manifest.json"))?;
    add_evidence_file(&mut entries, "staging/manifest.sha256", &stage_directory.join("manifest.sha256"))?;
    add_evidence_file(&mut entries, "staging/ifs_files.beboss", &snippets_directory.join("ifs_files.beboss"))?;
    add_evidence_file(&mut entries, "staging/post_start.beboss", &snippets_directory.join("post_start.beboss"))?;

    add_evidence_source(&mut entries, "source/protocol.h", EDGE_PROTOCOL_HEADER);
    add_evidence_source(&mut entries, "source/edge-agent.c", EDGE_AGENT_SOURCE);
    add_evidence_source(&mut entries, "source/ipc-client.c", EDGE_CLIENT_SOURCE);
    add_evidence_source(&mut entries, "source/pos-resmgr.c", POS_RESMGR_SOURCE);
    add_evidence_source(&mut entries, "source/pos-resmgr-test.c", POS_RESMGR_TEST_SOURCE);
    add_evidence_source(&mut entries, "source/tcp-bridge.c", POS_TCP_BRIDGE_SOURCE);
    add_evidence_source(&mut entries, "docs/qnx-readme.md", QNX_README_SOURCE);
    add_evidence_source(&mut entries, "docs/hackathon-judge-guide.md", QNX_JUDGE_GUIDE_SOURCE);

    let file_index = entries.iter().map(|(name, bytes)| serde_json::json!({
        "path": name,
        "sizeBytes": bytes.len(),
        "sha256": sha256_hex(bytes)
    })).collect::<Vec<_>>();
    let index_json = serde_json::to_vec_pretty(&serde_json::json!({
        "schemaVersion": 1,
        "project": "BeBoss QNX Development Center",
        "targetOs": "QNX SDP 8.0 / Neutrino",
        "targetArchitecture": architecture,
        "validated": true,
        "guestConsoleSha256": guest_log_sha256,
        "buildReportSha256": build_report_sha256,
        "stagingManifestSha256": stage_manifest_sha256,
        "hostReceiptEvidenceSha256": host_receipt_evidence_sha256,
        "files": file_index,
        "limits": [
            "QEMU measurements are not target-hardware timing guarantees.",
            "The POS diagnostic test is TEST ONLY and does not certify physical printer output.",
            "This bundle does not claim safety certification or a production QNX network boundary."
        ]
    })).map_err(|error| format!("Could not serialize the QNX evidence file index: {error}"))?;
    let index_json_text = String::from_utf8_lossy(&index_json).to_string();
    entries.push(("bundle-manifest.json".into(), index_json));

    let archive = build_evidence_tar_gz(&entries)?;
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before UNIX epoch: {error}"))?
        .as_secs();
    let archive_name = format!(
        "beboss-qnx-evidence-{architecture}-{timestamp}-{}.tar.gz",
        Uuid::new_v4().simple()
    );
    let archive_path = output_directory.join(&archive_name);
    let temporary_path = archive_path.with_extension("tar.gz.tmp");
    fs::write(&temporary_path, &archive)
        .map_err(|error| format!("Could not write the QNX evidence archive: {error}"))?;
    fs::rename(&temporary_path, &archive_path)
        .map_err(|error| format!("Could not publish the QNX evidence archive: {error}"))?;
    let archive_sha256 = sha256_file(&archive_path)?;
    write_sha256_sidecar(&archive_path, &archive_sha256)?;

    Ok(QnxOperationResult {
        success: true,
        message: format!(
            "Exported {} files into a SHA-256-indexed QNX judge evidence bundle. The archive includes the current validated guest log, source-matched build/staging artifacts and reproduction guide.",
            entries.len()
        ),
        command: "Export validated QNX build, guest-runtime and source evidence as TAR.GZ".into(),
        output_path: Some(archive_path.display().to_string()),
        sha256: Some(archive_sha256),
        process_id: None,
        stdout: format!("Guest console SHA-256: {guest_log_sha256}\nBuild report SHA-256: {build_report_sha256}\nStaging manifest SHA-256: {stage_manifest_sha256}\n"),
        stderr: String::new(),
        manifest_json: Some(index_json_text),
    })
}

#[tauri::command(rename_all = "camelCase")]
pub fn qnx_stop_qemu(
    app: tauri::AppHandle,
    install_root: Option<String>,
    architecture: String,
) -> Result<QnxOperationResult, String> {
    let status = required_status(&app, install_root)?;
    let mkqnximage = PathBuf::from(status.mkqnximage_path.as_deref().ok_or("mkqnximage is unavailable.")?);
    let (host, target) = status_paths(&status);
    let directory = qemu_directory(&app, &status, &architecture)?;
    let args = vec!["--stop".into()];
    let (stdout, stderr) = run_checked(&mkqnximage, &host, &target, &args, Some(&directory))?;

    Ok(QnxOperationResult {
        success: true,
        message: "Sent the QEMU stop request through mkqnximage.".into(),
        command: "mkqnximage --stop".into(),
        output_path: Some(directory.display().to_string()),
        sha256: None,
        process_id: None,
        stdout,
        stderr,
        manifest_json: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;


    #[test]
    fn qnx_guest_benchmark_parser_accepts_valid_neutrino_measurements() {
        let line = "QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000 payload_bytes=37 request_bytes=53 reply_bytes=49 avg_us=12.500 p50_us=10.000 p95_us=18.000 p99_us=25.000 max_us=30.000 ops_per_sec=80000.00";
        let parsed = parse_qnx_benchmark_line(line).expect("valid guest benchmark should parse");
        assert_eq!(parsed["iterations"], 1000);
        assert_eq!(parsed["protocol"], "neutrino_msgsnd");
        assert_eq!(parsed["p99Microseconds"], 25.0);
    }

    #[test]
    fn qnx_guest_acceptance_rejects_duplicate_benchmark_records() {
        let log = [
            "READY service=beboss/edge_agent",
            "READY resource_manager=/dev/beboss/pos0",
            "TCP_READY port=8799",
            "TCP_RECEIPT_ACCEPTED sequence=1001 bytes=64",
            "PASS BeBoss QNX IPC and heartbeat smoke test completed.",
            "WATCHDOG timeout=client-heartbeat",
            "WATCHDOG recovered=client-heartbeat",
            "PASS watchdog_fault_injection silence_ms=4500 expected=timeout,recovery",
            "PASS BeBoss QNX POS resource-manager test completed",
            "QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000 payload_bytes=37 request_bytes=53 reply_bytes=49 avg_us=12.500 p50_us=10.000 p95_us=18.000 p99_us=25.000 max_us=30.000 ops_per_sec=80000.00",
            "QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000 payload_bytes=37 request_bytes=53 reply_bytes=49 avg_us=12.500 p50_us=10.000 p95_us=18.000 p99_us=25.000 max_us=30.000 ops_per_sec=80000.00"
        ].join("\n");
        assert!(validate_qnx_guest_log(&log).is_err());
    }

    #[test]
    fn qnx_guest_benchmark_parser_rejects_full_backing_buffer_lengths() {
        let line = "QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000 payload_bytes=37 request_bytes=16400 reply_bytes=16396 avg_us=12.500 p50_us=10.000 p95_us=18.000 p99_us=25.000 max_us=30.000 ops_per_sec=80000.00";
        assert!(parse_qnx_benchmark_line(line).is_err());
    }

    #[test]
    fn qnx_guest_benchmark_parser_rejects_unordered_percentiles() {
        let line = "QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000 payload_bytes=37 request_bytes=53 reply_bytes=49 avg_us=12.500 p50_us=10.000 p95_us=30.000 p99_us=25.000 max_us=20.000 ops_per_sec=80000.00";
        assert!(parse_qnx_benchmark_line(line).is_err());
    }

    #[test]
    fn qnx_acceptance_requires_real_guest_smoke_and_fault_recovery_markers() {
        let log = [
            "READY service=beboss/edge_agent",
            "READY resource_manager=/dev/beboss/pos0",
            "TCP_READY port=8799",
            "TCP_RECEIPT_ACCEPTED sequence=1001 bytes=64",
            "PASS BeBoss QNX IPC and heartbeat smoke test completed.",
            "WATCHDOG timeout=client-heartbeat",
            "WATCHDOG recovered=client-heartbeat",
            "PASS watchdog_fault_injection silence_ms=4500 expected=timeout,recovery",
            "PASS BeBoss QNX POS resource-manager test completed",
            "QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000 payload_bytes=37 request_bytes=53 reply_bytes=49 avg_us=12.500 p50_us=10.000 p95_us=18.000 p99_us=25.000 max_us=30.000 ops_per_sec=80000.00"
        ].join("\n");
        let (benchmark, checks) = validate_qnx_guest_log(&log)
            .expect("complete guest evidence should validate");
        assert_eq!(checks.len(), 9);
        assert_eq!(benchmark["iterations"], 1000);
        assert!(validate_qnx_guest_log(&log.replace("WATCHDOG recovered=client-heartbeat", "WATCHDOG recovery absent")).is_err());
    }


    #[test]
    fn qemu_launch_archives_previous_guest_log_and_acceptance_report() {
        let root = env::temp_dir().join(format!("beboss-qnx-evidence-history-{}", Uuid::new_v4().simple()));
        let output = root.join("output");
        fs::create_dir_all(&output).expect("output directory should be created");
        let old_log = output.join("qemu.out");
        let old_report = output.join("beboss-qnx-acceptance-report.json");
        fs::write(&old_log, "old guest PASS log").expect("old log should be written");
        fs::write(&old_report, r#"{"validated":true}"#).expect("old report should be written");

        archive_previous_qemu_evidence(&root).expect("previous evidence should be archived");

        assert!(!old_log.exists());
        assert!(!old_report.exists());
        let history = output.join("history");
        let entries = fs::read_dir(&history)
            .expect("history directory should exist")
            .map(|entry| entry.expect("history entry should be readable").path())
            .collect::<Vec<_>>();
        assert_eq!(entries.len(), 2);
        assert!(entries.iter().any(|path| path.file_name().unwrap().to_string_lossy().starts_with("guest-console-")));
        assert!(entries.iter().any(|path| path.file_name().unwrap().to_string_lossy().starts_with("acceptance-report-")));
        let _ = fs::remove_dir_all(root);
    }


    fn create_qnx_build_report_fixture(directory: &Path, architecture: &str) {
        fs::create_dir_all(directory).expect("build fixture directory should be created");
        let variant = target_variant(architecture).expect("fixture target should be supported");
        let expected = [
            ("beboss-qnx-edge-agent", "beboss-qnx-edge-agent.c"),
            ("beboss-qnx-ipc-client", "beboss-qnx-ipc-client.c"),
            ("beboss-qnx-pos-resmgr", "beboss-qnx-pos-resmgr.c"),
            ("beboss-qnx-pos-resmgr-test", "beboss-qnx-pos-resmgr-test.c"),
            ("beboss-qnx-tcp-pos-bridge", "beboss-qnx-tcp-pos-bridge.c"),
        ];
        let mut artifacts = Vec::new();
        for (name, source_file) in expected {
            let source_path = directory.join(source_file);
            let binary_file = format!("{name}-{architecture}");
            let binary_path = directory.join(&binary_file);
            fs::write(&source_path, format!("fixture source {source_file}"))
                .expect("fixture source should be written");
            fs::write(&binary_path, format!("fixture binary {binary_file}"))
                .expect("fixture binary should be written");
            let (binary_sha256, binary_size) =
                verify_nonempty_output(&binary_path).expect("fixture binary should hash");
            write_sha256_sidecar(&binary_path, &binary_sha256)
                .expect("fixture binary sidecar should be written");
            let source_metadata = fs::metadata(&source_path).expect("fixture source metadata should exist");
            let source_sha256 = sha256_file(&source_path).expect("fixture source should hash");

            artifacts.push(serde_json::json!({
                "name": name,
                "sourceFile": source_file,
                "sourceSha256": source_sha256,
                "sourceSizeBytes": source_metadata.len(),
                "binaryFile": binary_file,
                "targetArchitecture": architecture,
                "compilerVariant": variant,
                "sizeBytes": binary_size,
                "sha256": binary_sha256,
                "verified": true
            }));
        }

        let report = serde_json::json!({
            "schemaVersion": 1,
            "target": "QNX SDP 8.0 / Neutrino",
            "targetArchitecture": architecture,
            "compilerVariant": variant,
            "artifactCount": artifacts.len(),
            "allArtifactsVerified": true,
            "artifacts": artifacts
        });
        let report_text = serde_json::to_string_pretty(&report).expect("fixture report should serialize");
        let report_path = directory.join("beboss-qnx-build-report.json");
        fs::write(&report_path, &report_text).expect("fixture report should be written");
        let report_sha256 = sha256_hex(report_text.as_bytes());
        write_sha256_sidecar(&report_path, &report_sha256)
            .expect("fixture report sidecar should be written");
    }

    #[test]
    fn qnx_build_report_validates_exact_sources_binaries_and_target() {
        let directory = env::temp_dir().join(format!("beboss-qnx-build-report-test-{}", Uuid::new_v4().simple()));
        create_qnx_build_report_fixture(&directory, "x86_64");

        let (digest, report) = validate_qnx_build_report(&directory, "x86_64")
            .expect("matching five-artifact build report should validate");
        assert_eq!(digest, sha256_hex(report.as_bytes()));
        assert!(validate_qnx_build_report(&directory, "aarch64le").is_err());

        fs::write(directory.join("beboss-qnx-edge-agent.c"), "source changed after build")
            .expect("tampered source fixture should be written");
        assert!(validate_qnx_build_report(&directory, "x86_64").is_err());

        let _ = fs::remove_dir_all(directory);
    }


    #[test]
    fn escpos_acknowledgement_requires_matching_agent_byte_count_and_checksum() {
        let payload = b"BeBoss TEST ONLY - NO SALE";
        let checksum = fnv1a32_hex(payload);
        let response = format!(
            r#"{{"accepted":true,"sequence":1001,"agentReply":{{"accepted":true,"kind":"escpos","bytes":{},"fnv1a32":"{}"}}}}"#,
            payload.len(),
            checksum
        );
        assert!(validate_escpos_acknowledgement(&response, payload).is_ok());
        assert!(validate_escpos_acknowledgement(
            &response.replace(checksum.as_str(), "00000000"),
            payload
        ).is_err());
        let payload_length = payload.len().to_string();
        assert!(validate_escpos_acknowledgement(
            &response.replace(payload_length.as_str(), "999"),
            payload
        ).is_err());
    }

    #[test]
    fn fnv1a32_matches_the_standard_hello_vector() {
        assert_eq!(fnv1a32_hex(b"hello"), "4f9f2cab");
    }

    #[test]
    fn host_receipt_evidence_requires_matching_guest_marker_and_neutrino_checksum() {
        let sequence = 1001u64;
        let marker = format!("TCP_RECEIPT_ACCEPTED sequence={sequence} bytes={}", QNX_TEST_RECEIPT_BYTES.len());
        let payload_hex = QNX_TEST_RECEIPT_BYTES.iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let payload_sha = sha256_hex(QNX_TEST_RECEIPT_BYTES);
        let agent_checksum = fnv1a32_hex(QNX_TEST_RECEIPT_BYTES);
        let record = serde_json::json!({
            "schemaVersion": 1,
            "verified": true,
            "targetArchitecture": "x86_64",
            "target": "10.0.2.15:8799",
            "guestMarker": marker,
            "sequence": sequence,
            "payloadBytes": QNX_TEST_RECEIPT_BYTES.len(),
            "payloadHex": payload_hex,
            "payloadSha256": payload_sha,
            "agentChecksum": agent_checksum,
            "acknowledgement": {
                "accepted": true,
                "sequence": sequence,
                "agentReply": {
                    "accepted": true,
                    "kind": "escpos",
                    "bytes": QNX_TEST_RECEIPT_BYTES.len(),
                    "fnv1a32": agent_checksum
                }
            },
            "verifiedAtUnixMilliseconds": 1
        });
        let log = format!("READY service=beboss/edge_agent\n{marker}\n");
        assert!(validate_host_receipt_evidence(&record, "x86_64", &log).is_ok());
        assert!(validate_host_receipt_evidence(&record, "aarch64le", &log).is_err());
        assert!(validate_host_receipt_evidence(&record, "x86_64", "marker missing").is_err());

        let mut tampered = record.clone();
        tampered["agentChecksum"] = serde_json::Value::String("00000000".into());
        assert!(validate_host_receipt_evidence(&tampered, "x86_64", &log).is_err());
    }

    #[test]
    fn qnx_acceptance_report_is_bound_to_current_log_build_and_staging_manifest() {
        let report = serde_json::json!({
            "validated": true,
            "targetArchitecture": "x86_64",
            "guestConsole": { "sha256": "log-hash" },
            "buildReportSha256": "build-hash",
            "stagingManifestSha256": "stage-hash",
            "hostReceiptEvidenceSha256": "receipt-hash"
        });
        assert!(validate_qnx_evidence_binding(&report, "x86_64", "log-hash", "build-hash", "stage-hash", "receipt-hash").is_ok());
        assert!(validate_qnx_evidence_binding(&report, "x86_64", "changed-log", "build-hash", "stage-hash", "receipt-hash").is_err());
        assert!(validate_qnx_evidence_binding(&report, "x86_64", "log-hash", "changed-build", "stage-hash", "receipt-hash").is_err());
        assert!(validate_qnx_evidence_binding(&report, "x86_64", "log-hash", "build-hash", "changed-stage", "receipt-hash").is_err());
        assert!(validate_qnx_evidence_binding(&report, "x86_64", "log-hash", "build-hash", "stage-hash", "changed-receipt").is_err());
        assert!(validate_qnx_evidence_binding(&report, "aarch64le", "log-hash", "build-hash", "stage-hash", "receipt-hash").is_err());
    }

    #[test]
    fn evidence_tar_entry_has_valid_checksum_and_block_padding() {
        let mut archive = Vec::new();
        append_tar_entry(&mut archive, "runtime/qemu.out", b"guest evidence")
            .expect("safe evidence path should be archived");
        assert_eq!(archive.len(), 512 + 512);
        let header = &archive[..512];
        let recorded = std::str::from_utf8(&header[148..154])
            .expect("tar checksum should be ASCII");
        let recorded_value = u64::from_str_radix(recorded, 8)
            .expect("tar checksum should be octal");
        let computed_value = header.iter().enumerate().map(|(index, byte)| {
            if (148..156).contains(&index) { u64::from(b' ') } else { u64::from(*byte) }
        }).sum::<u64>();
        assert_eq!(recorded_value, computed_value);
        assert_eq!(&archive[512..526], b"guest evidence");
        assert!(archive[526..].iter().all(|byte| *byte == 0));
    }

    #[test]
    fn evidence_tar_rejects_parent_and_absolute_paths() {
        let mut archive = Vec::new();
        assert!(append_tar_entry(&mut archive, "../secret", b"x").is_err());
        assert!(append_tar_entry(&mut archive, "/etc/passwd", b"x").is_err());
        assert!(append_tar_entry(&mut archive, "runtime/../secret", b"x").is_err());
    }

    #[test]
    fn maps_supported_qnx_compiler_variants() {
        let variants = known_variants("gcc_ntox86_64\n gcc_ntoaarch64le\n gcc_ntoarmv7le");
        assert_eq!(variants, vec!["gcc_ntox86_64", "gcc_ntoaarch64le"]);
    }

    #[test]
    fn ignores_unrelated_compiler_variants() {
        assert!(known_variants("gcc_ntoarmv7le gcc_ntox86").is_empty());
    }

    #[test]
    fn compiler_probe_source_includes_the_qnx_neutrino_target_header() {
        assert!(QNX_COMPILER_PROBE_SOURCE.contains("#include <sys/neutrino.h>"));
        assert!(QNX_COMPILER_PROBE_SOURCE.contains("\nint main(void)"));
    }

    #[test]
    fn qnx_pos_route_accepts_private_ipv4_addresses_only() {
        assert!(validate_private_route_ip("10.0.2.15").is_ok());
        assert!(validate_private_route_ip("192.168.1.42").is_ok());
        assert!(validate_private_route_ip("172.20.10.5").is_ok());
        assert!(validate_private_route_ip("169.254.10.8").is_ok());
        assert!(validate_private_route_ip("127.0.0.1").is_ok());
        assert!(validate_private_route_ip("8.8.8.8").is_err());
        assert!(validate_private_route_ip("2001:db8::1").is_err());
    }

    #[test]
    fn qnx_pos_route_port_matches_the_guest_listener() {
        assert_eq!(QNX_POS_TCP_PORT, 8799);
    }

    #[test]
    fn qemu_workspace_creates_isolated_architecture_folders() {
        let root = env::temp_dir().join(format!("beboss-qnx-qemu-test-{}", Uuid::new_v4().simple()));
        let x86 = qemu_arch_directory(&root, "x86_64").expect("x86 image directory should resolve");
        let arm = qemu_arch_directory(&root, "aarch64le").expect("AArch64 image directory should resolve");
        assert!(x86.starts_with(&root.canonicalize().expect("root should exist")));
        assert!(arm.starts_with(&root.canonicalize().expect("root should exist")));
        assert_ne!(x86, arm);
        assert!(qemu_arch_directory(&root, "../outside").is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn qemu_reference_image_only_allows_supported_ubuntu_hosts() {
        assert!(supports_qemu_host_os("ID=ubuntu\nVERSION_ID=\"22.04\"\n"));
        assert!(supports_qemu_host_os("ID=ubuntu\nVERSION_ID=\"24.04\"\n"));
        assert!(!supports_qemu_host_os("ID=debian\nVERSION_ID=\"12\"\n"));
        assert!(!supports_qemu_host_os("ID=ubuntu\nVERSION_ID=\"26.04\"\n"));
    }

    #[test]
    fn artifact_sidecar_detects_modified_build_output() {
        let directory = env::temp_dir().join(format!("beboss-qnx-artifact-test-{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&directory).expect("test directory should be created");
        let binary = directory.join("agent-x86_64");
        fs::write(&binary, b"qnx executable fixture").expect("fixture binary should be written");
        let original_hash = sha256_file(&binary).expect("fixture hash should be calculated");
        write_sha256_sidecar(&binary, &original_hash).expect("sidecar should be written");
        assert!(verify_sha256_sidecar(&binary).is_ok());

        fs::write(&binary, b"tampered qnx executable").expect("tampered binary should be written");
        assert!(verify_sha256_sidecar(&binary).is_err());
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn qemu_staging_uses_verified_hard_links_and_detects_rebuilt_sources() {
        let directory = env::temp_dir().join(format!("beboss-qnx-stage-test-{}", Uuid::new_v4().simple()));
        let build = directory.join("edge-agent");
        let image = directory.join("qemu/x86_64");
        let edge = image.join("local/beboss-edge");
        fs::create_dir_all(&build).expect("build directory should be created");
        fs::create_dir_all(&edge).expect("staging directory should be created");
        create_qnx_build_report_fixture(&build, "x86_64");
        let (build_report_sha256, _) = validate_qnx_build_report(&build, "x86_64")
            .expect("source-to-binary build report should validate");
        let names = [
            "beboss-qnx-edge-agent",
            "beboss-qnx-ipc-client",
            "beboss-qnx-pos-resmgr",
            "beboss-qnx-pos-resmgr-test",
            "beboss-qnx-tcp-pos-bridge",
        ];
        let mut artifacts = Vec::new();
        for name in names {
            let source = build.join(format!("{name}-x86_64"));
            let artifact = stage_artifact(&build, &edge, name, "x86_64")
                .expect("staging should create a verified hard link");
            assert_eq!(artifact["linkMode"], "same-filesystem-hard-link");
            assert!(same_file::is_same_file(&source, &edge.join(name)).expect("hard-link identity should be readable"));
            artifacts.push(artifact);
        }
        let manifest = serde_json::json!({
            "schemaVersion": 1,
            "stagingMode": "same-filesystem-hard-link",
            "targetArchitecture": "x86_64",
            "buildReportSha256": build_report_sha256,
            "artifacts": artifacts
        });
        let manifest_text = serde_json::to_string_pretty(&manifest).expect("manifest should serialize");
        let digest = sha256_hex(manifest_text.as_bytes());
        fs::write(edge.join("manifest.json"), &manifest_text).expect("manifest should be written");
        fs::write(edge.join("manifest.sha256"), format!("{digest}\n")).expect("manifest hash should be written");

        assert!(validate_qemu_stage(&image, &build, "x86_64").is_ok());
        assert!(validate_qemu_stage(&image, &build, "aarch64le").is_err());

        // Publishing a rebuild replaces the source inode, leaving the old stage
        // intact but invalid for the newly compiled output.
        let rebuilt = build.join(".rebuilt-agent.tmp");
        fs::write(&rebuilt, b"new compiled executable").expect("rebuilt executable should be written");
        replace_file_safely(&rebuilt, &build.join(format!("{}-x86_64", names[0])))
            .expect("new binary should replace the old source inode");
        assert!(validate_qemu_stage(&image, &build, "x86_64").is_err());
        let _ = fs::remove_dir_all(directory);
    }
}
