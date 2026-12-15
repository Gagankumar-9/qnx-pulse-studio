import React, { useRef } from "react";
import {
  AlertTriangle,
  Clock3,
  Lock,
  Pause,
  Play,
  RotateCcw,
  X,
  Zap
} from "lucide-react";
import { ALLOWED_COMMANDS } from "../../utils/telemetryGuard.js";
import { FAULT_DURATIONS_MS } from "../../utils/kernelExplainer.js";

const DOUBLE_CLICK_GUARD_MS = 250;

const COMMAND_BUTTONS = Object.freeze([
  {
    action: ALLOWED_COMMANDS[0], // INJECT_PRIORITY_INVERSION
    label: "Priority Inversion",
    targetMode: "PRIORITY_INVERSION",
    icon: Zap,
    activeClass: "border-[#F85149]/60 bg-[#F85149]/15 text-[#ECEEF2]",
    idleHoverClass: "hover:border-[#F85149]/50 hover:text-[#ECEEF2]",
    tooltip: "Inject priority inversion on brake_ctrl (60) -> ipc_broker (20)"
  },
  {
    action: ALLOWED_COMMANDS[1], // INJECT_MUTEX_CONTENTION
    label: "Mutex Contention",
    targetMode: "MUTEX_CONTENTION",
    icon: Lock,
    activeClass: "border-[#D29922]/60 bg-[#D29922]/15 text-[#ECEEF2]",
    idleHoverClass: "hover:border-[#D29922]/50 hover:text-[#ECEEF2]",
    tooltip: "Inject cross-priority mutex contention on lidar_fusion (48)"
  },
  {
    action: ALLOWED_COMMANDS[2], // INJECT_DEADLINE_OVERRUN
    label: "Deadline Overrun",
    targetMode: "DEADLINE_OVERRUN",
    icon: Clock3,
    activeClass: "border-[#D29922]/60 bg-[#D29922]/15 text-[#ECEEF2]",
    idleHoverClass: "hover:border-[#D29922]/50 hover:text-[#ECEEF2]",
    tooltip: "Inject CAN-FD burst interrupt load on can_bus_drv (38)"
  }
]);

const RESET_COMMAND = ALLOWED_COMMANDS[3]; // RESET

function getFeedbackTone(type) {
  switch (type) {
    case "error":
      return "border-[#F85149]/40 bg-[#F85149]/10 text-[#ECEEF2]";
    case "warning":
      return "border-[#D29922]/40 bg-[#D29922]/10 text-[#ECEEF2]";
    default:
      return "border-[#E56B2E]/40 bg-[#E56B2E]/10 text-[#ECEEF2]";
  }
}

function getProgressBarColor(mode) {
  if (mode === "PRIORITY_INVERSION") {
    return "bg-[#F85149]";
  }
  if (mode === "MUTEX_CONTENTION" || mode === "DEADLINE_OVERRUN") {
    return "bg-[#D29922]";
  }
  return "bg-[#3FB950]";
}

/**
 * Tactile fault-injection command bar and stream cycle control strip.
 */
