import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  QNX_POLICY_META,
  QNX_STATE_META,
  computePriorityDelta,
  filterAndSortThreads,
  resolveBlockedTarget
} from "../src/utils/threadFormatters.js";

const SAMPLE_THREADS = [
  {
    pid: 101,
    tid: 1,
    name: "brake_ctrl",
    policy: "SCHED_FIFO",
    basePriority: 60,
    effectivePriority: 60,
    priorityBoosted: false,
    state: "STATE_REPLY",
    blockedOnPid: 104,
    cpuCore: 0,
    cpuPercent: 6.4,
    stackUsedKb: 48
  },
  {
    pid: 102,
    tid: 1,
    name: "lidar_fusion",
    policy: "SCHED_FIFO",
    basePriority: 48,
    effectivePriority: 48,
    priorityBoosted: false,
    state: "STATE_MUTEX",
    blockedOnPid: 106,
    cpuCore: 1,
    cpuPercent: 1.5,
    stackUsedKb: 128
  },
  {
    pid: 104,
    tid: 1,
    name: "ipc_broker",
    policy: "SCHED_FIFO",
    basePriority: 20,
    effectivePriority: 60,
    priorityBoosted: true,
    state: "STATE_RUNNING",
    blockedOnPid: null,
    cpuCore: 0,
    cpuPercent: 35.2,
    stackUsedKb: 64
  },
  {
    pid: 105,
    tid: 1,
    name: "slog2_daemon",
    policy: "SCHED_RR",
    basePriority: 18,
    effectivePriority: 18,
    priorityBoosted: false,
    state: "STATE_RECEIVE",
    blockedOnPid: null,
    cpuCore: 3,
    cpuPercent: 5.2,
    stackUsedKb: 42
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
    cpuPercent: 7.2,
    stackUsedKb: 68
  },
  {
    pid: 107,
    tid: 1,
    name: "cluster_ui",
    policy: "SCHED_OTHER",
    basePriority: 10,
    effectivePriority: 10,
    priorityBoosted: false,
    state: "STATE_READY",
    blockedOnPid: null,
    cpuCore: 3,
    cpuPercent: 21.7,
    stackUsedKb: 96
  }
];

describe("threadFormatters - QNX State Metadata, Filtering & Sorting", () => {
  it("maps all 7 authentic QNX 8.0 thread states and 4 policies", () => {
    const expectedStates = [
      "STATE_RUNNING",
      "STATE_READY",
      "STATE_RECEIVE",
      "STATE_REPLY",
      "STATE_SEND",
      "STATE_MUTEX",
      "STATE_NANOSLEEP"
    ];
    assert.deepEqual(Object.keys(QNX_STATE_META).sort(), expectedStates.slice().sort());
    for (const key of expectedStates) {
      const meta = QNX_STATE_META[key];
      assert.equal(typeof meta.shortLabel, "string");
      assert.equal(typeof meta.variant, "string");
      assert.equal(typeof meta.description, "string");
      assert.ok(meta.description.length > 0);
    }
    assert.equal(QNX_STATE_META.STATE_RUNNING.variant, "nominal");
    assert.equal(QNX_STATE_META.STATE_READY.variant, "info");
    assert.equal(QNX_STATE_META.STATE_RECEIVE.variant, "neutral");
    assert.equal(QNX_STATE_META.STATE_NANOSLEEP.variant, "neutral");
    assert.equal(QNX_STATE_META.STATE_SEND.variant, "info");
    assert.equal(QNX_STATE_META.STATE_REPLY.variant, "warning");
    assert.equal(QNX_STATE_META.STATE_MUTEX.variant, "critical");

    const expectedPolicies = ["SCHED_FIFO", "SCHED_RR", "SCHED_SPORADIC", "SCHED_OTHER"];
    assert.deepEqual(Object.keys(QNX_POLICY_META).sort(), expectedPolicies.slice().sort());
  });

  it("computes priority inheritance deltas accurately", () => {
    assert.equal(computePriorityDelta(SAMPLE_THREADS[0]), 0);
    assert.equal(computePriorityDelta(SAMPLE_THREADS[2]), 40);
    assert.equal(computePriorityDelta(null), 0);
  });

  it("resolves blockedOnPid targets safely for null, known PID, and unknown PID", () => {
    assert.equal(resolveBlockedTarget(null, SAMPLE_THREADS), null);
    assert.deepEqual(resolveBlockedTarget(104, SAMPLE_THREADS), {
      pid: 104,
      name: "ipc_broker"
    });
    assert.deepEqual(resolveBlockedTarget(999, SAMPLE_THREADS), {
      pid: 999,
      name: "unknown"
    });
  });

  it("filters by name, PID, policy, and handles regex metacharacters safely as plain text", () => {
    const byName = filterAndSortThreads(SAMPLE_THREADS, { query: "BRAKE" });
    assert.deepEqual(
      byName.map((t) => t.pid),
      [101]
    );

    const byPid = filterAndSortThreads(SAMPLE_THREADS, { query: "104" });
    assert.deepEqual(
      byPid.map((t) => t.pid),
      [104]
    );

    const byPolicy = filterAndSortThreads(SAMPLE_THREADS, { query: "sporadic" });
    assert.deepEqual(
      byPolicy.map((t) => t.pid),
      [106]
    );

    // Special regex characters must be treated literally without throwing or matching all
    const regexChars = filterAndSortThreads(SAMPLE_THREADS, { query: ".*" });
    assert.equal(regexChars.length, 0);

    const unclosedParen = filterAndSortThreads(SAMPLE_THREADS, { query: "((([a-z+" });
    assert.equal(unclosedParen.length, 0);
  });

  it("applies CRITICAL_STATE, SCHED_FIFO, and BOOSTED filter modes", () => {
    const critical = filterAndSortThreads(SAMPLE_THREADS, {
      filterMode: "CRITICAL_STATE"
    });
    assert.deepEqual(
      critical.map((t) => t.pid),
      [101, 104, 102]
    );

    const fifo = filterAndSortThreads(SAMPLE_THREADS, {
      filterMode: "SCHED_FIFO"
    });
    assert.deepEqual(
      fifo.map((t) => t.pid),
      [101, 104, 102]
    );

    const boosted = filterAndSortThreads(SAMPLE_THREADS, {
      filterMode: "BOOSTED"
    });
    assert.deepEqual(
      boosted.map((t) => t.pid),
      [104]
    );
  });

  it("sorts deterministically with PID tie-breaker", () => {
    // Both pid 101 and pid 104 have effectivePriority 60; tie-breaker orders 101 before 104
    const byPriorityDesc = filterAndSortThreads(SAMPLE_THREADS, {
      sortBy: "effectivePriority",
      sortDir: "desc"
    });
    assert.deepEqual(
      byPriorityDesc.map((t) => t.pid),
      [101, 104, 102, 105, 106, 107]
    );

    const byCpuDesc = filterAndSortThreads(SAMPLE_THREADS, {
      sortBy: "cpuPercent",
      sortDir: "desc"
    });
    assert.equal(byCpuDesc[0].pid, 104);
    assert.equal(byCpuDesc[byCpuDesc.length - 1].pid, 102);

    const byNameAsc = filterAndSortThreads(SAMPLE_THREADS, {
      sortBy: "name",
      sortDir: "asc"
    });
    assert.equal(byNameAsc[0].name, "brake_ctrl");
    assert.equal(byNameAsc[byNameAsc.length - 1].name, "telemetry_sync");
  });
});
