import { formatLatencyUs } from "./latencyChartMath.js";

export const PROFILER_VIEWBOX = Object.freeze({
  width: 600,
  height: 210,
  padLeft: 48,
  padRight: 16,
  topTrackTop: 22,
  topTrackBottom: 94,
  bottomTrackTop: 120,
  bottomTrackBottom: 184
});

export const GANTT_VIEWBOX = Object.freeze({
  width: 860,
  labelWidth: 156,
  rightPad: 24,
  topPad: 28,
  bottomPad: 28,
  laneHeight: 36
});

function round1(value) {
  return Math.round(value * 10) / 10;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function resolveKeyThreads(threads, timelineOrHistory) {
  const safeThreads = Array.isArray(threads) ? threads.filter(Boolean) : [];
  const sortedByPrio = [...safeThreads].sort((a, b) => {
    const bpA = typeof a.basePriority === "number" ? a.basePriority : 0;
    const bpB = typeof b.basePriority === "number" ? b.basePriority : 0;
    if (bpB !== bpA) {
      return bpB - bpA;
    }
    return (a.pid ?? 0) - (b.pid ?? 0);
  });

  let highThread = sortedByPrio[0] ?? {
    pid: 101,
    name: "brake_ctrl",
    basePriority: 60,
    effectivePriority: 60
  };

  let serverThread =
    safeThreads.find((t) => t.priorityBoosted === true) ??
    safeThreads.find((t) => t.pid === 104 || t.name === "ipc_broker") ??
    safeThreads.find((t) => t.pid === 205 || t.name === "diag_uploader") ??
    sortedByPrio.find(
      (t) =>
        t.pid !== highThread.pid &&
        (t.basePriority ?? 0) > 10 &&
        (t.basePriority ?? 0) < (highThread.basePriority ?? 60)
    ) ??
    sortedByPrio[sortedByPrio.length - 1] ?? {
      pid: 104,
      name: "ipc_broker",
      basePriority: 20,
      effectivePriority: 20
    };

  if (serverThread.pid === highThread.pid && safeThreads.length > 1) {
    serverThread = safeThreads.find((t) => t.pid !== highThread.pid) ?? serverThread;
  }

  // If timeline has an explicit THPRI_CHANGE event, anchor serverThread to that PID
  const safeEvents = Array.isArray(timelineOrHistory) ? timelineOrHistory : [];
  const boostEvent = safeEvents.find(
    (ev) => ev && String(ev.eventType ?? "").toUpperCase() === "THPRI_CHANGE" && typeof ev.pid === "number"
  );
  if (boostEvent) {
    const matched = safeThreads.find((t) => t.pid === boostEvent.pid);
    if (matched) {
      serverThread = matched;
    }
  }

  return { highThread, serverThread };
}

function buildOrthogonalStepPath(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return "";
  }
  const cmds = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (curr.y === prev.y) {
      cmds.push(`H ${curr.x}`);
    } else {
      cmds.push(`H ${curr.x} V ${curr.y}`);
    }
  }
  return cmds.join(" ");
}

/**
 * Computes synchronized Dual-Track SVG coordinates (Top: IPC Latency us, Bottom:
 * Orthogonal Priority Inheritance Step Curve) from either live `history` frames
 * (Tab 1) or parsed `traceprinter` `timeline` events (Tab 2).
 */
