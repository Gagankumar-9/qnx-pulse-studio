import React, { useMemo } from "react";
import { computeReadinessGaugeArc } from "../../utils/visualProfilerMath.js";

/**
 * Pure native SVG circular readiness / self-audit dial (0..100).
 */
export function ReadinessGaugeSvg({
  score = 0,
  size = 104,
  sublabel = "QNX 8.0"
}) {
  const arc = useMemo(() => computeReadinessGaugeArc(score), [score]);

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg
        viewBox="0 0 96 96"
        width={size}
        height={size}
        className="-rotate-90 select-none"
        role="img"
        aria-label={`Readiness score ${arc.score} out of 100 (${arc.gradeLabel})`}
      >
        <circle
          cx="48"
          cy="48"
          r={arc.radius}
          fill="none"
          stroke="#23232A"
          strokeWidth="7"
        />
        <circle
          cx="48"
          cy="48"
          r={arc.radius}
          fill="none"
          stroke={arc.color}
          strokeWidth="7"
          strokeLinecap="butt"
          strokeDasharray={arc.strokeDasharray}
          strokeDashoffset={arc.strokeDashoffset}
          style={{ transition: "stroke-dashoffset 220ms ease" }}
        />
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-mono-num text-[20px] font-semibold leading-none text-[#ECEEF2]">
          {arc.score}
        </span>
        <span
          className="mt-1 font-mono-code text-[8.5px] font-semibold uppercase tracking-[0.06em]"
          style={{ color: arc.color }}
        >
          {arc.gradeLabel}
        </span>
        <span className="mt-0.5 font-mono-code text-[8px] text-[#646875]">
          {sublabel}
        </span>
      </div>
    </div>
  );
}
