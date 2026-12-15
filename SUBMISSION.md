# QNX Pulse Studio — Submission & 3-Minute Demo Playbook

## Project Tagline
**Host-based QNX SDP 8.0.0 live kernel telemetry, `pidin`/`traceprinter`/`slog2info` capture replay, and POSIX-to-QNX C/C++ migration workbench — zero non-standard target installation required.**

---

## Submission Writeup

### Inspiration
QNX Neutrino powers safety-critical ADAS, automotive gateway, and robotics platforms, yet embedded engineers still spend hours piecing together `pidin` snapshots, multi-megabyte `traceprinter` logs, `slog2info` buffers, and subtle POSIX portability traps (`fork()` in multithreaded binaries, `-lpthread`/`-lrt` habits, or missing `PTHREAD_PRIO_INHERIT`). QNX Pulse Studio brings real-time microkernel observability, deterministic fault diagnosis, and C/C++ migration tooling together in a fast, zero-trust host workbench.

### What It Does
- **Live Kernel Monitor**: Streams 500 ms Neutrino telemetry over WebSocket (`/ws/telemetry`) across 7 threads (`brake_ctrl`, `lidar_fusion`, `can_bus_drv`, `ipc_broker`, `slog2_daemon`, `telemetry_sync`, `cluster_ui`), supports live fault injection (`PRIORITY_INVERSION`, `MUTEX_CONTENTION`, `DEADLINE_OVERRUN`, `RESET`), renders an interactive 3-tier SVG `MsgSend`/`MsgReceive` topology map, tracks Linear/Log `p50`/`p95`/`p99` latency against a `1.0 ms` RT SLA, and exports `.md` / `.json` session incident reports.
- **Trace & Capture Workbench**: Parses standalone or combined QNX 8.0 `pidin`, `traceprinter`, and `slog2info` logs in linear `O(n)` time, ships 3 built-in capture packs in `/fixtures`, and provides a multi-lane millisecond timeline scrubber with `0.5x`/`1x`/`2x` replay and cumulative priority-inheritance tracking.
- **POSIX -> QNX 8.0 Code Auditor**: Runs a comment-aware, single-pass static analyzer across `.c`/`.h`/`.cpp`/`.hpp`/`.cc`/`.cxx` files against 12 QNX 8.0 rules, scores migration readiness (`0`–`100`), previews side-by-side Linux-to-QNX diffs, and synthesizes sanitized `qcc`/`q++` CLI commands, `Makefile`, `CMakeLists.txt`, and `qnx8-toolchain.cmake` artifacts for `x86_64` and `aarch64`.
- **Target C Agent (`/qnx-agent`)**: Includes a cross-compilable QNX SDP 8.0.0 C11 Resource Manager registering `/dev/qnxpulse` using `DCMD_PROC_TIDSTATUS`, `PTHREAD_PRIO_INHERIT`, `clock_nanosleep`, `TimerTimeout`, and `slog2f()`, verified at `100/100 READY` (`0` findings) by the workbench's own static auditor.

