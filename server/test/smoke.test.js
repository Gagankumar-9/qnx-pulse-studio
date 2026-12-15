import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { config } from "../src/config.js";
import { QnxKernelSimulator, THREAD_STATES } from "../src/simulator.js";
import { validateCommand, ALLOWED_ACTIONS } from "../src/validator.js";
import { createPulseServer } from "../src/server.js";

const VALID_QNX_STATES = new Set(Object.values(THREAD_STATES));

function waitForWsMessage(ws, predicate, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for WebSocket message`));
    }, timeoutMs);

    function onMessage(raw) {
      const parsed = JSON.parse(raw.toString("utf8"));
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off("message", onMessage);
        resolve(parsed);
      }
    }

    ws.on("message", onMessage);
  });
}

function connectWs(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.once("open", () => resolve(ws));
    ws.once("error", (err) => reject(err));
  });
}

describe("QNX Pulse Studio - Validator Security Tests", () => {
  it("accepts all allowed actions with exact single-key objects", () => {
    for (const action of ALLOWED_ACTIONS) {
      const res = validateCommand(JSON.stringify({ action }));
      assert.deepEqual(res, { ok: true, action });
    }
  });

  it("rejects unknown actions, extra keys, __proto__ pollution, oversized payloads, and invalid JSON", () => {
    const cases = [
      '{"action":"DROP_DATABASE"}',
      '{"action":"RESET","extra":1}',
      '{"action":"RESET","__proto__":{"polluted":true}}',
      '{"__proto__":{"action":"RESET"}}',
      '{"action":"RESET","constructor":{"prototype":{"x":1}}}',
      '{"action":"RESET","prototype":{}}',
      '{"action":123}',
      `{"action":"${"A".repeat(120)}"}`,
      '["RESET"]',
      "null",
      "{invalid-json",
      "x".repeat(config.MAX_WS_PAYLOAD_BYTES + 10)
    ];

    for (const payload of cases) {
      const res = validateCommand(payload);
      assert.equal(res.ok, false);
      assert.equal(res.errorCode, "INVALID_COMMAND");
      assert.equal(typeof res.message, "string");
      assert.ok(res.message.length > 0);
    }
  });
});

describe("QNX Pulse Studio - QnxKernelSimulator Deterministic State Machine", () => {
  it("transitions accurately across NORMAL -> PRIORITY_INVERSION -> boost -> MUTEX_CONTENTION -> DEADLINE_OVERRUN -> RESET", () => {
    let virtualNowMs = 1_700_000_000_000;
    const sim = new QnxKernelSimulator({ nowFn: () => virtualNowMs });

    // 1. NORMAL
    const normal = sim.nextFrame();
    assert.equal(normal.nodeName, "qnx8-adas-ecu01");
    assert.equal(normal.qnxVersion, "8.0.0");
    assert.equal(normal.mode, "NORMAL");
    assert.equal(normal.threads.length, 7);
    assert.equal(normal.alerts.length, 0);
    assert.ok(normal.metrics.p50LatencyUs >= 14 && normal.metrics.maxLatencyUs <= 42);
    for (const t of normal.threads) {
      assert.ok(VALID_QNX_STATES.has(t.state), `Invalid thread state: ${t.state}`);
      assert.equal(t.effectivePriority, t.basePriority);
      assert.equal(t.priorityBoosted, false);
    }
    for (const link of normal.ipcLinks) {
      assert.ok(link.latencyUs >= 14 && link.latencyUs <= 42);
      assert.ok(link.jitterUs < 6);
    }

    // 2. PRIORITY_INVERSION before inheritance boost (< 2500ms)
    sim.applyAction("INJECT_PRIORITY_INVERSION");
    virtualNowMs += 500;
    const prioInvInitial = sim.nextFrame();
    assert.equal(prioInvInitial.mode, "PRIORITY_INVERSION");
    const brakeBefore = prioInvInitial.threads.find((t) => t.name === "brake_ctrl");
    const brokerBefore = prioInvInitial.threads.find((t) => t.name === "ipc_broker");
    assert.equal(brakeBefore.state, "STATE_REPLY");
    assert.equal(brakeBefore.blockedOnPid, 104);
    assert.equal(brokerBefore.effectivePriority, 20);
    assert.equal(brokerBefore.priorityBoosted, false);
    assert.ok(prioInvInitial.metrics.maxLatencyUs >= 8800 && prioInvInitial.metrics.maxLatencyUs <= 11400);
    assert.equal(prioInvInitial.alerts[0].severity, "CRITICAL");
    assert.equal(prioInvInitial.alerts[0].code, "QNX_PRIO_INV_01");

    // 3. PRIORITY_INVERSION after 2500ms inheritance boost
    virtualNowMs += 2500; // total 3000ms elapsed
    const prioInvBoosted = sim.nextFrame();
    assert.equal(prioInvBoosted.mode, "PRIORITY_INVERSION");
    const brokerAfter = prioInvBoosted.threads.find((t) => t.name === "ipc_broker");
    assert.equal(brokerAfter.effectivePriority, 60);
    assert.equal(brokerAfter.priorityBoosted, true);

    // 4. MUTEX_CONTENTION
    sim.applyAction("INJECT_MUTEX_CONTENTION");
    virtualNowMs += 400;
    const mutexFrame = sim.nextFrame();
    assert.equal(mutexFrame.mode, "MUTEX_CONTENTION");
    const lidar = mutexFrame.threads.find((t) => t.name === "lidar_fusion");
    assert.equal(lidar.state, "STATE_MUTEX");
    assert.equal(lidar.blockedOnPid, 106);
    assert.equal(mutexFrame.alerts[0].severity, "WARNING");
    assert.equal(mutexFrame.alerts[0].code, "QNX_MUTEX_02");
    assert.match(mutexFrame.alerts[0].remediation, /PTHREAD_PRIO_INHERIT/);

    // 5. DEADLINE_OVERRUN
    sim.applyAction("INJECT_DEADLINE_OVERRUN");
    virtualNowMs += 400;
    const deadlineFrame = sim.nextFrame();
    assert.equal(deadlineFrame.mode, "DEADLINE_OVERRUN");
    assert.ok(deadlineFrame.metrics.p99LatencyUs > 4500);
    assert.equal(deadlineFrame.alerts[0].severity, "WARNING");
    assert.equal(deadlineFrame.alerts[0].code, "QNX_SCHED_03");

    // 6. RESET
    sim.applyAction("RESET");
    virtualNowMs += 100;
    const resetFrame = sim.nextFrame();
    assert.equal(resetFrame.mode, "NORMAL");
    assert.equal(resetFrame.alerts.length, 0);
    for (const t of resetFrame.threads) {
      assert.equal(t.effectivePriority, t.basePriority);
      assert.equal(t.priorityBoosted, false);
    }
  });
});

describe("QNX Pulse Studio - HTTP API, Security Controls & Live WebSocket", () => {
  const serversToStop = [];

  after(async () => {
    for (const srv of serversToStop) {
      await srv.stop();
    }
  });

  it("GET /api/health returns 200, valid JSON, helmet headers, and enforces strict CORS", async () => {
    const server = createPulseServer({ port: 0 });
    serversToStop.push(server);
    const { port } = await server.start();

    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Origin: "http://localhost:5173" }
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
    assert.equal(healthRes.headers.get("x-powered-by"), null);
    assert.equal(healthRes.headers.get("access-control-allow-origin"), "http://localhost:5173");

    const body = await healthRes.json();
    assert.equal(body.status, "ok");
    assert.equal(body.service, "qnx-pulse-studio");
    assert.equal(body.version, "1.0.0");
    assert.equal(body.qnxTargetSpec, "QNX SDP 8.0.0");
    assert.equal(typeof body.uptimeSec, "number");
    assert.equal(typeof body.connectedClients, "number");

    const blockedCorsRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Origin: "https://evil.example" }
    });
    assert.equal(blockedCorsRes.status, 403);
    assert.equal(blockedCorsRes.headers.get("access-control-allow-origin"), null);
  });

  it("rejects unauthorized WebSocket origins with HTTP 403 and oversized payloads with 1009", async () => {
    const server = createPulseServer({ port: 0 });
    serversToStop.push(server);
    const { port } = await server.start();

    const statusCode = await new Promise((resolve, reject) => {
      const req = http.request({
        host: "127.0.0.1",
        port,
        path: config.WS_PATH,
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          Origin: "https://evil.example"
        }
      });
      req.on("response", (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("upgrade", (_res, socket) => {
        socket.destroy();
        reject(new Error("Should not have upgraded unauthorized origin"));
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(statusCode, 403);

    const ws = await connectWs(`ws://127.0.0.1:${port}${config.WS_PATH}`, {
      Origin: "http://localhost:5173"
    });
    const closeCode = await new Promise((resolve) => {
      ws.once("close", (code) => resolve(code));
      ws.send("x".repeat(config.MAX_WS_PAYLOAD_BYTES + 256));
    });
    assert.equal(closeCode, 1009);
  });

  it("streams initial frame, triggers INJECT_PRIORITY_INVERSION, delivers boosted frame, and enforces rate limit", async () => {
    const server = createPulseServer({ port: 0, tickIntervalMs: 250 });
    serversToStop.push(server);
    const { port } = await server.start();

    const wsUrl = `ws://127.0.0.1:${port}${config.WS_PATH}`;
    const ws = await new Promise((resolve, reject) => {
      const client = new WebSocket(wsUrl);
      const initialPromise = waitForWsMessage(
        client,
        (msg) => msg.nodeName === "qnx8-adas-ecu01" && msg.mode === "NORMAL"
      );
      client.once("open", async () => {
        try {
          const initialFrame = await initialPromise;
          resolve({ client, initialFrame });
        } catch (err) {
          reject(err);
        }
      });
      client.once("error", reject);
    });

    assert.equal(ws.initialFrame.mode, "NORMAL");
    assert.equal(ws.initialFrame.threads.length, 7);

    // Trigger priority inversion and wait for priority inheritance boost at 2.5s elapsed
    const boostedPromise = waitForWsMessage(
      ws.client,
      (msg) =>
        msg.mode === "PRIORITY_INVERSION" &&
        Array.isArray(msg.threads) &&
        msg.threads.some((t) => t.name === "ipc_broker" && t.priorityBoosted === true && t.effectivePriority === 60),
      5000
    );

    ws.client.send(JSON.stringify({ action: "INJECT_PRIORITY_INVERSION" }));
    const boostedFrame = await boostedPromise;
    const boostedBroker = boostedFrame.threads.find((t) => t.name === "ipc_broker");
    assert.equal(boostedBroker.effectivePriority, 60);
    assert.equal(boostedBroker.priorityBoosted, true);

    // Exhaust remaining 5 commands in the 6-command / 10s window, then 7th must be RATE_LIMITED
    const rateLimitedPromise = waitForWsMessage(
      ws.client,
      (msg) => msg.ok === false && msg.errorCode === "RATE_LIMITED",
      3000
    );

    for (let i = 0; i < 6; i += 1) {
      ws.client.send(JSON.stringify({ action: "RESET" }));
    }

    const rateLimitError = await rateLimitedPromise;
    assert.equal(rateLimitError.ok, false);
    assert.equal(rateLimitError.errorCode, "RATE_LIMITED");

    ws.client.close();
  });
});
