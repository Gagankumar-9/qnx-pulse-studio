import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createQnxPulseServer } from "../src/server.js";
import { resolveAllowedOrigins } from "../src/config.js";
import { parseQnxCapture } from "../src/traceParser.js";
import { auditQnxCode } from "../src/codeAuditor.js";

function openWsClient(url, originHeader) {
  return new Promise((resolve, reject) => {
    const options = originHeader !== undefined ? { headers: { Origin: originHeader } } : {};
    const ws = new WebSocket(url, options);

    ws.once("open", () => {
      resolve(ws);
    });
    ws.once("error", (err) => {
      reject(err);
    });
  });
}

function attemptRejectedWsUpgrade(port, originHeader) {
  return new Promise((resolve, reject) => {
    const headers = {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="
    };
    if (originHeader !== undefined) {
      headers.Origin = originHeader;
    }

    const req = http.request({
      host: "127.0.0.1",
      port,
      path: "/ws/telemetry",
      headers
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      reject(new Error("WebSocket upgrade unexpectedly succeeded"));
    });
    req.on("error", reject);
    req.end();
  });
}

function closeWsClient(ws) {
  return new Promise((resolve) => {
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      resolve();
      return;
    }
    ws.once("close", () => resolve());
    ws.close();
  });
}

test("(a) HTTP security headers, null/evil Origin CORS 403, and /api JSON 404", async () => {
  const server = createQnxPulseServer({ port: 0, serveDashboardDist: false });
  const { port } = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);

    const csp = healthRes.headers.get("content-security-policy") ?? "";
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
    assert.equal(healthRes.headers.get("referrer-policy"), "no-referrer");
    assert.equal(healthRes.headers.get("x-powered-by"), null);

    // Reject Origin: null (sandboxed iframe bypass attempt)
    const nullOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "null" }
    });
    assert.equal(nullOriginRes.status, 403);
    const nullBody = await nullOriginRes.json();
    assert.equal(nullBody.ok, false);
    assert.equal(nullBody.errorCode, "FORBIDDEN_ORIGIN");
    assert.equal(nullOriginRes.headers.get("access-control-allow-origin"), null);

    // Reject evil external origin
    const evilOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example" }
    });
    assert.equal(evilOriginRes.status, 403);
    const evilBody = await evilOriginRes.json();
    assert.equal(evilBody.ok, false);
    assert.equal(evilBody.errorCode, "FORBIDDEN_ORIGIN");

    // Unmatched /api/* must return strict JSON 404 (never HTML)
    const api404Res = await fetch(`${baseUrl}/api/unknown-route`);
    assert.equal(api404Res.status, 404);
    assert.match(api404Res.headers.get("content-type") ?? "", /application\/json/);
    const api404Body = await api404Res.json();
    assert.equal(api404Body.ok, false);
    assert.equal(api404Body.errorCode, "NOT_FOUND");
  } finally {
    await server.stop();
  }
});

test("(b) Cross-endpoint path traversal and prototype pollution matrix returns 404", async () => {
  const server = createQnxPulseServer({ port: 0, serveDashboardDist: false });
  const { port } = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  const probes = [
    "..%2F..%2Fpackage.json",
    "..%5C..%5Cserver.js",
    "__proto__",
    "constructor"
  ];
  const endpoints = [
    "/api/traces/samples",
    "/api/auditor/samples",
    "/api/agent/files"
  ];

  try {
    for (const endpoint of endpoints) {
      for (const probe of probes) {
        const res = await fetch(`${baseUrl}${endpoint}/${probe}`);
        assert.equal(res.status, 404, `Expected 404 for ${endpoint}/${probe}`);
        const text = await res.text();
        assert.equal(text.includes("createPulseServer"), false);
        assert.equal(text.includes("\"dependencies\""), false);
        const parsed = JSON.parse(text);
        assert.equal(parsed.ok, false);
      }
    }
  } finally {
    await server.stop();
  }
});

test("(c) ReDoS timing benchmark: 50,000-char pathological inputs parse/audit in < 250ms", () => {
  const pathologicalTrace =
    "=== pidin ===\n" +
    `101 1 brake_ctrl 60f REPLY ${"->".repeat(12000)}${"9".repeat(14000)}${"A".repeat(12000)}\n` +
    `=== traceprinter ===\n` +
    `t:${"12345 ".repeat(2000)} ${"X".repeat(8000)}\n`;

  assert.ok(pathologicalTrace.length >= 50000);

  const traceStart = performance.now();
  const traceResult = parseQnxCapture(pathologicalTrace, {
    filename: "redos-probe.log",
    formatHint: "auto"
  });
  const traceElapsedMs = performance.now() - traceStart;

  assert.equal(typeof traceResult, "object");
  assert.ok(
    traceElapsedMs < 250,
    `parseQnxCapture took ${traceElapsedMs.toFixed(2)}ms (expected < 250ms)`
  );

  const pathologicalCode =
    "/* " +
    "/* ".repeat(5000) +
    "*/\n" +
    "int main(void) {\n" +
    `  const char *s = "${"A".repeat(25000)}";\n` +
    `  ${"x += 1; ".repeat(2000)}\n` +
    "  return 0;\n}\n";

  assert.ok(pathologicalCode.length >= 50000);

  const auditStart = performance.now();
  const auditResult = auditQnxCode(pathologicalCode, {
    filename: "redos-probe.c",
    targetArch: "x86_64"
  });
  const auditElapsedMs = performance.now() - auditStart;

  assert.equal(typeof auditResult, "object");
  assert.ok(
    auditElapsedMs < 250,
    `auditQnxCode took ${auditElapsedMs.toFixed(2)}ms (expected < 250ms)`
  );
});

