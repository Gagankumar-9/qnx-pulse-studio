# QNX Pulse Studio

**Real-Time Kernel Telemetry, Capture Replay & POSIX-to-QNX 8.0 Static Analysis Workbench**

- **Live Application (Render):** https://qnx-pulse-studio.onrender.com
- **Demo Video (YouTube):** https://youtu.be/0i7c15TZquc
- **Source Repository (GitHub):** https://github.com/Gagankumar-9/qnx-pulse-studio

QNX Pulse Studio is a host-based engineering workbench built for QNX SDP 8.0.0 systems engineers. It combines deterministic Neutrino microkernel telemetry visualization, CLI capture parsing (`pidin`, `traceprinter`, `slog2info`), POSIX-to-QNX C/C++ static code auditing with `qcc`/`q++` build synthesis, and a cross-compilable QNX 8.0 C11 target Resource Manager reference agent — requiring zero non-standard target installation.

---

## Workbench Views

1. **Live Kernel Monitor (`[1]`)**
  - Resilient WebSocket telemetry stream (`/ws/telemetry`) with bounded 60-frame history and 50-alert ring buffers.
  - **Thread & Priority Scheduling Matrix**: live 7-thread QNX Neutrino process table (`SCHED_FIFO`, `SCHED_RR`, `SCHED_SPORADIC`, `SCHED_OTHER`), authentic QNX thread states (`STATE_RUNNING`, `STATE_READY`, `STATE_RECEIVE`, `STATE_REPLY`, `STATE_SEND`, `STATE_MUTEX`, `STATE_NANOSLEEP`), priority inheritance boosts (`20 -> 60`), core affinity, and stack headroom.
  - **Fault-Injection Controls & Kernel Event Explainer**: live injection of `PRIORITY_INVERSION`, `MUTEX_CONTENTION`, `DEADLINE_OVERRUN`, and `RESET` with phase-aware plain-English and QNX kernel API remediation guidance.
  - **IPC Topology Graph**: native 3-tier SVG `MsgSend`/`MsgReceive` channel map with latency/rate overlays, blocked-mutex arcs, and channel inspection.
  - **IPC Latency Telemetry & Alert Feed**: Linear/Log percentile chart (`p50`, `p95`, `p99`), `1.0 ms` RT SLA threshold line, anomaly bands, filterable alert feed, and one-click `.md`/`.json` Session Report Exporter.

2. **Trace & Capture Workbench (`[2]`)**
- Linear-time parser supporting standalone or combined QNX 8.0 `pidin`, `traceprinter`, and `slog2info` captures.
  - 3 built-in `/fixtures/*.qnx.log` scenarios (`adas-priority-inversion`, `robotics-servo-mutex`, `automotive-nominal-baseline`) plus drag-and-drop file upload and raw CLI paste ingestion.
  - Interactive millisecond swimlane timeline scrubber with `0.5x`/`1x`/`2x` playback, anomaly stepping, and cumulative priority-boost replay state.

3. **POSIX -> QNX 8.0 Code Auditor (`[3]`)**
- Comment-aware, single-pass `O(n)` static analyzer implementing 12 QNX 8.0 migration, real-time IPC, and safety hygiene rules across C/C++ sources (`.c`, `.h`, `.cpp`, `.hpp`, `.cc`, `.cxx`).
  - Readiness scoring (`0`–`100`), annotated line-numbered source inspector, and side-by-side Linux-to-QNX migration diff preview.
  - Dual-architecture (`x86_64` / `aarch64`) `qcc`/`q++` build generator producing sanitized CLI commands, `Makefile`, `CMakeLists.txt`, and `qnx8-toolchain.cmake` (explicitly omitting `-lpthread` and `-lrt`, which QNX 8.0 provides in `libc`).

4. **Target C Agent (`/qnx-agent`, `[4]`)**
- Authentic QNX SDP 8.0 C11 Resource Manager registering `/dev/qnxpulse` via `dispatch_create()`, `resmgr_attach()`, and `devctl(..., DCMD_PROC_TIDSTATUS, ...)` using `PTHREAD_PRIO_INHERIT`, `clock_nanosleep`, `TimerTimeout`, and `slog2f()`.
  - Self-audited live against the backend `auditQnxCode()` engine at `100/100 READY` (`0` findings).

---

## Architecture

```text
+-----------------------------------+      /proc/<pid>/as + DCMD_PROC_TIDSTATUS
| QNX 8.0 Target / Kernel Simulator |-------------------------------------------+
| /dev/qnxpulse (qnxpulse_agent.c)  |                                           |
| OR Deterministic Node.js Engine   |                                           v
+-----------------------------------+      +-----------------------------------------+
                                           | Hardened Node.js Bridge (:8080)         |
                                           | Express 5 + Helmet + ws + Static Engine |
                                           +-----------------------------------------+
                                                |                           |
                  Production Single-Port (:8080)|                           | Vite Dev Mode (:5173)
                  HTTP REST + WS + /dashboard/dist                          | CORS + WS Origin Allowlist
                                                v                           v
                                           +-----------------------------------------+
                                           | React + Tailwind Workbench UI           |
                                           | Zero unsafe sinks · Native SVG charts   |
                                           +-----------------------------------------+
```

---

## Quickstart

