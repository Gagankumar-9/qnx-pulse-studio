import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileText,
  Search,
  ShieldAlert,
  X
} from "lucide-react";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import {
  QNX_POLICY_META,
  QNX_STATE_META,
  computePriorityDelta,
  resolveBlockedTarget
} from "../../utils/threadFormatters.js";
import { filterSlogEntries } from "../../utils/traceValidation.js";

function shortenCaption(text, maxWords = 9) {
  if (typeof text !== "string" || text.trim().length === 0) {
    return "";
  }
  const words = text.trim().split(/\s+/);
  if (words.length <= maxWords) {
    return words.join(" ");
  }
  return `${words.slice(0, maxWords).join(" ")}...`;
}

function getHealthTone(healthStatus) {
  switch (healthStatus) {
    case "CRITICAL":
      return "critical";
    case "WARNING":
      return "warning";
    case "NOMINAL":
      return "nominal";
    default:
      return "default";
  }
}

function getSeverityBadgeVariant(severity) {
  switch (severity) {
    case "critical":
      return "critical";
    case "warning":
      return "warning";
    case "boosted":
      return "boosted";
    default:
      return "info";
  }
}

/**
 * Displays parsed QNX 8.0 KPI summary, anomalies, pidin threads, and slog2info logs.
 */
