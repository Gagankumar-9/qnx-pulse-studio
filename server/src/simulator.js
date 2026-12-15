export const THREAD_STATES = Object.freeze({
  RUNNING: "STATE_RUNNING",
  READY: "STATE_READY",
  RECEIVE: "STATE_RECEIVE",
  REPLY: "STATE_REPLY",
  SEND: "STATE_SEND",
  MUTEX: "STATE_MUTEX",
  NANOSLEEP: "STATE_NANOSLEEP"
});

export const KERNEL_MODES = Object.freeze({
  NORMAL: "NORMAL",
  PRIORITY_INVERSION: "PRIORITY_INVERSION",
  MUTEX_CONTENTION: "MUTEX_CONTENTION",
  DEADLINE_OVERRUN: "DEADLINE_OVERRUN"
});

const MODE_DURATIONS_MS = Object.freeze({
  [KERNEL_MODES.PRIORITY_INVERSION]: 6000,
  [KERNEL_MODES.MUTEX_CONTENTION]: 5000,
  [KERNEL_MODES.DEADLINE_OVERRUN]: 5000
});

const PRIORITY_INHERITANCE_TRIGGER_MS = 2500;

const BASE_THREADS = Object.freeze([
  Object.freeze({
    pid: 101,
    tid: 1,
    name: "brake_ctrl",
    policy: "SCHED_FIFO",
    basePriority: 60,
    cpuCore: 0,
    baseCpuPercent: 18.4,
    baseStackKb: 44
  }),
  Object.freeze({
    pid: 102,
    tid: 1,
    name: "lidar_fusion",
    policy: "SCHED_FIFO",
    basePriority: 48,
    cpuCore: 1,
    baseCpuPercent: 42.6,
    baseStackKb: 128
  }),
  Object.freeze({
    pid: 103,
    tid: 1,
    name: "can_bus_drv",
    policy: "SCHED_FIFO",
    basePriority: 38,
    cpuCore: 2,
    baseCpuPercent: 14.2,
    baseStackKb: 36
  }),
  Object.freeze({
    pid: 104,
    tid: 1,
    name: "ipc_broker",
    policy: "SCHED_FIFO",
    basePriority: 20,
    cpuCore: 0,
    baseCpuPercent: 11.8,
    baseStackKb: 52
  }),
  Object.freeze({
    pid: 105,
    tid: 1,
    name: "slog2_daemon",
    policy: "SCHED_RR",
    basePriority: 18,
    cpuCore: 3,
    baseCpuPercent: 4.5,
    baseStackKb: 40
  }),
  Object.freeze({
    pid: 106,
    tid: 1,
    name: "telemetry_sync",
    policy: "SCHED_SPORADIC",
    basePriority: 15,
    cpuCore: 2,
    baseCpuPercent: 6.1,
    baseStackKb: 64
  }),
  Object.freeze({
    pid: 107,
    tid: 1,
    name: "cluster_ui",
    policy: "SCHED_OTHER",
    basePriority: 10,
    cpuCore: 3,
    baseCpuPercent: 22.0,
    baseStackKb: 96
  })
]);

const BASE_IPC_LINKS = Object.freeze([
  Object.freeze({
    id: "ipc-brake-broker",
    fromPid: 101,
    toPid: 104,
    channel: "/dev/qnxpulse/brake",
    mechanism: "MsgSend/MsgReceive",
    baseLatencyUs: 16,
    baseRatePerSec: 1000
  }),
  Object.freeze({
    id: "ipc-lidar-broker",
    fromPid: 102,
    toPid: 104,
    channel: "/dev/qnxpulse/lidar",
    mechanism: "MsgSend/MsgReceive",
    baseLatencyUs: 24,
    baseRatePerSec: 400
  }),
  Object.freeze({
    id: "ipc-can-broker",
    fromPid: 103,
    toPid: 104,
    channel: "/dev/qnxpulse/canfd",
    mechanism: "MsgSend/MsgReceive",
    baseLatencyUs: 21,
    baseRatePerSec: 800
  }),
  Object.freeze({
    id: "ipc-broker-slog2",
    fromPid: 104,
    toPid: 105,
    channel: "/dev/slog2",
    mechanism: "MsgSend/MsgReceive",
    baseLatencyUs: 29,
    baseRatePerSec: 250
  }),
  Object.freeze({
    id: "ipc-broker-sync",
    fromPid: 104,
    toPid: 106,
    channel: "/dev/qnxpulse/uplink",
    mechanism: "MsgSend/MsgReceive",
    baseLatencyUs: 34,
    baseRatePerSec: 120
  }),
  Object.freeze({
    id: "ipc-broker-ui",
    fromPid: 104,
    toPid: 107,
    channel: "/dev/qnxpulse/cluster",
    mechanism: "MsgSend/MsgReceive",
    baseLatencyUs: 38,
    baseRatePerSec: 60
  })
]);

