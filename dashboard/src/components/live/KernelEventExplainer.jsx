import React, { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, ChevronRight, ShieldAlert } from "lucide-react";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import { buildKernelExplanation } from "../../utils/kernelExplainer.js";

function getTopProgressColor(severity) {
  switch (severity) {
    case "critical":
      return "bg-[#F85149]";
    case "boosted":
      return "bg-[#A371F7]";
    case "warning":
      return "bg-[#D29922]";
    default:
      return "bg-[#3FB950]";
  }
}

function buildFlowNodes(frame, isConnected, explanation) {
  if (!isConnected || !frame) {
    return {
      source: { label: "QNX Bridge Offline", pid: null, tone: "neutral" },
      linkLabel: "--",
      linkTone: "neutral",
      target: { label: "ws://localhost:8080", pid: null, tone: "neutral" },
      outcome: { label: "AWAITING STREAM", tone: "neutral" }
    };
  }

  const threads = Array.isArray(frame.threads) ? frame.threads : [];
  const brake = threads.find((t) => t.pid === 101 || t.name === "brake_ctrl");
  const broker = threads.find((t) => t.pid === 104 || t.name === "ipc_broker");
  const lidar = threads.find((t) => t.pid === 102 || t.name === "lidar_fusion");
  const telemetry = threads.find((t) => t.pid === 106 || t.name === "telemetry_sync");
  const canDrv = threads.find((t) => t.pid === 103 || t.name === "can_bus_drv");

  const p99Us = frame.metrics?.p99LatencyUs ?? 0;

  if (frame.mode === "PRIORITY_INVERSION") {
    if (broker?.priorityBoosted) {
      return {
        source: { label: `${brake?.name ?? "brake_ctrl"} P${brake?.effectivePriority ?? 60}`, pid: brake?.pid ?? 101, tone: "nominal" },
        linkLabel: "PI BOOST",
        linkTone: "boosted",
        target: {
          label: `${broker.name} ${broker.basePriority} -> ${broker.effectivePriority} BOOSTED`,
          pid: broker.pid,
          tone: "boosted"
        },
        outcome: { label: "DRAINING BACKLOG", tone: "boosted" }
      };
    }
    return {
      source: { label: `${brake?.name ?? "brake_ctrl"} P${brake?.basePriority ?? 60}`, pid: brake?.pid ?? 101, tone: "critical" },
      linkLabel: `X BLOCKED (${p99Us >= 1000 ? `${(p99Us / 1000).toFixed(1)} ms` : `${p99Us} us`})`,
      linkTone: "critical",
      target: { label: `${broker?.name ?? "ipc_broker"} P${broker?.basePriority ?? 20}`, pid: broker?.pid ?? 104, tone: "warning" },
      outcome: { label: "SLA BREACH", tone: "critical" }
    };
  }

  if (frame.mode === "MUTEX_CONTENTION") {
    return {
      source: { label: `${lidar?.name ?? "lidar_fusion"} P${lidar?.basePriority ?? 48}`, pid: lidar?.pid ?? 102, tone: "warning" },
      linkLabel: "X STATE_MUTEX",
      linkTone: "warning",
      target: { label: `${telemetry?.name ?? "telemetry_sync"} P${telemetry?.basePriority ?? 15}`, pid: telemetry?.pid ?? 106, tone: "warning" },
      outcome: { label: "PTHREAD_PRIO_INHERIT", tone: "warning" }
    };
  }

  if (frame.mode === "DEADLINE_OVERRUN") {
    return {
      source: { label: `${canDrv?.name ?? "can_bus_drv"} P${canDrv?.basePriority ?? 38}`, pid: canDrv?.pid ?? 103, tone: "warning" },
      linkLabel: `! BURST IRQ (${p99Us >= 1000 ? `${(p99Us / 1000).toFixed(1)} ms` : `${p99Us} us`})`,
      linkTone: "warning",
      target: { label: `CPU Core ${canDrv?.cpuCore ?? 2}`, pid: canDrv?.pid ?? 103, tone: "warning" },
      outcome: { label: "SCHED_SPORADIC / RUNMASK", tone: "warning" }
    };
  }

  const fifoCount = threads.filter((t) => t.policy === "SCHED_FIFO").length;
  const p50Us = frame.metrics?.p50LatencyUs ?? 24;
  return {
    source: { label: `${fifoCount} SCHED_FIFO Threads`, pid: brake?.pid ?? 101, tone: "nominal" },
    linkLabel: `${p50Us} us IPC`,
    linkTone: "nominal",
    target: { label: `${broker?.name ?? "ipc_broker"} P${broker?.basePriority ?? 20}`, pid: broker?.pid ?? 104, tone: "info" },
    outcome: { label: explanation.phaseLabel || "ALL SLA NOMINAL", tone: "nominal" }
  };
}

function getChipStyles(tone, isSelected) {
  if (isSelected) {
    return "border-[#E56B2E] bg-[#E56B2E]/15 text-[#ECEEF2]";
  }
  switch (tone) {
    case "critical":
      return "border-[#F85149]/50 bg-[#F85149]/10 text-[#F85149] hover:border-[#F85149]";
    case "boosted":
      return "border-[#A371F7]/50 bg-[#A371F7]/15 text-[#A371F7] hover:border-[#A371F7]";
    case "warning":
      return "border-[#D29922]/50 bg-[#D29922]/10 text-[#D29922] hover:border-[#D29922]";
    case "nominal":
      return "border-[#3FB950]/45 bg-[#3FB950]/10 text-[#3FB950] hover:border-[#3FB950]";
    case "info":
      return "border-[#7AA2F7]/45 bg-[#7AA2F7]/10 text-[#7AA2F7] hover:border-[#7AA2F7]";
    default:
      return "border-[#23232A] bg-[#151519] text-[#989CA8]";
  }
}

