import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Cpu,
  Search,
  X
} from "lucide-react";
import { config } from "../../config.js";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import {
  QNX_POLICY_META,
  QNX_STATE_META,
  computePriorityDelta,
  filterAndSortThreads,
  resolveBlockedTarget
} from "../../utils/threadFormatters.js";

const STACK_REF_KB = 128;

const SORTABLE_COLUMNS = Object.freeze([
  { key: "pid", label: "PID / TID", align: "left" },
  { key: "name", label: "Thread", align: "left" },
  { key: null, label: "Policy", align: "left" },
  { key: "effectivePriority", label: "Priority", align: "left" },
  { key: "state", label: "QNX State", align: "left" },
  { key: null, label: "Blocked On", align: "left" },
  { key: null, label: "Core", align: "left" },
  { key: "cpuPercent", label: "CPU %", align: "right" },
  { key: "stackUsedKb", label: "Stack", align: "right" }
]);

function getCpuBarColor(cpuPercent) {
  if (cpuPercent > 80) {
    return "bg-[#F85149]";
  }
  if (cpuPercent >= 50) {
    return "bg-[#D29922]";
  }
  return "bg-[#3FB950]";
}

function getRowAccentClass(thread, isSelected, mode) {
  if (isSelected) {
    return "border-l-2 border-l-[#E56B2E] bg-[#151519]";
  }
  if (thread.priorityBoosted) {
    return "border-l-2 border-l-[#A371F7] bg-[#A371F7]/[0.06] hover:bg-[#A371F7]/[0.10]";
  }
  if (
    thread.state === "STATE_MUTEX" ||
    (thread.state === "STATE_REPLY" &&
      thread.blockedOnPid !== null &&
      mode === "PRIORITY_INVERSION")
  ) {
    return "border-l-2 border-l-[#F85149] bg-[#F85149]/[0.05] hover:bg-[#F85149]/[0.09]";
  }
  if (thread.blockedOnPid !== null) {
    return "border-l-2 border-l-[#D29922] bg-[#D29922]/[0.04] hover:bg-[#151519]";
  }
  return "border-l-2 border-l-transparent hover:bg-[#151519]";
}

function getPrimaryChannelTag(pid, ipcLinks) {
  if (!Array.isArray(ipcLinks) || ipcLinks.length === 0) {
    return null;
  }
  const outgoing = ipcLinks.find((l) => l.fromPid === pid);
  if (outgoing) {
    return outgoing.channel;
  }
  const incoming = ipcLinks.find((l) => l.toPid === pid);
  return incoming ? incoming.channel : null;
}

/**
 * High-density QNX 8.0 Thread & Priority Scheduling Matrix.
 */
