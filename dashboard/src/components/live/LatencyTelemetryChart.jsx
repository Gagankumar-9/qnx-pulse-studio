import React, { useMemo, useRef, useState } from "react";
import { LineChart } from "lucide-react";
import { config } from "../../config.js";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import { DualTrackProfilerChart } from "../ui/DualTrackProfilerChart.jsx";
import {
  CHART_VIEWBOX,
  SLA_THRESHOLDS_US,
  computeLatencyChartModel,
  formatLatencyUs
} from "../../utils/latencyChartMath.js";

const INNER_LEFT = CHART_VIEWBOX.padLeft;
const INNER_RIGHT = CHART_VIEWBOX.width - CHART_VIEWBOX.padRight;
const INNER_TOP = CHART_VIEWBOX.padTop;
const INNER_BOTTOM = CHART_VIEWBOX.height - CHART_VIEWBOX.padBottom;

function formatTimeHMS(isoTimestamp) {
  if (typeof isoTimestamp !== "string" || isoTimestamp.length === 0) {
    return "--:--:--";
  }
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return "--:--:--";
  }
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

/**
 * Interactive SVG rolling 60-frame QNX 8.0 IPC Latency Telemetry Chart.
 */
export function LatencyTelemetryChart({
  history = [],
  threads = [],
  isConnected = false,
  isPaused = false
}) {
  const [scaleMode, setScaleMode] = useState("linear"); // "linear" | "log" | "step"
  const [visibleSeries, setVisibleSeries] = useState({
    p50: true,
    p95: true,
    p99: true
  });
  const [hoverIndex, setHoverIndex] = useState(null);
  const svgRef = useRef(null);

  const model = useMemo(
    () =>
      computeLatencyChartModel(history, {
        scaleMode: scaleMode === "log" ? "log" : "linear"
      }),
    [history, scaleMode]
  );

  const sampleCount = model.stats.sampleCount;
  const activeIndex =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < sampleCount
      ? hoverIndex
      : sampleCount > 0
        ? sampleCount - 1
        : null;

  const activeP50 = activeIndex !== null ? model.series.p50.points[activeIndex] : null;
  const activeP95 = activeIndex !== null ? model.series.p95.points[activeIndex] : null;
  const activeP99 = activeIndex !== null ? model.series.p99.points[activeIndex] : null;

  const peakBreached = model.stats.windowPeakP99Us > SLA_THRESHOLDS_US.RT_WARNING;
  const p99StrokeColor = peakBreached ? "#F85149" : "#D29922";

  function toggleSeries(key) {
    setVisibleSeries((prev) => ({
      ...prev,
      [key]: !prev[key]
    }));
  }

  function handleMouseMove(event) {
    if (!svgRef.current || sampleCount === 0) {
      return;
    }
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const svgX = ((event.clientX - rect.left) / rect.width) * CHART_VIEWBOX.width;
    const pts = model.series.p99.points;
    let nearestIdx = 0;
    let minDist = Infinity;
    for (let i = 0; i < pts.length; i += 1) {
      const dist = Math.abs(pts[i].x - svgX);
      if (dist < minDist) {
        minDist = dist;
        nearestIdx = i;
      }
    }
    setHoverIndex(nearestIdx);
  }

  function handleKeyDown(event) {
    if (sampleCount === 0) {
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setHoverIndex((prev) => {
        const base = prev === null ? sampleCount - 1 : prev;
        return Math.max(0, base - 1);
      });
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setHoverIndex((prev) => {
        const base = prev === null ? sampleCount - 1 : prev;
        return Math.min(sampleCount - 1, base + 1);
      });
    } else if (event.key === "Escape") {
      setHoverIndex(null);
    }
  }

  const seriesToggles = [
    { key: "p50", label: "p50", color: "#3FB950" },
    { key: "p95", label: "p95", color: "#7AA2F7" },
    { key: "p99", label: "p99", color: p99StrokeColor }
  ];

  return (
    <Panel
      title="IPC LATENCY TELEMETRY"
      subtitle="Rolling 60-frame (30s) percentile window"
      icon={LineChart}
      padding="none"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Series visibility toggles */}
          <div className="inline-flex items-center gap-1">
            {seriesToggles.map((item) => {
              const active = visibleSeries[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => toggleSeries(item.key)}
                  aria-pressed={active}
                  className={`inline-flex h-6 items-center gap-1.5 rounded-[2px] border px-2 font-mono-code text-[10px] font-medium transition-colors ${
                    active
                      ? "border-[#34343F] bg-[#151519] text-[#ECEEF2]"
                      : "border-[#23232A] bg-[#09090B] text-[#646875] hover:text-[#989CA8]"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-[1px]"
                    style={{ backgroundColor: active ? item.color : "#646875" }}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Linear / Log / Step Profiler scale toggle */}
          <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
            {[
              { id: "linear", label: "Linear" },
              { id: "log", label: "Log" },
              { id: "step", label: "Step Profiler" }
            ].map((modeOption) => (
              <button
                key={modeOption.id}
                type="button"
                onClick={() => setScaleMode(modeOption.id)}
                className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                  scaleMode === modeOption.id
                    ? "bg-[#151519] text-[#ECEEF2]"
                    : "text-[#646875] hover:text-[#989CA8]"
                }`}
              >
                {modeOption.label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Fixed-height interactive crosshair readout strip (zero layout shift) */}
      <div className="flex h-8 items-center justify-between gap-2 border-b border-[#23232A] bg-[#09090B]/60 px-4 font-mono-num text-[11px]">
        {activeP99 ? (
          <>
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="text-[#989CA8]">
                SEQ #{String(activeP99.sequenceId).padStart(4, "0")}
              </span>
              <span className="text-[#646875]">·</span>
              <span className="text-[#989CA8]">
                {formatTimeHMS(activeP99.timestamp)}
              </span>
              <span className="text-[#646875]">·</span>
              <span
                className={
                  activeP99.mode === "NORMAL"
                    ? "text-[#3FB950]"
                    : activeP99.mode === "PRIORITY_INVERSION"
                      ? "text-[#F85149]"
                      : "text-[#D29922]"
                }
              >
                {activeP99.mode}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              <span className="text-[#3FB950]">
                p50 {formatLatencyUs(activeP50?.valueUs)}
              </span>
              <span className="text-[#7AA2F7]">
                p95 {formatLatencyUs(activeP95?.valueUs)}
              </span>
              <span
                className={
                  activeP99.valueUs > SLA_THRESHOLDS_US.RT_WARNING
                    ? "font-semibold text-[#F85149]"
                    : "text-[#D29922]"
                }
              >
                p99 {formatLatencyUs(activeP99.valueUs)}
              </span>
              <span className="hidden text-[#989CA8] sm:inline">
                {activeP99.contextSwitchesPerSec} ctx/s
              </span>
            </div>
          </>
        ) : (
          <div className="flex w-full items-center justify-between text-[#646875]">
            <span>
              {isConnected
                ? "Awaiting first telemetry sample..."
                : `Stream offline (${config.WS_TELEMETRY_URL})`}
            </span>
            <span>{isPaused ? "PAUSED" : "READY"}</span>
          </div>
        )}
      </div>

      {/* Main SVG Chart Canvas or Dual-Track Step Profiler */}
      <div className="bg-[#0C0C0F] p-3">
        {scaleMode === "step" ? (
          <DualTrackProfilerChart
            data={history}
            threads={threads}
            emptyMessage="Connect to the live stream to plot synchronized IPC latency and Priority Inheritance step curves."
          />
        ) : sampleCount === 0 ? (
          <div className="flex h-[200px] flex-col items-center justify-center rounded-[2px] border border-dashed border-[#23232A] bg-[#09090B]/40 px-4 text-center">
            <div className="font-mono-code text-[12px] text-[#ECEEF2]">
              No latency samples buffered yet
            </div>
            <p className="mt-1 text-[12px] text-[#646875]">
              Connect to the QNX 8.0 telemetry stream to populate rolling p50, p95, and p99 microsecond latency percentiles.
            </p>
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${CHART_VIEWBOX.width} ${CHART_VIEWBOX.height}`}
            tabIndex={0}
            role="img"
            aria-label="Rolling 60-frame QNX 8.0 IPC latency telemetry chart"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoverIndex(null)}
            onKeyDown={handleKeyDown}
            className="h-auto w-full select-none rounded-[2px] border border-[#23232A] bg-[#0C0C0F] focus:border-[#E56B2E] focus:outline-none"
          >
            {/* Vertical anomaly tint bands behind grid/series */}
            {model.anomalyBands.map((band) => (
              <rect
                key={`${band.mode}-${band.startIndex}`}
                x={band.x}
                y={INNER_TOP}
                width={band.width}
                height={INNER_BOTTOM - INNER_TOP}
                fill={
                  band.severity === "critical"
                    ? "rgba(248, 81, 73, 0.10)"
                    : "rgba(210, 153, 34, 0.10)"
                }
              />
            ))}

            {/* Horizontal 1px gridlines & left Y-axis labels */}
            {model.yTicks.map((tick) => (
              <g key={tick.valueUs}>
                <line
                  x1={INNER_LEFT}
                  y1={tick.y}
                  x2={INNER_RIGHT}
                  y2={tick.y}
                  stroke="#23232A"
                  strokeWidth="1"
                />
                <text
                  x={INNER_LEFT - 8}
                  y={tick.y + 3.5}
                  textAnchor="end"
                  fill="#646875"
                  fontSize="10"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {tick.label}
                </text>
              </g>
            ))}

            {/* 100 us nominal target line (subtle dotted when visible) */}
            {model.slaLines.nominal.visible ? (
              <g>
                <line
                  x1={INNER_LEFT}
                  y1={model.slaLines.nominal.y}
                  x2={INNER_RIGHT}
                  y2={model.slaLines.nominal.y}
                  stroke="#3FB950"
                  strokeOpacity="0.35"
                  strokeWidth="1"
                  strokeDasharray="2 4"
                />
              </g>
            ) : null}

            {/* 1.0 ms RT SLA warning threshold line */}
            {model.slaLines.rtWarning.visible ? (
              <g>
                <line
                  x1={INNER_LEFT}
                  y1={model.slaLines.rtWarning.y}
                  x2={INNER_RIGHT}
                  y2={model.slaLines.rtWarning.y}
                  stroke="#F85149"
                  strokeOpacity="0.65"
                  strokeWidth="1"
                  strokeDasharray="5 4"
                />
                <text
                  x={INNER_RIGHT - 4}
                  y={Math.max(INNER_TOP + 10, model.slaLines.rtWarning.y - 4)}
                  textAnchor="end"
                  fill="#F85149"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                >
                  {model.slaLines.rtWarning.label}
                </text>
              </g>
            ) : null}

            {/* Subtle flat translucent fill under p99 */}
            {visibleSeries.p99 && model.series.p99.areaD ? (
              <path
                d={model.series.p99.areaD}
                fill={
                  peakBreached
                    ? "rgba(248, 81, 73, 0.08)"
                    : "rgba(210, 153, 34, 0.08)"
                }
              />
            ) : null}

            {/* Series polylines (1.5px crisp strokes) */}
            {visibleSeries.p50 && model.series.p50.pathD ? (
              <path
                d={model.series.p50.pathD}
                fill="none"
                stroke="#3FB950"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            ) : null}

            {visibleSeries.p95 && model.series.p95.pathD ? (
              <path
                d={model.series.p95.pathD}
                fill="none"
                stroke="#7AA2F7"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            ) : null}

            {visibleSeries.p99 && model.series.p99.pathD ? (
              <path
                d={model.series.p99.pathD}
                fill="none"
                stroke={p99StrokeColor}
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            ) : null}

            {/* X-axis sequence markers */}
            {model.xLabels.map((lbl, idx) => (
              <text
                key={`${lbl.sequenceId}-${idx}`}
                x={lbl.x}
                y={CHART_VIEWBOX.height - 8}
                textAnchor={
                  model.xLabels.length === 1
                    ? "middle"
                    : idx === 0
                      ? "start"
                      : idx === model.xLabels.length - 1
                        ? "end"
                        : "middle"
                }
                fill="#646875"
                fontSize="10"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {lbl.label}
              </text>
            ))}

            {/* Crosshair vertical line and active point circles */}
            {activeP99 ? (
              <g>
                <line
                  x1={activeP99.x}
                  y1={INNER_TOP}
                  x2={activeP99.x}
                  y2={INNER_BOTTOM}
                  stroke="#E56B2E" strokeOpacity={hoverIndex !== null ? 0.65 : 0.28}
                  strokeWidth="1"
                  strokeDasharray={hoverIndex !== null ? undefined : "2 3"}
                />
                {visibleSeries.p50 && activeP50 ? (
                  <circle
                    cx={activeP50.x}
                    cy={activeP50.y}
                    r="3"
                    fill="#0C0C0F"
                    stroke="#3FB950"
                    strokeWidth="1.5"
                  />
                ) : null}
                {visibleSeries.p95 && activeP95 ? (
                  <circle
                    cx={activeP95.x}
                    cy={activeP95.y}
                    r="3"
                    fill="#0C0C0F"
                    stroke="#7AA2F7"
                    strokeWidth="1.5"
                  />
                ) : null}
                {visibleSeries.p99 && activeP99 ? (
                  <circle
                    cx={activeP99.x}
                    cy={activeP99.y}
                    r="3.2"
                    fill="#0C0C0F"
                    stroke={
                      activeP99.valueUs > SLA_THRESHOLDS_US.RT_WARNING
                        ? "#F85149"
                        : "#D29922"
                    }
                    strokeWidth="1.5"
                  />
                ) : null}
              </g>
            ) : null}
          </svg>
        )}
      </div>

      {/* Footer KPI Strip */}
      <div className="grid grid-cols-2 divide-x divide-y divide-[#23232A] border-t border-[#23232A] bg-[#101013] sm:grid-cols-4 sm:divide-y-0">
        <div className="px-3.5 py-2.5">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#646875]">
            Window Min p50
          </div>
          <div className="mt-0.5 font-mono-num text-[13px] font-semibold text-[#3FB950]">
            {sampleCount > 0 ? formatLatencyUs(model.stats.windowMinP50Us) : "—"}
          </div>
        </div>

        <div className="px-3.5 py-2.5">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#646875]">
            Window Avg p95
          </div>
          <div className="mt-0.5 font-mono-num text-[13px] font-semibold text-[#7AA2F7]">
            {sampleCount > 0 ? formatLatencyUs(model.stats.windowAvgP95Us) : "—"}
          </div>
        </div>

        <div className="px-3.5 py-2.5">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#646875]">
            Window Peak p99
          </div>
          <div
            className={`mt-0.5 font-mono-num text-[13px] font-semibold ${
              peakBreached ? "text-[#F85149]" : "text-[#D29922]"
            }`}
          >
            {sampleCount > 0 ? formatLatencyUs(model.stats.windowPeakP99Us) : "—"}
          </div>
        </div>

        <div className="px-3.5 py-2.5">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#646875]">
            SLA Breaches (&gt;1ms)
          </div>
          <div className="mt-0.5 flex items-center gap-2">
            <span
              className={`font-mono-num text-[13px] font-semibold ${
                model.stats.slaBreachCount > 0 ? "text-[#F85149]" : "text-[#3FB950]"
              }`}
            >
              {sampleCount > 0 ? model.stats.slaBreachCount : "—"}
            </span>
            {sampleCount > 0 ? (
              <StatusBadge
                variant={model.stats.slaBreachCount > 0 ? "critical" : "nominal"}
              >
                {model.stats.slaBreachCount > 0 ? "BREACH" : "SLA OK"}
              </StatusBadge>
            ) : null}
          </div>
        </div>
      </div>
    </Panel>
  );
}
