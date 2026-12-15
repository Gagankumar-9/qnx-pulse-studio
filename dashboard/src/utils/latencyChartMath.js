export const CHART_VIEWBOX = Object.freeze({
  width: 640,
  height: 220,
  padTop: 18,
  padRight: 16,
  padBottom: 28,
  padLeft: 58
});

export const SLA_THRESHOLDS_US = Object.freeze({
  NOMINAL_TARGET: 100,
  RT_WARNING: 1000
});

const INNER_LEFT = CHART_VIEWBOX.padLeft;
const INNER_RIGHT = CHART_VIEWBOX.width - CHART_VIEWBOX.padRight;
const INNER_TOP = CHART_VIEWBOX.padTop;
const INNER_BOTTOM = CHART_VIEWBOX.height - CHART_VIEWBOX.padBottom;
const INNER_WIDTH = INNER_RIGHT - INNER_LEFT;
const INNER_HEIGHT = INNER_BOTTOM - INNER_TOP;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Format microsecond latency into compact engineering units (us / ms).
 */
export function formatLatencyUs(valueUs) {
  if (typeof valueUs !== "number" || !Number.isFinite(valueUs) || valueUs < 0) {
    return "—";
  }
  if (valueUs >= 1000) {
    const ms = valueUs / 1000;
    if (ms >= 100 || Number.isInteger(ms)) {
      return `${ms} ms`;
    }
    return `${ms.toFixed(1)} ms`;
  }
  return `${Math.round(valueUs)} us`;
}

function computeLinearCeiling(maxValue) {
  if (maxValue <= 100) {
    return 120;
  }
  const target = maxValue * 1.15;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const normalized = target / magnitude;
  let niceFactor;
  if (normalized <= 1.2) {
    niceFactor = 1.2;
  } else if (normalized <= 1.5) {
    niceFactor = 1.5;
  } else if (normalized <= 2) {
    niceFactor = 2;
  } else if (normalized <= 2.5) {
    niceFactor = 2.5;
  } else if (normalized <= 4) {
    niceFactor = 4;
  } else if (normalized <= 5) {
    niceFactor = 5;
  } else if (normalized <= 8) {
    niceFactor = 8;
  } else {
    niceFactor = 10;
  }
  return Math.max(120, Math.ceil(niceFactor * magnitude));
}

