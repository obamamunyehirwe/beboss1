# BeBoss QNX Development Center — Native Neutrino Workbench for QNX 8.0

**A reproducible QNX developer-tooling codelab covering qcc cross-compilation, Neutrino IPC, heartbeat fault injection, measured message-passing latency, POS resource managers, and QEMU acceptance evidence.**

BeBoss is a retail operating system with Android, web, and desktop clients. Its desktop application also contains a **host-based QNX Development Center**. The retail application itself is not claimed to run natively on QNX. This tutorial demonstrates how the desktop workbench builds native QNX programs, stages them into a QEMU image, and routes a test ESC/POS receipt into the guest through TCP and native Neutrino message passing.

## What you will build

The sample is split into independent processes so each QNX primitive has a clear responsibility:

| Process | QNX technology | Responsibility |
|---|---|---|
| `beboss-qnx-edge-agent` | `name_attach`, `MsgReceive`, `MsgReply`, pulses, timer | Named IPC endpoint, health/echo/receipt messages, heartbeat watchdog |
| `beboss-qnx-ipc-client` | `name_open`, `MsgSend`, `MsgSendPulse`, `CLOCK_MONOTONIC` | Health/echo checks, 1,000-call round-trip benchmark, latency percentiles, throughput, and optional watchdog fault injection |
| `beboss-qnx-pos-resmgr` | `resmgr_attach`, `read`, `write`, `resmgr_msgget`, `resmgr_msgwrite` | POSIX device interface at `/dev/beboss/pos0` backed by Neutrino IPC |
| `beboss-qnx-pos-resmgr-test` | POSIX `open/write/read` | Writes a diagnostic-only ESC/POS test receipt and reads its acknowledgement |
| `beboss-qnx-tcp-pos-bridge` | TCP sockets and `name_open/MsgSend` | Receives a bounded host receipt frame and forwards it to the Neutrino edge agent |

The host-side BeBoss desktop sends the existing receipt encoder's exact ESC/POS bytes to the QNX TCP bridge when the route is explicitly enabled. The guest bridge accepts private/link-local IPv4 peers only, limits a receipt frame to 16 KiB, and requires an accepted acknowledgement from the Neutrino agent before the desktop reports successful QNX delivery. With the route disabled, the existing host printer queue remains the default.

## Prerequisites

### QNX development host

- A 64-bit x86 development host supported by your installed QNX SDP 8.0 maintenance release.
- A licensed QNX SDP 8.0 installation with the matching target packages.
- A working QNX `qcc`, target headers, `mkifs`, and `mkqnximage` installation.
- BeBoss Desktop with the QNX Development Center integrated.

### QEMU host

QNX SDP 8.0's documented `mkqnximage` QEMU configuration uses an Ubuntu host and supports x86-64 and AArch64 QNX guests. This workbench enables its QEMU controls only on x86-64 Ubuntu 22.04 or 24.04. SDK probing, qcc cross-compilation, and the separate mkifs command remain host-tool workflows on other supported QNX SDP hosts.

The QEMU reference-image package must be installed with QNX Software Center and unpacked according to the package's QNX instructions. The BeBoss workbench keeps each generated image under the current user's application-data folder:

```text
qnx-workbench/
  edge-agent/
    beboss-qnx-edge-agent-x86_64
    beboss-qnx-edge-agent-x86_64.sha256
    beboss-qnx-ipc-client-x86_64
    ...
  qemu/
    x86_64/
      local/
        snippets/
        beboss-edge/
      output/
    aarch64le/
      local/
      output/
```

Each architecture has a separate `mkqnximage` working directory because the utility operates on the image in its current directory.

## Five-minute build path

### 1. Configure the QNX SDK

On Linux, source the QNX environment before starting BeBoss Desktop:

```bash
source "$QNX_BASE/qnxsdp-env.sh"
```

On Windows, run `qnxsdp-env.bat` from the QNX Software Center installation base before starting BeBoss Desktop. QEMU image management is not enabled on Windows by this workbench.

### 2. Detect and verify the toolchain

Open:

**BeBoss Desktop → Administration → QNX Development Center**

Enter the QNX SDP installation root (or leave it blank to use the inherited environment), then select **Refresh status**.

