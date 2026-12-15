import React, { useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, ShieldAlert } from "lucide-react";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";

function formatAlertTime(isoTimestamp) {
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
 * Scrollable QNX 8.0 Kernel Alert Feed with active/resolved tagging and remediation guidance.
 */
export function KernelAlertFeed({
  alertHistory = [],
  activeAlerts = [],
  threads = [],
  isConnected = false,
  selectedPid = null,
  onSelectPid
}) {
  const [severityFilter, setSeverityFilter] = useState("ALL"); // "ALL" | "CRITICAL" | "WARNING"
  const [expandedAlertId, setExpandedAlertId] = useState(null);

  const activeIdSet = useMemo(
    () => new Set((Array.isArray(activeAlerts) ? activeAlerts : []).map((a) => a.id)),
    [activeAlerts]
  );

  const threadNameByPid = useMemo(() => {
    const map = new Map();
    if (Array.isArray(threads)) {
      for (const t of threads) {
        if (t && typeof t.pid === "number") {
          map.set(t.pid, t.name);
        }
      }
    }
    return map;
  }, [threads]);

  const counts = useMemo(() => {
    const safe = Array.isArray(alertHistory) ? alertHistory : [];
    let critical = 0;
    let warning = 0;
    for (const item of safe) {
      if (item.severity === "CRITICAL") {
        critical += 1;
      } else if (item.severity === "WARNING") {
        warning += 1;
      }
    }
    return {
      total: safe.length,
      critical,
      warning
    };
  }, [alertHistory]);

  const visibleAlerts = useMemo(() => {
    const safe = Array.isArray(alertHistory) ? alertHistory : [];
    if (severityFilter === "ALL") {
      return safe;
    }
    return safe.filter((a) => a.severity === severityFilter);
  }, [alertHistory, severityFilter]);

  const activeCount = Array.isArray(activeAlerts) ? activeAlerts.length : 0;

  return (
    <Panel
      title="KERNEL ALERT FEED"
      subtitle={
        <span className="font-mono-num">
          {counts.total} / 50 buffered
        </span>
      }
      icon={ShieldAlert}
      padding="none"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge
            variant={
              activeCount === 0
                ? isConnected
                  ? "nominal"
                  : "neutral"
                : activeAlerts.some((a) => a.severity === "CRITICAL")
                  ? "critical"
                  : "warning"
            }
            pulse={activeCount > 0}
          >
            <span className="font-mono-num">{activeCount} active</span>
          </StatusBadge>

          <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
            {[
              { id: "ALL", label: "All", count: counts.total },
              { id: "CRITICAL", label: "Critical", count: counts.critical },
              { id: "WARNING", label: "Warning", count: counts.warning }
            ].map((pill) => {
              const active = severityFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setSeverityFilter(pill.id)}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    active
                      ? "bg-[#151519] text-[#ECEEF2]"
                      : "text-[#646875] hover:text-[#989CA8]"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono-num text-[9.5px] text-[#646875]">
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      <div className="max-h-[340px] overflow-y-auto bg-[#0C0C0F] p-3">
        {counts.total === 0 ? (
          <div className="flex min-h-[200px] flex-col items-center justify-center rounded-[2px] border border-dashed border-[#23232A] bg-[#09090B]/40 px-4 text-center">
            <CheckCircle2
              className="h-5 w-5 text-[#3FB950]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p className="mt-2 text-[12px] text-[#989CA8]">
              No kernel anomalies recorded — all QNX 8.0 threads within real-time SLA bounds
            </p>
          </div>
        ) : visibleAlerts.length === 0 ? (
          <div className="flex min-h-[160px] flex-col items-center justify-center rounded-[2px] border border-dashed border-[#23232A] bg-[#09090B]/40 px-4 text-center">
            <p className="text-[12px] text-[#989CA8]">
              No alerts match the {severityFilter.toLowerCase()} severity filter.
            </p>
            <button
              type="button"
              onClick={() => setSeverityFilter("ALL")}
              className="mt-2.5 inline-flex h-7 items-center rounded-[2px] border border-[#34343F] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E]/60 hover:text-[#E56B2E]"
            >
              Show All
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            {visibleAlerts.map((alert) => {
              const isCritical = alert.severity === "CRITICAL";
              const isActive = activeIdSet.has(alert.id);
              const isExpanded = expandedAlertId === alert.id;

              return (
                <article
                  key={alert.id}
                  className={`rounded-[2px] border border-[#23232A] border-l-2 bg-[#101013] transition-colors ${
                    isCritical ? "border-l-[#F85149]" : "border-l-[#D29922]"
                  }`}
                >
                  {/* Crisp 1-line clickable visual strip */}
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedAlertId((prev) => (prev === alert.id ? null : alert.id))
                    }
                    className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-[#151519]/60"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isExpanded ? (
                        <ChevronDown className="h-3 w-3 shrink-0 text-[#646875]" strokeWidth={1.5} />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0 text-[#646875]" strokeWidth={1.5} />
                      )}
                      <StatusBadge variant={isCritical ? "critical" : "warning"}>
                        {alert.severity}
                      </StatusBadge>
                      <code className="shrink-0 rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-[#ECEEF2]">
                        {alert.code}
                      </code>
                      <span className="truncate text-[11.5px] font-medium text-[#ECEEF2]">
                        {alert.title}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className={`rounded-[2px] border px-1.5 py-0.5 font-mono-code text-[9.5px] font-semibold ${
                          isActive
                            ? "border-[#F85149]/40 bg-[#F85149]/10 text-[#F85149]"
                            : "border-[#3FB950]/30 bg-[#3FB950]/10 text-[#3FB950]"
                        }`}
                      >
                        {isActive ? "ACTIVE" : "RESOLVED"}
                      </span>
                      <span className="font-mono-num text-[10px] text-[#646875]">
                        {formatAlertTime(alert.timestamp)}
                      </span>
                    </div>
                  </button>

                  {/* Click-to-expand detail & remediation */}
                  {isExpanded ? (
                    <div className="space-y-2 border-t border-[#23232A] bg-[#09090B]/50 px-3 py-2.5">
                      <p className="text-[11.5px] leading-relaxed text-[#989CA8]">
                        {alert.detail}
                      </p>
                      <div className="rounded-[2px] border border-[#23232A] bg-[#09090B] px-2.5 py-1.5 font-mono-code text-[10.5px] leading-snug text-[#7AA2F7]">
                        {alert.remediation}
                      </div>
                      {Array.isArray(alert.affectedPids) && alert.affectedPids.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                            Affected:
                          </span>
                          {alert.affectedPids.map((pid) => {
                            const procName = threadNameByPid.get(pid) ?? "pid";
                            const isSelected = selectedPid === pid;
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() => onSelectPid?.(isSelected ? null : pid)}
                                className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono-num text-[10.5px] transition-colors ${
                                  isSelected
                                    ? "border-[#E56B2E] bg-[#7AA2F7]/15 text-[#ECEEF2]"
                                    : "border-[#23232A] bg-[#151519] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
                                }`}
                              >
                                {procName} · {pid}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </Panel>
  );
}