function buildPolylinePath(points) {
  if (points.length === 0) {
    return "";
  }
  return points
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x} ${pt.y}`)
    .join(" ");
}

function buildAreaPath(points, pathD) {
  if (points.length < 2 || !pathD) {
    return "";
  }
  const first = points[0];
  const last = points[points.length - 1];
  return `${pathD} L ${last.x} ${INNER_BOTTOM} L ${first.x} ${INNER_BOTTOM} Z`;
}

function sanitizeSamples(history) {
  if (!Array.isArray(history)) {
    return [];
  }
  const valid = [];
  for (const item of history) {
    if (!item || typeof item !== "object") {
      continue;
    }
    if (
      typeof item.p50LatencyUs !== "number" ||
      !Number.isFinite(item.p50LatencyUs) ||
      typeof item.p95LatencyUs !== "number" ||
      !Number.isFinite(item.p95LatencyUs) ||
      typeof item.p99LatencyUs !== "number" ||
      !Number.isFinite(item.p99LatencyUs)
    ) {
      continue;
    }
    valid.push({
      timestamp: typeof item.timestamp === "string" ? item.timestamp : "",
      sequenceId:
        typeof item.sequenceId === "number" && Number.isFinite(item.sequenceId)
          ? item.sequenceId
          : valid.length + 1,
      mode: typeof item.mode === "string" ? item.mode : "NORMAL",
      p50LatencyUs: Math.max(0, item.p50LatencyUs),
      p95LatencyUs: Math.max(0, item.p95LatencyUs),
      p99LatencyUs: Math.max(0, item.p99LatencyUs),
      contextSwitchesPerSec:
        typeof item.contextSwitchesPerSec === "number" &&
        Number.isFinite(item.contextSwitchesPerSec)
          ? item.contextSwitchesPerSec
          : 0
    });
  }
  return valid;
}

/**
 * Pure deterministic chart model for rolling QNX 8.0 IPC latency telemetry.
 */
export function computeLatencyChartModel(
  history,
  { scaleMode = "linear" } = {}
) {
  const mode = scaleMode === "log" ? "log" : "linear";
  const samples = sanitizeSamples(history);

  let maxObservedUs = 0;
  let minP50 = Infinity;
  let sumP95 = 0;
  let peakP99 = 0;
  let slaBreachCount = 0;

  for (const s of samples) {
    maxObservedUs = Math.max(maxObservedUs, s.p50LatencyUs, s.p95LatencyUs, s.p99LatencyUs);
    minP50 = Math.min(minP50, s.p50LatencyUs);
    sumP95 += s.p95LatencyUs;
    peakP99 = Math.max(peakP99, s.p99LatencyUs);
    if (s.p99LatencyUs > SLA_THRESHOLDS_US.RT_WARNING) {
      slaBreachCount += 1;
    }
  }

  let yCeilingUs;
  let logMax = 2;

  if (mode === "log") {
    logMax = Math.max(2, Math.ceil(Math.log10(Math.max(100, maxObservedUs * 1.1))));
    yCeilingUs = 10 ** logMax;
  } else {
    yCeilingUs = computeLinearCeiling(maxObservedUs);
  }

  function valueToY(valueUs) {
    const safeVal = Math.max(0, valueUs);
    let ratio;
    if (mode === "log") {
      const lv = Math.log10(Math.max(1, safeVal));
      ratio = clamp(lv / logMax, 0, 1);
    } else {
      ratio = clamp(safeVal / yCeilingUs, 0, 1);
    }
    return round1(clamp(INNER_BOTTOM - ratio * INNER_HEIGHT, INNER_TOP, INNER_BOTTOM));
  }

  const yTicks = [];
  if (mode === "log") {
    for (let exp = 0; exp <= logMax; exp += 1) {
      const valueUs = 10 ** exp;
      yTicks.push({
        valueUs,
        y: valueToY(valueUs),
        label: formatLatencyUs(valueUs)
      });
    }
  } else {
    const steps = 4;
    for (let i = 0; i <= steps; i += 1) {
      const valueUs = Math.round((yCeilingUs * i) / steps);
      yTicks.push({
        valueUs,
        y: valueToY(valueUs),
        label: formatLatencyUs(valueUs)
      });
    }
  }

  const slaLines = {
    nominal: {
      valueUs: SLA_THRESHOLDS_US.NOMINAL_TARGET,
      y: valueToY(SLA_THRESHOLDS_US.NOMINAL_TARGET),
      label: "100 us Target",
      visible: SLA_THRESHOLDS_US.NOMINAL_TARGET <= yCeilingUs
    },
    rtWarning: {
      valueUs: SLA_THRESHOLDS_US.RT_WARNING,
      y: valueToY(SLA_THRESHOLDS_US.RT_WARNING),
      label: "1.0 ms RT SLA",
      visible: SLA_THRESHOLDS_US.RT_WARNING <= yCeilingUs
    }
  };

  if (samples.length === 0) {
    return {
      scaleMode: mode,
      yCeilingUs,
      yTicks,
      xLabels: [],
      slaLines,
      anomalyBands: [],
      series: {
        p50: { points: [], pathD: "" },
        p95: { points: [], pathD: "" },
        p99: { points: [], pathD: "", areaD: "" }
      },
      stats: {
        sampleCount: 0,
        windowMinP50Us: 0,
        windowAvgP95Us: 0,
        windowPeakP99Us: 0,
        slaBreachCount: 0,
        latestCtxPerSec: 0
      }
    };
  }

  const n = samples.length;
  const xForIndex = (idx) => {
    if (n === 1) {
      return round1(INNER_LEFT + INNER_WIDTH / 2);
    }
    return round1(
      clamp(INNER_LEFT + (idx / (n - 1)) * INNER_WIDTH, INNER_LEFT, INNER_RIGHT)
    );
  };

  const p50Points = [];
  const p95Points = [];
  const p99Points = [];

  for (let i = 0; i < n; i += 1) {
    const s = samples[i];
    const x = xForIndex(i);
    const shared = {
      x,
      index: i,
      sequenceId: s.sequenceId,
      timestamp: s.timestamp,
      mode: s.mode,
      contextSwitchesPerSec: s.contextSwitchesPerSec
    };

    p50Points.push({ ...shared, y: valueToY(s.p50LatencyUs), valueUs: s.p50LatencyUs });
    p95Points.push({ ...shared, y: valueToY(s.p95LatencyUs), valueUs: s.p95LatencyUs });
    p99Points.push({ ...shared, y: valueToY(s.p99LatencyUs), valueUs: s.p99LatencyUs });
  }

  const p50PathD = buildPolylinePath(p50Points);
  const p95PathD = buildPolylinePath(p95Points);
  const p99PathD = buildPolylinePath(p99Points);
  const p99AreaD = buildAreaPath(p99Points, p99PathD);

  // X-axis labels (start, mid, latest)
  const labelIndices = n === 1 ? [0] : n === 2 ? [0, 1] : [0, Math.floor((n - 1) / 2), n - 1];
  const xLabels = labelIndices.map((idx) => ({
    x: p99Points[idx].x,
    sequenceId: samples[idx].sequenceId,
    timestamp: samples[idx].timestamp,
    label: `#${String(samples[idx].sequenceId).padStart(4, "0")}`
  }));

  // Contiguous anomaly tint bands where mode !== "NORMAL"
  const anomalyBands = [];
  const stepWidth = n > 1 ? INNER_WIDTH / (n - 1) : 28;
  let runStart = null;
  let runMode = null;

  for (let i = 0; i <= n; i += 1) {
    const current = i < n ? samples[i] : null;
    const isAnomaly = current !== null && current.mode !== "NORMAL";

    if (isAnomaly && runStart === null) {
      runStart = i;
      runMode = current.mode;
    } else if ((!isAnomaly || current.mode !== runMode) && runStart !== null) {
      const endIdx = i - 1;
      const xStart = round1(Math.max(INNER_LEFT, p99Points[runStart].x - stepWidth * 0.5));
      const xEnd = round1(Math.min(INNER_RIGHT, p99Points[endIdx].x + stepWidth * 0.5));
      anomalyBands.push({
        x: xStart,
        width: round1(Math.max(4, xEnd - xStart)),
        mode: runMode,
        severity: runMode === "PRIORITY_INVERSION" ? "critical" : "warning",
        startIndex: runStart,
        endIndex: endIdx
      });

      if (isAnomaly) {
        runStart = i;
        runMode = current.mode;
      } else {
        runStart = null;
        runMode = null;
      }
    }
  }

  const latest = samples[n - 1];

  return {
    scaleMode: mode,
    yCeilingUs,
    yTicks,
    xLabels,
    slaLines,
    anomalyBands,
    series: {
      p50: { points: p50Points, pathD: p50PathD },
      p95: { points: p95Points, pathD: p95PathD },
      p99: { points: p99Points, pathD: p99PathD, areaD: p99AreaD }
    },
    stats: {
      sampleCount: n,
      windowMinP50Us: minP50 === Infinity ? 0 : minP50,
      windowAvgP95Us: Math.round(sumP95 / n),
      windowPeakP99Us: peakP99,
      slaBreachCount,
      latestCtxPerSec: latest.contextSwitchesPerSec
    }
  };
}
