import React from "react";

const PADDING_CLASSES = {
  none: "p-0",
  sm: "p-2.5",
  md: "p-3",
  lg: "p-4"
};

/**
 * Native systems-IDE 1px bordered container with compact 34px toolbar header.
 */
export function Panel({
  title,
  subtitle,
  icon: Icon,
  actions,
  padding = "md",
  className = "",
  children
}) {
  const paddingClass = PADDING_CLASSES[padding] ?? PADDING_CLASSES.md;
  const hasHeader = Boolean(title || subtitle || Icon || actions);

  return (
    <section
      className={`rounded-[3px] border border-[#23232A] bg-[#101013] ${className}`}
    >
      {hasHeader ? (
        <header className="flex h-[34px] items-center justify-between gap-2.5 border-b border-[#23232A] bg-[#151519] px-3">
          <div className="flex min-w-0 items-center gap-2">
            {Icon ? (
              <Icon
                className="h-3.5 w-3.5 shrink-0 text-[#646875]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            ) : null}
            <div className="flex min-w-0 items-center gap-1.5">
              {title ? (
                <h2 className="truncate font-mono-code text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#989CA8]">
                  {title}
                </h2>
              ) : null}
              {subtitle ? (
                <>
                  <span className="text-[10px] text-[#646875]">/</span>
                  <span className="truncate text-[11px] text-[#646875]">
                    {subtitle}
                  </span>
                </>
              ) : null}
            </div>
          </div>
          {actions ? (
            <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
          ) : null}
        </header>
      ) : null}
      <div className={paddingClass}>{children}</div>
    </section>
  );
}