The backend resolves `QNX_BASE`, `QNX_HOST`, and `QNX_TARGET`, locates `qcc`, `q++`, `mkifs`, and `mkqnximage`, and asks `qcc` to report the target variants. It then compiles and links a temporary test program that includes `<sys/neutrino.h>` for each reported variant. An architecture is enabled only if that compile-and-link check succeeds.

Supported targets in this workbench:

- `gcc_ntox86_64` — QNX x86-64
- `gcc_ntoaarch64le` — QNX AArch64 little-endian

A detected executable is not treated as a verified compiler. A missing license, missing target package, broken SDK environment, or failed target link check appears in the readiness diagnostics.

### 3. Build all five native QNX programs

Select a verified target architecture and use **Build all five QNX programs** for a single sequential build, or run the individual actions when diagnosing one component:

1. **Build edge agent**
2. **Build IPC benchmark and watchdog client**
3. **Build POS resource manager**
4. **Build POS test client**
5. **Build TCP POS bridge**

The suite stops at the first qcc failure. After each successful compile it verifies the non-empty binary and its SHA-256 sidecar, hashes the exact source file written for that compile, and emits a persistent `beboss-qnx-build-report.json` plus SHA-256 sidecar. The report binds all five source hashes, binary hashes, sizes, filenames, qcc variant and target architecture. QEMU staging validates this report against the current source and binary files and records the report digest in its staging manifest; QEMU image creation/launch re-checks that binding. A changed source, rebuilt binary, wrong architecture, missing sidecar or incomplete report blocks staging or launch. The report is invalidated before each new suite, so a failed/partial run cannot inherit an older successful build attestation.

The backend compiles the checked-in C source with the actual QNX `qcc` command. The shared protocol header is copied beside the source so the C programs use the same message layout and operation codes.

Every generated executable is checked for a non-empty output and receives a SHA-256 sidecar file. The workbench shows the compiler command, output path, build output, and hash.

Equivalent command-line examples, after sourcing the QNX environment:

```bash
qcc -Vgcc_ntox86_64 -Wall -Wextra -O2 -I qnx/edge-agent qnx/edge-agent/main.c -o beboss-qnx-edge-agent-x86_64
qcc -Vgcc_ntox86_64 -Wall -Wextra -O2 -I qnx/edge-agent qnx/edge-agent/client.c -o beboss-qnx-ipc-client-x86_64
qcc -Vgcc_ntox86_64 -Wall -Wextra -O2 -I qnx/edge-agent qnx/edge-agent/pos_resmgr.c -o beboss-qnx-pos-resmgr-x86_64
qcc -Vgcc_ntox86_64 -Wall -Wextra -O2 -I qnx/edge-agent qnx/edge-agent/pos_resmgr_test.c -o beboss-qnx-pos-resmgr-test-x86_64
qcc -Vgcc_ntox86_64 -Wall -Wextra -O2 -I qnx/edge-agent qnx/edge-agent/tcp_bridge.c -o beboss-qnx-tcp-pos-bridge-x86_64
```

Use `gcc_ntoaarch64le` and `-aarch64le` output suffixes for AArch64.

#The one-click build action is a convenience around the same native qcc calls; it does not replace or simulate the licensed QNX toolchain. Individual build actions remain available for debugging a specific source file.

## 4. Stage the binaries into the QEMU image

Select **Link verified binaries (no copy)**.

The workbench:

- Verifies each compiled binary against its SHA-256 sidecar.
- Creates one same-filesystem hard link per executable in the architecture-specific `local/beboss-edge` folder. No executable bytes are copied during host-side staging; cross-volume copy fallbacks are deliberately refused.
- Verifies each staged path is the same underlying file as its compiled source and re-hashes it.
- Writes a JSON manifest containing the target architecture, binary names, target paths, sizes, SHA-256 hashes, and explicit hard-link mode.
- Publishes rebuilt binaries through a new source inode instead of truncating an existing inode, so an older staged link cannot silently change beneath its manifest.
- Writes a manifest SHA-256 sidecar.
- Generates `local/snippets/ifs_files.beboss` using absolute, canonical host paths and executable permissions.
- Generates `local/snippets/post_start.beboss` to start the edge agent, POS resource manager, and TCP bridge, then run the IPC benchmark/watchdog acceptance client and POS resource-manager test client.

The image-build command refuses to proceed if the manifest is missing, belongs to another architecture, has been modified, has an incorrect artifact count, if a source hash has changed, or if any staged path is no longer a hard link to its current compiled source.