export function ThreadSchedulingMatrix({
  threads = [],
  ipcLinks = [],
  mode = "NORMAL",
  isConnected = false,
  isPaused = false,
  selectedPid = null,
  onSelectPid
}) {
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState("ALL");
  const [sortBy, setSortBy] = useState("effectivePriority");
  const [sortDir, setSortDir] = useState("desc");

  const counts = useMemo(() => {
    const safeThreads = Array.isArray(threads) ? threads : [];
    let running = 0;
    let blocked = 0;
    let criticalState = 0;
    let fifo = 0;
    let boosted = 0;

    for (const t of safeThreads) {
      if (t.state === "STATE_RUNNING") {
        running += 1;
      }
      if (t.blockedOnPid !== null || t.state === "STATE_MUTEX") {
        blocked += 1;
      }
      if (
        t.priorityBoosted === true ||
        t.blockedOnPid !== null ||
        t.state === "STATE_MUTEX" ||
        t.state === "STATE_REPLY"
      ) {
        criticalState += 1;
      }
      if (t.policy === "SCHED_FIFO") {
        fifo += 1;
      }
      if (t.priorityBoosted === true) {
        boosted += 1;
      }
    }

    return {
      total: safeThreads.length,
      running,
      blocked,
      criticalState,
      fifo,
      boosted
    };
  }, [threads]);

  const visibleThreads = useMemo(
    () =>
      filterAndSortThreads(threads, {
        query,
        filterMode,
        sortBy,
        sortDir
      }),
    [threads, query, filterMode, sortBy, sortDir]
  );

  const selectedThread = useMemo(() => {
    if (selectedPid === null || !Array.isArray(threads)) {
      return null;
    }
    return threads.find((t) => t.pid === selectedPid) ?? null;
  }, [selectedPid, threads]);

  const selectedThreadLinks = useMemo(() => {
    if (!selectedThread || !Array.isArray(ipcLinks)) {
      return [];
    }
    return ipcLinks.filter(
      (link) =>
        link.fromPid === selectedThread.pid || link.toPid === selectedThread.pid
    );
  }, [selectedThread, ipcLinks]);

  function handleSort(columnKey) {
    if (!columnKey) {
      return;
    }
    if (sortBy === columnKey) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(columnKey);
      setSortDir(columnKey === "pid" || columnKey === "name" ? "asc" : "desc");
    }
  }

  function handleResetFilters() {
    setQuery("");
    setFilterMode("ALL");
  }

  const filterPills = [
    { id: "ALL", label: "All", count: counts.total },
    { id: "CRITICAL_STATE", label: "Blocked / Boosted", count: counts.criticalState },
    { id: "SCHED_FIFO", label: "SCHED_FIFO", count: counts.fifo },
    { id: "BOOSTED", label: "Boosted", count: counts.boosted }
  ];

  const summaryText = `${counts.total} threads · ${counts.running} running · ${
    counts.boosted > 0 ? `${counts.boosted} boosted` : `${counts.blocked} blocked`
  }`;

  return (
    <Panel
      title="Thread Scheduling Matrix"
      subtitle="QNX 8.0 Neutrino scheduler · base vs effective priority"
      icon={Cpu}
      padding="none"
      actions={
        <StatusBadge variant={counts.boosted > 0 ? "boosted" : counts.blocked > 0 ? "warning" : "neutral"}>
          <span className="font-mono-num">{summaryText}</span>
        </StatusBadge>
      }
    >
      {/* Compact engineering filter toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#23232A] bg-[#09090B]/50 px-4 py-2.5">
        <div className="relative min-w-[210px] flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#646875]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            maxLength={64}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter thread, PID, policy..."
            aria-label="Filter threads"
            className="h-7 w-full rounded-[2px] border border-[#23232A] bg-[#151519] pl-8 pr-7 text-[12px] text-[#ECEEF2] placeholder-[#646875] focus:border-[#E56B2E] focus:outline-none"
          />
          {query.length > 0 ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search filter"
              className="absolute right-1.5 top-1/2 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-[#989CA8] hover:text-[#ECEEF2]"
            >
              <X className="h-3 w-3" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {filterPills.map((pill) => {
            const active = filterMode === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilterMode(pill.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
                  active
                    ? "border-[#E56B2E]/50 bg-[#E56B2E]/10 text-[#ECEEF2]"
                    : "border-[#23232A] bg-[#151519] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
                }`}
              >
                <span>{pill.label}</span>
                <span className="font-mono-num text-[10px] text-[#646875]">
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Empty offline state */}
      {!isConnected && counts.total === 0 ? (
        <div className="px-4 py-10 text-center">
          <div className="font-mono-code text-[12px] text-[#ECEEF2]">
            Waiting for QNX telemetry stream on {config.WS_TELEMETRY_URL}
          </div>
          <p className="mt-1 text-[12px] text-[#646875]">
            Start the telemetry server or reconnect to populate the 7-thread Neutrino scheduling matrix.
          </p>
        </div>
      ) : visibleThreads.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <div className="text-[12px] text-[#989CA8]">
            No threads match the active filter criteria.
          </div>
          <button
            type="button"
            onClick={handleResetFilters}
            className="mt-2.5 inline-flex h-7 items-center rounded-[2px] border border-[#34343F] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E]/60 hover:text-[#E56B2E]"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="max-h-[380px] min-w-0 overflow-x-auto overflow-y-auto">
          <table className="w-full min-w-[740px] border-collapse text-left text-[12px]">
            <thead className="sticky top-0 z-10 border-b border-[#23232A] bg-[#101013]">
              <tr>
                {SORTABLE_COLUMNS.map((col) => {
                  const isSorted = col.key && sortBy === col.key;
                  return (
                    <th
                      key={col.label}
                      scope="col"
                      className={`whitespace-nowrap px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#989CA8] ${
                        col.align === "right" ? "text-right" : "text-left"
                      }`}
                    >
                      {col.key ? (
                        <button
                          type="button"
                          onClick={() => handleSort(col.key)}
                          className={`inline-flex items-center gap-1 transition-colors hover:text-[#ECEEF2] ${
                            col.align === "right" ? "flex-row-reverse" : ""
                          }`}
                        >
                          <span>{col.label}</span>
                          {isSorted ? (
                            sortDir === "asc" ? (
                              <ArrowUp className="h-3 w-3 text-[#E56B2E]" strokeWidth={1.5} />
                            ) : (
                              <ArrowDown className="h-3 w-3 text-[#E56B2E]" strokeWidth={1.5} />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 text-[#646875]" strokeWidth={1.5} />
                          )}
                        </button>
                      ) : (
                        col.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-[#23232A]">
              {visibleThreads.map((thread) => {
                const isSelected = selectedPid === thread.pid;
                const policyMeta = QNX_POLICY_META[thread.policy] ?? {
                  shortLabel: thread.policy,
                  summary: thread.policy
                };
                const stateMeta = QNX_STATE_META[thread.state] ?? {
                  shortLabel: thread.state,
                  variant: "neutral",
                  description: ""
                };
                const isElevatedReply =
                  thread.state === "STATE_REPLY" &&
                  thread.blockedOnPid !== null &&
                  mode === "PRIORITY_INVERSION";
                const stateVariant = isElevatedReply ? "critical" : stateMeta.variant;
                const prioDelta = computePriorityDelta(thread);
                const blockedTarget = resolveBlockedTarget(
                  thread.blockedOnPid,
                  threads
                );
                const channelTag = getPrimaryChannelTag(thread.pid, ipcLinks);
                const cpuWidth = Math.min(100, Math.max(0, thread.cpuPercent));
                const stackPct = Math.min(
                  100,
                  Math.max(0, (thread.stackUsedKb / STACK_REF_KB) * 100)
                );

                return (
                  <tr
                    key={`${thread.pid}-${thread.tid}`}
                    onClick={() =>
                      onSelectPid?.(isSelected ? null : thread.pid)
                    }
                    className={`cursor-pointer transition-colors ${getRowAccentClass(
                      thread,
                      isSelected,
                      mode
                    )}`}
                  >
                    {/* 1. PID / TID */}
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono-num text-[11px] text-[#989CA8]">
                      {thread.pid}:{thread.tid}
                    </td>

                    {/* 2. Thread */}
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-code text-[12px] font-semibold text-[#ECEEF2]">
                          {thread.name}
                        </span>
                        {channelTag ? (
                          <span className="hidden rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-code text-[10px] text-[#646875] xl:inline-block">
                            {channelTag}
                          </span>
                        ) : null}
                      </div>
                    </td>

                    {/* 3. Policy */}
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <span
                        title={policyMeta.summary}
                        className="inline-block rounded-[2px] border border-[#23232A] bg-[#151519] px-1.5 py-0.5 font-mono-code text-[10px] font-medium text-[#989CA8]"
                      >
                        {policyMeta.shortLabel}
                      </span>
                    </td>

                    {/* 4. Priority */}
                    <td className="whitespace-nowrap px-3 py-1.5">
                      {thread.priorityBoosted ? (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="font-mono-num text-[11px] font-semibold text-[#A371F7]">
                            {thread.basePriority} -&gt; {thread.effectivePriority}
                          </span>
                          <span className="rounded-[2px] border border-[#A371F7]/40 bg-[#A371F7]/15 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#A371F7]">
                            {prioDelta >= 0 ? `+${prioDelta}` : prioDelta} PI
                          </span>
                        </div>
                      ) : (
                        <span className="font-mono-num text-[12px] text-[#ECEEF2]">
                          {thread.basePriority}
                        </span>
                      )}
                    </td>

                    {/* 5. QNX State */}
                    <td className="whitespace-nowrap px-3 py-1.5" title={stateMeta.description}>
                      <StatusBadge
                        variant={stateVariant}
                        pulse={
                          thread.state === "STATE_RUNNING" &&
                          isConnected &&
                          !isPaused
                        }
                      >
                        {stateMeta.shortLabel}
                      </StatusBadge>
                    </td>

                    {/* 6. Blocked On */}
                    <td className="whitespace-nowrap px-3 py-1.5">
                      {blockedTarget ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectPid?.(blockedTarget.pid);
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

                    {/* 7. Core */}
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <span className="inline-block rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-num text-[10px] text-[#989CA8]">
                        C{thread.cpuCore}
                      </span>
                    </td>

                    {/* 8. CPU % */}
                    <td className="whitespace-nowrap px-3 py-1.5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <span className="w-11 text-right font-mono-num text-[11px] text-[#ECEEF2]">
                          {thread.cpuPercent.toFixed(1)}%
                        </span>
                        <div className="h-1 w-12 overflow-hidden rounded-[1px] bg-[#151519]">
                          <div
                            className={`h-full ${getCpuBarColor(thread.cpuPercent)}`}
                            style={{ width: `${cpuWidth}%` }}
                          />
                        </div>
                      </div>
                    </td>

                    {/* 9. Stack */}
                    <td className="whitespace-nowrap px-3 py-1.5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <span className="w-12 text-right font-mono-num text-[11px] text-[#989CA8]">
                          {thread.stackUsedKb} KB
                        </span>
                        <div className="h-1 w-10 overflow-hidden rounded-[1px] bg-[#151519]">
                          <div
                            className="h-full bg-[#E56B2E]"
                            style={{ width: `${stackPct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Selected Thread Inspector Strip */}
      {selectedThread ? (
        <div className="border-t border-[#34343F] bg-[#151519] px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-code text-[12px] font-semibold text-[#ECEEF2]">
                  {selectedThread.name}
                </span>
                <span className="font-mono-num text-[11px] text-[#989CA8]">
                  PID {selectedThread.pid} · TID {selectedThread.tid}
                </span>
                <StatusBadge
                  variant={
                    selectedThread.priorityBoosted
                      ? "boosted"
                      : (QNX_STATE_META[selectedThread.state]?.variant ?? "neutral")
                  }
                >
                  {selectedThread.state}
                </StatusBadge>
              </div>
              <p className="mt-1 text-[11px] text-[#989CA8]">
                {QNX_POLICY_META[selectedThread.policy]?.summary ?? selectedThread.policy}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onSelectPid?.(null)}
              aria-label="Close thread inspector"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-[#23232A] bg-[#101013] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Priority Math
              </div>
              <div className="mt-0.5 font-mono-num text-[11px] text-[#ECEEF2]">
                Base {selectedThread.basePriority} -&gt; Eff {selectedThread.effectivePriority}{" "}
                <span className={selectedThread.priorityBoosted ? "text-[#A371F7]" : "text-[#646875]"}>
                  ({computePriorityDelta(selectedThread) >= 0 ? "+" : ""}
                  {computePriorityDelta(selectedThread)})
                </span>
              </div>
            </div>

            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Affinity &amp; CPU
              </div>
              <div className="mt-0.5 font-mono-num text-[11px] text-[#ECEEF2]">
                Core C{selectedThread.cpuCore} · {selectedThread.cpuPercent.toFixed(1)}%
              </div>
            </div>

            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Stack Headroom
              </div>
              <div className="mt-0.5 font-mono-num text-[11px] text-[#ECEEF2]">
                {Math.max(0, STACK_REF_KB - selectedThread.stackUsedKb)} KB free ({selectedThread.stackUsedKb}/{STACK_REF_KB} KB)
              </div>
            </div>

            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Blocking Dependency
              </div>
              <div className="mt-0.5 font-mono-code text-[11px] text-[#ECEEF2]">
                {(() => {
                  const target = resolveBlockedTarget(
                    selectedThread.blockedOnPid,
                    threads
                  );
                  return target ? `${target.name} (PID ${target.pid})` : "None";
                })()}
              </div>
            </div>
          </div>

          {selectedThreadLinks.length > 0 ? (
            <div className="mt-2.5 rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-2">
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#646875]">
                Active IPC Links ({selectedThreadLinks.length})
              </div>
              <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
                {selectedThreadLinks.map((link) => (
                  <div
                    key={link.id}
                    className="flex items-center justify-between gap-2 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 py-1 font-mono-num text-[11px]"
                  >
                    <span className="truncate font-mono-code text-[#ECEEF2]">
                      {link.fromPid} -&gt; {link.toPid} ({link.channel})
                    </span>
                    <span className="shrink-0 text-[#989CA8]">
                      {link.latencyUs} us · {link.jitterUs} us jit · {link.msgRatePerSec}/s
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}
