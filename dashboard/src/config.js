/**
 * Pure endpoint resolver supporting Vite dev mode (port 5173), single-port production
 * serving (same-origin HTTP/HTTPS + WS/WSS), explicit env overrides, and Node tests.
 */
export function resolveWorkbenchEndpoints(env = {}, locationObj = null) {
  const safeEnv = env && typeof env === "object" ? env : {};
  const explicitApi =
    typeof safeEnv.VITE_API_BASE_URL === "string"
      ? safeEnv.VITE_API_BASE_URL.trim().replace(/\/+$/, "")
      : "";
  const explicitWs =
    typeof safeEnv.VITE_WS_TELEMETRY_URL === "string"
      ? safeEnv.VITE_WS_TELEMETRY_URL.trim()
      : "";

  let derivedApi = "http://localhost:8080";
  let derivedWs = "ws://localhost:8080/ws/telemetry";

  if (
    locationObj &&
    (locationObj.protocol === "http:" || locationObj.protocol === "https:") &&
    String(locationObj.port ?? "") !== "5173" &&
    typeof locationObj.host === "string" &&
    locationObj.host.length > 0
  ) {
    const httpOrigin =
      typeof locationObj.origin === "string" && locationObj.origin.length > 0
        ? locationObj.origin.replace(/\/+$/, "")
        : `${locationObj.protocol}//${locationObj.host}`;
    const wsScheme = locationObj.protocol === "https:" ? "wss:" : "ws:";
    derivedApi = httpOrigin;
    derivedWs = `${wsScheme}//${locationObj.host}/ws/telemetry`;
  }

  return Object.freeze({
    API_BASE_URL: explicitApi || derivedApi,
    WS_TELEMETRY_URL: explicitWs || derivedWs
  });
}

/**
 * Frozen frontend runtime configuration for QNX Pulse Studio.
 */
export const config = resolveWorkbenchEndpoints(
  import.meta.env ?? {},
  typeof window !== "undefined" ? window.location : null
);
