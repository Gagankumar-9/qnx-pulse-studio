# Security Architecture & Verification

QNX Pulse Studio is designed as a zero-trust host workbench for inspecting untrusted kernel traces and C/C++ source artifacts without exposing filesystem, DOM, or WebSocket attack surfaces.

---

## 1. HTTP Headers & Origin Enforcement

- **Strict Helmet Policy (`server/src/server.js`)**:
  - `Content-Security-Policy`: `default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`, `font-src 'self' https://fonts.gstatic.com`, `img-src 'self' data:`, `connect-src 'self' ws://localhost:8080 ws://127.0.0.1:8080 ws: wss:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`.
  - `X-Frame-Options`: `DENY` (`frameguard: { action: "deny" }`).
  - `Referrer-Policy`: `no-referrer`.
  - `Cross-Origin-Resource-Policy`: `same-site`.
  - `X-Powered-By` disabled (`app.disable("x-powered-by")`).
- **CORS Allowlist**:
  - Configurable via `ALLOWED_ORIGINS` (defaults to `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`).
  - Explicitly rejects both non-allowlisted origins and `Origin: null` (sandboxed iframe bypass probes) with HTTP `403 FORBIDDEN_ORIGIN`.
- **JSON-Only API Error & 404 Handling**:
  - Unmatched `/api/*` paths always return structured JSON (`404 NOT_FOUND`) prior to static/SPA routing. Error handlers omit stack traces.

---

## 2. WebSocket Hardening (`/ws/telemetry`)

- **Upgrade Origin Gate**: Rejects `Origin: null` and non-allowlisted origins at HTTP upgrade with `403 FORBIDDEN_ORIGIN`.
- **Connection Exhaustion Protection**: Enforces `MAX_WS_CLIENTS` (default `25`) at upgrade, rejecting excess clients with `503 MAX_CLIENTS_REACHED`.
- **Liveness Heartbeat**: Unref'd ping/pong timer (`WS_HEARTBEAT_INTERVAL_MS: 30000`) terminates half-open sockets cleanly.
- **Payload & Rate Caps**: `maxPayload` fixed at `4096` bytes (`MAX_WS_PAYLOAD_BYTES`, closing oversized messages with `1009`); sliding-window per-connection command rate limit (`6` commands per `10000` ms).
- **Strict Command Validator (`server/src/validator.js`)**:
  - Allows only exact single-key plain objects where `action` is in `["INJECT_PRIORITY_INVERSION", "INJECT_MUTEX_CONTENTION", "INJECT_DEADLINE_OVERRUN", "RESET"]`.
  - Rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`), extra properties, oversized strings, and malformed JSON.
- **Client-Side Telemetry Guard (`dashboard/src/utils/telemetryGuard.js`)**:
  - Validates every inbound WebSocket frame schema, finite numeric bounds, and QNX state/mode allowlists before React state updates.

---

## 3. Filesystem & Fixture Allowlisting

- Built-in capture samples (`server/src/traceFixtures.js`), C audit samples (`server/src/codeFixtures.js`), and target C agent files (`server/src/agentFixtures.js`) use frozen allowlist catalogs checked via `Object.hasOwn(...)`.
- Disk paths are never constructed from untrusted request parameters, neutralizing directory traversal (`../`, `..\\`, URL-encoded `%2e%2e`) and prototype key lookups (`__proto__`, `constructor`) with `404`.
- Single-port static serving of `/dashboard/dist` configures `dotfiles: "deny"` and explicitly rejects decoded dotfile path segments (e.g. `/.env`, `/.git/config`, `/%2eenv`) with HTTP `404`.

---

## 4. Input Validation, Rate Limiting & ReDoS Prevention

- **Route-Scoped Body Caps (`server/src/config.js`)**:
  - Global default JSON limit: `16kb`
  - `POST /api/auditor/scan`: `350kb` (`MAX_CODE_BYTES = 250000`, `MAX_CODE_LINES = 5000`, allowed extensions `.c`, `.h`, `.cpp`, `.hpp`, `.cc`, `.cxx`)
  - `POST /api/traces/parse`: `2mb` (`MAX_CAPTURE_BYTES = 1500000`, `MAX_CAPTURE_LINES = 25000`, allowed extensions `.log`, `.txt`, `.out`, `.trace`)
- **Per-IP Rate Limiting**: `POST /api/traces/parse` and `POST /api/auditor/scan` enforce `20` requests per `60000` ms (`429 RATE_LIMITED`).
- **Null-Byte & Binary Rejection**: Both client validators and backend validators reject `\0` binary payloads and malformed UTF-8/oversized inputs before parsing.
- **Linear-Time O(n) Parsers**: `parseQnxCapture()` and `auditQnxCode()` scan line-by-line / character-by-character without nested-quantifier regular expressions, benchmarked in `< 20ms` on `50,000`-character pathological inputs.

---

## 5. Build Generator, DOM & Child-Process Hygiene

- **Identifier Sanitization (`dashboard/src/utils/qccBuildGenerator.js` & `sessionReportExporter.js`)**: Generated `qcc` CLI commands, `Makefile`, `CMakeLists.txt`, and exported report filenames strip path separators and restrict identifiers to strict ASCII character allowlists to prevent shell/Makefile/CMake injection.
- **Zero Unsafe DOM / Dynamic Evaluation Sinks**: Verified across `/server/src` and `/dashboard/src` (`0` hits for `dangerouslySetInnerHTML`, `eval(`, `new Function(`, dynamic `new RegExp(`, and `javascript:`).
- **Safe Root Process Orchestration (`/scripts/*.mjs`)**: Uses `child_process.spawn` with explicit argument arrays and `shell: false` (no interpolated shell command strings).
