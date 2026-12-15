import React, { useId, useMemo } from "react";
import { buildDualTrackProfilerModel, PROFILER_VIEWBOX } from "../../utils/visualProfilerMath.js";

/**
 * Shared Dual-Track Native SVG Profiler:
 *  - Top Track: IPC Latency (us) with SLA threshold lines & peak/recovery callouts
 *  - Bottom Track: Orthogonal Priority Inheritance step-function curves (base vs effective)
 */
export function DualTrackProfilerChart({
  data = [],
  threads = [],
  emptyMessage = "No telemetry samples available yet."
}) {
  const gradId = useId().replace(/:/g, "");
  const model = useMemo(
    () => buildDualTrackProfilerModel(data, threads),
    [data, threads]
  );

  if (model.isEmpty) {
    return (
      <div className="flex min-h-[210px] items-center justify-center rounded-[2px] border border-dashed border-[#23232A] bg-[#0C0C0F] px-4 text-center text-[11.5px] text-[#646875]">
        {emptyMessage}
      </div>
    );
  }

  const xLeft = PROFILER_VIEWBOX.padLeft;
  const xRight = PROFILER_VIEWBOX.width - PROFILER_VIEWBOX.padRight;
  const high = model.prioritySteps.highThread;
  const server = model.prioritySteps.serverThread;
  const peakExceeded = model.maxLatencyUs > 1000;
  const latencyStroke = peakExceeded ? "#F85149" : model.maxLatencyUs > 200 ? "#D29922" : "#3FB950";

  return (
    <div className="space-y-2">
      {/* Compact dual-track legend bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-mono-code text-[#989CA8]">
            <span
              className="inline-block h-2 w-2 rounded-[1px]"
              style={{ backgroundColor: latencyStroke }}
            />
            <span>IPC Latency</span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono-code text-[#989CA8]">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-[#3FB950]" />
            <span>
              {high.name} (P{high.basePriority})
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono-code text-[#ECEEF2]">
            <span
              className="inline-block h-2 w-2 rounded-[1px]"
              style={{ backgroundColor: server.hasBoostStep ? "#A371F7" : "#7AA2F7" }}
            />
            <span>
              {server.name} (
              {server.hasBoostStep
                ? `P${server.basePriority} -> P${server.peakEffectivePriority}`
                : `P${server.basePriority}`}
              )
            </span>
          </span>
        </div>

        {server.hasBoostStep ? (
          <span className="rounded-[2px] border border-[#A371F7]/40 bg-[#A371F7]/15 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#A371F7]">
            PI STEP ACTIVE
          </span>
        ) : null}
      </div>

      {/* Synchronized Dual-Track SVG */}
      <div className="overflow-hidden rounded-[2px] border border-[#23232A] bg-[#0C0C0F]">
        <svg
          viewBox={`0 0 ${PROFILER_VIEWBOX.width} ${PROFILER_VIEWBOX.height}`}
          className="block h-auto w-full select-none"
          role="img"
          aria-label="Dual-track IPC latency and thread priority step profiler"
        >
          <defs>
            <linearGradient id={`lat-${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={latencyStroke} stopOpacity="0.22" />
              <stop offset="100%" stopColor={latencyStroke} stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Top Track Header */}
          <text
            x={xLeft}
            y={13}
            fill="#646875"
            fontSize="9"
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="0.06em"
          >
            IPC LATENCY (us)
          </text>

          {/* SLA threshold horizontal lines */}
          {model.slaLines.map((sla) =>
            sla.visible ? (
              <g key={sla.valueUs}>
                <line
                  x1={xLeft}
                  y1={sla.y}
                  x2={xRight}
                  y2={sla.y}
                  stroke={sla.valueUs >= 1000 ? "#F85149" : "#34343F"}
                  strokeOpacity={sla.valueUs >= 1000 ? "0.45" : "0.65"}
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <text
                  x={xLeft - 6}
                  y={sla.y + 3}
                  textAnchor="end"
                  fill={sla.valueUs >= 1000 ? "#F85149" : "#646875"}
                  fontSize="8.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {sla.label}
                </text>
              </g>
            ) : null
          )}

          {/* Top Track Baseline */}
          <line
            x1={xLeft}
            y1={PROFILER_VIEWBOX.topTrackBottom}
            x2={xRight}
            y2={PROFILER_VIEWBOX.topTrackBottom}
            stroke="#23232A"
            strokeWidth="1"
          />

          {/* Latency area & line */}
          {model.latencyAreaD ? (
            <path d={model.latencyAreaD} fill={`url(#lat-${gradId})`} />
          ) : null}
          {model.latencyPathD ? (
            <path
              d={model.latencyPathD}
              fill="none"
              stroke={latencyStroke}
              strokeWidth="1.75"
              strokeLinejoin="round"
            />
          ) : null}

          {/* Peak callout dot & pill */}
          {model.peakPoint ? (
            <g>
              <circle
                cx={model.peakPoint.x}
                cy={model.peakPoint.y}
                r="3.5"
                fill="#09090B"
                stroke={latencyStroke}
                strokeWidth="2"
              />
              <rect
                x={Math.min(xRight - 66, Math.max(xLeft, model.peakPoint.x - 28))}
                y={Math.max(4, model.peakPoint.y - 18)}
                width="62"
                height="14"
                rx="2"
                fill="#151519"
                stroke={latencyStroke}
                strokeWidth="1"
              />
              <text
                x={Math.min(xRight - 35, Math.max(xLeft + 31, model.peakPoint.x + 3))}
                y={Math.max(14, model.peakPoint.y - 8)}
                textAnchor="middle"
                fill="#ECEEF2"
                fontSize="8.5"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="600"
              >
                {model.peakPoint.formatted}
              </text>
            </g>
          ) : null}

          {/* Recovery callout dot */}
          {model.recoveryPoint ? (
            <g>
              <circle
                cx={model.recoveryPoint.x}
                cy={model.recoveryPoint.y}
                r="3"
                fill="#3FB950"
              />
              <text
                x={Math.min(xRight - 4, model.recoveryPoint.x)}
                y={model.recoveryPoint.y - 7}
                textAnchor="end"
                fill="#3FB950"
                fontSize="8.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {model.recoveryPoint.formatted}
              </text>
            </g>
          ) : null}

          {/* Track Separator */}
          <line
            x1={xLeft}
            y1={105}
            x2={xRight}
            y2={105}
            stroke="#23232A"
            strokeWidth="1"
          />

          {/* Bottom Track Header */}
          <text
            x={xLeft}
            y={116}
            fill="#646875"
            fontSize="9"
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="0.06em"
          >
            THREAD PRIORITY STEP — BASE vs EFFECTIVE
          </text>

          {/* Priority grid ticks */}
          {model.prioritySteps.yTicks.map((tick) => (
            <g key={tick.value}>
              <line
                x1={xLeft}
                y1={tick.y}
                x2={xRight}
                y2={tick.y}
                stroke="#23232A"
                strokeOpacity="0.6"
                strokeWidth="1"
              />
              <text
                x={xLeft - 6}
                y={tick.y + 3}
                textAnchor="end"
                fill="#646875"
                fontSize="8.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {tick.label}
              </text>
            </g>
          ))}

          {/* Boosted plateau highlight fill */}
          {server.boostSegments.map((seg, idx) => (
            <rect
              key={idx}
              x={seg.x1}
              y={seg.y}
              width={Math.max(2, seg.x2 - seg.x1)}
              height={Math.max(1, PROFILER_VIEWBOX.bottomTrackBottom - seg.y)}
              fill="#A371F7"
              fillOpacity="0.14"
            />
          ))}

          {/* High-priority client reference step curve */}
          {high.pathD ? (
            <path
              d={high.pathD}
              fill="none"
              stroke="#3FB950"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          ) : null}

          {/* Server thread priority inheritance step curve */}
          {server.pathD ? (
            <path
              d={server.pathD}
              fill="none"
              stroke={server.hasBoostStep ? "#A371F7" : "#7AA2F7"}
              strokeWidth="2"
            />
          ) : null}

          {/* X-axis tick labels */}
          {model.xTicks.map((tick, idx) => (
            <text
              key={`${tick.label}-${idx}`}
              x={tick.x}
              y={PROFILER_VIEWBOX.height - 6}
              textAnchor={idx === 0 ? "start" : idx === model.xTicks.length - 1 ? "end" : "middle"}
              fill="#646875"
              fontSize="8.5"
              fontFamily="JetBrains Mono, monospace"
            >
              {tick.label}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}