**Scope of zero-copy:** this is zero-copy host workspace staging only. QNX `mkqnximage`/`mkifs` still reads the host files and embeds their contents into the guest IFS image. The stock quick-start flow does not expose a host/guest shared-RAM mapping, so this is not runtime shared-memory zero-copy between the host and QNX guest.

### 5. Build and boot the QNX guest

Select **Prepare QEMU image**. The backend invokes the installed QNX utility from the selected per-architecture working directory:

```bash
mkqnximage --type=qemu --arch=x86_64 --build
```

After the build succeeds, select **Launch headless QEMU**. The backend invokes:

```bash
mkqnximage --run=-h
```

QNX documents that headless QEMU console output is redirected to:

```text
output/qemu.out
```

The BeBoss desktop polls that file and displays new guest output in the embedded **QNX serial console** panel. A successful launch command is not considered proof of a successful guest boot. Look for the actual guest startup and PASS lines.

To stop the image:

```bash
mkqnximage --stop
```

### 6. Verify Neutrino IPC and heartbeat watchdog output

The QEMU post-start script launches the edge agent first. The agent registers the named endpoint:

```text
beboss/edge_agent
```

The IPC client uses `name_open` and synchronous `MsgSend` requests for health and echo. It sends five non-blocking `MsgSendPulse` heartbeats, then performs 1,000 validated echo round trips timed with `CLOCK_MONOTONIC`. Each request carries only the protocol header plus its actual payload; the edge-agent replies with only the reply header plus its actual response. A short payload does not transfer the full 16 KiB backing arrays. The client sorts the samples and reports average, p50, p95, p99, maximum latency, operations per second, and the exact request/reply message byte counts. The QEMU post-start script invokes `--watchdog-fault-test`: it sends a heartbeat, deliberately remains silent for 4.5 seconds, then sends another heartbeat. The agent's 1-second watchdog timer must log both timeout and recovery. This is a controlled fault-injection demonstration; it is not a safety-certified watchdog implementation.

Expected console markers include:

```text
READY service=beboss/edge_agent ...
TCP_READY port=8799 service=beboss/edge_agent private_ipv4_only=1
HEARTBEAT received=...
PASS ipc opcode=...
PASS heartbeat_pulse sequence=...
QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000 payload_bytes=... avg_us=... p50_us=... p95_us=... p99_us=... max_us=... ops_per_sec=...
WATCHDOG_TEST inducing heartbeat silence for 4500ms; expect timeout then recovery.
WATCHDOG timeout=client-heartbeat ...
WATCHDOG recovered=client-heartbeat
PASS watchdog_fault_injection silence_ms=4500 expected=timeout,recovery
PASS BeBoss QNX IPC and heartbeat smoke test completed.
```

The numbers shown as `...` are placeholders for values measured by the guest at runtime; no benchmark figures are pre-filled or fabricated. The watchdog timeout and recovery markers must be emitted by the running edge-agent, not inferred from the client's final PASS line.

### 7. Verify the QNX POS resource manager

The guest POS resource manager registers:

```text
/dev/beboss/pos0
```

A process can use standard POSIX operations:

```c
int fd = open("/dev/beboss/pos0", O_RDWR);
write(fd, escpos_bytes, escpos_length);
lseek(fd, 0, SEEK_SET);
read(fd, status_buffer, sizeof(status_buffer));
close(fd);
```

The resource manager validates the incoming write, obtains the payload with `resmgr_msgget`, sends the receipt operation to the edge-agent via `MsgSend`, and returns the latest JSON acknowledgement through `read` using `resmgr_msgwrite`.

The bundled test client prints a clearly marked **TEST ONLY — NO SALE** ESC/POS sample. It does not insert a sale into the BeBoss database or print an actual customer receipt.

Expected guest output includes:

```text
READY resource_manager=/dev/beboss/pos0 ipc=beboss/edge_agent
POS_RECEIPT_ACCEPTED sequence=... bytes=... checksum=...
POS_RES MGR write=accepted sequence=... bytes=...
PASS BeBoss QNX POS resource-manager test completed (diagnostic only; no sale recorded).
```

### 8. Route BeBoss ESC/POS receipts to the QNX guest

After the QEMU image has booted, select **Detect guest IP**. The workbench calls `mkqnximage --getip`, which waits until the image is running and reports its address.

In **Route ESC/POS receipts to QNX**:

