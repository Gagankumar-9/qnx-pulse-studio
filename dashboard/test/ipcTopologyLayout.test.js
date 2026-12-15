import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SVG_VIEWBOX,
  computeTopologyGraph,
  getNodeIpcSummary
} from "../src/utils/ipcTopologyLayout.js";

function makeThreads(overrides = {}) {
  const base = [
    { pid: 101, tid: 1, name: "brake_ctrl", policy: "SCHED_FIFO", basePriority: 60, effectivePriority: 60, priorityBoosted: false, state: "STATE_RUNNING", blockedOnPid: null, cpuCore: 0, cpuPercent: 18.4, stackUsedKb: 44 },
    { pid: 102, tid: 1, name: "lidar_fusion", policy: "SCHED_FIFO", basePriority: 48, effectivePriority: 48, priorityBoosted: false, state: "STATE_RUNNING", blockedOnPid: null, cpuCore: 1, cpuPercent: 42.6, stackUsedKb: 128 },
    { pid: 103, tid: 1, name: "can_bus_drv", policy: "SCHED_FIFO", basePriority: 38, effectivePriority: 38, priorityBoosted: false, state: "STATE_RUNNING", blockedOnPid: null, cpuCore: 2, cpuPercent: 14.2, stackUsedKb: 36 },
    { pid: 104, tid: 1, name: "ipc_broker", policy: "SCHED_FIFO", basePriority: 20, effectivePriority: 20, priorityBoosted: false, state: "STATE_RECEIVE", blockedOnPid: null, cpuCore: 0, cpuPercent: 11.8, stackUsedKb: 52 },
    { pid: 105, tid: 1, name: "slog2_daemon", policy: "SCHED_RR", basePriority: 18, effectivePriority: 18, priorityBoosted: false, state: "STATE_RECEIVE", blockedOnPid: null, cpuCore: 3, cpuPercent: 4.5, stackUsedKb: 40 },
    { pid: 106, tid: 1, name: "telemetry_sync", policy: "SCHED_SPORADIC", basePriority: 15, effectivePriority: 15, priorityBoosted: false, state: "STATE_NANOSLEEP", blockedOnPid: null, cpuCore: 2, cpuPercent: 6.1, stackUsedKb: 64 },
    { pid: 107, tid: 1, name: "cluster_ui", policy: "SCHED_OTHER", basePriority: 10, effectivePriority: 10, priorityBoosted: false, state: "STATE_RUNNING", blockedOnPid: null, cpuCore: 3, cpuPercent: 22.0, stackUsedKb: 96 }
  ];

  return base.map((t) => (overrides[t.pid] ? { ...t, ...overrides[t.pid] } : t));
}

function makeLinks(overrides = {}) {
  const base = [
    { id: "ipc-brake-broker", fromPid: 101, toPid: 104, channel: "/dev/qnxpulse/brake", mechanism: "MsgSend/MsgReceive", latencyUs: 18, jitterUs: 3, msgRatePerSec: 1000, status: "NOMINAL" },
    { id: "ipc-lidar-broker", fromPid: 102, toPid: 104, channel: "/dev/qnxpulse/lidar", mechanism: "MsgSend/MsgReceive", latencyUs: 24, jitterUs: 2, msgRatePerSec: 400, status: "NOMINAL" },
    { id: "ipc-can-broker", fromPid: 103, toPid: 104, channel: "/dev/qnxpulse/canfd", mechanism: "MsgSend/MsgReceive", latencyUs: 21, jitterUs: 2, msgRatePerSec: 800, status: "NOMINAL" },
    { id: "ipc-broker-slog2", fromPid: 104, toPid: 105, channel: "/dev/slog2", mechanism: "MsgSend/MsgReceive", latencyUs: 29, jitterUs: 3, msgRatePerSec: 250, status: "NOMINAL" },
    { id: "ipc-broker-sync", fromPid: 104, toPid: 106, channel: "/dev/qnxpulse/uplink", mechanism: "MsgSend/MsgReceive", latencyUs: 34, jitterUs: 4, msgRatePerSec: 120, status: "NOMINAL" },
    { id: "ipc-broker-ui", fromPid: 104, toPid: 107, channel: "/dev/qnxpulse/cluster", mechanism: "MsgSend/MsgReceive", latencyUs: 38, jitterUs: 4, msgRatePerSec: 60, status: "NOMINAL" }
  ];

  return base.map((l) => (overrides[l.id] ? { ...l, ...overrides[l.id] } : l));
}

