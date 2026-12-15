import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FAULT_DURATIONS_MS,
  buildKernelExplanation
} from "../src/utils/kernelExplainer.js";

function makeBaseFrame(overrides = {}) {
  return {
    timestamp: "2026-12-12T13:06:34.000Z",
    sequenceId: 10,
    nodeName: "qnx8-adas-ecu01",
    arch: "x86_64",
    cpuCores: 4,
    qnxVersion: "8.0.0",
    mode: "NORMAL",
    modeElapsedMs: 0,
    threads: [
      {
        pid: 101,
        tid: 1,
        name: "brake_ctrl",
        policy: "SCHED_FIFO",
        basePriority: 60,
        effectivePriority: 60,
        priorityBoosted: false,
        state: "STATE_RUNNING",
        blockedOnPid: null,
        cpuCore: 0,
        cpuPercent: 18.4,
        stackUsedKb: 44
      },
      {
        pid: 102,
        tid: 1,
        name: "lidar_fusion",
        policy: "SCHED_FIFO",
        basePriority: 48,
        effectivePriority: 48,
        priorityBoosted: false,
        state: "STATE_RUNNING",
        blockedOnPid: null,
        cpuCore: 1,
        cpuPercent: 42.6,
        stackUsedKb: 128
      },
      {
        pid: 103,
        tid: 1,
        name: "can_bus_drv",
        policy: "SCHED_FIFO",
        basePriority: 38,
        effectivePriority: 38,
        priorityBoosted: false,
        state: "STATE_RUNNING",
        blockedOnPid: null,
        cpuCore: 2,
        cpuPercent: 14.2,
        stackUsedKb: 36
      },
      {
        pid: 104,
        tid: 1,
        name: "ipc_broker",
        policy: "SCHED_FIFO",
        basePriority: 20,
        effectivePriority: 20,
        priorityBoosted: false,
        state: "STATE_RECEIVE",
        blockedOnPid: null,
        cpuCore: 0,
        cpuPercent: 11.8,
        stackUsedKb: 52
      },
      {
        pid: 106,
        tid: 1,
        name: "telemetry_sync",
        policy: "SCHED_SPORADIC",
        basePriority: 15,
        effectivePriority: 15,
        priorityBoosted: false,
        state: "STATE_NANOSLEEP",
        blockedOnPid: null,
        cpuCore: 2,
        cpuPercent: 6.1,
        stackUsedKb: 64
      }
    ],
    ipcLinks: [],
    alerts: [],
    metrics: {
      p50LatencyUs: 22,
      p95LatencyUs: 34,
      p99LatencyUs: 39,
      maxLatencyUs: 41,
      contextSwitchesPerSec: 4300,
      cpuLoadAvg: 1.2
    },
    ...overrides
  };
}