/**
 * Deterministic waveform in [0, 1] derived from sequenceId and channel index.
 */
function deterministicWave(seq, offset = 0) {
  const rad = (seq * 0.73 + offset * 1.37);
  return (Math.sin(rad) + 1) * 0.5;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Deterministic QNX 8.0 Neutrino microkernel telemetry simulator.
 */
export class QnxKernelSimulator {
  constructor({ nowFn = () => Date.now() } = {}) {
    this._nowFn = nowFn;
    this._sequenceId = 0;
    this._mode = KERNEL_MODES.NORMAL;
    this._modeStartedAtMs = this._nowFn();
  }

  /**
   * Apply a validated control action to the kernel simulator.
   */
  applyAction(action) {
    const now = this._nowFn();
    switch (action) {
      case "INJECT_PRIORITY_INVERSION":
        this._mode = KERNEL_MODES.PRIORITY_INVERSION;
        this._modeStartedAtMs = now;
        break;
      case "INJECT_MUTEX_CONTENTION":
        this._mode = KERNEL_MODES.MUTEX_CONTENTION;
        this._modeStartedAtMs = now;
        break;
      case "INJECT_DEADLINE_OVERRUN":
        this._mode = KERNEL_MODES.DEADLINE_OVERRUN;
        this._modeStartedAtMs = now;
        break;
      case "RESET":
        this._mode = KERNEL_MODES.NORMAL;
        this._modeStartedAtMs = now;
        break;
      default:
        throw new Error(`Unsupported simulator action: ${String(action)}`);
    }
  }

  get mode() {
    return this._mode;
  }

  /**
   * Advance sequence counter and generate a structured telemetry frame.
   */
  nextFrame() {
    const now = this._nowFn();
    let modeElapsedMs = Math.max(0, now - this._modeStartedAtMs);

    const maxDuration = MODE_DURATIONS_MS[this._mode];
    if (maxDuration !== undefined && modeElapsedMs >= maxDuration) {
      this._mode = KERNEL_MODES.NORMAL;
      this._modeStartedAtMs = now;
      modeElapsedMs = 0;
    }

    this._sequenceId += 1;
    const seq = this._sequenceId;
    const timestamp = new Date(now).toISOString();

    const { threads, ipcLinks, alerts, metrics } = this._buildSnapshot(
      seq,
      modeElapsedMs,
      timestamp
    );

    return {
      timestamp,
      sequenceId: seq,
      nodeName: "qnx8-adas-ecu01",
      arch: "x86_64",
      cpuCores: 4,
      qnxVersion: "8.0.0",
      mode: this._mode,
      modeElapsedMs,
      threads,
      ipcLinks,
      alerts,
      metrics
    };
  }

  _buildSnapshot(seq, modeElapsedMs, timestamp) {
    const mode = this._mode;
    const prioInherited =
      mode === KERNEL_MODES.PRIORITY_INVERSION &&
      modeElapsedMs >= PRIORITY_INHERITANCE_TRIGGER_MS;

    const threads = BASE_THREADS.map((base, idx) =>
      this._computeThreadState(base, idx, seq, mode, modeElapsedMs, prioInherited)
    );

    const ipcLinks = BASE_IPC_LINKS.map((link, idx) =>
      this._computeIpcLink(link, idx, seq, mode, modeElapsedMs, prioInherited)
    );

    const alerts = this._buildAlerts(mode, modeElapsedMs, prioInherited, timestamp);
    const metrics = this._computeMetrics(seq, mode, modeElapsedMs, prioInherited, ipcLinks, threads);

    return { threads, ipcLinks, alerts, metrics };
  }

  _computeThreadState(base, idx, seq, mode, modeElapsedMs, prioInherited) {
    const wave = deterministicWave(seq, idx);
    let effectivePriority = base.basePriority;
    let priorityBoosted = false;
    let state = THREAD_STATES.RUNNING;
    let blockedOnPid = null;
    let cpuPercent = base.baseCpuPercent + (wave - 0.5) * 2.4;
    let stackUsedKb = base.baseStackKb + Math.round(wave * 4);

    if (mode === KERNEL_MODES.NORMAL) {
      if (base.pid === 101) {
        state = seq % 3 === 0 ? THREAD_STATES.NANOSLEEP : THREAD_STATES.RUNNING;
      } else if (base.pid === 103) {
        state = seq % 4 === 0 ? THREAD_STATES.RECEIVE : THREAD_STATES.RUNNING;
      } else if (base.pid === 104 || base.pid === 105) {
        state = THREAD_STATES.RECEIVE;
      } else if (base.pid === 106) {
        state = THREAD_STATES.NANOSLEEP;
      }
    } else if (mode === KERNEL_MODES.PRIORITY_INVERSION) {
      if (!prioInherited) {
        if (base.pid === 101) {
          state = THREAD_STATES.REPLY;
          blockedOnPid = 104;
          cpuPercent = 1.2;
        } else if (base.pid === 102 || base.pid === 103) {
          state = THREAD_STATES.RUNNING;
          cpuPercent = base.pid === 102 ? 84.0 + wave * 6 : 62.0 + wave * 5;
        } else if (base.pid === 104) {
          state = THREAD_STATES.READY;
          cpuPercent = 0.8;
        } else if (base.pid === 105) {
          state = THREAD_STATES.RECEIVE;
        } else if (base.pid === 106) {
          state = THREAD_STATES.NANOSLEEP;
        } else if (base.pid === 107) {
          state = THREAD_STATES.READY;
          cpuPercent = 2.0;
        }
      } else {
        if (base.pid === 104) {
          effectivePriority = 60;
          priorityBoosted = true;
          state = THREAD_STATES.RUNNING;
          cpuPercent = 34.5 + wave * 4;
          stackUsedKb = base.baseStackKb + 12;
        } else if (base.pid === 101) {
          const drained = modeElapsedMs >= PRIORITY_INHERITANCE_TRIGGER_MS + 1000;
          state = drained ? THREAD_STATES.RUNNING : THREAD_STATES.REPLY;
          blockedOnPid = drained ? null : 104;
          cpuPercent = drained ? base.baseCpuPercent : 6.4;
        } else if (base.pid === 105) {
          state = THREAD_STATES.RECEIVE;
        } else if (base.pid === 106) {
          state = THREAD_STATES.NANOSLEEP;
        }
      }
    } else if (mode === KERNEL_MODES.MUTEX_CONTENTION) {
      if (base.pid === 102) {
        state = THREAD_STATES.MUTEX;
        blockedOnPid = 106;
        cpuPercent = 1.5;
      } else if (base.pid === 106) {
        state = THREAD_STATES.RUNNING;
        cpuPercent = 48.0 + wave * 6;
      } else if (base.pid === 104 || base.pid === 105) {
        state = THREAD_STATES.RECEIVE;
      }
    } else if (mode === KERNEL_MODES.DEADLINE_OVERRUN) {
      if (base.pid === 103) {
        state = THREAD_STATES.RUNNING;
        cpuPercent = 91.0 + wave * 6;
        stackUsedKb = base.baseStackKb + 18;
      } else if (base.pid === 106) {
        state = THREAD_STATES.READY;
        cpuPercent = 1.8;
      } else if (base.pid === 104 || base.pid === 105) {
        state = THREAD_STATES.RECEIVE;
      }
    }

    return {
      pid: base.pid,
      tid: base.tid,
      name: base.name,
      policy: base.policy,
      basePriority: base.basePriority,
      effectivePriority,
      priorityBoosted,
      state,
      blockedOnPid,
      cpuCore: base.cpuCore,
      cpuPercent: round1(clamp(cpuPercent, 0.2, 99.5)),
      stackUsedKb
    };
  }

  _computeIpcLink(link, idx, seq, mode, modeElapsedMs, prioInherited) {
    const wave = deterministicWave(seq, idx + 10);
    let latencyUs = link.baseLatencyUs + Math.round((wave - 0.5) * 8);
    latencyUs = clamp(latencyUs, 14, 42);
    let jitterUs = Math.round(1 + wave * 4.5);
    let msgRatePerSec = Math.round(link.baseRatePerSec * (0.96 + wave * 0.08));
    let status = "NOMINAL";

    if (mode === KERNEL_MODES.PRIORITY_INVERSION) {
      if (!prioInherited) {
        if (link.fromPid === 101 || link.toPid === 104) {
          if (link.id === "ipc-brake-broker") {
            latencyUs = Math.round(8800 + wave * 2600);
            jitterUs = Math.round(920 + wave * 480);
            msgRatePerSec = Math.round(link.baseRatePerSec * 0.18);
            status = "CRITICAL";
          } else {
            latencyUs = Math.round(1400 + wave * 1200);
            jitterUs = Math.round(180 + wave * 120);
            status = "DEGRADED";
          }
        }
      } else {
        const recoveryRatio = clamp(
          (modeElapsedMs - PRIORITY_INHERITANCE_TRIGGER_MS) / 1200,
          0,
          1
        );
        if (link.id === "ipc-brake-broker") {
          latencyUs = Math.round(420 * (1 - recoveryRatio) + (22 + wave * 14) * recoveryRatio);
          jitterUs = Math.round(65 * (1 - recoveryRatio) + (2 + wave * 3) * recoveryRatio);
          status = recoveryRatio >= 0.85 ? "NOMINAL" : "DEGRADED";
        } else {
          latencyUs = clamp(Math.round(link.baseLatencyUs + (1 - recoveryRatio) * 18), 14, 42);
          jitterUs = Math.round(2 + wave * 3);
        }
      }
    } else if (mode === KERNEL_MODES.MUTEX_CONTENTION) {
      if (link.id === "ipc-lidar-broker" || link.id === "ipc-broker-sync") {
        latencyUs = Math.round(1900 + wave * 1400);
        jitterUs = Math.round(240 + wave * 150);
        msgRatePerSec = Math.round(link.baseRatePerSec * 0.42);
        status = "DEGRADED";
      }
    } else if (mode === KERNEL_MODES.DEADLINE_OVERRUN) {
      if (link.id === "ipc-can-broker") {
        latencyUs = Math.round(4600 + wave * 1100);
        jitterUs = Math.round(520 + wave * 260);
        msgRatePerSec = Math.round(link.baseRatePerSec * 2.4);
        status = "DEGRADED";
      }
    }

    return {
      id: link.id,
      fromPid: link.fromPid,
      toPid: link.toPid,
      channel: link.channel,
      mechanism: link.mechanism,
      latencyUs,
      jitterUs,
      msgRatePerSec,
      status
    };
  }

  _buildAlerts(mode, modeElapsedMs, prioInherited, timestamp) {
    if (mode === KERNEL_MODES.PRIORITY_INVERSION) {
      return [
        {
          id: `alert-prio-inv-${this._modeStartedAtMs}`,
          severity: "CRITICAL",
          code: "QNX_PRIO_INV_01",
          title: prioInherited
            ? "Priority Inversion Mitigated via QNX Priority Inheritance"
            : "Unbounded Priority Inversion Detected on /dev/qnxpulse",
          detail: prioInherited
            ? "QNX Neutrino kernel boosted ipc_broker (pid 104) effectivePriority from 20 to 60, draining brake_ctrl (pid 101) MsgSend backlog."
            : "High-priority brake_ctrl (pid 101, prio 60) is blocked in STATE_REPLY waiting on ipc_broker (pid 104, prio 20) while preempted by medium-priority threads.",
          affectedPids: [101, 104],
          remediation:
            "Ensure QNX pulse/channel inherits sender priority (omit _NTO_CHF_FIXED_PRIORITY on ChannelCreate) and configure resource manager mutexes with PTHREAD_PRIO_INHERIT.",
          timestamp
        }
      ];
    }

    if (mode === KERNEL_MODES.MUTEX_CONTENTION) {
      return [
        {
          id: `alert-mutex-${this._modeStartedAtMs}`,
          severity: "WARNING",
          code: "QNX_MUTEX_02",
          title: "Cross-Priority Mutex Contention on Shared Point-Cloud Ringbuffer",
          detail:
            "lidar_fusion (pid 102, prio 48) is blocked in STATE_MUTEX behind low-priority telemetry_sync (pid 106, prio 15).",
          affectedPids: [102, 106],
          remediation:
            "Initialize shared pthread_mutex_t with pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT) or decouple telemetry_sync via lock-free SPSC ring.",
          timestamp
        }
      ];
    }

    if (mode === KERNEL_MODES.DEADLINE_OVERRUN) {
      return [
        {
          id: `alert-sched-${this._modeStartedAtMs}`,
          severity: "WARNING",
          code: "QNX_SCHED_03",
          title: "CAN-FD Burst Interrupt Load Causing Scheduling Deadline Overrun",
          detail:
            "can_bus_drv (pid 103, prio 38) saturated core 2 under interrupt burst, pushing p99 IPC latency above 4500 us.",
          affectedPids: [103],
          remediation:
            "Use InterruptAttachEvent() with bounded IST pulse batching and isolate can_bus_drv inside a dedicated QNX Adaptive Partitioning (APS) budget window.",
          timestamp
        }
      ];
    }

    return [];
  }

  _computeMetrics(seq, mode, modeElapsedMs, prioInherited, ipcLinks, threads) {
    const wave = deterministicWave(seq, 25);
    const latencies = ipcLinks.map((l) => l.latencyUs).sort((a, b) => a - b);

    let p50LatencyUs = latencies[Math.floor(latencies.length * 0.5)];
    let p95LatencyUs = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.85))];
    let p99LatencyUs = latencies[latencies.length - 1];
    let maxLatencyUs = latencies[latencies.length - 1];
    let contextSwitchesPerSec = Math.round(4200 + wave * 450);

    if (mode === KERNEL_MODES.NORMAL) {
      p50LatencyUs = clamp(p50LatencyUs, 14, 32);
      p95LatencyUs = clamp(Math.max(p95LatencyUs, p50LatencyUs + 4), 18, 39);
      p99LatencyUs = clamp(Math.max(p99LatencyUs, p95LatencyUs + 2), 20, 41);
      maxLatencyUs = clamp(Math.max(maxLatencyUs, p99LatencyUs + 1), 22, 42);
    } else if (mode === KERNEL_MODES.PRIORITY_INVERSION) {
      if (!prioInherited) {
        p50LatencyUs = Math.round(1650 + wave * 450);
        p95LatencyUs = Math.round(8900 + wave * 1200);
        p99LatencyUs = Math.round(9800 + wave * 1400);
        maxLatencyUs = Math.max(p99LatencyUs, latencies[latencies.length - 1]);
        contextSwitchesPerSec = Math.round(11400 + wave * 900);
      } else {
        contextSwitchesPerSec = Math.round(6800 + wave * 600);
      }
    } else if (mode === KERNEL_MODES.MUTEX_CONTENTION) {
      p50LatencyUs = Math.round(380 + wave * 120);
      p95LatencyUs = Math.round(2400 + wave * 650);
      p99LatencyUs = Math.max(p95LatencyUs + 250, latencies[latencies.length - 1]);
      maxLatencyUs = latencies[latencies.length - 1];
      contextSwitchesPerSec = Math.round(7900 + wave * 700);
    } else if (mode === KERNEL_MODES.DEADLINE_OVERRUN) {
      p50LatencyUs = Math.round(540 + wave * 160);
      p95LatencyUs = Math.round(3900 + wave * 500);
      p99LatencyUs = Math.max(4650, latencies[latencies.length - 1]);
      maxLatencyUs = Math.max(p99LatencyUs + 180, latencies[latencies.length - 1]);
      contextSwitchesPerSec = Math.round(14200 + wave * 1100);
    }

    const totalCpu = threads.reduce((sum, t) => sum + t.cpuPercent, 0);
    const cpuLoadAvg = round2(totalCpu / 100);

    return {
      p50LatencyUs,
      p95LatencyUs,
      p99LatencyUs,
      maxLatencyUs,
      contextSwitchesPerSec,
      cpuLoadAvg
    };
  }
}