1. Confirm the detected QEMU guest IP.
2. Keep the configured port at **8799**.
3. Enable **QNX receipt routing** and save the setting.
4. Trigger a BeBoss thermal receipt from the existing POS receipt preview.

The existing BeBoss Rust command `print_escpos_thermal` still generates and preserves the normal encoded ESC/POS bytes. When QNX routing is enabled, it sends those exact bytes to the guest's private-network TCP bridge using a 4-byte network-order length prefix followed by the receipt payload. The bridge limits payloads to 16 KiB, accepts private/link-local IPv4 peers only, and forwards the payload to the Neutrino agent with `MsgSend`. The desktop then validates the bridge sequence, agent acceptance and ESC/POS kind, exact byte count, and the agent's FNV-1a checksum against the original host payload before reporting successful delivery.

When routing is disabled, BeBoss continues to submit receipts to the existing host operating-system printer queue.

**This is a development/demo bridge, not a production payment or printer security boundary.** Use it only on a trusted, isolated test network. The QNX quick-start VM is intentionally a development image with demo credentials and a root console; do not expose it to an untrusted network or use it as a production retail endpoint.

## 9. Generate a machine-readable QNX acceptance report

After the guest has booted and the post-start commands have finished, open **BeBoss Desktop → Administration → QNX Development Center** and select **Validate QNX acceptance** beside the serial console.

Before validation, send the TEST ONLY diagnostic receipt from the desktop. The desktop verifies the Neutrino sequence, accepted ESC/POS type, exact byte count and FNV-1a checksum, waits for the matching guest log marker, then writes `output/host-receipt-ack.json` and a SHA-256 sidecar. The validator requires this host-generated record and verifies that it matches the actual diagnostic payload and current guest log; a guest TCP marker alone is insufficient.

The native validator reads the complete `output/qemu.out` file and requires all of these guest-emitted checks:

- Edge-agent startup and POS resource-manager registration.
- TCP bridge listening marker on port 8799.
- An accepted host-originated diagnostic receipt marker (`TCP_RECEIPT_ACCEPTED`).
- Successful IPC health/echo smoke test.
- A syntactically valid benchmark containing at least 1,000 iterations and ordered p50/p95/p99/max measurements.
- Watchdog timeout, subsequent recovery, and the client's fault-injection completion marker.
- Successful POS resource-manager open/write/read test.

On success, BeBoss writes `output/beboss-qnx-acceptance-report.json`. The report records the architecture, guest-log byte count and SHA-256, source-to-binary build-report SHA-256, staged-manifest SHA-256, individual marker checks, measured benchmark statistics and explicit interpretation limits. Acceptance fails when the current build or staged manifest no longer matches the image that was validated. The report is generated from the current QEMU guest log and records the host receipt-evidence SHA-256 in addition to guest/build/staging digests. The host-side Rust unit tests test parser and rejection behavior, but they do not simulate or claim a QNX guest run.

After a passing validation, select **Export judge evidence bundle**. The native exporter re-checks that the acceptance report still matches the current guest log, source-to-binary build report and QEMU staging manifest, then creates a `beboss-qnx-evidence-<architecture>-<timestamp>.tar.gz` archive under the QEMU `output` directory. It contains the guest log, acceptance report, host-verified receipt record and sidecar, build report and sidecar, all five target binaries and sidecars, staged manifest and snippets, checked-in QNX source, and both reviewer documents. Its `bundle-manifest.json` lists every archived file's size and SHA-256. Export is refused when evidence has changed or is stale.

The export archive is intended for technical review and Devpost supporting material. It does not convert QEMU measurements into target-hardware claims.

Before validating, use the QNX receipt-route controls to detect the guest IP, enable and save the route, then select **Send diagnostic receipt to QNX**. This sends a clearly marked TEST ONLY — NO SALE frame from the host through TCP 8799 and requires the Neutrino agent's acceptance acknowledgement. The guest bridge emits `TCP_RECEIPT_ACCEPTED`; this proves the host-to-guest message path, not physical paper output.

A missing marker causes validation to fail with the missing checks listed. Rebuild and boot the staged image again after changing a guest binary; old console output is not evidence for a newer executable.

## 10. Run the watchdog test manually

The QEMU boot script runs the test automatically. To repeat it interactively inside a booted guest:

```sh
/usr/bin/beboss-qnx-ipc-client --watchdog-fault-test
```