export function buildDualTrackProfilerModel(timelineOrHistory, threads = []) {
  const safeItems = Array.isArray(timelineOrHistory)
    ? timelineOrHistory.filter((item) => item && typeof item === "object")
    : [];

  const { highThread, serverThread } = resolveKeyThreads(threads, safeItems);
  const highBasePrio =
    typeof highThread.basePriority === "number" && Number.isFinite(highThread.basePriority)
      ? highThread.basePriority
      : 60;
  const serverBasePrio =
    typeof serverThread.basePriority === "number" && Number.isFinite(serverThread.basePriority)
      ? serverThread.basePriority
      : 20;

  const xLeft = PROFILER_VIEWBOX.padLeft;
  const xRight = PROFILER_VIEWBOX.width - PROFILER_VIEWBOX.padRight;
  const xSpan = Math.max(1, xRight - xLeft);

  if (safeItems.length === 0) {
    return {
      isEmpty: true,
      sampleCount: 0,
      maxLatencyUs: 0,
      latencyPathD: "",
      latencyAreaD: "",
      latencyPoints: [],
      peakPoint: null,
      recoveryPoint: null,
      slaLines: [],
      xTicks: [],
      prioritySteps: {
        highThread: {
          pid: highThread.pid,
          name: highThread.name,
          basePriority: highBasePrio,
          pathD: "",
          points: []
        },
        serverThread: {
          pid: serverThread.pid,
          name: serverThread.name,
          basePriority: serverBasePrio,
          peakEffectivePriority: serverBasePrio,
          pathD: "",
          points: [],
          hasBoostStep: false,
          boostSegments: []
        },
        yTicks: []
      }
    };
  }

  const isHistoryStream =
    typeof safeItems[0].p99LatencyUs === "number" ||
    typeof safeItems[0].sequenceId === "number";

  const normalized = [];
  let lastKnownLatencyUs = 24;
  let currentServerPrio = serverBasePrio;
  let sawInversionSpike = false;

  for (let i = 0; i < safeItems.length; i += 1) {
    const item = safeItems[i];
    if (isHistoryStream) {
      const latencyUs =
        typeof item.p99LatencyUs === "number" && Number.isFinite(item.p99LatencyUs)
          ? Math.max(0, item.p99LatencyUs)
          : 0;
      const mode = String(item.mode ?? "NORMAL");
      if (mode === "PRIORITY_INVERSION") {
        if (latencyUs >= 2000) {
          sawInversionSpike = true;
          currentServerPrio = serverBasePrio;
        } else if (sawInversionSpike || serverThread.priorityBoosted === true) {
          currentServerPrio = Math.max(serverBasePrio, highBasePrio);
        }
        // If latest frame itself shows priorityBoosted, reflect immediately
        if (i === safeItems.length - 1 && serverThread.priorityBoosted === true) {
          currentServerPrio = Math.max(
            serverBasePrio,
            typeof serverThread.effectivePriority === "number"
              ? serverThread.effectivePriority
              : highBasePrio
          );
        }
      } else {
        sawInversionSpike = false;
        currentServerPrio = serverBasePrio;
      }

      normalized.push({
        index: i,
        timeKey: i,
        label:
          typeof item.sequenceId === "number"
            ? `#${String(item.sequenceId).padStart(4, "0")}`
            : `T+${i}`,
        latencyUs,
        measured: true,
        highPrio: highBasePrio,
        serverPrio: currentServerPrio
      });
    } else {
      const eventType = String(item.eventType ?? "").toUpperCase();
      const hasLatency =
        typeof item.latencyUs === "number" && Number.isFinite(item.latencyUs);
      const latencyUs = hasLatency ? Math.max(0, item.latencyUs) : lastKnownLatencyUs;
      if (hasLatency) {
        lastKnownLatencyUs = latencyUs;
      }

      if (eventType === "THPRI_CHANGE" && typeof item.newPrio === "number") {
        currentServerPrio = clamp(item.newPrio, 0, 255);
      }

      const relMs =
        typeof item.relativeMs === "number" && Number.isFinite(item.relativeMs)
          ? item.relativeMs
          : i;

      normalized.push({
        index: i,
        timeKey: relMs,
        label: `T+${Math.round(relMs)} ms`,
        latencyUs,
        measured: hasLatency,
        highPrio: highBasePrio,
        serverPrio: currentServerPrio
      });
    }
  }

  // X coordinate mapping
  const minT = normalized[0].timeKey;
  const maxT = normalized[normalized.length - 1].timeKey;
  const hasTimeSpan = normalized.length > 1 && maxT > minT;

  function xFor(sample, idx) {
    if (normalized.length === 1) {
      return round1((xLeft + xRight) / 2);
    }
    const ratio = hasTimeSpan
      ? (sample.timeKey - minT) / (maxT - minT)
      : idx / (normalized.length - 1);
    return round1(xLeft + clamp(ratio, 0, 1) * xSpan);
  }

  // Top track latency domain (min 120 us so baseline stays legible)
  let rawMaxLatency = 0;
  let peakIndex = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized[i].latencyUs > rawMaxLatency) {
      rawMaxLatency = normalized[i].latencyUs;
      peakIndex = i;
    }
  }
  const maxDomainUs = Math.max(120, Math.ceil((rawMaxLatency * 1.15) / 100) * 100);
  const topHeight = PROFILER_VIEWBOX.topTrackBottom - PROFILER_VIEWBOX.topTrackTop;

  function yForLatency(us) {
    const ratio = clamp(us / maxDomainUs, 0, 1);
    return round1(PROFILER_VIEWBOX.topTrackBottom - ratio * topHeight);
  }

  const latencyPoints = normalized.map((sample, idx) => {
    const x = xFor(sample, idx);
    const y = yForLatency(sample.latencyUs);
    return {
      x,
      y,
      valueUs: sample.latencyUs,
      label: sample.label,
      isPeak: idx === peakIndex && rawMaxLatency >= 200,
      isBreach: sample.latencyUs > 1000
    };
  });

  const latencyPathD =
    latencyPoints.length > 0
      ? latencyPoints.map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x} ${pt.y}`).join(" ")
      : "";

  const latencyAreaD =
    latencyPoints.length > 1
      ? `${latencyPathD} L ${latencyPoints[latencyPoints.length - 1].x} ${PROFILER_VIEWBOX.topTrackBottom} L ${latencyPoints[0].x} ${PROFILER_VIEWBOX.topTrackBottom} Z`
      : "";

  const peakRaw = latencyPoints[peakIndex] ?? null;
  const peakPoint =
    peakRaw && rawMaxLatency >= 200
      ? {
          x: peakRaw.x,
          y: peakRaw.y,
          valueUs: peakRaw.valueUs,
          formatted: formatLatencyUs(peakRaw.valueUs)
        }
      : null;

  let recoveryPoint = null;
  if (peakPoint && peakIndex < latencyPoints.length - 1) {
    for (let i = latencyPoints.length - 1; i > peakIndex; i -= 1) {
      if (latencyPoints[i].valueUs <= 500) {
        recoveryPoint = {
          x: latencyPoints[i].x,
          y: latencyPoints[i].y,
          valueUs: latencyPoints[i].valueUs,
          formatted: formatLatencyUs(latencyPoints[i].valueUs)
        };
        break;
      }
    }
  }

  const slaLines = [
    { valueUs: 100, label: "100 us", y: yForLatency(100), visible: 100 <= maxDomainUs },
    { valueUs: 1000, label: "1.0 ms", y: yForLatency(1000), visible: 1000 <= maxDomainUs }
  ];

  // Bottom track priority domain
  let maxPrioObserved = Math.max(highBasePrio, serverBasePrio, 64);
  let peakEffectivePriority = serverBasePrio;
  for (const sample of normalized) {
    maxPrioObserved = Math.max(maxPrioObserved, sample.highPrio, sample.serverPrio);
    peakEffectivePriority = Math.max(peakEffectivePriority, sample.serverPrio);
  }
  const prioCeiling = Math.max(64, Math.ceil(maxPrioObserved / 10) * 10);
  const bottomHeight = PROFILER_VIEWBOX.bottomTrackBottom - PROFILER_VIEWBOX.bottomTrackTop;

  function yForPrio(prio) {
    const ratio = clamp(prio / prioCeiling, 0, 1);
    return round1(PROFILER_VIEWBOX.bottomTrackBottom - ratio * bottomHeight);
  }

  const highPoints = normalized.map((sample, idx) => ({
    x: latencyPoints[idx].x,
    y: yForPrio(sample.highPrio),
    prio: sample.highPrio
  }));

  const serverPoints = normalized.map((sample, idx) => ({
    x: latencyPoints[idx].x,
    y: yForPrio(sample.serverPrio),
    prio: sample.serverPrio
  }));

  const boostSegments = [];
  for (let i = 0; i < serverPoints.length - 1; i += 1) {
    if (serverPoints[i].prio > serverBasePrio) {
      boostSegments.push({
        x1: serverPoints[i].x,
        x2: serverPoints[i + 1].x,
        y: serverPoints[i].y,
        prio: serverPoints[i].prio
      });
    }
  }

  const tickIndices =
    normalized.length <= 2
      ? normalized.map((_, idx) => idx)
      : [0, Math.floor((normalized.length - 1) / 2), normalized.length - 1];
  const xTicks = tickIndices.map((idx) => ({
    x: latencyPoints[idx].x,
    label: normalized[idx].label
  }));

  const prioTickValues = [0, Math.round(prioCeiling / 2), prioCeiling];
  const prioYTicks = prioTickValues.map((val) => ({
    value: val,
    label: `P${val}`,
    y: yForPrio(val)
  }));

  return {
    isEmpty: false,
    sampleCount: normalized.length,
    maxLatencyUs: rawMaxLatency,
    latencyPathD,
    latencyAreaD,
    latencyPoints,
    peakPoint,
    recoveryPoint,
    slaLines,
    xTicks,
    prioritySteps: {
      highThread: {
        pid: highThread.pid,
        name: highThread.name,
        basePriority: highBasePrio,
        pathD: buildOrthogonalStepPath(highPoints),
        points: highPoints
      },
      serverThread: {
        pid: serverThread.pid,
        name: serverThread.name,
        basePriority: serverBasePrio,
        peakEffectivePriority,
        pathD: buildOrthogonalStepPath(serverPoints),
        points: serverPoints,
        hasBoostStep: peakEffectivePriority > serverBasePrio,
        boostSegments
      },
      yTicks: prioYTicks
    }
  };
}

/**
 * Builds Perfetto-style horizontal duration span bars, vertical milestones,
 * and lane coordinates for Tab 2 Trace & Capture Workbench.
 */
export function buildIncidentGanttModel(timeline, threads, anomalies = [], durationMs = 0) {
  const safeTimeline = Array.isArray(timeline) ? timeline.filter(Boolean) : [];
  const safeThreads = Array.isArray(threads) ? threads.filter(Boolean) : [];
  const safeAnomalies = Array.isArray(anomalies) ? anomalies.filter(Boolean) : [];

  const laneSeedByPid = new Map();
  for (const t of safeThreads) {
    if (typeof t.pid === "number" && Number.isFinite(t.pid)) {
      laneSeedByPid.set(t.pid, {
        pid: t.pid,
        name: t.name || `pid_${t.pid}`,
        basePriority: typeof t.basePriority === "number" ? t.basePriority : 0,
        effectivePriority:
          typeof t.effectivePriority === "number"
            ? t.effectivePriority
            : typeof t.basePriority === "number"
              ? t.basePriority
              : 0,
        priorityBoosted: Boolean(t.priorityBoosted)
      });
    }
  }
  for (const ev of safeTimeline) {
    if (typeof ev.pid === "number" && Number.isFinite(ev.pid) && !laneSeedByPid.has(ev.pid)) {
      laneSeedByPid.set(ev.pid, {
        pid: ev.pid,
        name: `pid_${ev.pid}`,
        basePriority: 0,
        effectivePriority: 0,
        priorityBoosted: false
      });
    }
  }

  const lanes = Array.from(laneSeedByPid.values())
    .sort((a, b) => (b.basePriority !== a.basePriority ? b.basePriority - a.basePriority : a.pid - b.pid))
    .map((seed, laneIndex) => ({
      ...seed,
      laneIndex,
      yCenter: round1(
        GANTT_VIEWBOX.topPad +
          laneIndex * GANTT_VIEWBOX.laneHeight +
          GANTT_VIEWBOX.laneHeight / 2
      )
    }));

  const laneByPid = new Map(lanes.map((l) => [l.pid, l]));
  const svgHeight = Math.max(
    120,
    GANTT_VIEWBOX.topPad + lanes.length * GANTT_VIEWBOX.laneHeight + GANTT_VIEWBOX.bottomPad
  );

  const xLeft = GANTT_VIEWBOX.labelWidth + 10;
  const xRight = GANTT_VIEWBOX.width - GANTT_VIEWBOX.rightPad - 10;
  const xSpan = Math.max(1, xRight - xLeft);

  let minRelMs = Infinity;
  let maxRelMs = -Infinity;
  for (const ev of safeTimeline) {
    if (typeof ev.relativeMs === "number" && Number.isFinite(ev.relativeMs)) {
      minRelMs = Math.min(minRelMs, ev.relativeMs);
      maxRelMs = Math.max(maxRelMs, ev.relativeMs);
    }
  }
  const effectiveDurationMs =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : Number.isFinite(maxRelMs) && maxRelMs > minRelMs
        ? maxRelMs - minRelMs
        : 0;
  const baseMs = Number.isFinite(minRelMs) ? minRelMs : 0;

  function xForEvent(ev, idx) {
    if (safeTimeline.length <= 1) {
      return round1(xLeft);
    }
    if (effectiveDurationMs > 0 && typeof ev.relativeMs === "number" && Number.isFinite(ev.relativeMs)) {
      const ratio = clamp((ev.relativeMs - baseMs) / effectiveDurationMs, 0, 1);
      return round1(xLeft + ratio * xSpan);
    }
    return round1(xLeft + (idx / Math.max(1, safeTimeline.length - 1)) * xSpan);
  }

  const spans = [];
  const milestones = [];
  const seenMilestoneMs = new Set();

  function addMilestone(x, relativeMs, label, color, kind) {
    const key = `${Math.round(relativeMs)}:${kind}`;
    if (seenMilestoneMs.has(key)) {
      return;
    }
    seenMilestoneMs.add(key);
    milestones.push({
      x,
      relativeMs: Math.round(relativeMs),
      label: label || `T+${Math.round(relativeMs)} ms`,
      color,
      kind
    });
  }

  if (safeTimeline.length > 0) {
    addMilestone(xForEvent(safeTimeline[0], 0), safeTimeline[0].relativeMs ?? 0, `T+${Math.round(safeTimeline[0].relativeMs ?? 0)} ms`, "#646875", "start");
  }

  // Build stall, priority-inheritance boost, and nominal activity spans across timeline events
  const activeBoostByPid = new Map();
  const activeStallByPid = new Map();

  for (let i = 0; i < safeTimeline.length; i += 1) {
    const ev = safeTimeline[i];
    const x = xForEvent(ev, i);
    const lane = laneByPid.get(ev.pid);
    if (!lane) {
      continue;
    }

    const eventType = String(ev.eventType ?? "").toUpperCase();
    const latencyUs =
      typeof ev.latencyUs === "number" && Number.isFinite(ev.latencyUs) ? ev.latencyUs : null;

    const isStallTrigger =
      ev.severity === "critical" ||
      eventType === "REPLY_WAIT" ||
      eventType === "THMUTEX" ||
      (eventType === "SYNC_MUTEX_LOCK" &&
        ((latencyUs !== null && latencyUs > 0) || (ev.targetPid != null && ev.targetPid !== ev.pid)));

    if (isStallTrigger) {
      if (!activeStallByPid.has(ev.pid)) {
        activeStallByPid.set(ev.pid, {
          pid: ev.pid,
          startX: x,
          startMs: ev.relativeMs ?? 0,
          peakLatencyUs: latencyUs ?? 0
        });
      } else if (latencyUs) {
        const existing = activeStallByPid.get(ev.pid);
        existing.peakLatencyUs = Math.max(existing.peakLatencyUs, latencyUs);
      }
      addMilestone(
        x,
        ev.relativeMs ?? 0,
        `T+${Math.round(ev.relativeMs ?? 0)} ms`,
        "#F85149",
        "stall"
      );
    }

    if (eventType === "THPRI_CHANGE") {
      const oldPrio = typeof ev.oldPrio === "number" ? ev.oldPrio : lane.basePriority;
      const newPrio = typeof ev.newPrio === "number" ? ev.newPrio : oldPrio;
      if (newPrio > oldPrio) {
        activeBoostByPid.set(ev.pid, {
          pid: ev.pid,
          startX: x,
          startMs: ev.relativeMs ?? 0,
          oldPrio,
          newPrio
        });
        addMilestone(
          x,
          ev.relativeMs ?? 0,
          `T+${Math.round(ev.relativeMs ?? 0)} ms`,
          "#A371F7",
          "boost"
        );
      } else if (activeBoostByPid.has(ev.pid)) {
        const startBoost = activeBoostByPid.get(ev.pid);
        activeBoostByPid.delete(ev.pid);
        spans.push({
          id: `boost-${ev.pid}-${i}`,
          pid: ev.pid,
          laneIndex: lane.laneIndex,
          yCenter: lane.yCenter,
          x: startBoost.startX,
          width: Math.max(18, round1(x - startBoost.startX)),
          kind: "boost",
          label: `PI BOOST (P${startBoost.oldPrio} -> P${startBoost.newPrio})`
        });
      }
    }

    if (eventType === "REPLY_MESSAGE" || (ev.severity === "info" && activeStallByPid.has(ev.pid))) {
      // Close any open stall tied to this target or client
      for (const [stalledPid, stall] of activeStallByPid.entries()) {
        if (stalledPid === ev.pid || ev.targetPid === stalledPid) {
          const stalledLane = laneByPid.get(stalledPid);
          if (stalledLane) {
            spans.push({
              id: `stall-${stalledPid}-${i}`,
              pid: stalledPid,
              laneIndex: stalledLane.laneIndex,
              yCenter: stalledLane.yCenter,
              x: stall.startX,
              width: Math.max(22, round1(x - stall.startX)),
              kind: "stall",
              label:
                stall.peakLatencyUs > 0
                  ? `${formatLatencyUs(stall.peakLatencyUs)} STALL`
                  : "BLOCKED STALL"
            });
          }
          activeStallByPid.delete(stalledPid);
        }
      }
    }
  }

  // Close remaining open stalls/boosts up to end of timeline
  const finalX = safeTimeline.length > 0 ? xForEvent(safeTimeline[safeTimeline.length - 1], safeTimeline.length - 1) : xRight;
  for (const [stalledPid, stall] of activeStallByPid.entries()) {
    const stalledLane = laneByPid.get(stalledPid);
    if (stalledLane) {
      spans.push({
        id: `stall-open-${stalledPid}`,
        pid: stalledPid,
        laneIndex: stalledLane.laneIndex,
        yCenter: stalledLane.yCenter,
        x: stall.startX,
        width: Math.max(24, round1(finalX - stall.startX)),
        kind: "stall",
        label:
          stall.peakLatencyUs > 0
            ? `${formatLatencyUs(stall.peakLatencyUs)} STALL`
            : "BLOCKED STALL"
      });
    }
  }

  for (const [boostPid, boost] of activeBoostByPid.entries()) {
    const boostLane = laneByPid.get(boostPid);
    if (boostLane) {
      spans.push({
        id: `boost-open-${boostPid}`,
        pid: boostPid,
        laneIndex: boostLane.laneIndex,
        yCenter: boostLane.yCenter,
        x: boost.startX,
        width: Math.max(24, round1(finalX - boost.startX)),
        kind: "boost",
        label: `PI BOOST (P${boost.oldPrio} -> P${boost.newPrio})`
      });
    }
  }

  // Ensure nominal lanes or quiet segments render crisp green execution spans
  for (const lane of lanes) {
    const hasSpecialSpan = spans.some((s) => s.pid === lane.pid);
    if (!hasSpecialSpan && safeTimeline.some((ev) => ev.pid === lane.pid)) {
      const evIndices = [];
      for (let i = 0; i < safeTimeline.length; i += 1) {
        if (safeTimeline[i].pid === lane.pid) {
          evIndices.push(i);
        }
      }
      const firstX = xForEvent(safeTimeline[evIndices[0]], evIndices[0]);
      const lastX = xForEvent(
        safeTimeline[evIndices[evIndices.length - 1]],
        evIndices[evIndices.length - 1]
      );
      spans.push({
        id: `nominal-${lane.pid}`,
        pid: lane.pid,
        laneIndex: lane.laneIndex,
        yCenter: lane.yCenter,
        x: firstX,
        width: Math.max(16, round1(lastX - firstX)),
        kind: "nominal",
        label: "NOMINAL"
      });
    }
  }

  // Add anomaly-only milestone if not already captured
  for (const anom of safeAnomalies) {
    if (typeof anom.relativeMs === "number" && effectiveDurationMs > 0) {
      const ratio = clamp((anom.relativeMs - baseMs) / effectiveDurationMs, 0, 1);
      addMilestone(
        round1(xLeft + ratio * xSpan),
        anom.relativeMs,
        `T+${Math.round(anom.relativeMs)} ms`,
        anom.severity === "critical" ? "#F85149" : "#D29922",
        "anomaly"
      );
    }
  }

  return {
    lanes,
    spans,
    milestones: milestones.sort((a, b) => a.x - b.x),
    svgWidth: GANTT_VIEWBOX.width,
    svgHeight,
    effectiveDurationMs
  };
}

/**
 * Pure radial SVG arc metrics for circular Readiness / Self-Audit gauges (0..100).
 */
export function computeReadinessGaugeArc(score) {
  const numeric = typeof score === "number" && Number.isFinite(score) ? score : 0;
  const clamped = Math.round(clamp(numeric, 0, 100));
  const radius = 38;
  const circumference = Number((2 * Math.PI * radius).toFixed(2));
  const dashOffset = Number((circumference * (1 - clamped / 100)).toFixed(2));

  let color = "#F85149";
  let gradeLabel = "BLOCKED";
  if (clamped >= 85) {
    color = "#3FB950";
    gradeLabel = "READY";
  } else if (clamped >= 60) {
    color = "#D29922";
    gradeLabel = "NEEDS FIXES";
  }

  return {
    score: clamped,
    radius,
    circumference,
    strokeDasharray: String(circumference),
    strokeDashoffset: String(dashOffset),
    color,
    gradeLabel
  };
}
