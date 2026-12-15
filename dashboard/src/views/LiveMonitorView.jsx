import React, { useState } from "react";
import { Activity, RotateCw, WifiOff } from "lucide-react";
import { config } from "../config.js";
import { useTelemetry } from "../context/TelemetryContext.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { MetricReadout, MetricStrip } from "../components/ui/MetricReadout.jsx";
import { ThreadSchedulingMatrix } from "../components/live/ThreadSchedulingMatrix.jsx";
import { FaultControlBar } from "../components/live/FaultControlBar.jsx";
import { KernelEventExplainer } from "../components/live/KernelEventExplainer.jsx";
import { IpcTopologyGraph } from "../components/live/IpcTopologyGraph.jsx";
import { LatencyTelemetryChart } from "../components/live/LatencyTelemetryChart.jsx";
import { KernelAlertFeed } from "../components/live/KernelAlertFeed.jsx";

function getP99Tone(p99LatencyUs) {
  if (typeof p99LatencyUs !== "number") {
    return "default";
  }
  if (p99LatencyUs > 4500) {
    return "critical";
  }
  if (p99LatencyUs > 1000) {
    return "warning";
  }
  return "nominal";
}

function getAlertTone(alerts) {
  if (!Array.isArray(alerts)) {
    return "default";
  }
  if (alerts.length === 0) {
    return "nominal";
  }
  return alerts.some((a) => a.severity === "CRITICAL") ? "critical" : "warning";
}

/**
 * Workspace view 1: Live Kernel Monitor wired to real-time QNX telemetry.
 */
