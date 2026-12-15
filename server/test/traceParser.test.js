import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createPulseServer } from "../src/server.js";
import { listSampleCaptures, loadSampleCaptureById } from "../src/traceFixtures.js";
import {
  MAX_CAPTURE_BYTES,
  parseQnxCapture,
  validateCaptureInput
} from "../src/traceParser.js";

describe("traceParser - Standalone QNX 8.0 CLI Formats", () => {
  it("parses raw pidin output including 20f->60f boost and all 4 scheduling policies", () => {
    const rawPidin = [
      "     pid tid name               prio STATE       Blocked",
      "     101   1 brake_ctrl         60f  REPLY       104",
      "     104   1 ipc_broker         20f->60f RUNNING",
      "     105   1 slog2_daemon       18r  RECEIVE     1",
      "     106   1 telemetry_sync     15s  NANOSLEEP",
      "     107   1 cluster_ui         10o  READY"
    ].join("\n");

    const result = parseQnxCapture(rawPidin, { formatHint: "pidin" });
    assert.deepEqual(result.summary.detectedFormats, ["pidin"]);
    assert.equal(result.threads.length, 5);

    const brake = result.threads.find((t) => t.name === "brake_ctrl");
    assert.equal(brake.policy, "SCHED_FIFO");
    assert.equal(brake.basePriority, 60);
    assert.equal(brake.state, "STATE_REPLY");
    assert.equal(brake.blockedOnPid, 104);

    const broker = result.threads.find((t) => t.name === "ipc_broker");
    assert.equal(broker.policy, "SCHED_FIFO");
    assert.equal(broker.basePriority, 20);
    assert.equal(broker.effectivePriority, 60);
    assert.equal(broker.priorityBoosted, true);
    assert.equal(broker.state, "STATE_RUNNING");

    assert.equal(result.threads.find((t) => t.name === "slog2_daemon").policy, "SCHED_RR");
    assert.equal(result.threads.find((t) => t.name === "telemetry_sync").policy, "SCHED_SPORADIC");
    assert.equal(result.threads.find((t) => t.name === "cluster_ui").policy, "SCHED_OTHER");
  });

  it("parses raw traceprinter output chronologically with relativeMs and severities", () => {
    const rawTrace = [
      "t:0001000000 us CPU:00 COMMUNICATION SND_MESSAGE   pid:101 tid:1 target_pid:104",
      "t:0001009420 us CPU:00 COMMUNICATION REPLY_WAIT    pid:101 tid:1 target_pid:104 latency_us:9420 reason:PRIO_INVERSION",
      "t:0003500000 us CPU:00 THREAD        THPRI_CHANGE  pid:104 tid:1 old_prio:20 new_prio:60 reason:PRIO_INHERIT"
    ].join("\n");

    const result = parseQnxCapture(rawTrace, { formatHint: "traceprinter" });
    assert.deepEqual(result.summary.detectedFormats, ["traceprinter"]);
    assert.equal(result.timeline.length, 3);
    assert.equal(result.timeline[0].relativeMs, 0);
    assert.equal(result.timeline[1].latencyUs, 9420);
    assert.equal(result.timeline[1].severity, "critical");
    assert.equal(result.timeline[2].oldPrio, 20);
    assert.equal(result.timeline[2].newPrio, 60);
    assert.equal(result.timeline[2].relativeMs, 2500);
    assert.equal(result.summary.peakLatencyUs, 9420);
    assert.equal(result.summary.durationMs, 2500);
  });

  it("parses raw slog2info entries and maps QNX slog levels to severities", () => {
    const rawSlog = [
      "Dec 11 18:10:01.009 brake_ctrl.101 adas_ctrl* 1 CRITICAL: MsgSend stalled 9420 us",
      "Dec 11 18:10:01.012 procnto.1 kernel_slog 3 WARNING: Priority inversion detected",
      "Dec 11 18:10:03.500 procnto.1 kernel_slog 5 INFO: Priority inheritance engaged"
    ].join("\n");

    const result = parseQnxCapture(rawSlog, { formatHint: "slog2info" });
    assert.deepEqual(result.summary.detectedFormats, ["slog2info"]);
    assert.equal(result.slogEntries.length, 3);
    assert.equal(result.slogEntries[0].severity, "critical");
    assert.equal(result.slogEntries[0].pid, 101);
    assert.equal(result.slogEntries[1].severity, "warning");
    assert.equal(result.slogEntries[2].severity, "info");
  });
});

describe("traceFixtures - Built-in QNX 8.0 Capture Packs", () => {
  it("loads and analyzes all 3 /fixtures capture packs accurately", () => {
    const samples = listSampleCaptures();
    assert.equal(samples.length, 3);

    const adas = loadSampleCaptureById("adas-priority-inversion");
    assert.ok(adas);
    const adasAnalysis = parseQnxCapture(adas.rawText, { filename: adas.sample.filename });
    assert.equal(adasAnalysis.summary.healthStatus, "CRITICAL");
    assert.ok(adasAnalysis.anomalies.some((a) => a.code === "QNX_CAPTURE_PRIO_INV"));
    assert.ok(adasAnalysis.anomalies.some((a) => a.code === "QNX_CAPTURE_PRIO_BOOST"));

    const robotics = loadSampleCaptureById("robotics-servo-mutex");
    assert.ok(robotics);
    const roboticsAnalysis = parseQnxCapture(robotics.rawText, { filename: robotics.sample.filename });
    assert.equal(roboticsAnalysis.summary.healthStatus, "CRITICAL");
    assert.ok(roboticsAnalysis.anomalies.some((a) => a.code === "QNX_CAPTURE_MUTEX_WAIT"));
    assert.ok(roboticsAnalysis.anomalies.some((a) => a.code === "QNX_CAPTURE_SLOG_FAULT"));

    const baseline = loadSampleCaptureById("automotive-nominal-baseline");
    assert.ok(baseline);
    const baselineAnalysis = parseQnxCapture(baseline.rawText, { filename: baseline.sample.filename });
    assert.equal(baselineAnalysis.summary.healthStatus, "NOMINAL");
    assert.equal(baselineAnalysis.summary.anomalyCount, 0);
  });
});

