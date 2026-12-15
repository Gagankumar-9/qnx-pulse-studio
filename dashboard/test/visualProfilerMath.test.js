import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GANTT_VIEWBOX,
  PROFILER_VIEWBOX,
  buildDualTrackProfilerModel,
  buildIncidentGanttModel,
  computeReadinessGaugeArc
} from "../src/utils/visualProfilerMath.js";

const SAMPLE_THREADS = [
  { pid: 101, tid: 1, name: "brake_ctrl", basePriority: 60, effectivePriority: 60, priorityBoosted: false },
  { pid: 104, tid: 1, name: "ipc_broker", basePriority: 20, effectivePriority: 60, priorityBoosted: true },
  { pid: 107, tid: 1, name: "cluster_ui", basePriority: 10, effectivePriority: 10, priorityBoosted: false }
];

const SAMPLE_TIMELINE = [
  { id: "e1", relativeMs: 0, eventType: "SND_MESSAGE", pid: 101, targetPid: 104, latencyUs: 24, severity: "info" },
  { id: "e2", relativeMs: 909, eventType: "REPLY_WAIT", pid: 101, targetPid: 104, latencyUs: 9420, severity: "critical" },
  { id: "e3", relativeMs: 3400, eventType: "THPRI_CHANGE", pid: 104, oldPrio: 20, newPrio: 60, latencyUs: null, severity: "warning" },
  { id: "e4", relativeMs: 3402, eventType: "REPLY_MESSAGE", pid: 104, targetPid: 101, latencyUs: 32, severity: "info" },
  { id: "e5", relativeMs: 6000, eventType: "THPRI_CHANGE", pid: 104, oldPrio: 60, newPrio: 20, latencyUs: 28, severity: "info" }
];

describe("visualProfilerMath - Dual-Track Profiler, Perfetto Gantt & Radial Gauge", () => {
  it("handles null, empty, and single-point inputs safely without NaN coordinates", () => {
    const emptyDual = buildDualTrackProfilerModel(null, null);
    assert.equal(emptyDual.isEmpty, true);
    assert.equal(emptyDual.latencyPoints.length, 0);

    const singleDual = buildDualTrackProfilerModel(
      [{ sequenceId: 1, mode: "NORMAL", p99LatencyUs: 34 }],
      SAMPLE_THREADS
    );
    assert.equal(singleDual.isEmpty, false);
    assert.ok(Number.isFinite(singleDual.latencyPoints[0].x));
    assert.ok(Number.isFinite(singleDual.latencyPoints[0].y));
    assert.ok(singleDual.latencyPoints[0].x >= PROFILER_VIEWBOX.padLeft);
    assert.ok(singleDual.latencyPoints[0].x <= PROFILER_VIEWBOX.width - PROFILER_VIEWBOX.padRight);

    const emptyGantt = buildIncidentGanttModel(null, null, null, 0);
    assert.deepEqual(emptyGantt.lanes, []);
    assert.deepEqual(emptyGantt.spans, []);
    assert.equal(emptyGantt.svgWidth, GANTT_VIEWBOX.width);
  });

  it("produces orthogonal priority inheritance step-up curve (20 -> 60) and peak/recovery markers for traceprinter timelines", () => {
    const model = buildDualTrackProfilerModel(SAMPLE_TIMELINE, SAMPLE_THREADS);
    assert.equal(model.isEmpty, false);
    assert.equal(model.maxLatencyUs, 9420);
    assert.equal(model.peakPoint?.valueUs, 9420);
    assert.equal(model.recoveryPoint?.valueUs, 28);
    assert.equal(model.prioritySteps.serverThread.hasBoostStep, true);
    assert.equal(model.prioritySteps.serverThread.peakEffectivePriority, 60);
    assert.match(model.prioritySteps.serverThread.pathD, /H .* V /);
    assert.ok(model.prioritySteps.serverThread.boostSegments.length >= 1);
  });

  it("synthesizes live history priority step-up during PRIORITY_INVERSION frames", () => {
    const liveHistory = [
      { sequenceId: 1, mode: "NORMAL", p99LatencyUs: 30 },
      { sequenceId: 2, mode: "PRIORITY_INVERSION", p99LatencyUs: 10200 },
      { sequenceId: 3, mode: "PRIORITY_INVERSION", p99LatencyUs: 36 }
    ];
    const model = buildDualTrackProfilerModel(liveHistory, SAMPLE_THREADS);
    assert.equal(model.prioritySteps.serverThread.hasBoostStep, true);
    assert.equal(model.prioritySteps.serverThread.peakEffectivePriority, 60);
  });

  it("builds Perfetto-style stall and priority-inheritance Gantt duration spans and milestones", () => {
    const gantt = buildIncidentGanttModel(SAMPLE_TIMELINE, SAMPLE_THREADS, [], 6000);
    assert.equal(gantt.lanes.length, 3);
    assert.ok(gantt.spans.some((s) => s.kind === "stall" && s.pid === 101));
    assert.ok(gantt.spans.some((s) => s.kind === "boost" && s.pid === 104 && s.label.includes("P20 -> P60")));
    assert.ok(gantt.milestones.some((m) => m.relativeMs === 909));
    assert.ok(gantt.milestones.some((m) => m.relativeMs === 3400));
  });

  it("clamps radial readiness gauge scores cleanly across 0..100", () => {
    const low = computeReadinessGaugeArc(-15);
    assert.equal(low.score, 0);
    assert.equal(low.gradeLabel, "BLOCKED");
    assert.equal(low.color, "#F85149");

    const mid = computeReadinessGaugeArc(72.6);
    assert.equal(mid.score, 73);
    assert.equal(mid.gradeLabel, "NEEDS FIXES");
    assert.equal(mid.color, "#D29922");

    const ready = computeReadinessGaugeArc(130);
    assert.equal(ready.score, 100);
    assert.equal(ready.gradeLabel, "READY");
    assert.equal(ready.color, "#3FB950");
    assert.equal(Number(ready.strokeDashoffset), 0);
  });
});