/**
 * Visual-first Kernel Event Incident Flow Ribbon with collapsible QNX kernel notes.
 */
export function KernelEventExplainer({
  frame = null,
  isConnected = false,
  selectedPid = null,
  onSelectPid
}) {
  const [expanded, setExpanded] = useState(false);

  const explanation = useMemo(
    () => buildKernelExplanation(isConnected ? frame : null),
    [frame, isConnected]
  );

  const flow = useMemo(
    () => buildFlowNodes(frame, isConnected, explanation),
    [frame, isConnected, explanation]
  );

  const hasTimedProgress = explanation.totalDurationMs > 0;

  return (
    <Panel
      title="INCIDENT FLOW RIBBON"
      subtitle={explanation.phaseCode}
      icon={ShieldAlert}
      padding="none"
      actions={
        <div className="flex items-center gap-2">
          <StatusBadge
            variant={explanation.severity}
            pulse={
              explanation.severity === "critical" ||
              explanation.severity === "boosted" ||
              explanation.severity === "warning"
            }
          >
            {explanation.phaseLabel}
          </StatusBadge>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 text-[11px] text-[#989CA8] transition-colors hover:border-[#34343F] hover:text-[#ECEEF2]"
          >
            {expanded ? (
              <>
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Hide Notes</span>
              </>
            ) : (
              <>
                <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Show Kernel Notes</span>
              </>
            )}
          </button>
        </div>
      }
    >
      {/* Thin 2px top progress line during timed faults */}
      {hasTimedProgress ? (
        <div className="h-[2px] w-full bg-[#09090B]">
          <div
            className={`h-full transition-all ${getTopProgressColor(explanation.severity)}`}
            style={{ width: `${explanation.progressPercent}%` }}
          />
        </div>
      ) : null}

      {/* Sleek single-row visual node chain */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0C0C0F] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!flow.source.pid}
            onClick={() =>
              flow.source.pid &&
              onSelectPid?.(selectedPid === flow.source.pid ? null : flow.source.pid)
            }
            className={`rounded-[2px] border px-2 py-1 font-mono-num text-[11px] font-semibold transition-colors ${getChipStyles(
              flow.source.tone,
              flow.source.pid !== null && selectedPid === flow.source.pid
            )}`}
          >
            [{flow.source.label}]
          </button>

          <div className="flex items-center gap-1 font-mono-num text-[10.5px]">
            <span className="text-[#646875]">──</span>
            <span
              className={`rounded-[2px] border px-1.5 py-0.5 font-semibold ${getChipStyles(
                flow.linkTone,
                false
              )}`}
            >
              {flow.linkLabel}
            </span>
            <ArrowRight className="h-3 w-3 text-[#646875]" strokeWidth={1.5} aria-hidden="true" />
          </div>

          <button
            type="button"
            disabled={!flow.target.pid}
            onClick={() =>
              flow.target.pid &&
              onSelectPid?.(selectedPid === flow.target.pid ? null : flow.target.pid)
            }
            className={`rounded-[2px] border px-2 py-1 font-mono-num text-[11px] font-semibold transition-colors ${getChipStyles(
              flow.target.tone,
              flow.target.pid !== null && selectedPid === flow.target.pid
            )}`}
          >
            [{flow.target.label}]
          </button>

          <ArrowRight className="h-3 w-3 text-[#646875]" strokeWidth={1.5} aria-hidden="true" />

          <StatusBadge variant={flow.outcome.tone === "nominal" ? "nominal" : flow.outcome.tone}>
            {flow.outcome.label}
          </StatusBadge>
        </div>

        {/* Compact QNX API remediation chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {hasTimedProgress ? (
            <span className="mr-1 font-mono-num text-[10.5px] text-[#989CA8]">
              {(explanation.elapsedMs / 1000).toFixed(1)}s / {(explanation.totalDurationMs / 1000).toFixed(1)}s
            </span>
          ) : null}
          {explanation.apiRefs.slice(0, 2).map((api) => (
            <code
              key={api}
              className="rounded-[2px] border border-[#23232A] bg-[#151519] px-1.5 py-0.5 font-mono-code text-[10px] text-[#E56B2E]"
            >
              {api}
            </code>
          ))}
        </div>
      </div>

      {/* Collapsible detailed prose notes (CLOSED by default) */}
      {expanded ? (
        <div className="grid grid-cols-1 divide-y divide-[#23232A] border-t border-[#23232A] bg-[#101013] lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          <div className="p-3">
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875]">
              Event Summary
            </h3>
            <div className="mt-1 text-[12px] font-semibold text-[#ECEEF2]">
              {explanation.headline}
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[#989CA8]">
              {explanation.plainEnglish}
            </p>
          </div>

          <div className="p-3">
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875]">
              QNX Neutrino Mechanics
            </h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[#989CA8]">
              {explanation.kernelMechanics}
            </p>
          </div>

          <div className="p-3">
            <h3 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875]">
              Remediation
            </h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[#ECEEF2]">
              {explanation.remediation}
            </p>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