describe("kernelExplainer - QNX 8.0 Fault Briefing Builder", () => {
  it("exports frozen FAULT_DURATIONS_MS constants", () => {
    assert.ok(Object.isFrozen(FAULT_DURATIONS_MS));
    assert.equal(FAULT_DURATIONS_MS.PRIORITY_INVERSION, 6000);
    assert.equal(FAULT_DURATIONS_MS.MUTEX_CONTENTION, 5000);
    assert.equal(FAULT_DURATIONS_MS.DEADLINE_OVERRUN, 5000);
  });

  it("handles null and undefined frames safely with STANDBY fallback", () => {
    const nullResult = buildKernelExplanation(null);
    assert.equal(nullResult.mode, "STANDBY");
    assert.equal(nullResult.phaseCode, "OFFLINE");
    assert.equal(nullResult.phaseLabel, "STANDBY");
    assert.equal(nullResult.severity, "neutral");
    assert.equal(nullResult.progressPercent, 0);
    assert.deepEqual(nullResult.affectedThreads, []);

    const undefResult = buildKernelExplanation(undefined);
    assert.equal(undefResult.mode, "STANDBY");
  });

  it("builds nominal summary in NORMAL mode", () => {
    const res = buildKernelExplanation(makeBaseFrame());
    assert.equal(res.mode, "NORMAL");
    assert.equal(res.severity, "nominal");
    assert.equal(res.phaseLabel, "NOMINAL");
    assert.match(res.plainEnglish, /SCHED_FIFO/);
    assert.match(res.plainEnglish, /22 us/);
    assert.match(res.plainEnglish, /39 us/);
    assert.equal(res.affectedThreads.length, 4);
    assert.equal(res.progressPercent, 0);
  });

  it("diagnoses PRIORITY_INVERSION Phase 1 (pre-boost) as critical UNMITIGATED INVERSION", () => {
    const base = makeBaseFrame();
    const threads = base.threads.map((t) => {
      if (t.name === "brake_ctrl") {
        return { ...t, state: "STATE_REPLY", blockedOnPid: 104 };
      }
      if (t.name === "ipc_broker") {
        return { ...t, state: "STATE_READY", priorityBoosted: false, effectivePriority: 20 };
      }
      return t;
    });

    const res = buildKernelExplanation(
      makeBaseFrame({
        mode: "PRIORITY_INVERSION",
        modeElapsedMs: 1200,
        threads,
        metrics: { ...base.metrics, p99LatencyUs: 10400, maxLatencyUs: 10800 }
      })
    );

    assert.equal(res.severity, "critical");
    assert.equal(res.phaseLabel, "UNMITIGATED INVERSION");
    assert.match(res.plainEnglish, /brake_ctrl/);
    assert.match(res.plainEnglish, /ipc_broker/);
    assert.equal(res.totalDurationMs, 6000);
    assert.equal(res.progressPercent, 20);
    assert.deepEqual(
      res.affectedThreads.map((t) => t.pid),
      [101, 104]
    );
  });

  it("diagnoses PRIORITY_INVERSION Phase 2 (priorityBoosted) as boosted PRIORITY INHERITANCE ACTIVE", () => {
    const base = makeBaseFrame();
    const threads = base.threads.map((t) => {
      if (t.name === "brake_ctrl") {
        return { ...t, state: "STATE_REPLY", blockedOnPid: 104 };
      }
      if (t.name === "ipc_broker") {
        return { ...t, state: "STATE_RUNNING", priorityBoosted: true, effectivePriority: 60 };
      }
      return t;
    });

    const res = buildKernelExplanation(
      makeBaseFrame({
        mode: "PRIORITY_INVERSION",
        modeElapsedMs: 3000,
        threads
      })
    );

    assert.equal(res.severity, "boosted");
    assert.equal(res.phaseLabel, "PRIORITY INHERITANCE ACTIVE");
    assert.match(res.plainEnglish, /20 -> 60/);
    assert.deepEqual(res.apiRefs, [
      "ChannelCreate()",
      "_NTO_CHF_FIXED_PRIORITY",
      "MsgSend()",
      "PTHREAD_PRIO_INHERIT"
    ]);
    assert.equal(res.progressPercent, 50);
  });

  it("diagnoses MUTEX_CONTENTION and DEADLINE_OVERRUN modes and clamps progressPercent to 0..100", () => {
    const mutexRes = buildKernelExplanation(
      makeBaseFrame({
        mode: "MUTEX_CONTENTION",
        modeElapsedMs: -500
      })
    );
    assert.equal(mutexRes.severity, "warning");
    assert.equal(mutexRes.phaseLabel, "MUTEX CONTENTION");
    assert.match(mutexRes.remediation, /PTHREAD_PRIO_INHERIT/);
    assert.equal(mutexRes.elapsedMs, 0);
    assert.equal(mutexRes.progressPercent, 0);

    const deadlineRes = buildKernelExplanation(
      makeBaseFrame({
        mode: "DEADLINE_OVERRUN",
        modeElapsedMs: 99999,
        metrics: { p50LatencyUs: 600, p95LatencyUs: 4100, p99LatencyUs: 5400, maxLatencyUs: 5600, contextSwitchesPerSec: 14500, cpuLoadAvg: 2.1 }
      })
    );
    assert.equal(deadlineRes.severity, "warning");
    assert.equal(deadlineRes.phaseLabel, "DEADLINE OVERRUN");
    assert.match(deadlineRes.remediation, /ThreadCtl\(_NTO_TCTL_RUNMASK\)/);
    assert.equal(deadlineRes.totalDurationMs, 5000);
    assert.equal(deadlineRes.progressPercent, 100);
  });
});
