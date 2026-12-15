import React from "react";

const VARIANT_STYLES = {
  nominal: {
    tag: "border-[#3FB950]/35 bg-[#3FB950]/10 text-[#3FB950]",
    led: "bg-[#3FB950]"
  },
  warning: {
    tag: "border-[#D29922]/35 bg-[#D29922]/10 text-[#D29922]",
    led: "bg-[#D29922]"
  },
  critical: {
    tag: "border-[#F85149]/35 bg-[#F85149]/10 text-[#F85149]",
    led: "bg-[#F85149]"
  },
  info: {
    tag: "border-[#7AA2F7]/35 bg-[#7AA2F7]/10 text-[#7AA2F7]",
    led: "bg-[#7AA2F7]"
  },
  boosted: {
    tag: "border-[#A371F7]/35 bg-[#A371F7]/10 text-[#A371F7]",
    led: "bg-[#A371F7]"
  },
  copper: {
    tag: "border-[#E56B2E]/40 bg-[#E56B2E]/10 text-[#E56B2E]",
    led: "bg-[#E56B2E]"
  },
  neutral: {
    tag: "border-[#23232A] bg-[#151519] text-[#989CA8]",
    led: "bg-[#646875]"
  }
};

/**
 * Sharp hardware-instrument telemetry tag with 4px square LED indicator.
 */
export function StatusBadge({
  variant = "neutral",
  pulse = false,
  children,
  className = ""
}) {
  const styles = VARIANT_STYLES[variant] ?? VARIANT_STYLES.neutral;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[2px] border px-1.5 py-0.5 font-mono-num text-[10px] font-medium uppercase leading-none tracking-[0.06em] ${styles.tag} ${className}`}
    >
      <span
        className={`inline-block h-1 w-1 shrink-0 rounded-[1px] ${styles.led} ${
          pulse ? "opacity-100" : "opacity-85"
        }`}
        aria-hidden="true"
      />
      <span>{children}</span>
    </span>
  );
}