export function FaultControlBar({
  mode = "NORMAL",
  modeElapsedMs = 0,
  isConnected = false,
  isPaused = false,
  bufferedWhilePaused = 0,
  onSendCommand,
  onTogglePause,
  lastFeedback = null,
  onClearFeedback
}) {
  const lastClickAtRef = useRef({});

  function triggerCommand(action) {
    if (!isConnected || !onSendCommand) {
      return;
    }
    const now = Date.now();
    const prev = lastClickAtRef.current[action] ?? 0;
    if (now - prev < DOUBLE_CLICK_GUARD_MS) {
      return;
    }
    lastClickAtRef.current[action] = now;
    onSendCommand(action);
  }

  const totalDurationMs = FAULT_DURATIONS_MS[mode] ?? 0;
  const clampedElapsedMs =
    totalDurationMs > 0
      ? Math.min(totalDurationMs, Math.max(0, modeElapsedMs))
      : 0;
  const progressPct =
    totalDurationMs > 0
      ? Math.round((clampedElapsedMs / totalDurationMs) * 100)
      : 0;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-[#23232A] bg-[#101013] px-3.5 py-2.5">
        {/* Left zone: FAULT INJECTION */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875]">
            Fault Injection
          </span>

          {COMMAND_BUTTONS.map((btn) => {
            const Icon = btn.icon;
            const isActive = isConnected && mode === btn.targetMode;
            return (
              <button
                key={btn.action}
                type="button"
                disabled={!isConnected}
                onClick={() => triggerCommand(btn.action)}
                title={
                  isConnected
                    ? btn.tooltip
                    : "Connect to ws://localhost:8080/ws/telemetry to inject faults"
                }
                className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors ${
                  !isConnected
                    ? "cursor-not-allowed border-[#23232A] bg-[#151519] text-[#646875] opacity-60"
                    : isActive
                      ? btn.activeClass
                      : `border-[#23232A] bg-[#151519] text-[#989CA8] ${btn.idleHoverClass}`
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>{btn.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            disabled={!isConnected || mode === "NORMAL"}
            onClick={() => triggerCommand(RESET_COMMAND)}
            title={
              !isConnected
                ? "Connect to telemetry server to reset kernel mode"
                : mode === "NORMAL"
                  ? "Kernel already in NORMAL mode"
                  : "Reset simulator immediately to NORMAL mode"
            }
            className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors ${
              !isConnected || mode === "NORMAL"
                ? "cursor-not-allowed border-[#23232A] bg-[#09090B] text-[#646875] opacity-60"
                : "border-[#34343F] bg-[#151519] text-[#ECEEF2] hover:border-[#E56B2E]/50 hover:text-[#E56B2E]"
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>

        {/* Right zone: STREAM & CYCLE */}
        <div className="flex flex-wrap items-center gap-3">
          <span className="hidden text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875] sm:inline">
            Stream &amp; Cycle
          </span>

          {isConnected && mode !== "NORMAL" && totalDurationMs > 0 ? (
            <div className="flex items-center gap-2 rounded-[2px] border border-[#23232A] bg-[#151519] px-2.5 py-1">
              <AlertTriangle
                className="h-3 w-3 text-[#D29922]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="font-mono-num text-[11px] text-[#ECEEF2]">
                {(clampedElapsedMs / 1000).toFixed(1)}s / {(totalDurationMs / 1000).toFixed(1)}s
              </span>
              <div className="h-[3px] w-16 overflow-hidden rounded-[1px] bg-[#09090B]">
                <div
                  className={`h-full transition-all ${getProgressBarColor(mode)}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          ) : null}

          <button
            type="button"
            onClick={onTogglePause}
            title="Pause or resume live telemetry stream (Space)"
            className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#34343F] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E]/60 hover:text-[#E56B2E]"
          >
            {isPaused ? (
              <>
                <Play className="h-3.5 w-3.5 text-[#3FB950]" strokeWidth={1.5} aria-hidden="true" />
                <span>Resume</span>
                {bufferedWhilePaused > 0 ? (
                  <span className="rounded-[2px] border border-[#D29922]/40 bg-[#D29922]/10 px-1.5 py-0.5 font-mono-num text-[10px] text-[#D29922]">
                    +{bufferedWhilePaused} buffered
                  </span>
                ) : null}
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5 text-[#989CA8]" strokeWidth={1.5} aria-hidden="true" />
                <span>Pause</span>
              </>
            )}
            <kbd className="rounded-[2px] border border-[#23232A] bg-[#09090B] px-1 font-mono-code text-[10px] text-[#646875]">
              Space
            </kbd>
          </button>
        </div>
      </div>

      {/* Inline dismissible feedback bar */}
      {lastFeedback ? (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-[3px] border px-3.5 py-1.5 text-[12px] ${getFeedbackTone(
            lastFeedback.type
          )}`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-[#ECEEF2]">
              {lastFeedback.code}
            </span>
            <span className="truncate">{lastFeedback.message}</span>
          </div>
          {onClearFeedback ? (
            <button
              type="button"
              onClick={onClearFeedback}
              aria-label="Dismiss command feedback"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border border-[#23232A] bg-[#101013] text-[#989CA8] hover:text-[#ECEEF2]"
            >
              <X className="h-3 w-3" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