describe("Trace REST API & Security Controls", () => {
  const serversToStop = [];

  after(async () => {
    for (const srv of serversToStop) {
      await srv.stop();
    }
  });

  it("GET /api/traces/samples returns 3 fixtures with helmet headers & strict CORS, and loads valid sample", async () => {
    const server = createPulseServer({ port: 0 });
    serversToStop.push(server);
    const { port } = await server.start();

    const listRes = await fetch(`http://127.0.0.1:${port}/api/traces/samples`, {
      headers: { Origin: "http://localhost:5173" }
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(listRes.headers.get("access-control-allow-origin"), "http://localhost:5173");
    const listBody = await listRes.json();
    assert.equal(listBody.ok, true);
    assert.equal(listBody.samples.length, 3);

    const detailRes = await fetch(
      `http://127.0.0.1:${port}/api/traces/samples/adas-priority-inversion`
    );
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.ok, true);
    assert.equal(detailBody.sample.id, "adas-priority-inversion");
    assert.equal(detailBody.analysis.summary.healthStatus, "CRITICAL");
  });

  it("rejects path-traversal probes and prototype keys on GET /api/traces/samples/:id with 404", async () => {
    const server = createPulseServer({ port: 0 });
    serversToStop.push(server);
    const { port } = await server.start();

    const probes = [
      "..%2F..%2Fpackage.json",
      "../server/package.json",
      "__proto__",
      "constructor",
      "non-existent-sample"
    ];

    for (const probe of probes) {
      const res = await fetch(`http://127.0.0.1:${port}/api/traces/samples/${probe}`);
      assert.equal(res.status, 404, `Expected 404 for probe ${probe}`);
      const body = await res.json();
      assert.equal(body.ok, false);
    }
  });

  it("POST /api/traces/parse validates input, enforces 2MB/1.5MB limits, handles malformed JSON, and rate limits bursts", async () => {
    const server = createPulseServer({
      port: 0,
      traceRateLimitWindowMs: 60000,
      traceRateLimitMaxRequests: 20
    });
    serversToStop.push(server);
    const { port } = await server.start();
    const url = `http://127.0.0.1:${port}/api/traces/parse`;

    // 1. Empty content -> 400
    const emptyRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "   " })
    });
    assert.equal(emptyRes.status, 400);

    // 2. Binary null-byte payload -> 400
    const nullByteRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "101 1 brake_ctrl 60f RUNNING\0" })
    });
    assert.equal(nullByteRes.status, 400);

    // 3. Unsupported extension .exe -> 400
    const badExtRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "payload.exe",
        content: "101 1 brake_ctrl 60f RUNNING"
      })
    });
    assert.equal(badExtRes.status, 400);

    // 4. Oversized > 1.5MB capture content -> 400 from validateCaptureInput (or 413 if > 2MB)
    const oversizedContent = "101 1 brake_ctrl 60f RUNNING\n".repeat(60000);
    assert.ok(Buffer.byteLength(oversizedContent, "utf8") > MAX_CAPTURE_BYTES);
    const overRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: oversizedContent })
    });
    assert.ok(overRes.status === 400 || overRes.status === 413);

    // 5. >2MB HTTP body -> 413 PAYLOAD_TOO_LARGE
    const over2MbBody = JSON.stringify({ content: "A".repeat(2_200_000) });
    const over2MbRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: over2MbBody
    });
    assert.equal(over2MbRes.status, 413);
    const over2MbJson = await over2MbRes.json();
    assert.equal(over2MbJson.errorCode, "PAYLOAD_TOO_LARGE");

    // 6. Malformed JSON -> 400 INVALID_JSON
    const badJsonRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{malformed-json"
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonBody.errorCode, "INVALID_JSON");

    // 7. Rate limit enforcement (max 20/min; already made 6 requests reaching route handler -> 15 more triggers 429)
    let hit429 = false;
    for (let i = 0; i < 16; i += 1) {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "101 1 brake_ctrl 60f RUNNING" })
      });
      if (r.status === 429) {
        const body429 = await r.json();
        assert.equal(body429.errorCode, "RATE_LIMITED");
        hit429 = true;
        break;
      }
      assert.equal(r.status, 200);
    }
    assert.equal(hit429, true);

    // Confirm validateCaptureInput enforces line count limit directly
    const manyLines = "101 1 brake_ctrl 60f RUNNING\n".repeat(25_005);
    assert.equal(validateCaptureInput({ content: manyLines }).ok, false);
  });
});
