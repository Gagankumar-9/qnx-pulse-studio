export const FAULT_DURATIONS_MS = Object.freeze({
  PRIORITY_INVERSION: 6000,
  MUTEX_CONTENTION: 5000,
  DEADLINE_OVERRUN: 5000
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pickAffectedThreads(threads, pids) {
  if (!Array.isArray(threads)) {
    return [];
  }
  const pidSet = new Set(pids);
  return threads
    .filter((t) => t && pidSet.has(t.pid))
    .map((t) => ({
      pid: t.pid,
      name: t.name,
      state: t.state,
      basePriority: t.basePriority,
      effectivePriority: t.effectivePriority,
      priorityBoosted: Boolean(t.priorityBoosted)
    }));
}

/**
 * Pure diagnostic briefing builder inspecting a QNX 8.0 telemetry frame.
 * Handles null/undefined frames safely without throwing.
 */
export function buildKernelExplanation(frame) {
  if (!frame || typeof frame !== "object") {
    return {
      mode: "STANDBY",
      phaseCode: "OFFLINE",
      phaseLabel: "STANDBY",
      severity: "neutral",
      headline: "Telemetry stream offline — awaiting QNX 8.0 kernel frames",
      plainEnglish:
        "No live telemetry frames have arrived from the node yet. Once connected, this panel translates microkernel thread states, IPC waits, and priority inheritance events into actionable engineering diagnostics.",
      kernelMechanics:
        "QNX Neutrino microkernel telemetry is ingested over WebSocket (/ws/telemetry) at 500ms tick intervals and validated client-side before rendering.",
      remediation:
        "Verify the local backend telemetry server is running on localhost:8080 and reconnect the WebSocket stream.",
      apiRefs: ["ChannelCreate()", "MsgSend()", "MsgReceive()"],
      affectedThreads: [],
      elapsedMs: 0,
      totalDurationMs: 0,
      progressPercent: 0
    };
  }

  const mode = typeof frame.mode === "string" ? frame.mode : "NORMAL";
  const threads = Array.isArray(frame.threads) ? frame.threads : [];
  const alerts = Array.isArray(frame.alerts) ? frame.alerts : [];
  const metrics = frame.metrics && typeof frame.metrics === "object" ? frame.metrics : {};
  const totalDurationMs = FAULT_DURATIONS_MS[mode] ?? 0;
  const elapsedMs =
    typeof frame.modeElapsedMs === "number" && Number.isFinite(frame.modeElapsedMs)
      ? Math.max(0, frame.modeElapsedMs)
      : 0;
  const progressPercent =
    totalDurationMs > 0
      ? clamp(Math.round((elapsedMs / totalDurationMs) * 100), 0, 100)
      : 0;

  const p50 = typeof metrics.p50LatencyUs === "number" ? metrics.p50LatencyUs : "--";
  const p99 = typeof metrics.p99LatencyUs === "number" ? metrics.p99LatencyUs : "--";
  const maxLat = typeof metrics.maxLatencyUs === "number" ? metrics.maxLatencyUs : "--";
  const primaryAlert = alerts[0] ?? null;

  if (mode === "PRIORITY_INVERSION") {
    const broker = threads.find((t) => t && t.name === "ipc_broker");
    const brake = threads.find((t) => t && t.name === "brake_ctrl");
    const inherited = Boolean(broker?.priorityBoosted);
    const affectedPids =
      Array.isArray(primaryAlert?.affectedPids) && primaryAlert.affectedPids.length > 0
        ? primaryAlert.affectedPids
        : [101, 104];

    if (!inherited) {
      return {
        mode,
        phaseCode: "QNX_PRIO_INV_01_PRE",
        phaseLabel: "UNMITIGATED INVERSION",
        severity: "critical",
        headline:
          primaryAlert?.title ??
          "Unbounded Priority Inversion Detected on /dev/qnxpulse",
        plainEnglish: `Safety-critical ${brake?.name ?? "brake_ctrl"} (prio ${
          brake?.basePriority ?? 60
        }) is stalled in STATE_REPLY waiting for ${
          broker?.name ?? "ipc_broker"
        } (prio ${broker?.basePriority ?? 20}), while medium-priority threads preempt the broker and spike IPC latency to ${maxLat} us.`,
        kernelMechanics:
          "Until priority inheritance engages, the QNX scheduler dispatches medium-priority runnable threads (lidar_fusion prio 48, can_bus_drv prio 38) ahead of ipc_broker (prio 20), leaving brake_ctrl indirectly blocked behind lower-priority work.",
        remediation:
          primaryAlert?.remediation ??
          "Omit _NTO_CHF_FIXED_PRIORITY on ChannelCreate() so MsgSend() propagates sender priority, and initialize resource manager mutexes with PTHREAD_PRIO_INHERIT.",
        apiRefs: [
          "ChannelCreate()",
          "_NTO_CHF_FIXED_PRIORITY",
          "MsgSend()",
          "PTHREAD_PRIO_INHERIT"
        ],
        affectedThreads: pickAffectedThreads(threads, affectedPids),
        elapsedMs,
        totalDurationMs,
        progressPercent
      };
    }

    return {
      mode,
      phaseCode: "QNX_PRIO_INV_01_PI",
      phaseLabel: "PRIORITY INHERITANCE ACTIVE",
      severity: "boosted",
      headline:
        primaryAlert?.title ??
        "Priority Inversion Mitigated via QNX Priority Inheritance",
      plainEnglish: `The QNX Neutrino microkernel automatically propagated ${
        brake?.name ?? "brake_ctrl"
      }'s priority to ${broker?.name ?? "ipc_broker"} (${
        broker?.basePriority ?? 20
      } -> ${broker?.effectivePriority ?? 60}), preempting medium-priority load and draining the MsgSend backlog.`,
      kernelMechanics:
        "During MsgSend()/MsgReceive() IPC, Neutrino elevates the receiving server thread's effectivePriority to match the highest-priority blocked sender (priorityBoosted: true) until MsgReply() completes.",
      remediation:
        primaryAlert?.remediation ??
        "Keep default priority inheritance enabled on ChannelCreate() (do not pass _NTO_CHF_FIXED_PRIORITY) and use PTHREAD_PRIO_INHERIT for internal worker locks.",
      apiRefs: [
        "ChannelCreate()",
        "_NTO_CHF_FIXED_PRIORITY",
        "MsgSend()",
        "PTHREAD_PRIO_INHERIT"
      ],
      affectedThreads: pickAffectedThreads(threads, affectedPids),
      elapsedMs,
      totalDurationMs,
      progressPercent
    };
  }

  if (mode === "MUTEX_CONTENTION") {
    const affectedPids =
      Array.isArray(primaryAlert?.affectedPids) && primaryAlert.affectedPids.length > 0
        ? primaryAlert.affectedPids
        : [102, 106];

    return {
      mode,
      phaseCode: "QNX_MUTEX_02",
      phaseLabel: "MUTEX CONTENTION",
      severity: "warning",
      headline:
        primaryAlert?.title ??
        "Cross-Priority Mutex Contention on Shared Point-Cloud Ringbuffer",
      plainEnglish: `Real-time lidar_fusion (prio 48) is stalled in STATE_MUTEX waiting for a lock held by low-priority telemetry_sync (prio 15), pushing p99 IPC latency to ${p99} us.`,
      kernelMechanics:
        "Without priority inheritance protocol configured on the POSIX mutex, telemetry_sync continues executing at priority 15 while holding the shared ringbuffer lock, starving lidar_fusion.",
      remediation:
        primaryAlert?.remediation ??
        "Configure the shared lock with pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT) or replace cross-priority locking with a lock-free SPSC ringbuffer.",
      apiRefs: [
        "pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT)",
        "PTHREAD_PRIO_INHERIT",
        "SyncCtl()"
      ],
      affectedThreads: pickAffectedThreads(threads, affectedPids),
      elapsedMs,
      totalDurationMs,
      progressPercent
    };
  }

  if (mode === "DEADLINE_OVERRUN") {
    const affectedPids =
      Array.isArray(primaryAlert?.affectedPids) && primaryAlert.affectedPids.length > 0
        ? primaryAlert.affectedPids
        : [103];

    return {
      mode,
      phaseCode: "QNX_SCHED_03",
      phaseLabel: "DEADLINE OVERRUN",
      severity: "warning",
      headline:
        primaryAlert?.title ??
        "CAN-FD Burst Interrupt Load Causing Scheduling Deadline Overrun",
      plainEnglish: `Burst CAN-FD interrupt traffic on can_bus_drv (prio 38, Core 2) saturated its CPU budget and pushed p99 IPC latency to ${p99} us, risking downstream frame deadlines.`,
      kernelMechanics:
        "Unbounded SCHED_FIFO interrupt service work monopolizes Core 2 until its queue drains, delaying lower-priority threads and inflating tail IPC jitter.",
      remediation:
        primaryAlert?.remediation ??
        "Bound interrupt bursts with SCHED_SPORADIC execution budgeting, batch IST pulses via InterruptAttachEvent(), or pin critical handlers with ThreadCtl(_NTO_TCTL_RUNMASK).",
      apiRefs: [
        "InterruptAttachEvent()",
        "SCHED_SPORADIC",
        "ThreadCtl(_NTO_TCTL_RUNMASK)"
      ],
      affectedThreads: pickAffectedThreads(threads, affectedPids),
      elapsedMs,
      totalDurationMs,
      progressPercent
    };
  }

  // NORMAL mode
  const fifoThreads = threads.filter((t) => t && t.policy === "SCHED_FIFO");
  const fifoPids = fifoThreads.map((t) => t.pid);

  return {
    mode: "NORMAL",
    phaseCode: "NOMINAL",
    phaseLabel: "NOMINAL",
    severity: "nominal",
    headline: "Deterministic QNX 8.0 Neutrino scheduling nominal",
    plainEnglish: `${fifoThreads.length} SCHED_FIFO real-time threads are executing within deterministic latency bounds (p50 ${p50} us · p99 ${p99} us) with zero blocked priority chains.`,
    kernelMechanics:
      "All threads are running at their configured basePriority (priorityBoosted: false) across 4 x86_64 cores, with /dev/qnxpulse MsgSend/MsgReceive channels servicing requests under 42 us.",
    remediation:
      "No kernel remediation required. Inject a fault scenario above to observe live priority inversion, mutex contention, or deadline overrun behavior.",
    apiRefs: ["ChannelCreate()", "MsgSend()", "MsgReceive()", "MsgReply()"],
    affectedThreads: pickAffectedThreads(threads, fifoPids),
    elapsedMs: 0,
    totalDurationMs: 0,
    progressPercent: 0
  };
}
