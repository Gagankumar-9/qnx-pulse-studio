import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildReportFilename,
  buildSessionReportData,
  formatSessionReportJson,
  formatSessionReportMarkdown
} from "../src/utils/sessionReportExporter.js";

describe("sessionReportExporter - Incident Report Builder & Sanitizer", () => {
  it("handles offline/null frame safely without throwing", () => {
    const data = buildSessionReportData({
      frame: null,
      history: null,
      alertHistory: null,
      connectionStatus: "DISCONNECTED",
      framesReceived: 0
    });

    assert.equal(data.connectionStatus, "DISCONNECTED");
    assert.equal(data.targetNode.activeMode, "STANDBY");
    assert.equal(data.latencySummary.sampleCount, 0);
    assert.deepEqual(data.threads, []);
    assert.deepEqual(data.alerts, []);

    const md = formatSessionReportMarkdown(data);
    assert.match(md, /STANDBY/);
    assert.match(md, /No kernel fault alerts recorded/);

    const parsedJson = JSON.parse(formatSessionReportJson(data));
    assert.equal(parsedJson.targetNode.activeMode, "STANDBY");
  });

  it("formats NORMAL and PRIORITY_INVERSION Markdown & JSON reports with accurate SLA stats", () => {
    const history = [
      { sequenceId: 1, mode: "NORMAL", p50LatencyUs: 18, p95LatencyUs: 30, p99LatencyUs: 38, contextSwitchesPerSec: 4200 },
      { sequenceId: 2, mode: "PRIORITY_INVERSION", p50LatencyUs: 1500, p95LatencyUs: 9000, p99LatencyUs: 9800, contextSwitchesPerSec: 11200 },
      { sequenceId: 3, mode: "PRIORITY_INVERSION", p50LatencyUs: 42, p95LatencyUs: 360, p99LatencyUs: 390, contextSwitchesPerSec: 6800 }
    ];

    const frame = {
      timestamp: "2026-12-13T17:05:00.000Z",
      sequenceId: 42,
      nodeName: "qnx8-adas-ecu01",
      arch: "x86_64",
      cpuCores: 4,
      qnxVersion: "8.0.0",
      mode: "PRIORITY_INVERSION",
      threads: [
        { pid: 104, tid: 1, name: "ipc_broker", policy: "SCHED_FIFO", basePriority: 20, effectivePriority: 60, priorityBoosted: true, state: "STATE_RUNNING", blockedOnPid: null },
        { pid: 101, tid: 1, name: "brake_ctrl", policy: "SCHED_FIFO", basePriority: 60, effectivePriority: 60, priorityBoosted: false, state: "STATE_REPLY", blockedOnPid: 104 }
      ],
      ipcLinks: [
        { id: "ipc-brake-broker", fromPid: 101, toPid: 104, channel: "/dev/qnxpulse/brake", latencyUs: 390, status: "DEGRADED" }
      ],
      alerts: [
        {
          id: "alert-1",
          severity: "CRITICAL",
          code: "QNX_PRIO_INV_01",
          title: "Priority Inversion Mitigated via QNX Priority Inheritance",
          detail: "Boosted ipc_broker 20 -> 60.",
          affectedPids: [101, 104],
          remediation: "Keep default ChannelCreate(0) inheritance."
        }
      ]
    };

    const data = buildSessionReportData({
      frame,
      history,
      alertHistory: frame.alerts,
      connectionStatus: "CONNECTED",
      framesReceived: 42
    });

    assert.equal(data.latencySummary.sampleCount, 3);
    assert.equal(data.latencySummary.minP50Us, 18);
    assert.equal(data.latencySummary.peakP99Us, 9800);
    assert.equal(data.latencySummary.slaBreachCount, 1);
    assert.equal(data.alerts.length, 1);

    const md = formatSessionReportMarkdown(data);
    assert.match(md, /SEQ #0042/);
    assert.match(md, /20 -> 60 \(PI\)/);
    assert.match(md, /QNX_PRIO_INV_01/);
    assert.match(md, /9\.8 ms/);

    const json = formatSessionReportJson(data);
    const obj = JSON.parse(json);
    assert.equal(obj.targetNode.sequenceId, 42);
    assert.equal(obj.latencySummary.slaBreachCount, 1);
  });

  it("builds strictly sanitized [a-z0-9._-] export filenames", () => {
    const mdName = buildReportFilename("md", "2026-12-13T17:05:00.000Z");
    assert.equal(mdName, "qnx-pulse-report-20261213-170500.md");
    assert.match(mdName, /^[a-z0-9._-]+$/);

    const jsonName = buildReportFilename("json", "2026-12-13T17:05:00.000Z");
    assert.equal(jsonName, "qnx-pulse-report-20261213-170500.json");
    assert.match(jsonName, /^[a-z0-9._-]+$/);

    const fallback = buildReportFilename("../../evil", "invalid-date");
    assert.ok(fallback.endsWith(".md"));
    assert.match(fallback, /^[a-z0-9._-]+$/);
  });
});
