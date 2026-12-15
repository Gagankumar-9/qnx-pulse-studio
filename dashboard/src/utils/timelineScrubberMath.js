export const SCRUBBER_LAYOUT = Object.freeze({
  width: 860,
  labelWidth: 156,
  rightPad: 24,
  topPad: 28,
  bottomPad: 24,
  laneHeight: 36
});

const X_INNER_PAD = 12;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function formatTickLabel(ms) {
  if (!Number.isFinite(ms) || ms <= 0) {
    return "0 ms";
  }
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(1)} s`;
  }
  return `${Math.round(ms)} ms`;
}

/**
 * Classify a traceprinter event for SVG swimlane marker rendering.
 */
export function classifyTraceEventVisual(event) {
  if (!event || typeof event !== "object") {
    return { kind: "nominal", shape: "circle", color: "#3FB950", label: "SCHED" };
  }

  const eventType = String(event.eventType ?? "").toUpperCase();
  const severity = String(event.severity ?? "").toLowerCase();
  const latencyUs =
    typeof event.latencyUs === "number" && Number.isFinite(event.latencyUs)
      ? event.latencyUs
      : null;

  if (eventType === "THPRI_CHANGE") {
    return { kind: "boost", shape: "diamond", color: "#A371F7", label: "PRIO BOOST" };
  }

  const isContendedMutex =
    eventType === "SYNC_MUTEX_LOCK" &&
    ((latencyUs !== null && latencyUs > 0) ||
      (event.targetPid != null && event.targetPid !== event.pid));

  if (
    severity === "critical" ||
    isContendedMutex ||
    eventType === "THMUTEX" ||
    eventType === "SCHED_DEADLINE" ||
    (latencyUs !== null && latencyUs >= 2000)
  ) {
    return { kind: "critical", shape: "circle", color: "#F85149", label: "CRITICAL" };
  }

  if (severity === "warning" || (latencyUs !== null && latencyUs >= 200)) {
    return { kind: "warning", shape: "circle", color: "#D29922", label: "WARNING" };
  }

  if (
    eventType === "SND_MESSAGE" ||
    eventType === "REC_MESSAGE" ||
    eventType === "RECEIVE_MSG" ||
    eventType === "MSG_RECEIVEV" ||
    eventType === "REPLY_MESSAGE" ||
    eventType === "REPLY_WAIT"
  ) {
    return { kind: "ipc", shape: "circle", color: "#7AA2F7", label: "IPC" };
  }

  return { kind: "nominal", shape: "circle", color: "#3FB950", label: "SCHED" };
}

/**
 * Pure deterministic swimlane coordinate builder for traceprinter events.
 */
export function buildSwimlaneModel(timeline, threads, durationMs = 0) {
  const safeTimeline = Array.isArray(timeline) ? timeline : [];
  const safeThreads = Array.isArray(threads) ? threads : [];

  const laneSeedByPid = new Map();
  for (const t of safeThreads) {
    if (t && typeof t.pid === "number" && Number.isFinite(t.pid)) {
      laneSeedByPid.set(t.pid, {
        pid: t.pid,
        name: typeof t.name === "string" && t.name.length > 0 ? t.name : `pid_${t.pid}`,
        basePriority:
          typeof t.basePriority === "number" && Number.isFinite(t.basePriority)
            ? t.basePriority
            : 0
      });
    }
  }

  for (const ev of safeTimeline) {
    if (ev && typeof ev.pid === "number" && Number.isFinite(ev.pid)) {
      if (!laneSeedByPid.has(ev.pid)) {
        laneSeedByPid.set(ev.pid, {
          pid: ev.pid,
          name: `pid_${ev.pid}`,
          basePriority: -1
        });
      }
    }
  }

  const sortedSeeds = Array.from(laneSeedByPid.values()).sort((a, b) => {
    if (b.basePriority !== a.basePriority) {
      return b.basePriority - a.basePriority;
    }
    return a.pid - b.pid;
  });

  const lanes = sortedSeeds.map((seed, laneIndex) => ({
    ...seed,
    laneIndex,
    yCenter: round1(
      SCRUBBER_LAYOUT.topPad +
        laneIndex * SCRUBBER_LAYOUT.laneHeight +
        SCRUBBER_LAYOUT.laneHeight / 2
    )
  }));

  const laneByPid = new Map(lanes.map((lane) => [lane.pid, lane]));
  const svgHeight = Math.max(
    120,
    SCRUBBER_LAYOUT.topPad +
      lanes.length * SCRUBBER_LAYOUT.laneHeight +
      SCRUBBER_LAYOUT.bottomPad
  );

  const xMin = SCRUBBER_LAYOUT.labelWidth + X_INNER_PAD;
  const xMax = SCRUBBER_LAYOUT.width - SCRUBBER_LAYOUT.rightPad - X_INNER_PAD;
  const xSpan = Math.max(1, xMax - xMin);

  const numericDuration =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : 0;

  let minRelMs = Infinity;
  let maxRelMs = -Infinity;
  for (const ev of safeTimeline) {
    if (ev && typeof ev.relativeMs === "number" && Number.isFinite(ev.relativeMs)) {
      minRelMs = Math.min(minRelMs, ev.relativeMs);
      maxRelMs = Math.max(maxRelMs, ev.relativeMs);
    }
  }

  const hasTimeSpread =
    numericDuration > 0 && Number.isFinite(minRelMs) && maxRelMs > minRelMs;
  const effectiveDurationMs = hasTimeSpread
    ? Math.max(numericDuration, maxRelMs)
    : numericDuration;

  const fallbackY = round1(
    SCRUBBER_LAYOUT.topPad + SCRUBBER_LAYOUT.laneHeight / 2
  );

  const plottedEvents = safeTimeline.map((ev, eventIndex) => {
    let progressRatio;
    if (hasTimeSpread) {
      const rel =
        typeof ev.relativeMs === "number" && Number.isFinite(ev.relativeMs)
          ? ev.relativeMs
          : 0;
      progressRatio = clamp(rel / effectiveDurationMs, 0, 1);
    } else if (safeTimeline.length <= 1) {
      progressRatio = 0.5;
    } else {
      progressRatio = eventIndex / (safeTimeline.length - 1);
    }

    const x = round1(clamp(xMin + progressRatio * xSpan, xMin, xMax));
    const lane = ev && typeof ev.pid === "number" ? laneByPid.get(ev.pid) : null;
    const y = lane ? lane.yCenter : fallbackY;

    return {
      ...ev,
      eventIndex,
      x,
      y,
      progressRatio,
      visual: classifyTraceEventVisual(ev)
    };
  });

  const timeTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const ms = effectiveDurationMs * ratio;
    return {
      ratio,
      ms: round1(ms),
      x: round1(xMin + ratio * xSpan),
      label: formatTickLabel(ms)
    };
  });

  return {
    lanes,
    plottedEvents,
    timeTicks,
    svgWidth: SCRUBBER_LAYOUT.width,
    svgHeight,
    effectiveDurationMs
  };
}

function buildMicrokernelNote(event, processName) {
  if (!event) {
    return "No traceprinter event selected.";
  }

  const eventType = String(event.eventType ?? "").toUpperCase();
  const latencyNote =
    typeof event.latencyUs === "number" && Number.isFinite(event.latencyUs)
      ? ` (${event.latencyUs} us)`
      : "";

  switch (eventType) {
    case "THPRI_CHANGE":
      if (
        typeof event.oldPrio === "number" &&
        typeof event.newPrio === "number" &&
        event.newPrio > event.oldPrio
      ) {
        return `QNX Neutrino priority inheritance elevated ${processName} from priority ${event.oldPrio} to ${event.newPrio} to unblock the high-priority MsgSend caller.`;
      }
      return `QNX scheduler adjusted ${processName} priority from ${event.oldPrio ?? "?"} to ${event.newPrio ?? "?"} upon IPC completion.`;
    case "SND_MESSAGE":
      return `${processName} initiated synchronous MsgSend() IPC to PID ${event.targetPid ?? "?"}; thread blocks in STATE_SEND/STATE_REPLY until MsgReply().`;
    case "REPLY_MESSAGE":
      return `${processName} completed MsgReply() to caller PID ${event.targetPid ?? "?"}${latencyNote}, unblocking the waiting real-time thread.`;
    case "REPLY_WAIT":
      return `${processName} remains stalled in STATE_REPLY waiting on PID ${event.targetPid ?? "?"}${latencyNote} due to priority preemption.`;
    case "SYNC_MUTEX_LOCK":
      return `${processName} attempted pthread_mutex_lock() on contended mutex held by PID ${event.targetPid ?? "?"}${latencyNote}.`;
    case "SYNC_MUTEX_UNLK":
      return `${processName} released contended mutex${latencyNote}, waking blocked waiter threads.`;
    case "THMUTEX":
      return `${processName} entered STATE_MUTEX blocked behind mutex holder PID ${event.blockedOnPid ?? "?"}${latencyNote}.`;
    case "SCHED_DEADLINE":
      return `${processName} missed its real-time control deadline${latencyNote} while waiting on contended synchronization.`;
    case "THRUNNING":
      return `QNX scheduler dispatched ${processName} onto CPU core ${event.cpu ?? 0}.`;
    case "THREADY":
      return `${processName} transitioned to STATE_READY waiting for CPU dispatch (${event.summary}).`;
    default:
      return `${processName} recorded ${event.eventClass ?? "KERNEL"} / ${eventType}${latencyNote}.`;
  }
}

/**
 * Cumulatively reconstruct QNX microkernel state from event 0 through activeIndex.
 */
export function computeReplayStateAtIndex(timeline, threads, activeIndex) {
  const safeTimeline = Array.isArray(timeline) ? timeline : [];
  if (safeTimeline.length === 0) {
    return {
      activeEvent: null,
      elapsedMs: 0,
      eventsProcessed: 0,
      peakLatencySoFarUs: 0,
      anomaliesSoFar: 0,
      activeBoosts: [],
      microkernelNote: "No traceprinter events loaded."
    };
  }

  const safeIndex = clamp(
    typeof activeIndex === "number" && Number.isFinite(activeIndex)
      ? Math.trunc(activeIndex)
      : 0,
    0,
    safeTimeline.length - 1
  );

  const threadNameByPid = new Map();
  if (Array.isArray(threads)) {
    for (const t of threads) {
      if (t && typeof t.pid === "number") {
        threadNameByPid.set(t.pid, t.name);
      }
    }
  }

  let peakLatencySoFarUs = 0;
  let anomaliesSoFar = 0;
  const activeBoostMap = new Map();

  for (let i = 0; i <= safeIndex; i += 1) {
    const ev = safeTimeline[i];
    if (!ev) {
      continue;
    }

    if (typeof ev.latencyUs === "number" && Number.isFinite(ev.latencyUs)) {
      peakLatencySoFarUs = Math.max(peakLatencySoFarUs, ev.latencyUs);
    }

    if (
      ev.severity === "critical" ||
      ev.severity === "warning" ||
      ev.eventType === "THPRI_CHANGE"
    ) {
      anomaliesSoFar += 1;
    }

    if (
      ev.eventType === "THPRI_CHANGE" &&
      typeof ev.pid === "number" &&
      typeof ev.oldPrio === "number" &&
      typeof ev.newPrio === "number"
    ) {
      const procName = threadNameByPid.get(ev.pid) ?? `pid_${ev.pid}`;
      if (ev.newPrio > ev.oldPrio) {
        activeBoostMap.set(ev.pid, {
          pid: ev.pid,
          name: procName,
          oldPrio: ev.oldPrio,
          newPrio: ev.newPrio,
          atRelativeMs: ev.relativeMs ?? 0
        });
      } else {
        activeBoostMap.delete(ev.pid);
      }
    }
  }

  const rawActive = safeTimeline[safeIndex];
  const processName =
    rawActive && typeof rawActive.pid === "number"
      ? (threadNameByPid.get(rawActive.pid) ?? `pid_${rawActive.pid}`)
      : "kernel";

  return {
    activeEvent: {
      ...rawActive,
      processName
    },
    elapsedMs:
      typeof rawActive?.relativeMs === "number" && Number.isFinite(rawActive.relativeMs)
        ? rawActive.relativeMs
        : 0,
    eventsProcessed: safeIndex + 1,
    peakLatencySoFarUs,
    anomaliesSoFar,
    activeBoosts: Array.from(activeBoostMap.values()),
    microkernelNote: buildMicrokernelNote(rawActive, processName)
  };
}

function isAnomalyTimelineEvent(ev) {
  if (!ev || typeof ev !== "object") {
    return false;
  }
  return (
    ev.severity === "critical" ||
    ev.severity === "warning" ||
    ev.eventType === "THPRI_CHANGE" ||
    (typeof ev.latencyUs === "number" &&
      Number.isFinite(ev.latencyUs) &&
      ev.latencyUs >= 1000)
  );
}

/**
 * Find next or previous anomaly event index in chronological traceprinter timeline.
 * Returns -1 if no anomaly events exist.
 */
export function findNextAnomalyIndex(
  timeline,
  currentIndex,
  direction = "next"
) {
  if (!Array.isArray(timeline) || timeline.length === 0) {
    return -1;
  }

  const n = timeline.length;
  const start = clamp(
    typeof currentIndex === "number" && Number.isFinite(currentIndex)
      ? Math.trunc(currentIndex)
      : 0,
    0,
    n - 1
  );

  const step = direction === "prev" ? -1 : 1;
  for (let offset = 1; offset <= n; offset += 1) {
    const idx = (start + step * offset + n * 2) % n;
    if (isAnomalyTimelineEvent(timeline[idx])) {
      return idx;
    }
  }

  return -1;
}
