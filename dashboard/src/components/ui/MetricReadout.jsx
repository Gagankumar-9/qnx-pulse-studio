import React from "react";

const TONE_TEXT = {
  default: "text-[#ECEEF2]",
  nominal: "text-[#3FB950]",
  warning: "text-[#D29922]",
  critical: "text-[#F85149]",
  info: "text-[#7AA2F7]",
  boosted: "text-[#A371F7]",
  copper: "text-[#E56B2E]"
};

const STRIP_COL_CLASSES = {
  4: "grid-cols-2 lg:grid-cols-4",
  6: "grid-cols-2 md:grid-cols-3 xl:grid-cols-6"
};

/**
 * Unified 1px-bordered horizontal telemetry strip dividing MetricReadout cells with hairline rules.
 */
export function MetricStrip({ columns = 6, className = "", children }) {
  const gridCols = STRIP_COL_CLASSES[columns] ?? STRIP_COL_CLASSES[6];

  return (
    <div
      className={`grid ${gridCols} divide-x divide-y divide-[#23232A] rounded-[3px] border border-[#23232A] bg-[#101013] xl:divide-y-0 ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * Compact borderless inline telemetry cell for use inside MetricStrip.
 */
export function MetricReadout({
  label,
  value,
  unit,
  sublabel,
  tone = "default",
  className = ""
}) {
  const valueToneClass = TONE_TEXT[tone] ?? TONE_TEXT.default;

  return (
    <div className={`px-3.5 py-2.5 ${className}`}>
      <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#646875]">
        {label}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span
          className={`font-mono-num text-[17px] font-medium leading-none ${valueToneClass}`}
        >
          {value}
        </span>
        {unit ? (
          <span className="font-mono-code text-[10.5px] text-[#646875]">
            {unit}
          </span>
        ) : null}
      </div>
      {sublabel ? (
        <div className="mt-1 truncate font-mono-code text-[10.5px] text-[#646875]">
          {sublabel}
        </div>
      ) : null}
    </div>
  );
}
