# BeBoss QNX Global Hackathon — Technical Judge Guide

## Project focus

**BeBoss QNX Development Center** is a native host-side developer workbench for QNX SDP 8.0. It is integrated into the BeBoss desktop product and helps a developer inspect a QNX SDK, verify compiler targets, compile native Neutrino programs, stage hash-verified executables, prepare a QEMU image, inspect guest logs, and route a bounded ESC/POS diagnostic receipt through a Neutrino service.

The Android, iPhone, web and desktop retail clients are the product workload and context. The retail application itself is not claimed to run natively on QNX.

**Recommended Devpost category:** Developer Tooling & Host Tools.

## Why this is QNX-specific

This is not a generic desktop wrapper around a terminal. The workbench probes the QNX host/target environment and compiles a program including `sys/neutrino.h` for each discovered compiler variant before enabling that target.

The guest implementation uses:

| QNX facility | BeBoss implementation | Why it matters |
|---|---|---|
| Named channels | `name_attach`, `name_open` | Stable local service discovery between independent processes |
| Message passing | `MsgReceive`, `MsgReply`, `MsgSend` | Synchronous request/reply across process boundaries |
| Pulses and timers | `MsgSendPulse`, `CLOCK_MONOTONIC`, `timer_create` | Lightweight heartbeat delivery and watchdog timing |
| Resource managers | `resmgr_attach`, `resmgr_msgget`, `resmgr_msgwrite` | POSIX device surface at `/dev/beboss/pos0` |
| QNX compiler | `qcc -Vgcc_ntox86_64` / `gcc_ntoaarch64le` | Real QNX-targeted native compilation |
| Image and guest tooling | `mkifs`, `mkqnximage`, QEMU | Reproducible target image build and boot |
| Integrity checks | SHA-256 sidecars and staged manifest | Detects changed or stale host build artifacts |

## End-to-end architecture

1. BeBoss Desktop probes QNX SDP 8.0 and compile/links a Neutrino header test for each supported target variant.
2. The workbench's **Build all five QNX programs** action compiles five native C programs sequentially with the actual QNX `qcc` toolchain and verifies each binary plus its SHA-256 sidecar.
3. Each executable receives a SHA-256 sidecar. The suite writes a persistent build report binding all five exact source hashes, binary hashes, sizes, compiler variant and target architecture; QEMU staging and launch revalidate that report to reject stale or mixed artifacts.
4. The workbench verifies same-filesystem hard links into a per-architecture QEMU workspace and writes a SHA-256-protected staging manifest.
5. `mkqnximage` builds and starts the QNX guest.
6. The guest starts the edge-agent, POS resource manager and private-network TCP bridge.
7. The IPC client performs health/echo checks and a 1,000-iteration `MsgSend` round-trip benchmark.
8. The IPC client deliberately stops sending heartbeats for 4.5 seconds, then resumes. The edge-agent must log both watchdog timeout and recovery.
9. The POS resource-manager test client performs POSIX `open`, `write`, `lseek` and `read` against `/dev/beboss/pos0`.
10. From the desktop QNX workbench, enable the saved guest receipt route and send the built-in TEST ONLY diagnostic receipt through the host TCP client. The desktop verifies the Neutrino reply's sequence, ESC/POS type, exact byte count and FNV-1a checksum, then records `host-receipt-ack.json` tied to the matching guest `TCP_RECEIPT_ACCEPTED` marker.
11. BeBoss Desktop validates the complete QEMU guest log, requires the host-verified receipt record and writes `beboss-qnx-acceptance-report.json`, including the guest-log, build, staging and host-receipt SHA-256 values.
12. Select **Export judge evidence bundle**. BeBoss revalidates the guest-log, source-to-binary build-report and staging-manifest SHA-256 values recorded during acceptance, then creates a TAR.GZ containing the guest log, reports, five compiled programs, hashes, sources and reproduction documents, with a per-file SHA-256 index.

## Reproduce the guest acceptance sequence

Follow [`qnx/README.md`](README.md) with a licensed QNX SDP 8.0 installation and the QNX QEMU reference-image package. The integrated workflow currently supports QEMU image management on x86-64 Ubuntu 22.04/24.04; qcc build/SDK inspection remains available on supported QNX host installations.

The boot script runs:

```sh
/usr/bin/beboss-qnx-edge-agent &
sleep 2
/usr/bin/beboss-qnx-pos-resmgr &
/usr/bin/beboss-qnx-tcp-pos-bridge &
sleep 2
/usr/bin/beboss-qnx-ipc-client --watchdog-fault-test
/usr/bin/beboss-qnx-pos-resmgr-test
```

A successful acceptance report requires the actual guest log to contain all of the following, plus a valid host-generated receipt record whose checksum matches the exact TEST ONLY payload:

- `READY service=beboss/edge_agent`
- `READY resource_manager=/dev/beboss/pos0`
- `TCP_READY port=8799`
- `TCP_RECEIPT_ACCEPTED` from the host-originated diagnostic frame
- `QNX_BENCHMARK protocol=neutrino_msgsnd iterations=1000`
- `WATCHDOG timeout=client-heartbeat`
- `WATCHDOG recovered=client-heartbeat`
- `PASS watchdog_fault_injection`
- `PASS BeBoss QNX IPC and heartbeat smoke test completed.`
- `PASS BeBoss QNX POS resource-manager test completed`

The numerical benchmark values are generated by the running guest and are intentionally not hard-coded in this guide.

## Benchmark method and interpretation

The client times 1,000 synchronous `MsgSend` echo requests using `CLOCK_MONOTONIC`. Requests contain only the protocol header and actual payload; replies contain only the reply header and actual response. This avoids measuring a fixed 16 KiB buffer transfer for a small payload. It validates every response's protocol version, sequence, status, payload length and echo bytes. The measured sample distribution is sorted and reported as average, p50, p95, p99, maximum round-trip time, operations per second, and request/reply message sizes.

The benchmark is a reproducible software-path measurement from one QEMU guest session. It is not a guarantee of hard real-time deadlines, target-hardware latency, certified safety behavior, or physical printer performance. For a target-hardware claim, repeat the same procedure on the named target and disclose its board, CPU, QNX build, compiler, image configuration and environmental conditions.

The watchdog test deliberately induces a 4.5-second heartbeat gap. The guest edge-agent's own timer must emit timeout and recovery messages. The IPC client's final PASS line alone is not sufficient; both agent-originated messages must be visible in `output/qemu.out`.

## Security and scope boundaries

- The TCP bridge accepts private/link-local IPv4 peers and bounds receipt frames to 16 KiB. The desktop validates the returned Neutrino acknowledgement against the original payload length and FNV-1a checksum. It is a trusted development-network demonstration, not a production security boundary.
- The QEMU quick-start image includes development defaults and must not be exposed to an untrusted network.
- The POS resource-manager smoke test emits a clearly marked `TEST ONLY — NO SALE` diagnostic receipt. It does not record a retail sale or prove a physical printer printed paper.
- Host-side staging uses hard links to avoid an extra host-side file copy. `mkqnximage` still reads and embeds those files in the guest image; this is not runtime shared-memory zero-copy.
- The acceptance validator checks guest-emitted evidence together with a host-generated receipt-verification record. It does not substitute for a QNX SDK build, physical target test, security certification or independent review.

## Relevant source files

- `desktop/src/components/screens/QnxDevelopmentPage.tsx` — desktop QNX workbench UI.
- `desktop/src-tauri/src/qnx.rs` — SDK probe, qcc build, source-to-binary attestation, image staging, QEMU commands, log validation, receipt checksum verification, acceptance report and judge evidence archive.
- `desktop/src-tauri/src/main.rs` — registered native Tauri commands and receipt routing.
- `qnx/edge-agent/protocol.h` — shared message protocol.
- `qnx/edge-agent/main.c` — Neutrino edge-agent, receipt acknowledgement and watchdog.
- `qnx/edge-agent/client.c` — IPC smoke test, latency benchmark and watchdog fault injection.
- `qnx/edge-agent/pos_resmgr.c` — `/dev/beboss/pos0` resource manager.
- `qnx/edge-agent/pos_resmgr_test.c` — POSIX resource-manager test client.
- `qnx/edge-agent/tcp_bridge.c` — bounded private-network receipt ingress and explicit host-originated receipt acceptance.

## Current verification status

The source implementation and automated host-side acceptance-parser tests are in the repository. A passing QNX guest report must still be generated by running the licensed QNX SDP 8.0 toolchain and QEMU workflow. No benchmark values or guest PASS results are claimed in advance.