Zero root dependencies are required. Workspaces use Node.js ESM (`>= 20`) and minimal auditable packages (`express`, `helmet`, `ws` in `/server`; `react`, `react-dom`, `lucide-react`, `tailwindcss`, `vite` in `/dashboard`).

```bash
# 1. Install dependencies in /server and /dashboard
npm run install:all

# 2. Run full test suite (dashboard + server + security suite + static audit) and build /dashboard/dist
npm run verify

# 3. Start Single-Port Production Server (serves API, WebSocket, and built UI on port 8080)
npm start
# Or start / reuse healthy server and auto-open http://localhost:8080 in your browser:
npm run open
# -> Workbench UI:      http://localhost:8080
# -> Health Check:      http://localhost:8080/api/health
# -> Live Telemetry WS: ws://localhost:8080/ws/telemetry

# 4. Or run Concurrent Dev Mode (Vite HMR on :5173 + Backend on :8080)
npm run dev
```

Root scripts:
- `npm start` — Probes `/api/health` first (avoiding `EADDRINUSE` if already running), builds `/dashboard/dist` if missing, and launches `/server/src/server.js` on `PORT` (default `8080`).
- `npm run open` — Runs `start-studio.mjs --open` to launch (or reuse) the single-port server and open `http://localhost:8080` in your default browser.
- `npm run dev` — Runs `/server` (`:8080`) and `/dashboard` Vite HMR (`:5173`) concurrently.
- `npm run verify` — Runs dashboard tests, Vite production build, server + security tests, and static unsafe-pattern scan.
- `npm test` — Runs dashboard and server test suites plus static unsafe-pattern scan.
- `npm run build` — Runs the Vite production build for `/dashboard`.

---

## Deploy Live Public URL (Render)

[render.yaml](render.yaml) configures a single free Node Web Service (`qnx-pulse-studio`) that serves both the built frontend and backend WebSocket telemetry from one HTTPS origin:

1. Push the repository to GitHub (`.gitignore` already excludes `node_modules/` and `dashboard/dist/`).
2. In the Render dashboard, select **New -> Blueprint** and connect the repository (`render.yaml` sets `npm run install:all && npm run build`, `npm start`, and `/api/health` health checks automatically).
3. Once deployed, Render binds `PORT` on `0.0.0.0` and injects `RENDER_EXTERNAL_URL`; single-port mode automatically serves HTTPS static UI + same-origin `wss://qnx-pulse-studio.onrender.com/ws/telemetry` from https://qnx-pulse-studio.onrender.com while keeping strict CORS/WS origin validation intact.

---

## REST & WebSocket API Reference

| Endpoint | Method / Protocol | Purpose |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Server health, QNX SDP spec (`QNX SDP 8.0.0`), uptime, and active WS client count. |
| `/api/traces/samples` | `GET` | Lists allowlisted QNX 8.0 capture fixtures in `/fixtures`. |
| `/api/traces/samples/:id` | `GET` | Loads and parses a specific allowlisted capture pack (`404` on unknown/traversal IDs). |
| `/api/traces/parse` | `POST` | Validates and parses custom `pidin` / `traceprinter` / `slog2info` capture text (`2mb` body cap). |
| `/api/auditor/samples` | `GET` | Lists allowlisted C migration samples in `/fixtures/code-samples`. |
| `/api/auditor/samples/:id` | `GET` | Loads and audits a specific C sample (`404` on unknown/traversal IDs). |
| `/api/auditor/scan` | `POST` | Validates and statically audits C/C++ source code (`350kb` body cap). |
| `/api/agent/files` | `GET` | Lists `/qnx-agent` deliverables with live `100/100` self-audit summary. |
| `/api/agent/files/:id` | `GET` | Loads an allowlisted `/qnx-agent` file and its audit result (`404` on unknown/traversal IDs). |
| `/ws/telemetry` | `WebSocket` | Streams 500 ms telemetry frames; accepts exact single-key commands (`INJECT_PRIORITY_INVERSION`, `INJECT_MUTEX_CONTENTION`, `INJECT_DEADLINE_OVERRUN`, `RESET`). |

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `1` – `4` | Switch between Live Kernel Monitor (`1`), Trace & Capture Workbench (`2`), Code Auditor (`3`), and Target C Agent (`4`). |
| `Space` | Pause or resume live telemetry stream when viewing Live Kernel Monitor. |
| `?` | Toggle keyboard shortcuts modal. |
| `Esc` | Close open modal. |

---

## Repository Structure

```text
/
├── package.json                  # Zero-dependency root monorepo script orchestrator
├── README.md                     # Systems engineering overview & API reference
├── SECURITY.md                   # Threat controls & adversarial verification summary
├── scripts/
│   ├── install-all.mjs           # Sequential npm install runner (/server, /dashboard)
│   ├── verify-studio.mjs         # Unified test, build, and static security scan runner
│   ├── start-studio.mjs          # Single-port production launcher (:8080)
│   └── dev-studio.mjs            # Concurrent dev launcher (:5173 + :8080)
├── dashboard/                    # React + Vite + Tailwind CSS workbench UI
├── server/                       # Hardened Node.js ESM HTTP/WS API & kernel simulator
├── qnx-agent/                    # QNX SDP 8.0 C11 /dev/qnxpulse Resource Manager source
├── fixtures/                     # QNX 8.0 capture logs & C migration sample files
└── docs/                         # Reserved documentation directory
```
"# qnx-pulse-studio" 
"# qnx-pulse-studio"