### How We Built It
- **Backend (`/server`)**: Node.js ESM (`express@5`, `helmet@8`, `ws@8`) serving hardened REST APIs, a zero-trust WebSocket engine, and single-port `/dashboard/dist` production assets.
- **Frontend (`/dashboard`)**: React 19, Vite 6, Tailwind CSS 4, and Lucide icons with custom pure-JS geometry/math utilities (`ipcTopologyLayout.js`, `latencyChartMath.js`, `timelineScrubberMath.js`) and native SVG visualizations — zero heavy chart or graph libraries.
- **Security**: Strict Helmet CSP (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, HTTP + WS `Origin` allowlists rejecting `Origin: null` (`403`), `MAX_WS_CLIENTS` `503` exhaustion protection, allowlist-only fixture loading (`404` on traversal/`__proto__`), dotfile blocking (`/.env`, `/.git`), and ReDoS-free `O(n)` parsers.

### Challenges We Solved
- Avoiding regex backtracking (ReDoS) when parsing arbitrary user-uploaded QNX trace logs and C/C++ source files by replacing nested regexes with linear line/character scanners.
- Keeping high-frequency microsecond telemetry jitter-free across SVG topologies, rolling latency charts, and timeline swimlanes without third-party canvas/SVG bloat.
- Supporting both Vite HMR development (`:5173` -> `:8080`) and single-port cloud HTTPS/`wss://` deployment (`:8080` / Render) from one immutable configuration model.

### Accomplishments
- `83` automated unit, integration, and adversarial security tests passing (`55` frontend + `28` backend/security) with `0` static unsafe-pattern hits across `50` source files.
- `12` QNX 8.0 static code rules, `3` multi-section `/fixtures` QNX capture packs, `3` C migration samples, and a `100/100 READY` self-audited `/dev/qnxpulse` C11 Resource Manager.
- Zero-dependency root monorepo orchestrator (`npm run verify`, `npm start`, `npm run open`, `npm run dev`) plus one-click `render.yaml` deployment.

### What's Next
- Connect live `ssh` / `qconn` target streaming directly into the `/dev/qnxpulse` JSON telemetry frame bridge.
- Add multi-core CPU execution timeline export compatible with QNX Momentics System Profiler traces.

---

## 3-Minute Demo Recording Script

| Timestamp | View / Action | Key Talking Points |
| :--- | :--- | :--- |
| **0:00 – 0:25** | **Problem & Live Monitor (`[1]`)** | Launch `npm run open` (`http://localhost:8080`). Point out the obsidian-and-copper systems UI, live `CONNECTED` WebSocket stream, 7 Neutrino threads (`SCHED_FIFO`/`RR`/`SPORADIC`/`OTHER`), and nominal `14–42 us` IPC baseline. |
| **0:25 – 1:05** | **Priority Inversion Fault & Export** | Click **Priority Inversion**. Show `brake_ctrl` (prio 60) stalling in `STATE_REPLY` behind `ipc_broker` (prio 20) as latency spikes on the chart, then watch QNX Priority Inheritance boost `ipc_broker` (`20 -> 60`, `+40 PI` violet badge) at `2.5s` on both the Scheduling Matrix and SVG IPC Topology Graph. Export a `.md` Session Report from the top bar. |
| **1:05 – 1:45** | **Trace & Capture Workbench (`[2]`)** | Switch with key `2`. Load `adas-priority-inversion` and `robotics-servo-mutex`, inspect parsed `pidin` + `slog2info` diagnostics, and hit **Play** (`1x` / **Next Anomaly**) on the Millisecond Timeline Scrubber to watch cumulative priority-boost replay state update per event. |
| **1:45 – 2:30** | **POSIX -> QNX Code Auditor (`[3]`)** | Switch with key `3`. Open `linux-lidar-daemon.c` (`epoll`, `timerfd`, `inotify`, `fork()` + `pthread`), inspect line findings + side-by-side QNX diff preview, toggle `x86_64` vs `aarch64` (`-Vgcc_ntox86_64` / `-Vgcc_ntoaarch64le`), and switch tabs in the Build Generator (`Makefile`, `CMakeLists.txt`, `qnx8-toolchain.cmake` — noting no `-lpthread`/`-lrt`). |
| **2:30 – 3:00** | **Target C Agent (`[4]`) & Verification** | Switch with key `4`. Inspect `qnxpulse_agent.c` (`/dev/qnxpulse`, `DCMD_PROC_TIDSTATUS`, `PTHREAD_PRIO_INHERIT`) scoring `100/100 READY` in the live self-audit badge, then show `npm run verify` (`83` passing tests, `0` unsafe pattern hits). |

---

## Git Pre-Push Checklist

1. Verify `.gitignore` excludes `node_modules/`, `dist/`, `build/`, `.env`, `*.log`, `.DS_Store`, and `coverage/`.
2. Run `npm run verify` from repository root and confirm exit code `0`.
3. Confirm `render.yaml`, `package.json`, `README.md`, `SECURITY.md`, and `SUBMISSION.md` are committed at the repository root.
4. Confirm `git status` shows zero `node_modules/` or `dashboard/dist/` artifacts staged for commit.
