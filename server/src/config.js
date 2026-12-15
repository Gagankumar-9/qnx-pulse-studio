/**
 * Centralized frozen runtime configuration for QNX Pulse Studio telemetry server.
 */
function parsePositiveInt(rawValue, fallback, max = 65535) {
  const parsed = Number.parseInt(rawValue ?? "", 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    return fallback;
  }
  return parsed;
}

function normalizeHttpOrigin(rawUrl) {
  if (typeof rawUrl !== "string") {
    return null;
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "null") {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveAllowedOrigins(
  rawOrigins = process.env.ALLOWED_ORIGINS,
  port = 8080,
  renderExternalUrl = process.env.RENDER_EXTERNAL_URL
) {
  const renderOrigin = normalizeHttpOrigin(renderExternalUrl);

  if (typeof rawOrigins === "string" && rawOrigins.trim().length > 0) {
    const parsed = rawOrigins
      .split(",")
      .map((entry) => entry.trim().replace(/\/+$/, ""))
      .filter((entry) => entry.length > 0 && entry !== "null");
    if (renderOrigin) {
      parsed.push(renderOrigin);
    }
    if (parsed.length > 0) {
      return Object.freeze([...new Set(parsed)]);
    }
  }

  const defaults = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`
  ];
  if (renderOrigin) {
    defaults.push(renderOrigin);
  }

  return Object.freeze([...new Set(defaults)]);
}

const PORT = parsePositiveInt(process.env.PORT, 8080, 65535);
const HOST =
  typeof process.env.HOST === "string" && process.env.HOST.trim().length > 0
    ? process.env.HOST.trim()
    : "0.0.0.0";
const MAX_WS_CLIENTS = parsePositiveInt(process.env.MAX_WS_CLIENTS, 25, 10000);

export const config = Object.freeze({
  HOST,
  PORT,
  WS_PATH: "/ws/telemetry",
  TICK_INTERVAL_MS: 500,
  MAX_WS_PAYLOAD_BYTES: 4096,
  MAX_WS_CLIENTS,
  WS_HEARTBEAT_INTERVAL_MS: 30000,
  SERVE_DASHBOARD_DIST: process.env.SERVE_DASHBOARD_DIST !== "false",
  RATE_LIMIT_WINDOW_MS: 10000,
  RATE_LIMIT_MAX_COMMANDS: 6,
  TRACE_PARSE_MAX_BODY: "2mb",
  TRACE_RATE_LIMIT_WINDOW_MS: 60000,
  TRACE_RATE_LIMIT_MAX_REQUESTS: 20,
  AUDITOR_SCAN_MAX_BODY: "350kb",
  AUDITOR_RATE_LIMIT_WINDOW_MS: 60000,
  AUDITOR_RATE_LIMIT_MAX_REQUESTS: 20,
  ALLOWED_ORIGINS: resolveAllowedOrigins(
    process.env.ALLOWED_ORIGINS,
    PORT,
    process.env.RENDER_EXTERNAL_URL
  )
});
