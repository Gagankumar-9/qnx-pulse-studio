import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_COMMANDS,
  ALLOWED_MODES,
  ALLOWED_QNX_STATES,
  parseServerMessage,
  validateOutgoingCommand
} from "../src/utils/telemetryGuard.js";

function makeValidFrame(overrides = {}) {
  return {
    timestamp: "2026-12-12T13:06:34.000Z",
    sequenceId: 42,
    nodeName: "qnx8-adas-ecu01",
    arch: "x86_64",
    cpuCores: 4,
    qnxVersion: "8.0.0",
    mode: "NORMAL",
    modeElapsedMs: 500,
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
        cpuPercent: 11.2,
        stackUsedKb: 52
      }
    ],
    ipcLinks: [
      {
        id: "ipc-brake-broker",
        fromPid: 101,
        toPid: 104,
        channel: "/dev/qnxpulse/brake",
        mechanism: "MsgSend/MsgReceive",
        latencyUs: 20,
        jitterUs: 3,
        msgRatePerSec: 1000,
        status: "NOMINAL"
      }
    ],
    alerts: [],
    metrics: {
      p50LatencyUs: 22,
      p95LatencyUs: 35,
      p99LatencyUs: 39,
      maxLatencyUs: 41,
      contextSwitchesPerSec: 4300,
      cpuLoadAvg: 1.18
    },
    ...overrides
  };
}

describe("telemetryGuard - Zero-Trust Schema & Command Guard", () => {
  it("exports frozen allowlist constants", () => {
    assert.ok(Object.isFrozen(ALLOWED_COMMANDS));
    assert.ok(Object.isFrozen(ALLOWED_MODES));
    assert.ok(Object.isFrozen(ALLOWED_QNX_STATES));
    assert.equal(ALLOWED_COMMANDS.length, 4);
    assert.equal(ALLOWED_MODES.length, 4);
    assert.equal(ALLOWED_QNX_STATES.length, 7);
  });

  it("parses valid NORMAL telemetry frame", () => {
    const raw = JSON.stringify(makeValidFrame());
    const result = parseServerMessage(raw);
    assert.equal(result.kind, "frame");
    assert.equal(result.frame.sequenceId, 42);
    assert.equal(result.frame.mode, "NORMAL");
    assert.equal(result.frame.threads.length, 2);
    assert.equal(result.frame.metrics.p99LatencyUs, 39);
  });

  it("parses valid PRIORITY_INVERSION frame with boosted ipc_broker and CRITICAL alert", () => {
    const frame = makeValidFrame({
      mode: "PRIORITY_INVERSION",
      modeElapsedMs: 2600,
      threads: [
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
          cpuPercent: 34.8,
          stackUsedKb: 64
        }
      ],
      alerts: [
        {
          id: "alert-prio-inv-1",
          severity: "CRITICAL",
          code: "QNX_PRIO_INV_01",
          title: "Priority Inversion Mitigated via QNX Priority Inheritance",
          detail: "Boosted ipc_broker effectivePriority from 20 to 60.",
          affectedPids: [101, 104],
          remediation: "Configure PTHREAD_PRIO_INHERIT on resource manager mutexes.",
          timestamp: "2026-12-12T13:06:36.600Z"
        }
      ],
      metrics: {
        p50LatencyUs: 42,
        p95LatencyUs: 388,
        p99LatencyUs: 388,
        maxLatencyUs: 388,
        contextSwitchesPerSec: 6800,
        cpuLoadAvg: 1.32
      }
    });

    const result = parseServerMessage(JSON.stringify(frame));
    assert.equal(result.kind, "frame");
    assert.equal(result.frame.mode, "PRIORITY_INVERSION");
    const broker = result.frame.threads.find((t) => t.name === "ipc_broker");
    assert.equal(broker.priorityBoosted, true);
    assert.equal(broker.effectivePriority, 60);
    assert.equal(result.frame.alerts[0].code, "QNX_PRIO_INV_01");
  });

  it("parses structured server RATE_LIMITED feedback and ok acknowledgements", () => {
    const rateLimited = parseServerMessage(
      JSON.stringify({
        ok: false,
        errorCode: "RATE_LIMITED",
        message: "Command rate limit exceeded."
      })
    );
    assert.equal(rateLimited.kind, "feedback");
    assert.equal(rateLimited.payload.ok, false);
    assert.equal(rateLimited.payload.errorCode, "RATE_LIMITED");

    const ack = parseServerMessage(JSON.stringify({ ok: true, message: "Applied" }));
    assert.equal(ack.kind, "feedback");
    assert.equal(ack.payload.ok, true);
  });

  it("rejects malformed JSON, non-string inputs, prototype pollution, unknown QNX states, NaN/null metrics, and missing arrays", () => {
    const invalidInputs = [
      null,
      123,
      "{bad json",
      "[]",
      '{"__proto__":{"polluted":true}}',
      JSON.stringify(makeValidFrame({ mode: "BOGUS_MODE" })),
      JSON.stringify({
        ...makeValidFrame(),
        threads: [
          {
            ...makeValidFrame().threads[0],
            state: "STATE_LINUX_SLEEP"
          }
        ]
      }),
      // NaN serializes to null in JSON; both non-numeric and NaN-equivalent metrics must fail
      JSON.stringify({
        ...makeValidFrame(),
        metrics: {
          ...makeValidFrame().metrics,
          p99LatencyUs: Number.NaN
        }
      }),
      JSON.stringify({
        ...makeValidFrame(),
        metrics: {
          ...makeValidFrame().metrics,
          p50LatencyUs: "NaN"
        }
      }),
      (() => {
        const f = makeValidFrame();
        delete f.threads;
        return JSON.stringify(f);
      })(),
      (() => {
        const f = makeValidFrame();
        delete f.ipcLinks;
        return JSON.stringify(f);
      })(),
      (() => {
        const f = makeValidFrame();
        delete f.alerts;
        return JSON.stringify(f);
      })()
    ];

    for (const input of invalidInputs) {
      const res = parseServerMessage(input);
      assert.equal(res.kind, "invalid");
      assert.equal(typeof res.reason, "string");
      assert.ok(res.reason.length > 0);
    }
  });

  it("enforces validateOutgoingCommand allowlist strictly", () => {
    for (const cmd of ALLOWED_COMMANDS) {
      assert.equal(validateOutgoingCommand(cmd), true);
    }
    assert.equal(validateOutgoingCommand("DROP_ALL"), false);
    assert.equal(validateOutgoingCommand(""), false);
    assert.equal(validateOutgoingCommand("__proto__"), false);
    assert.equal(validateOutgoingCommand(null), false);
    assert.equal(validateOutgoingCommand(42), false);
    assert.equal(validateOutgoingCommand({ action: "RESET" }), false);
  });
});