export function ParsedDiagnosticsPanel({
  analysis = null,
  activeSourceLabel = "",
  selectedTracePid = null,
  onSelectTracePid
}) {
  const [slogSeverity, setSlogSeverity] = useState("ALL");
  const [slogQuery, setSlogQuery] = useState("");
  const [expandedAnomalyId, setExpandedAnomalyId] = useState(null);

  const summary = analysis?.summary ?? null;
  const threads = useMemo(
    () => (Array.isArray(analysis?.threads) ? analysis.threads : []),
    [analysis]
  );
  const anomalies = useMemo(
    () => (Array.isArray(analysis?.anomalies) ? analysis.anomalies : []),
    [analysis]
  );
  const slogEntries = useMemo(
    () => (Array.isArray(analysis?.slogEntries) ? analysis.slogEntries : []),
    [analysis]
  );

  const threadNameByPid = useMemo(() => {
    const map = new Map();
    for (const t of threads) {
      map.set(t.pid, t.name);
    }
    return map;
  }, [threads]);

  const slogCounts = useMemo(() => {
    let critical = 0;
    let warning = 0;
    let info = 0;
    for (const entry of slogEntries) {
      if (entry.severity === "critical") {
        critical += 1;
      } else if (entry.severity === "warning") {
        warning += 1;
      } else {
        info += 1;
      }
    }
    return { total: slogEntries.length, critical, warning, info };
  }, [slogEntries]);

  const filteredSlogs = useMemo(
    () =>
      filterSlogEntries(slogEntries, {
        severity: slogSeverity,
        query: slogQuery
      }),
    [slogEntries, slogSeverity, slogQuery]
  );

  if (!analysis || !summary) {
    return (
      <Panel
        title="PARSED QNX 8.0 DIAGNOSTICS"
        subtitle="Awaiting capture pack"
        icon={ShieldAlert}
      >
        <div className="px-4 py-10 text-center text-[12px] text-[#989CA8]">
          Select a built-in QNX 8.0 capture pack or upload/paste a CLI capture to inspect threads, anomalies, and slog2info logs.
        </div>
      </Panel>
    );
  }

  return (
    <div className="space-y-3">
      {/* Visual Anomaly Decomposition Strip (4-column grid) */}
      <Panel
        title="ANOMALY DECOMPOSITION & QNX FIX PIPELINE"
        subtitle={`${anomalies.length} findings · ${summary.detectedFormats.join(" / ")} · ${summary.parsedLines}/${summary.totalLines}L`}
        icon={ShieldAlert}
        actions={
          <StatusBadge
            variant={
              anomalies.length === 0
                ? "nominal"
                : summary.healthStatus === "CRITICAL"
                  ? "critical"
                  : "warning"
            }
          >
            {summary.healthStatus}
          </StatusBadge>
        }
      >
        {anomalies.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-3.5 py-3 text-[12px] text-[#989CA8]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#3FB950]" strokeWidth={1.5} aria-hidden="true" />
            <span>
              No scheduling, priority-inversion, or slog2 faults detected in this capture
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-4">
            {anomalies.slice(0, 3).map((anom) => {
              const isExpanded = expandedAnomalyId === anom.id;
              const pids = Array.isArray(anom.affectedPids) ? anom.affectedPids : [];
              const firstPid = pids[0] ?? null;
              const secondPid = pids[1] ?? null;
              const firstProc = firstPid !== null ? threadNameByPid.get(firstPid) ?? `pid ${firstPid}` : null;
              const secondProc = secondPid !== null ? threadNameByPid.get(secondPid) ?? `pid ${secondPid}` : null;
              const isBoost = anom.severity === "boosted" || String(anom.code).includes("PI") || String(anom.title).toLowerCase().includes("inherit");

              return (
                <div
                  key={anom.id}
                  className={`flex flex-col justify-between rounded-[2px] border border-[#23232A] border-l-2 bg-[#0C0C0F] p-2.5 ${
                    anom.severity === "critical"
                      ? "border-l-[#F85149]"
                      : isBoost
                        ? "border-l-[#A371F7]"
                        : "border-l-[#D29922]"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge variant={getSeverityBadgeVariant(anom.severity)}>
                          {anom.severity.toUpperCase()}
                        </StatusBadge>
                        <code className="font-mono-code text-[10px] text-[#ECEEF2]">
                          {anom.code}
                        </code>
                      </div>
                      <span className="font-mono-num text-[10px] text-[#646875]">
                        T+{anom.relativeMs}ms
                      </span>
                    </div>

                    {/* Visual mini-diagram / chip flow */}
                    <div className="mt-2 flex flex-wrap items-center gap-1 font-mono-num text-[10.5px]">
                      {firstProc ? (
                        <button
                          type="button"
                          onClick={() =>
                            onSelectTracePid?.(selectedTracePid === firstPid ? null : firstPid)
                          }
                          className={`rounded-[2px] border px-1.5 py-0.5 transition-colors ${
                            selectedTracePid === firstPid
                              ? "border-[#E56B2E] bg-[#E56B2E]/15 text-[#ECEEF2]"
                              : "border-[#23232A] bg-[#151519] text-[#ECEEF2] hover:border-[#34343F]"
                          }`}
                        >
                          [{firstProc}]
                        </button>
                      ) : null}
                      {firstProc && secondProc ? (
                        <>
                          <span
                            className={`text-[9.5px] font-semibold ${
                              isBoost ? "text-[#A371F7]" : "text-[#F85149]"
                            }`}
                          >
                            {isBoost ? "--BOOST-->" : "--BLOCKED-->"}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onSelectTracePid?.(selectedTracePid === secondPid ? null : secondPid)
                            }
                            className={`rounded-[2px] border px-1.5 py-0.5 transition-colors ${
                              selectedTracePid === secondPid
                                ? "border-[#E56B2E] bg-[#E56B2E]/15 text-[#ECEEF2]"
                                : "border-[#23232A] bg-[#151519] text-[#ECEEF2] hover:border-[#34343F]"
                            }`}
                          >
                            [{secondProc}]
                          </button>
                        </>
                      ) : null}
                    </div>

                    <div className="mt-2 text-[11.5px] font-medium text-[#ECEEF2]">
                      {shortenCaption(anom.title, 9)}
                    </div>
                  </div>

                  <div className="mt-2 border-t border-[#23232A] pt-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedAnomalyId((prev) => (prev === anom.id ? null : anom.id))
                      }
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-[#989CA8] hover:text-[#ECEEF2]"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3 w-3" strokeWidth={1.5} />
                      ) : (
                        <ChevronRight className="h-3 w-3" strokeWidth={1.5} />
                      )}
                      <span>{isExpanded ? "Hide Note" : "Details & Fix"}</span>
                    </button>

                    {isExpanded ? (
                      <div className="mt-1.5 space-y-1.5">
                        <p className="text-[11px] leading-snug text-[#989CA8]">{anom.detail}</p>
                        <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2 py-1 font-mono-code text-[10px] text-[#E56B2E]">
                          {anom.remediation}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}

            {/* 4th Visual Card: QNX 8.0 Fix Pipeline */}
            <div className="flex flex-col justify-between rounded-[2px] border border-[#23232A] border-l-2 border-l-[#3FB950] bg-[#0C0C0F] p-2.5">
              <div>
                <div className="flex items-center justify-between gap-1.5">
                  <StatusBadge variant="nominal">QNX 8.0 FIX PIPELINE</StatusBadge>
                  <span className="font-mono-code text-[10px] text-[#646875]">KERNEL API</span>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono-code text-[10.5px]">
                  <span className="rounded-[2px] border border-[#3FB950]/40 bg-[#3FB950]/10 px-1.5 py-0.5 text-[#3FB950]">
                    [ChannelCreate(0)]
                  </span>
                  <ArrowRight className="h-3 w-3 text-[#646875]" strokeWidth={1.5} />
                  <span className="rounded-[2px] border border-[#A371F7]/40 bg-[#A371F7]/10 px-1.5 py-0.5 text-[#A371F7]">
                    [PTHREAD_PRIO_INHERIT]
                  </span>
                </div>

                <div className="mt-2 text-[11px] text-[#989CA8]">
                  Enable message-passing &amp; mutex priority inheritance to bound tail latency.
                </div>
              </div>

              <div className="mt-2 border-t border-[#23232A] pt-1.5 font-mono-code text-[10px] text-[#7AA2F7]">
                TimerTimeout() + clock_nanosleep()
              </div>
            </div>
          </div>
        )}
      </Panel>

      {/* Compact Bottom Tables: Parsed pidin Thread Snapshot + slog2info System Log Viewer */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        {/* Parsed pidin Thread Snapshot */}
        <Panel
          title="PARSED PIDIN THREAD SNAPSHOT"
          subtitle={`${threads.length} threads`}
          icon={Cpu}
          padding="none"
          className="min-w-0 xl:col-span-6"
        >
          {threads.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-[#646875]">
              No pidin thread rows detected in this capture.
            </div>
          ) : (
            <div className="max-h-[340px] min-w-0 overflow-x-auto overflow-y-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
                <thead className="sticky top-0 z-10 border-b border-[#23232A] bg-[#101013]">
                  <tr>
                    <th className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#989CA8]">
                      PID:TID
                    </th>
                    <th className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#989CA8]">
                      Thread
                    </th>
                    <th className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#989CA8]">
                      Policy
                    </th>
                    <th className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#989CA8]">
                      Priority
                    </th>
                    <th className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#989CA8]">
                      QNX State
                    </th>
                    <th className="px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#989CA8]">
                      Blocked On
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#23232A]">
                  {threads.map((thread) => {
                    const isSelected = selectedTracePid === thread.pid;
                    const policyMeta = QNX_POLICY_META[thread.policy] ?? {
                      shortLabel: thread.policy,
                      summary: thread.policy
                    };
                    const stateMeta = QNX_STATE_META[thread.state] ?? {
                      shortLabel: thread.state,
                      variant: "neutral",
                      description: ""
                    };
                    const prioDelta = computePriorityDelta(thread);
                    const blockedTarget = resolveBlockedTarget(
                      thread.blockedOnPid,
                      threads
                    );

                    return (
                      <tr
                        key={`${thread.pid}-${thread.tid}`}
                        onClick={() =>
                          onSelectTracePid?.(isSelected ? null : thread.pid)
                        }
                        className={`cursor-pointer border-l-2 transition-colors ${
                          isSelected
                            ? "border-l-[#E56B2E] bg-[#151519]"
                            : thread.priorityBoosted
                              ? "border-l-[#A371F7] bg-[#A371F7]/[0.06] hover:bg-[#A371F7]/[0.10]"
                              : thread.state === "STATE_MUTEX" ||
                                  thread.state === "STATE_REPLY"
                                ? "border-l-[#F85149] bg-[#F85149]/[0.04] hover:bg-[#151519]"
                                : "border-l-transparent hover:bg-[#151519]"
                        }`}
                      >
                        <td className="whitespace-nowrap px-3 py-1.5 font-mono-num text-[11px] text-[#989CA8]">
                          {thread.pid}:{thread.tid}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 font-mono-code text-[12px] font-semibold text-[#ECEEF2]">
                          {thread.name}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          <span
                            title={policyMeta.summary}
                            className="rounded-[2px] border border-[#23232A] bg-[#151519] px-1.5 py-0.5 font-mono-code text-[10px] text-[#989CA8]"
                          >
                            {policyMeta.shortLabel}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          {thread.priorityBoosted ? (
                            <span className="inline-flex items-center gap-1.5 font-mono-num text-[11px] font-semibold text-[#A371F7]">
                              <span>
                                {thread.basePriority} -&gt; {thread.effectivePriority}
                              </span>
                              <span className="rounded-[2px] border border-[#A371F7]/40 bg-[#A371F7]/15 px-1 py-0.5 text-[10px]">
                                +{prioDelta} PI
                              </span>
                            </span>
                          ) : (
                            <span className="font-mono-num text-[12px] text-[#ECEEF2]">
                              {thread.basePriority}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          <StatusBadge variant={stateMeta.variant}>
                            {stateMeta.shortLabel}
                          </StatusBadge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5">
                          {blockedTarget ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectTracePid?.(blockedTarget.pid);
                              }}
                              className="font-mono-code text-[11px] text-[#D29922] underline decoration-[#D29922]/40 underline-offset-2 hover:text-[#ECEEF2]"
                            >
                              -&gt; {blockedTarget.name} ({blockedTarget.pid})
                            </button>
                          ) : (
                            <span className="font-mono-code text-[11px] text-[#646875]">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* D. slog2info System Log Viewer */}
        <Panel
          title="SLOG2INFO SYSTEM LOG VIEWER"
          subtitle={`${slogCounts.total} entries`}
          icon={FileText}
          padding="none"
          className="xl:col-span-6"
          actions={
            <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
              {[
                { id: "ALL", label: "All", count: slogCounts.total },
                { id: "critical", label: "Critical", count: slogCounts.critical },
                { id: "warning", label: "Warning", count: slogCounts.warning },
                { id: "info", label: "Info", count: slogCounts.info }
              ].map((pill) => {
                const active = slogSeverity === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setSlogSeverity(pill.id)}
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
          }
        >
          {/* Search bar */}
          <div className="border-b border-[#23232A] bg-[#09090B]/50 px-3 py-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#646875]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <input
                type="text"
                value={slogQuery}
                maxLength={64}
                onChange={(e) => setSlogQuery(e.target.value)}
                placeholder="Filter slog2 process, PID, buffer, message..."
                aria-label="Filter slog2info logs"
                className="h-7 w-full rounded-[2px] border border-[#23232A] bg-[#151519] pl-8 pr-7 text-[11.5px] text-[#ECEEF2] placeholder-[#646875] focus:border-[#E56B2E] focus:outline-none"
              />
              {slogQuery.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSlogQuery("")}
                  aria-label="Clear slog2 search"
                  className="absolute right-1.5 top-1/2 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-[#989CA8] hover:text-[#ECEEF2]"
                >
                  <X className="h-3 w-3" strokeWidth={1.5} />
                </button>
              ) : null}
            </div>
          </div>

          <div className="max-h-[296px] overflow-y-auto bg-[#0C0C0F] p-3">
            {slogCounts.total === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-[#646875]">
                No slog2info records detected in this capture.
              </div>
            ) : filteredSlogs.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <div className="text-[12px] text-[#989CA8]">
                  No slog2info records match the active filter.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSlogSeverity("ALL");
                    setSlogQuery("");
                  }}
                  className="mt-2 inline-flex h-7 items-center rounded-[2px] border border-[#34343F] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] hover:border-[#E56B2E]/60 hover:text-[#E56B2E]"
                >
                  Reset Filter
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredSlogs.map((entry) => {
                  const isSelected = selectedTracePid === entry.pid;
                  return (
                    <div
                      key={entry.id}
                      className={`rounded-[2px] border border-[#23232A] border-l-2 bg-[#101013] px-3 py-2 ${
                        entry.severity === "critical"
                          ? "border-l-[#F85149]"
                          : entry.severity === "warning"
                            ? "border-l-[#D29922]"
                            : "border-l-[#E56B2E]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-num text-[10.5px] text-[#989CA8]">
                            {entry.timestampStr}
                          </span>
                          <StatusBadge variant={getSeverityBadgeVariant(entry.severity)}>
                            L{entry.slogLevel}
                          </StatusBadge>
                          <span className="rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-code text-[10px] text-[#646875]">
                            {entry.bufferName}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            onSelectTracePid?.(isSelected ? null : entry.pid)
                          }
                          className={`rounded-[2px] border px-1.5 py-0.5 font-mono-num text-[10.5px] transition-colors ${
                            isSelected
                              ? "border-[#E56B2E] bg-[#E56B2E]/15 text-[#ECEEF2]"
                              : "border-[#23232A] bg-[#151519] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
                          }`}
                        >
                          {entry.processName} ({entry.pid})
                        </button>
                      </div>

                      <p className="mt-1.5 font-mono-code text-[11px] leading-relaxed text-[#ECEEF2]">
                        {entry.summary}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