The agent should emit `WATCHDOG timeout=client-heartbeat` during the induced idle window and `WATCHDOG recovered=client-heartbeat` after the second heartbeat is processed. Do not report the test as passed unless both agent-originated lines appear in the guest console.

## Source map for reviewers

| File | What to inspect |
|---|---|
| `desktop/src/components/screens/QnxDevelopmentPage.tsx` | SDK status, target selection, build actions, staging workflow, embedded headless console, guest IP and receipt-route UI |
| `desktop/src-tauri/src/qnx.rs` | SDK/compiler checks, qcc build commands, source-to-binary attestation, staged manifest verification, mkqnximage integration, QEMU log polling, benchmark parsing, guest acceptance report, checksum-verified receipt routing and judge evidence TAR.GZ export |
| `desktop/src-tauri/src/main.rs` | Tauri command registration and the existing ESC/POS print path that now conditionally routes to QNX |
| `qnx/edge-agent/protocol.h` | Shared versioned IPC protocol and bounded payloads |
| `qnx/edge-agent/main.c` | Named channel, Neutrino receive/reply, health/echo/receipt processing, pulse heartbeat and monotonic watchdog |
| `qnx/edge-agent/client.c` | Synchronous IPC checks, 1,000-sample latency/throughput measurement, percentile calculation and watchdog fault injection |
| `qnx/edge-agent/pos_resmgr.c` | POSIX resource manager at `/dev/beboss/pos0` |
| `qnx/edge-agent/pos_resmgr_test.c` | Diagnostic POSIX open/write/read client |
| `qnx/edge-agent/tcp_bridge.c` | Private-network TCP receipt ingress, bounded reply validation and host receipt acceptance marker |

## Troubleshooting

- **SDK detected but no verified target:** check the QNX license, target package selection, `QNX_TARGET`, and qcc compiler diagnostics in the workbench.
- **QEMU actions unavailable:** use x86-64 Ubuntu 22.04 or 24.04 and make sure the QNX `mkqnximage` utility is installed.
- **Staging fails:** keep the QNX build outputs and QEMU workspace on the same filesystem with hard-link support, then build all five artifacts again. Cross-volume staging is deliberately rejected; a modified executable, missing sidecar, wrong architecture, or stale manifest prevents image creation.
- **IFS build fails:** inspect the command output and files under `output/build`. Check that the staged binary paths are accessible to the QNX host tools.
- **No guest log:** confirm the QEMU build completed and that `output/qemu.out` exists. Headless mode redirects console output to that file.
- **Guest IP not detected:** `mkqnximage --getip` requires the guest to be running and its network to be ready. Check the guest console and network configuration.
- **Receipt routing fails:** confirm the guest started `beboss-qnx-tcp-pos-bridge`, the IP is reachable from the host, TCP port 8799 is allowed on the test network, and the edge agent printed its READY line.
- **POS device cannot open:** confirm the resource manager printed its READY line and successfully registered `/dev/beboss/pos0`.
- **Acceptance validation reports missing watchdog markers:** keep the guest booted, confirm the IPC client was launched with `--watchdog-fault-test`, and inspect the serial console for both agent-emitted timeout and recovery lines.
- **Acceptance validation rejects the benchmark:** check that the guest log contains a complete `QNX_BENCHMARK` line with at least 1,000 iterations and non-zero ordered percentile metrics.

## Validation status and honest limits

The repository contains the host-side workbench, native QNX C sources, qcc command integration, QEMU staging/boot scripts, variable-length IPC benchmark, watchdog fault-injection path, machine-readable guest-log validator, and receipt routing code. Host-side Rust tests cover valid benchmark records, request/reply size fields, invalid percentile ordering, missing runtime evidence, FNV-1a calculation, and rejection of receipt acknowledgements with altered byte counts or checksums.

A licensed QNX SDP 8.0 installation is still required to verify actual compiler output and run the guest. The complete end-to-end runtime proof requires all five qcc builds, QEMU IFS creation, guest boot, benchmark execution, watchdog timeout/recovery, POS resource-manager test and a separately exercised routed ESC/POS receipt. This source update has not itself run a licensed QNX toolchain or QEMU guest. Do not describe guest execution, benchmark performance or receipt delivery as passed until the real console output and acceptance report exist.

The QNX QEMU quick-start image is intentionally intended for development and demonstration. It includes insecure defaults such as a root console and demo account passwords; do not treat it as a hardened production image.
