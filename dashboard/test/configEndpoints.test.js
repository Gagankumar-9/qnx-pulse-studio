import test from "node:test";
import assert from "node:assert/strict";
import { config, resolveWorkbenchEndpoints } from "../src/config.js";

test("resolveWorkbenchEndpoints uses localhost:8080 defaults in Vite dev mode on port 5173", () => {
  const result = resolveWorkbenchEndpoints(
    {},
    {
      protocol: "http:",
      host: "localhost:5173",
      port: "5173",
      origin: "http://localhost:5173"
    }
  );

  assert.equal(result.API_BASE_URL, "http://localhost:8080");
  assert.equal(result.WS_TELEMETRY_URL, "ws://localhost:8080/ws/telemetry");
  assert.equal(Object.isFrozen(result), true);
});

test("resolveWorkbenchEndpoints derives same-origin HTTP/WS in single-port production mode (port 8080)", () => {
  const result = resolveWorkbenchEndpoints(
    {},
    {
      protocol: "http:",
      host: "localhost:8080",
      port: "8080",
      origin: "http://localhost:8080"
    }
  );

  assert.equal(result.API_BASE_URL, "http://localhost:8080");
  assert.equal(result.WS_TELEMETRY_URL, "ws://localhost:8080/ws/telemetry");

  const customPort = resolveWorkbenchEndpoints(
    {},
    {
      protocol: "http:",
      host: "127.0.0.1:9090",
      port: "9090",
      origin: "http://127.0.0.1:9090"
    }
  );

  assert.equal(customPort.API_BASE_URL, "http://127.0.0.1:9090");
  assert.equal(customPort.WS_TELEMETRY_URL, "ws://127.0.0.1:9090/ws/telemetry");
});

test("resolveWorkbenchEndpoints upgrades WebSocket scheme to wss: under HTTPS", () => {
  const result = resolveWorkbenchEndpoints(
    {},
    {
      protocol: "https:",
      host: "qnx-pulse.internal",
      port: "",
      origin: "https://qnx-pulse.internal"
    }
  );

  assert.equal(result.API_BASE_URL, "https://qnx-pulse.internal");
  assert.equal(result.WS_TELEMETRY_URL, "wss://qnx-pulse.internal/ws/telemetry");
});

test("resolveWorkbenchEndpoints honors explicit Vite env overrides and trims trailing slash", () => {
  const result = resolveWorkbenchEndpoints(
    {
      VITE_API_BASE_URL: "https://api.example.com///",
      VITE_WS_TELEMETRY_URL: "wss://api.example.com/ws/telemetry"
    },
    {
      protocol: "http:",
      host: "localhost:8080",
      port: "8080",
      origin: "http://localhost:8080"
    }
  );

  assert.equal(result.API_BASE_URL, "https://api.example.com");
  assert.equal(result.WS_TELEMETRY_URL, "wss://api.example.com/ws/telemetry");
});

test("resolveWorkbenchEndpoints falls back cleanly when locationObj is null (Node/SSR)", () => {
  const result = resolveWorkbenchEndpoints({}, null);
  assert.equal(result.API_BASE_URL, "http://localhost:8080");
  assert.equal(result.WS_TELEMETRY_URL, "ws://localhost:8080/ws/telemetry");
  assert.equal(config.API_BASE_URL, "http://localhost:8080");
  assert.equal(config.WS_TELEMETRY_URL, "ws://localhost:8080/ws/telemetry");
  assert.equal(Object.isFrozen(config), true);
});
