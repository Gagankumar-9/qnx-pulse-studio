import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SCRUBBER_LAYOUT,
  buildSwimlaneModel,
  classifyTraceEventVisual,
  computeReplayStateAtIndex,
  findNextAnomalyIndex
} from "../src/utils/timelineScrubberMath.js";

const SAMPLE_THREADS = [
  { pid: 101, tid: 1, name: "brake_ctrl", basePriority: 60 },
  { pid: 102, tid: 1, name: "lidar_fusion", basePriority: 48 },
  { pid: 104, tid: 1, name: "ipc_broker", basePriority: 20 }
];

const SAMPLE_TIMELINE = [
  { id: "t1", index: 1, relativeMs: 0, cpu: 0, eventClass: "COMMUNICATION", eventType: "SND_MESSAGE", pid: 101, targetPid: 104, latencyUs: null, severity: "info", summary: "SND_MESSAGE pid 101 -> 104", rawLine: "t:100000 SND_MESSAGE" },
  { id: "t2", index: 2, relativeMs: 909.4, cpu: 0, eventClass: "COMMUNICATION", eventType: "REPLY_WAIT", pid: 101, targetPid: 104, latencyUs: 9420, severity: "critical", summary: "REPLY_WAIT 9420 us", rawLine: "t:1009420 REPLY_WAIT" },
  { id: "t3", index: 3, relativeMs: 3400, cpu: 0, eventClass: "THREAD", eventType: "THPRI_CHANGE", pid: 104, oldPrio: 20, newPrio: 60, latencyUs: null, severity: "warning", summary: "THPRI_CHANGE 20->60", rawLine: "t:3500000 THPRI_CHANGE" },
  { id: "t4", index: 4, relativeMs: 3400.3, cpu: 0, eventClass: "COMMUNICATION", eventType: "REPLY_MESSAGE", pid: 104, targetPid: 101, latencyUs: 285, severity: "warning", summary: "REPLY_MESSAGE 285 us", rawLine: "t:3500285 REPLY_MESSAGE" },
  { id: "t5", index: 5, relativeMs: 6000, cpu: 0, eventClass: "THREAD", eventType: "THPRI_CHANGE", pid: 104, oldPrio: 60, newPrio: 20, latencyUs: null, severity: "info", summary: "THPRI_CHANGE 60->20", rawLine: "t:6100000 THPRI_CHANGE" }
];

describe("timelineScrubberMath - Swimlane Geometry & Time-Travel State", () => {
  it("classifies traceprinter event visuals across boost, critical, warning, ipc, and nominal", () => {
    assert.deepEqual(classifyTraceEventVisual({ eventType: "THPRI_CHANGE" }), {
      kind: "boost",
      shape: "diamond",
      color: "#A371F7",
      label: "PRIO BOOST"
    });
    assert.equal(
      classifyTraceEventVisual({ eventType: "SYNC_MUTEX_LOCK", pid: 201, targetPid: 205, latencyUs: 15 }).kind,
      "critical"
    );
    assert.equal(
      classifyTraceEventVisual({ eventType: "REPLY_MESSAGE", latencyUs: 285 }).kind,
      "warning"
    );
    assert.equal(
      classifyTraceEventVisual({ eventType: "SND_MESSAGE", latencyUs: 18 }).kind,
      "ipc"
    );
    assert.equal(
      classifyTraceEventVisual({ eventType: "THRUNNING" }).kind,
      "nominal"
    );
  });

  it("builds safe swimlanes for empty, single-event, and multi-event timelines without NaN", () => {
    const emptyModel = buildSwimlaneModel(null, null, 0);
    assert.equal(emptyModel.lanes.length, 0);
    assert.equal(emptyModel.plottedEvents.length, 0);
    assert.ok(emptyModel.svgHeight >= 120);
    assert.equal(emptyModel.timeTicks.length, 5);

    const single = buildSwimlaneModel(
      [{ id: "s1", pid: 999, relativeMs: 0, eventType: "THRUNNING", severity: "info" }],
      SAMPLE_THREADS,
      0
    );
    assert.equal(single.lanes.length, 4);
    assert.equal(single.lanes[0].pid, 101);
    assert.equal(single.lanes[3].pid, 999);
    assert.ok(Number.isFinite(single.plottedEvents[0].x));
    assert.ok(Number.isFinite(single.plottedEvents[0].y));

    // When durationMs === 0 across multiple events, markers distribute evenly by index
    const zeroDur = buildSwimlaneModel(SAMPLE_TIMELINE, SAMPLE_THREADS, 0);
    assert.ok(zeroDur.plottedEvents[4].x > zeroDur.plottedEvents[0].x);
    for (const ev of zeroDur.plottedEvents) {
      assert.ok(ev.x >= SCRUBBER_LAYOUT.labelWidth);
      assert.ok(ev.x <= SCRUBBER_LAYOUT.width - SCRUBBER_LAYOUT.rightPad);
    }
  });

  it("reconstructs cumulative replay state and tracks active priority inheritance boosts", () => {
    const emptyState = computeReplayStateAtIndex([], SAMPLE_THREADS, 0);
    assert.equal(emptyState.activeEvent, null);
    assert.deepEqual(emptyState.activeBoosts, []);

    const beforeBoost = computeReplayStateAtIndex(SAMPLE_TIMELINE, SAMPLE_THREADS, 1);
    assert.equal(beforeBoost.peakLatencySoFarUs, 9420);
    assert.equal(beforeBoost.anomaliesSoFar, 1);
    assert.deepEqual(beforeBoost.activeBoosts, []);

    const duringBoost = computeReplayStateAtIndex(SAMPLE_TIMELINE, SAMPLE_THREADS, 3);
    assert.equal(duringBoost.activeBoosts.length, 1);
    assert.deepEqual(duringBoost.activeBoosts[0], {
      pid: 104,
      name: "ipc_broker",
      oldPrio: 20,
      newPrio: 60,
      atRelativeMs: 3400
    });
    assert.equal(duringBoost.eventsProcessed, 4);

    // At index 4, priority is restored (60 -> 20)
    const afterRestore = computeReplayStateAtIndex(SAMPLE_TIMELINE, SAMPLE_THREADS, 4);
    assert.deepEqual(afterRestore.activeBoosts, []);
  });

  it("navigates anomalies forward and backward with wrap-around and returns -1 for nominal captures", () => {
    assert.equal(findNextAnomalyIndex(SAMPLE_TIMELINE, 0, "next"), 1);
    assert.equal(findNextAnomalyIndex(SAMPLE_TIMELINE, 1, "next"), 2);
    assert.equal(findNextAnomalyIndex(SAMPLE_TIMELINE, 4, "next"), 1);
    assert.equal(findNextAnomalyIndex(SAMPLE_TIMELINE, 1, "prev"), 4);

    const nominal = [
      { id: "n1", eventType: "SND_MESSAGE", severity: "info", latencyUs: 18 },
      { id: "n2", eventType: "REPLY_MESSAGE", severity: "info", latencyUs: 24 }
    ];
    assert.equal(findNextAnomalyIndex(nominal, 0, "next"), -1);
    assert.equal(findNextAnomalyIndex(nominal, 0, "prev"), -1);
  });
});