test("(d) WebSocket Origin rejection (null & evil) and maxWsClients 503 DoS cap", async () => {
  const server = createQnxPulseServer({
    port: 0,
    maxWsClients: 2,
    serveDashboardDist: false
  });
  const { port } = await server.start();
  const wsUrl = `ws://127.0.0.1:${port}/ws/telemetry`;

  const openClients = [];
  try {
    // Reject Origin: null
    const nullStatus = await attemptRejectedWsUpgrade(port, "null");
    assert.equal(nullStatus, 403);

    // Reject evil origin
    const evilStatus = await attemptRejectedWsUpgrade(port, "https://evil.example");
    assert.equal(evilStatus, 403);

    // Connect 2 allowed clients up to maxWsClients: 2
    openClients.push(await openWsClient(wsUrl, "http://localhost:5173"));
    openClients.push(await openWsClient(wsUrl, "http://localhost:5173"));
    assert.equal(server.wss.clients.size, 2);

    // 3rd client must receive HTTP 503 Service Unavailable
    const capStatus = await attemptRejectedWsUpgrade(port, "http://localhost:5173");
    assert.equal(capStatus, 503);

    // Disconnect 1 client and verify capacity recovers cleanly
    const dropped = openClients.pop();
    await closeWsClient(dropped);
    await new Promise((r) => setTimeout(r, 30));

    const replacement = await openWsClient(wsUrl, "http://localhost:5173");
    openClients.push(replacement);
    assert.equal(server.wss.clients.size, 2);
  } finally {
    for (const client of openClients) {
      await closeWsClient(client);
    }
    await server.stop();
  }
});

test("(e) Single-port production serving serves dist, enforces SPA fallback, and blocks dotfiles", async () => {
  const tempDist = fs.mkdtempSync(path.join(os.tmpdir(), "qnx-pulse-dist-"));
  fs.writeFileSync(
    path.join(tempDist, "index.html"),
    "<!doctype html><html><head><title>QNX Pulse</title></head><body>OK</body></html>",
    "utf8"
  );
  fs.writeFileSync(path.join(tempDist, ".env"), "SECRET_TOKEN=should_never_leak", "utf8");
  fs.mkdirSync(path.join(tempDist, ".git"), { recursive: true });
  fs.writeFileSync(path.join(tempDist, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n", "utf8");

  const server = createQnxPulseServer({
    port: 0,
    serveDashboardDist: true,
    dashboardDistDir: tempDist
  });
  const { port } = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Root serves index.html with CSP
    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 200);
    assert.match(rootRes.headers.get("content-type") ?? "", /text\/html/);
    assert.match(rootRes.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    const rootHtml = await rootRes.text();
    assert.ok(rootHtml.includes("<title>QNX Pulse</title>"));

    // Extensionless SPA route serves index.html
    const spaRes = await fetch(`${baseUrl}/trace`);
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers.get("content-type") ?? "", /text\/html/);

    // Dotfiles explicitly return 404 without leaking secrets
    for (const dotPath of ["/.env", "/.git/config", "/%2eenv"]) {
      const dotRes = await fetch(`${baseUrl}${dotPath}`);
      assert.equal(dotRes.status, 404, `Expected 404 for ${dotPath}`);
      const dotText = await dotRes.text();
      assert.equal(dotText.includes("SECRET_TOKEN"), false);
      assert.equal(dotText.includes("repositoryformatversion"), false);
    }

    // Missing /api/* route STILL returns strict JSON 404 (not index.html)
    const api404 = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(api404.status, 404);
    assert.match(api404.headers.get("content-type") ?? "", /application\/json/);
    const apiBody = await api404.json();
    assert.equal(apiBody.errorCode, "NOT_FOUND");
  } finally {
    await server.stop();
    fs.rmSync(tempDist, { recursive: true, force: true });
  }
});

test("(f) RENDER_EXTERNAL_URL origin is allowed for HTTP/WS while untrusted origins and null stay blocked", async () => {
  const allowedOrigins = resolveAllowedOrigins(
    undefined,
    8080,
    "https://qnx-pulse-studio.onrender.com/"
  );
  assert.ok(allowedOrigins.includes("https://qnx-pulse-studio.onrender.com"));

  // Non-HTTP or null RENDER_EXTERNAL_URL values must be ignored safely
  const filtered = resolveAllowedOrigins(undefined, 8080, "javascript:alert(1)");
  assert.equal(filtered.includes("javascript:alert(1)"), false);

  const server = createQnxPulseServer({
    port: 0,
    allowedOrigins,
    serveDashboardDist: false
  });
  const { port } = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/telemetry`;

  try {
    const okRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://qnx-pulse-studio.onrender.com" }
    });
    assert.equal(okRes.status, 200);
    assert.equal(
      okRes.headers.get("access-control-allow-origin"),
      "https://qnx-pulse-studio.onrender.com"
    );

    const evilRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example" }
    });
    assert.equal(evilRes.status, 403);

    const nullRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "null" }
    });
    assert.equal(nullRes.status, 403);

    const ws = await openWsClient(wsUrl, "https://qnx-pulse-studio.onrender.com");
    await closeWsClient(ws);

    assert.equal(await attemptRejectedWsUpgrade(port, "https://evil.example"), 403);
    assert.equal(await attemptRejectedWsUpgrade(port, "null"), 403);
  } finally {
    await server.stop();
  }
});