describe("ipcTopologyLayout - Pure SVG Graph & Geometry Engine", () => {
  it("handles null and empty inputs safely without throwing", () => {
    const resNull = computeTopologyGraph(null, null);
    assert.deepEqual(resNull.nodes, []);
    assert.deepEqual(resNull.edges, []);
    assert.deepEqual(resNull.blockedArcs, []);
    assert.equal(resNull.summary.totalLinks, 0);

    const summary = getNodeIpcSummary(101, null, null);
    assert.deepEqual(summary, {
      incoming: [],
      outgoing: [],
      connectedPids: [],
      totalMsgRatePerSec: 0,
      worstLatencyUs: 0
    });
  });

  it("places 7 canonical QNX processes across 3 tiers and places unknown PID 999 safely without NaN or overlap", () => {
    const threads = [
      ...makeThreads(),
      {
        pid: 999,
        tid: 1,
        name: "diag_probe",
        policy: "SCHED_OTHER",
        basePriority: 12,
        effectivePriority: 12,
        priorityBoosted: false,
        state: "STATE_READY",
        blockedOnPid: null,
        cpuCore: 1,
        cpuPercent: 1.0,
        stackUsedKb: 24
      }
    ];

    const graph = computeTopologyGraph(threads, makeLinks());
    assert.equal(graph.nodes.length, 8);

    const tierByPid = new Map(graph.nodes.map((n) => [n.pid, n.tier]));
    assert.equal(tierByPid.get(101), 0);
    assert.equal(tierByPid.get(102), 0);
    assert.equal(tierByPid.get(103), 0);
    assert.equal(tierByPid.get(104), 1);
    assert.equal(tierByPid.get(105), 2);
    assert.equal(tierByPid.get(106), 2);
    assert.equal(tierByPid.get(107), 2);

    const coords = new Set();
    for (const node of graph.nodes) {
      assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
      assert.ok(Number.isFinite(node.cx) && Number.isFinite(node.cy));
      assert.equal(node.width, SVG_VIEWBOX.nodeWidth);
      assert.equal(node.height, SVG_VIEWBOX.nodeHeight);
      const key = `${node.x}:${node.y}`;
      assert.ok(!coords.has(key), `Duplicate node placement at ${key}`);
      coords.add(key);
    }
  });

  it("generates cubic Bezier paths, skips dangling links, and classifies edge severities accurately", () => {
    const threads = makeThreads({
      104: { priorityBoosted: true, effectivePriority: 60, state: "STATE_RUNNING" }
    });
    const links = [
      ...makeLinks({
        "ipc-brake-broker": { status: "CRITICAL", latencyUs: 9600 },
        "ipc-lidar-broker": { status: "DEGRADED", latencyUs: 450 },
        "ipc-can-broker": { status: "NOMINAL", latencyUs: 24 }
      }),
      {
        id: "dangling-link",
        fromPid: 101,
        toPid: 8888,
        channel: "/dev/missing",
        mechanism: "MsgSend/MsgReceive",
        latencyUs: 10,
        jitterUs: 1,
        msgRatePerSec: 10,
        status: "NOMINAL"
      }
    ];

    const graph = computeTopologyGraph(threads, links);
    assert.equal(graph.edges.length, 6);

    const byId = new Map(graph.edges.map((e) => [e.id, e]));
    assert.equal(byId.get("ipc-brake-broker").edgeSeverity, "critical");
    assert.equal(byId.get("ipc-lidar-broker").edgeSeverity, "warning");
    // Connected to boosted ipc_broker (104) with latency < 2000 us -> boosted
    assert.equal(byId.get("ipc-can-broker").edgeSeverity, "boosted");
    assert.equal(graph.summary.criticalCount, 1);
    assert.equal(graph.summary.degradedCount, 1);
    assert.equal(graph.summary.maxLatencyUs, 9600);

    for (const edge of graph.edges) {
      assert.match(edge.d, /^M\s+-?\d+(\.\d+)?\s+-?\d+(\.\d+)?\s+C\s+/);
      assert.ok(Number.isFinite(edge.labelX));
      assert.ok(Number.isFinite(edge.labelY));
    }
  });

  it("emits blockedArcs during MUTEX_CONTENTION when no direct ipcLink connects blocked pair", () => {
    const threads = makeThreads({
      102: { state: "STATE_MUTEX", blockedOnPid: 106 },
      106: { state: "STATE_RUNNING" }
    });
    const graph = computeTopologyGraph(threads, makeLinks());

    assert.equal(graph.blockedArcs.length, 1);
    assert.equal(graph.blockedArcs[0].fromPid, 102);
    assert.equal(graph.blockedArcs[0].toPid, 106);
    assert.equal(graph.blockedArcs[0].reason, "MUTEX WAIT");
    assert.equal(graph.blockedArcs[0].severity, "critical");
    assert.match(graph.blockedArcs[0].d, /^M\s+/);

    // If brake_ctrl (101) blocks on ipc_broker (104), ipc-brake-broker already connects them -> no duplicate arc
    const prioInvThreads = makeThreads({
      101: { state: "STATE_REPLY", blockedOnPid: 104 }
    });
    const prioGraph = computeTopologyGraph(prioInvThreads, makeLinks());
    assert.equal(prioGraph.blockedArcs.length, 0);
  });

  it("aggregates incoming, outgoing, connectedPids, msgRate, and worstLatencyUs in getNodeIpcSummary", () => {
    const graph = computeTopologyGraph(makeThreads(), makeLinks());
    const brokerSummary = getNodeIpcSummary(104, graph.edges, graph.nodes);

    assert.equal(brokerSummary.incoming.length, 3);
    assert.equal(brokerSummary.outgoing.length, 3);
    assert.deepEqual(brokerSummary.connectedPids.sort((a, b) => a - b), [
      101,
      102,
      103,
      105,
      106,
      107
    ]);
    assert.equal(brokerSummary.totalMsgRatePerSec, 2630);
    assert.equal(brokerSummary.worstLatencyUs, 38);
  });
});