export function LiveMonitorView() {
  const [selectedPid, setSelectedPid] = useState(null);
  const {
    connectionStatus,
    frame,
    history,
    alertHistory,
    isPaused,
    bufferedWhilePaused,
    framesReceived,
    droppedFrames,
    lastFeedback,
    backendHealth,
    togglePause,
    sendCommand,
    clearFeedback,
    reconnectNow
  } = useTelemetry();

  const metrics = frame?.metrics;
  const activeAlerts = frame?.alerts ?? [];
  const isConnected = connectionStatus === "CONNECTED";

  return (
    <div className="space-y-3">
      {/* Compact 1-line IDE breadcrumb header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232A] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-[#E56B2E]" strokeWidth={1.5} aria-hidden="true" />
          <h1 className="font-mono-code text-[13px] font-semibold tracking-tight text-[#ECEEF2]">
            LIVE KERNEL MONITOR
          </h1>
          <span className="text-[11px] text-[#646875]">/</span>
          <StatusBadge
            variant={isConnected ? (isPaused ? "warning" : "nominal") : "neutral"}
            pulse={isConnected && !isPaused}
          >
            {isConnected ? (isPaused ? "STREAM PAUSED" : "LIVE STREAM") : connectionStatus}
          </StatusBadge>
        </div>

        <span className="rounded-[2px] border border-[#23232A] bg-[#151519] px-2 py-0.5 font-mono-num text-[10.5px] text-[#989CA8]">
          Frames: {framesReceived} · Dropped: {droppedFrames}
        </span>
      </div>

      {/* Offline / Reconnecting diagnostic strip */}
      {!isConnected ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-[#D29922]/35 bg-[#101013] px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#D29922]" strokeWidth={1.5} aria-hidden="true" />
            <div className="min-w-0 text-[11.5px]">
              <span className="font-medium text-[#ECEEF2]">
                Telemetry endpoint offline ({config.WS_TELEMETRY_URL})
              </span>
              <span className="ml-2 text-[#989CA8]">
                Start server:{" "}
                <code className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-1.5 py-0.5 font-mono-code text-[10.5px] text-[#E56B2E]">
                  cd server &amp;&amp; npm start
                </code>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={reconnectNow}
            className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[2px] border border-[#34343F] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E] hover:text-[#E56B2E]"
          >
            <RotateCw className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>Reconnect</span>
          </button>
        </div>
      ) : null}

      {/* Unified KPI MetricStrip */}
      <MetricStrip columns={6}>
        <MetricReadout
          label="P50 IPC Latency"
          value={metrics ? metrics.p50LatencyUs : "--"}
          unit="us"
          tone={metrics ? "nominal" : "default"}
          sublabel="MsgSend median"
        />
        <MetricReadout
          label="P95 IPC Latency"
          value={metrics ? metrics.p95LatencyUs : "--"}
          unit="us"
          tone={
            metrics
              ? metrics.p95LatencyUs > 1000
                ? "warning"
                : "nominal"
              : "default"
          }
          sublabel="95th percentile"
        />
        <MetricReadout
          label="P99 IPC Latency"
          value={metrics ? metrics.p99LatencyUs : "--"}
          unit="us"
          tone={getP99Tone(metrics?.p99LatencyUs)}
          sublabel={
            metrics && metrics.p99LatencyUs > 1000
              ? "Tail exceeded (>1000 us)"
              : "Critical path tail"
          }
        />
        <MetricReadout
          label="Context Switches"
          value={metrics ? metrics.contextSwitchesPerSec : "--"}
          unit="ctx/s"
          tone={metrics ? "info" : "default"}
          sublabel="4-core x86_64"
        />
        <MetricReadout
          label="CPU Load Avg"
          value={metrics ? metrics.cpuLoadAvg.toFixed(2) : "--"}
          unit="4 cores"
          tone="default"
          sublabel={
            backendHealth.ok && backendHealth.uptimeSec !== null
              ? `API uptime ${backendHealth.uptimeSec}s`
              : "qnx8-adas-ecu01"
          }
        />
        <MetricReadout
          label="Active Alerts"
          value={frame ? activeAlerts.length : "--"}
          unit="faults"
          tone={frame ? getAlertTone(activeAlerts) : "default"}
          sublabel={`${alertHistory.length}/50 buffered`}
        />
      </MetricStrip>

      {/* Fault-Injection Control Bar & Unified Feedback */}
      <FaultControlBar
        mode={frame?.mode ?? "NORMAL"}
        modeElapsedMs={frame?.modeElapsedMs ?? 0}
        isConnected={isConnected}
        isPaused={isPaused}
        bufferedWhilePaused={bufferedWhilePaused}
        onSendCommand={sendCommand}
        onTogglePause={togglePause}
        lastFeedback={lastFeedback}
        onClearFeedback={clearFeedback}
      />

      {/* Compact Visual Incident Flow Ribbon */}
      <KernelEventExplainer
        frame={frame}
        isConnected={isConnected}
        selectedPid={selectedPid}
        onSelectPid={setSelectedPid}
      />

      {/* Primary Visual Hero Split Row: IPC Topology Graph + Latency / Priority Step Profiler */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-7">
          <IpcTopologyGraph
            threads={frame?.threads ?? []}
            ipcLinks={frame?.ipcLinks ?? []}
            mode={frame?.mode ?? "NORMAL"}
            isConnected={isConnected}
            isPaused={isPaused}
            selectedPid={selectedPid}
            onSelectPid={setSelectedPid}
          />
        </div>

        <div className="min-w-0 xl:col-span-5">
          <LatencyTelemetryChart
            history={history}
            threads={frame?.threads ?? []}
            isConnected={isConnected}
            isPaused={isPaused}
          />
        </div>
      </div>

      {/* Secondary Operational Row: Thread Scheduling Matrix + Compact Alert Feed */}
      <ThreadSchedulingMatrix
        threads={frame?.threads ?? []}
        ipcLinks={frame?.ipcLinks ?? []}
        mode={frame?.mode ?? "NORMAL"}
        isConnected={isConnected}
        isPaused={isPaused}
        selectedPid={selectedPid}
        onSelectPid={setSelectedPid}
      />

      <KernelAlertFeed
        alertHistory={alertHistory}
        activeAlerts={activeAlerts}
        threads={frame?.threads ?? []}
        isConnected={isConnected}
        selectedPid={selectedPid}
        onSelectPid={setSelectedPid}
      />
    </div>
  );
}
