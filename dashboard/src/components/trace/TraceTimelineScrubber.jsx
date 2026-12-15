import React, { useEffect, useId, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward
} from "lucide-react";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import { formatLatencyUs } from "../../utils/latencyChartMath.js";
import {
  SCRUBBER_LAYOUT,
  buildSwimlaneModel,
  computeReplayStateAtIndex,
  findNextAnomalyIndex
} from "../../utils/timelineScrubberMath.js";
import { buildIncidentGanttModel } from "../../utils/visualProfilerMath.js";

const PLAYBACK_SPEEDS = Object.freeze([
  { id: "0.5x", label: "0.5x", intervalMs: 900 },
  { id: "1x", label: "1x", intervalMs: 450 },
  { id: "2x", label: "2x", intervalMs: 220 }
]);

function getVisualBadgeVariant(kind) {
  switch (kind) {
    case "boost":
      return "boosted";
    case "critical":
      return "critical";
    case "warning":
      return "warning";
    case "ipc":
      return "info";
    default:
      return "nominal";
  }
}

/**
 * Interactive QNX 8.0 traceprinter Millisecond Timeline Scrubber.
 */
export function TraceTimelineScrubber({
  timeline = [],
  threads = [],
  anomalies = [],
  durationMs = 0,
  captureKey = "",
  selectedTracePid = null,
  onSelectTracePid
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedId, setSpeedId] = useState("1x");
  const hatchPatternId = useId().replace(/:/g, "");

  const safeTimeline = useMemo(
    () => (Array.isArray(timeline) ? timeline : []),
    [timeline]
  );

  // Reset scrubber state cleanly whenever capture changes
  useEffect(() => {
    setActiveIndex(0);
    setIsPlaying(false);
  }, [captureKey]);

  // Playback timer cleaned up on unmount, pause, or speed change
  useEffect(() => {
    if (!isPlaying || safeTimeline.length <= 1) {
      return undefined;
    }

    const speedObj =
      PLAYBACK_SPEEDS.find((s) => s.id === speedId) ?? PLAYBACK_SPEEDS[1];

    const timer = setInterval(() => {
      setActiveIndex((prev) => {
        if (prev >= safeTimeline.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        const next = prev + 1;
        if (next >= safeTimeline.length - 1) {
          setIsPlaying(false);
        }
        return next;
      });
    }, speedObj.intervalMs);

    return () => clearInterval(timer);
  }, [isPlaying, speedId, safeTimeline.length]);

  const model = useMemo(
    () => buildSwimlaneModel(safeTimeline, threads, durationMs),
    [safeTimeline, threads, durationMs]
  );

  const ganttModel = useMemo(
    () => buildIncidentGanttModel(safeTimeline, threads, anomalies, durationMs),
    [safeTimeline, threads, anomalies, durationMs]
  );

  const clampedIndex =
    safeTimeline.length > 0
      ? Math.min(Math.max(0, activeIndex), safeTimeline.length - 1)
      : 0;

  const replayState = useMemo(
    () => computeReplayStateAtIndex(safeTimeline, threads, clampedIndex),
    [safeTimeline, threads, clampedIndex]
  );

  const hasTimelineAnomalies = useMemo(
    () => findNextAnomalyIndex(safeTimeline, 0, "next") !== -1,
    [safeTimeline]
  );

  const activePlotted =
    model.plottedEvents[clampedIndex] ?? null;

  const boostedPidSet = useMemo(
    () => new Set(replayState.activeBoosts.map((b) => b.pid)),
    [replayState.activeBoosts]
  );

  function handleTogglePlay() {
    if (safeTimeline.length <= 1) {
      return;
    }
    if (!isPlaying && clampedIndex >= safeTimeline.length - 1) {
      setActiveIndex(0);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((prev) => !prev);
  }

  function handleStep(delta) {
    if (safeTimeline.length === 0) {
      return;
    }
    setIsPlaying(false);
    setActiveIndex((prev) =>
      Math.min(safeTimeline.length - 1, Math.max(0, prev + delta))
    );
  }

  function handleJumpAnomaly(direction) {
    const idx = findNextAnomalyIndex(safeTimeline, clampedIndex, direction);
    if (idx !== -1) {
      setIsPlaying(false);
      setActiveIndex(idx);
    }
  }

  function handleReset() {
    setIsPlaying(false);
    setActiveIndex(0);
  }

  return (
    <Panel
      title="INTERACTIVE TIMELINE SCRUBBER"
      subtitle={
        <span className="font-mono-num">
          {safeTimeline.length} kernel events · {model.effectiveDurationMs} ms span
          {Array.isArray(anomalies) && anomalies.length > 0
            ? ` · ${anomalies.length} diagnostic anomalies`
            : ""}
        </span>
      }
      icon={Layers}
      padding="none"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Play / Pause */}
          <button
            type="button"
            disabled={safeTimeline.length <= 1}
            onClick={handleTogglePlay}
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#34343F] bg-[#151519] px-2 text-[10.5px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E] hover:text-[#E56B2E] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isPlaying ? (
              <>
                <Pause className="h-3 w-3 text-[#D29922]" strokeWidth={1.5} aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3 text-[#3FB950]" strokeWidth={1.5} aria-hidden="true" />
                <span>Play</span>
              </>
            )}
          </button>

          {/* Prev / Next Step */}
          <div className="inline-flex items-center rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
            <button
              type="button"
              disabled={safeTimeline.length === 0 || clampedIndex === 0}
              onClick={() => handleStep(-1)}
              title="Previous event"
              aria-label="Previous event"
              className="inline-flex h-5 w-6 items-center justify-center rounded text-[#989CA8] hover:bg-[#151519] hover:text-[#ECEEF2] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              disabled={
                safeTimeline.length === 0 ||
                clampedIndex >= safeTimeline.length - 1
              }
              onClick={() => handleStep(1)}
              title="Next event"
              aria-label="Next event"
              className="inline-flex h-5 w-6 items-center justify-center rounded text-[#989CA8] hover:bg-[#151519] hover:text-[#ECEEF2] disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>

          {/* Speed pills */}
          <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
            {PLAYBACK_SPEEDS.map((spd) => {
              const active = speedId === spd.id;
              return (
                <button
                  key={spd.id}
                  type="button"
                  onClick={() => setSpeedId(spd.id)}
                  className={`rounded px-1.5 py-0.5 font-mono-num text-[10px] font-medium transition-colors ${
                    active
                      ? "bg-[#151519] text-[#ECEEF2]"
                      : "text-[#646875] hover:text-[#989CA8]"
                  }`}
                >
                  {spd.label}
                </button>
              );
            })}
          </div>

          {/* Anomaly Jump Controls */}
          <button
            type="button"
            disabled={!hasTimelineAnomalies}
            onClick={() => handleJumpAnomaly("prev")}
            title={
              hasTimelineAnomalies
                ? "Jump to previous anomaly event"
                : "No anomalies in this capture"
            }
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 text-[10.5px] font-medium text-[#989CA8] transition-colors hover:border-[#34343F] hover:text-[#ECEEF2] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SkipBack className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>Prev Anomaly</span>
          </button>

          <button
            type="button"
            disabled={!hasTimelineAnomalies}
            onClick={() => handleJumpAnomaly("next")}
            title={
              hasTimelineAnomalies
                ? "Jump to next anomaly event"
                : "No anomalies in this capture"
            }
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 text-[10.5px] font-medium text-[#989CA8] transition-colors hover:border-[#34343F] hover:text-[#ECEEF2] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Next Anomaly</span>
            <SkipForward className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
          </button>

          {/* Reset */}
          <button
            type="button"
            disabled={safeTimeline.length === 0 || clampedIndex === 0}
            onClick={handleReset}
            title="Reset timeline scrubber to start"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#09090B] px-2 text-[10.5px] font-medium text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      }
    >
      {safeTimeline.length === 0 ? (
        <div className="px-4 py-10 text-center">
          <div className="font-mono-code text-[12px] text-[#ECEEF2]">
            No traceprinter timeline events present in active capture
          </div>
          <p className="mt-1 text-[12px] text-[#646875]">
            Load a capture containing traceprinter microsecond kernel events to scrub thread scheduling and IPC transitions.
          </p>
        </div>
      ) : (
        <>
          {/* Scrubber Range Bar & Time Readout Strip */}
          <div className="space-y-2 border-b border-[#23232A] bg-[#09090B]/60 px-4 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono-num text-[11px]">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-semibold text-[#ECEEF2]">
                  EVENT {String(clampedIndex + 1).padStart(2, "0")} /{" "}
                  {String(safeTimeline.length).padStart(2, "0")}
                </span>
                <span className="text-[#646875]">·</span>
                <span className="text-[#7AA2F7]">
                  T+{replayState.elapsedMs} ms / {model.effectiveDurationMs} ms
                </span>
                <span className="text-[#646875]">·</span>
                <span
                  className={
                    replayState.peakLatencySoFarUs >= 2000
                      ? "font-semibold text-[#F85149]"
                      : "text-[#989CA8]"
                  }
                >
                  PEAK SO FAR: {formatLatencyUs(replayState.peakLatencySoFarUs)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {replayState.activeBoosts.length > 0 ? (
                  <StatusBadge variant="boosted" pulse>
                    PI BOOST ACTIVE
                  </StatusBadge>
                ) : (
                  <StatusBadge variant="neutral">BASE PRIORITY</StatusBadge>
                )}
              </div>
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(0, safeTimeline.length - 1)}
              value={clampedIndex}
              onChange={(e) => {
                setIsPlaying(false);
                setActiveIndex(Number(e.target.value));
              }}
              aria-label="Scrub QNX traceprinter timeline"
              className="h-1.5 w-full cursor-pointer accent-[#E56B2E]"
            />
          </div>

          {/* Engineering Swimlane SVG Canvas */}
          <div className="bg-[#0C0C0F] p-3">
            <svg
              viewBox={`0 0 ${model.svgWidth} ${model.svgHeight}`}
              className="h-auto w-full select-none rounded-[2px] border border-[#23232A] bg-[#0C0C0F]"
              role="img"
              aria-label="QNX traceprinter millisecond swimlane timeline"
            >
              <defs>
                <pattern
                  id={`gantt-hatch-${hatchPatternId}`}
                  width="6"
                  height="6"
                  patternTransform="rotate(45 0 0)"
                  patternUnits="userSpaceOnUse"
                >
                  <rect width="6" height="6" fill="#F85149" fillOpacity="0.14" />
                  <line
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="6"
                    stroke="#F85149"
                    strokeOpacity="0.45"
                    strokeWidth="2"
                  />
                </pattern>
              </defs>

              {/* Top axis header background */}
              <rect
                x="0"
                y="0"
                width={model.svgWidth}
                height={SCRUBBER_LAYOUT.topPad}
                fill="#101013"
              />
              <text
                x="12"
                y="18"
                fill="#646875"
                fontSize="10"
                fontWeight="600"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                THREAD / PID
              </text>

              {/* Left lane column separator */}
              <line
                x1={SCRUBBER_LAYOUT.labelWidth}
                y1="0"
                x2={SCRUBBER_LAYOUT.labelWidth}
                y2={model.svgHeight}
                stroke="#23232A"
                strokeWidth="1"
              />

              {/* Time ticks & vertical gridlines */}
              {model.timeTicks.map((tick) => (
                <g key={tick.ratio}>
                  <line
                    x1={tick.x}
                    y1={SCRUBBER_LAYOUT.topPad}
                    x2={tick.x}
                    y2={model.svgHeight - SCRUBBER_LAYOUT.bottomPad}
                    stroke="#23232A"
                    strokeWidth="1"
                    strokeDasharray="2 4"
                  />
                  <text
                    x={tick.x}
                    y="18"
                    textAnchor="middle"
                    fill="#989CA8"
                    fontSize="10"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {tick.label}
                  </text>
                </g>
              ))}

              {/* Swimlanes */}
              {model.lanes.map((lane) => {
                const yTop =
                  SCRUBBER_LAYOUT.topPad +
                  lane.laneIndex * SCRUBBER_LAYOUT.laneHeight;
                const isSelected = selectedTracePid === lane.pid;
                const isBoosted = boostedPidSet.has(lane.pid);

                return (
                  <g
                    key={lane.pid}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      onSelectTracePid?.(isSelected ? null : lane.pid)
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectTracePid?.(isSelected ? null : lane.pid);
                      }
                    }}
                    className="cursor-pointer focus:outline-none"
                  >
                    <rect
                      x="0"
                      y={yTop}
                      width={model.svgWidth}
                      height={SCRUBBER_LAYOUT.laneHeight}
                      fill={
                        isSelected
                          ? "rgba(229, 107, 46, 0.10)"
                          : isBoosted
                            ? "rgba(163, 113, 247, 0.08)"
                            : "transparent"
                      }
                    />
                    <line
                      x1="0"
                      y1={yTop + SCRUBBER_LAYOUT.laneHeight}
                      x2={model.svgWidth}
                      y2={yTop + SCRUBBER_LAYOUT.laneHeight}
                      stroke="#23232A"
                      strokeWidth="1"
                    />

                    {/* Lane track centerline */}
                    <line
                      x1={SCRUBBER_LAYOUT.labelWidth}
                      y1={lane.yCenter}
                      x2={model.svgWidth - SCRUBBER_LAYOUT.rightPad}
                      y2={lane.yCenter}
                      stroke="#23232A"
                      strokeOpacity="0.6"
                      strokeWidth="1"
                    />

                    {/* Lane left label */}
                    <text
                      x="12"
                      y={lane.yCenter + 3.5}
                      fill={isSelected ? "#E56B2E" : isBoosted ? "#A371F7" : "#ECEEF2"}
                      fontSize="11"
                      fontWeight={isSelected || isBoosted ? "600" : "500"}
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {lane.name.slice(0, 14)}
                    </text>

                    <text
                      x={SCRUBBER_LAYOUT.labelWidth - 10}
                      y={lane.yCenter + 3.5}
                      textAnchor="end"
                      fill={isBoosted ? "#A371F7" : "#646875"}
                      fontSize="10"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      {lane.basePriority >= 0 ? `P${lane.basePriority}` : `:${lane.pid}`}
                    </text>
                  </g>
                );
              })}

              {/* Perfetto-style Gantt duration spans (Stall, PI Boost, Nominal) */}
              {ganttModel.spans.map((span) => {
                const isStall = span.kind === "stall";
                const isBoost = span.kind === "boost";
                const fill = isStall
                  ? `url(#gantt-hatch-${hatchPatternId})`
                  : isBoost
                    ? "rgba(163, 113, 247, 0.22)"
                    : "rgba(63, 185, 80, 0.14)";
                const stroke = isStall ? "#F85149" : isBoost ? "#A371F7" : "#3FB950";
                const showText =
                  (isStall && span.width >= 76) ||
                  (isBoost && span.width >= 96);

                return (
                  <g key={span.id} pointerEvents="none">
                    <rect
                      x={span.x}
                      y={span.yCenter - 9}
                      width={span.width}
                      height="18"
                      rx="2"
                      fill={fill}
                      stroke={stroke}
                      strokeOpacity={isStall || isBoost ? "0.7" : "0.35"}
                      strokeWidth="1"
                    />
                    {showText ? (
                      <text
                        x={span.x + span.width / 2}
                        y={span.yCenter + 3}
                        textAnchor="middle"
                        fill="#ECEEF2"
                        fontSize="8.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {span.label}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {/* Vertical milestone callout lines & bottom T+ms ticks */}
              {ganttModel.milestones.map((ms, idx) => (
                <g key={`${ms.kind}-${ms.relativeMs}-${idx}`} pointerEvents="none">
                  <line
                    x1={ms.x}
                    y1={SCRUBBER_LAYOUT.topPad}
                    x2={ms.x}
                    y2={model.svgHeight - SCRUBBER_LAYOUT.bottomPad + 4}
                    stroke={ms.color}
                    strokeOpacity="0.45"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={ms.x}
                    y={model.svgHeight - 7}
                    textAnchor="middle"
                    fill={ms.color === "#646875" ? "#646875" : ms.color}
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, ui-monospace, monospace"
                  >
                    {ms.label}
                  </text>
                </g>
              ))}

              {/* Vertical playhead cursor line */}
              {activePlotted ? (
                <line
                  x1={activePlotted.x}
                  y1={SCRUBBER_LAYOUT.topPad}
                  x2={activePlotted.x}
                  y2={model.svgHeight - SCRUBBER_LAYOUT.bottomPad}
                  stroke="#E56B2E"
                  strokeWidth="1.5"
                />
              ) : null}

              {/* Event markers */}
              {model.plottedEvents.map((ev) => {
                const isActive = ev.eventIndex === clampedIndex;
                const { shape, color, label } = ev.visual;

                return (
                  <g
                    key={ev.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Event ${ev.eventIndex + 1}: ${ev.summary} (${label})`}
                    onClick={() => {
                      setIsPlaying(false);
                      setActiveIndex(ev.eventIndex);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setIsPlaying(false);
                        setActiveIndex(ev.eventIndex);
                      }
                    }}
                    className="cursor-pointer focus:outline-none"
                  >
                    {isActive ? (
                      <circle
                        cx={ev.x}
                        cy={ev.y}
                        r="8"
                        fill="none"
                        stroke="#ECEEF2"
                        strokeWidth="1.5"
                      />
                    ) : null}

                    {shape === "diamond" ? (
                      <polygon
                        points={`${ev.x},${ev.y - 6} ${ev.x + 6},${ev.y} ${ev.x},${ev.y + 6} ${ev.x - 6},${ev.y}`}
                        fill={color}
                        stroke="#0C0C0F"
                        strokeWidth="1"
                      />
                    ) : (
                      <circle
                        cx={ev.x}
                        cy={ev.y}
                        r={isActive ? 5 : 4}
                        fill={color}
                        stroke="#0C0C0F"
                        strokeWidth="1"
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Active Event Inspector Card */}
          {replayState.activeEvent ? (
            <div className="border-t border-[#23232A] bg-[#151519] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    variant={getVisualBadgeVariant(
                      activePlotted?.visual?.kind ?? "nominal"
                    )}
                  >
                    {activePlotted?.visual?.label ?? "EVENT"}
                  </StatusBadge>
                  <code className="rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-code text-[11px] font-semibold text-[#ECEEF2]">
                    {replayState.activeEvent.eventClass} /{" "}
                    {replayState.activeEvent.eventType}
                  </code>
                  <span className="font-mono-num text-[11px] text-[#989CA8]">
                    {replayState.activeEvent.processName} (PID{" "}
                    {replayState.activeEvent.pid ?? "—"}) · CPU{" "}
                    {replayState.activeEvent.cpu}
                  </span>
                </div>

                {replayState.activeEvent.latencyUs !== null ? (
                  <span className="font-mono-num text-[11px] font-semibold text-[#7AA2F7]">
                    Latency: {formatLatencyUs(replayState.activeEvent.latencyUs)}
                  </span>
                ) : null}
              </div>

              <p className="mt-1.5 text-[12px] leading-relaxed text-[#ECEEF2]">
                {replayState.microkernelNote}
              </p>

              {replayState.activeBoosts.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#A371F7]">
                    Active Priority Inheritance:
                  </span>
                  {replayState.activeBoosts.map((boost) => (
                    <span
                      key={boost.pid}
                      className="rounded-[2px] border border-[#A371F7]/40 bg-[#A371F7]/15 px-2 py-0.5 font-mono-num text-[10.5px] font-semibold text-[#A371F7]"
                    >
                      {boost.name} (PID {boost.pid}): {boost.oldPrio} -&gt;{" "}
                      {boost.newPrio} @ T+{boost.atRelativeMs} ms
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="mt-2 overflow-x-auto rounded-[2px] border border-[#23232A] bg-[#09090B] px-2.5 py-1.5 font-mono-code text-[10.5px] text-[#989CA8]">
                {replayState.activeEvent.rawLine}
              </div>
            </div>
          ) : null}

          {/* Compact Legend Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#23232A] bg-[#101013] px-4 py-2 text-[11px] text-[#989CA8]">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[1px] bg-[#3FB950]" />
                <span>Sched</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[1px] bg-[#7AA2F7]" />
                <span>IPC (MsgSend/Reply)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[1px] bg-[#D29922]" />
                <span>Warning</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[1px] bg-[#F85149]" />
                <span>Critical / Stall</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rotate-45 bg-[#A371F7]" />
                <span>Priority Boost (Diamond)</span>
              </span>
            </div>

            <span className="font-mono-code text-[10px] text-[#646875]">
              Click lane or marker to inspect
            </span>
          </div>
        </>
      )}
    </Panel>
  );
}
