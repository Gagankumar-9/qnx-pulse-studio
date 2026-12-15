import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, FileSearch } from "lucide-react";
import { Panel } from "../components/ui/Panel.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { MetricReadout, MetricStrip } from "../components/ui/MetricReadout.jsx";
import { CaptureIngestionPanel } from "../components/trace/CaptureIngestionPanel.jsx";
import { ParsedDiagnosticsPanel } from "../components/trace/ParsedDiagnosticsPanel.jsx";
import { TraceTimelineScrubber } from "../components/trace/TraceTimelineScrubber.jsx";
import { IpcTopologyGraph } from "../components/live/IpcTopologyGraph.jsx";
import { DualTrackProfilerChart } from "../components/ui/DualTrackProfilerChart.jsx";
import { formatLatencyUs } from "../utils/latencyChartMath.js";
import {
  fetchTraceSampleById,
  fetchTraceSamples,
  parseCustomTrace
} from "../utils/traceApi.js";

function getHealthVariant(healthStatus) {
  switch (healthStatus) {
    case "CRITICAL":
      return "critical";
    case "WARNING":
      return "warning";
    case "NOMINAL":
      return "nominal";
    default:
      return "neutral";
  }
}

function buildTraceTopologyData(analysis) {
  const rawThreads = Array.isArray(analysis?.threads) ? analysis.threads : [];
  const rawTimeline = Array.isArray(analysis?.timeline) ? analysis.timeline : [];

  const threads = rawThreads.map((t, idx) => ({
    ...t,
    cpuCore: typeof t.cpuCore === "number" ? t.cpuCore : idx % 4,
    cpuPercent: typeof t.cpuPercent === "number" ? t.cpuPercent : t.state === "STATE_RUNNING" ? 28 : 4,
    stackUsedKb: typeof t.stackUsedKb === "number" ? t.stackUsedKb : 36
  }));

  const linkMap = new Map();
  for (const ev of rawTimeline) {
    if (
      ev &&
      typeof ev.pid === "number" &&
      typeof ev.targetPid === "number" &&
      ev.pid !== ev.targetPid
    ) {
      const key = `${ev.pid}->${ev.targetPid}`;
      const lat = typeof ev.latencyUs === "number" && Number.isFinite(ev.latencyUs) ? ev.latencyUs : 28;
      const existing = linkMap.get(key);
      if (!existing) {
        linkMap.set(key, {
          id: `trace-link-${ev.pid}-${ev.targetPid}`,
          fromPid: ev.pid,
          toPid: ev.targetPid,
          channel: "/dev/qnxpulse",
          mechanism: ev.eventType || "MsgSend/MsgReceive",
          latencyUs: lat,
          jitterUs: Math.round(lat * 0.08),
          msgRatePerSec: 120,
          status: lat >= 2000 ? "CRITICAL" : lat >= 200 ? "DEGRADED" : "NOMINAL"
        });
      } else {
        existing.latencyUs = Math.max(existing.latencyUs, lat);
        existing.jitterUs = Math.round(existing.latencyUs * 0.08);
        existing.msgRatePerSec += 40;
        existing.status =
          existing.latencyUs >= 2000
            ? "CRITICAL"
            : existing.latencyUs >= 200
              ? "DEGRADED"
              : "NOMINAL";
      }
    }
  }

  for (const t of threads) {
    if (typeof t.blockedOnPid === "number" && t.blockedOnPid !== t.pid) {
      const key = `${t.pid}->${t.blockedOnPid}`;
      if (!linkMap.has(key)) {
        const peak = analysis?.summary?.peakLatencyUs ?? 4150;
        linkMap.set(key, {
          id: `trace-blk-${t.pid}-${t.blockedOnPid}`,
          fromPid: t.pid,
          toPid: t.blockedOnPid,
          channel: t.state === "STATE_MUTEX" ? "pthread_mutex" : "/dev/qnxpulse",
          mechanism: t.state === "STATE_MUTEX" ? "SYNC_MUTEX_LOCK" : "MsgSend/MsgReceive",
          latencyUs: peak,
          jitterUs: Math.round(peak * 0.05),
          msgRatePerSec: 60,
          status: peak >= 2000 ? "CRITICAL" : "DEGRADED"
        });
      }
    }
  }

  return {
    threads,
    ipcLinks: Array.from(linkMap.values())
  };
}

/**
 * Workspace view 2: Visual-First QNX 8.0 Trace & Capture Workbench.
 */
export function TraceWorkbenchView() {
  const [samples, setSamples] = useState([]);
  const [activeSampleId, setActiveSampleId] = useState(null);
  const [activeSourceLabel, setActiveSourceLabel] = useState("");
  const [rawText, setRawText] = useState("");
  const [analysis, setAnalysis] = useState(null);
  const [isLoadingSamples, setIsLoadingSamples] = useState(true);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState(null);
  const [selectedTracePid, setSelectedTracePid] = useState(null);

  const requestAbortRef = useRef(null);

  const selectSample = useCallback(async (sampleId, externalSignal) => {
    setError(null);
    setIsAnalyzing(true);
    setSelectedTracePid(null);

    try {
      const result = await fetchTraceSampleById(sampleId, {
        signal: externalSignal
      });
      setActiveSampleId(sampleId);
      setActiveSourceLabel(result.sample.title);
      setRawText(result.rawText);
      setAnalysis(result.analysis);
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      setError({
        code: err?.code ?? "SAMPLE_LOAD_FAILED",
        message: err?.message ?? "Unable to load selected capture fixture."
      });
    } finally {
      if (!externalSignal?.aborted) {
        setIsAnalyzing(false);
      }
    }
  }, []);

  const loadSamplesAndDefault = useCallback(async () => {
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
    }
    const controller = new AbortController();
    requestAbortRef.current = controller;

    setIsLoadingSamples(true);
    setError(null);

    try {
      const list = await fetchTraceSamples({ signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      setSamples(list);
      setIsLoadingSamples(false);

      const defaultSample =
        list.find((s) => s.id === "adas-priority-inversion") ?? list[0];
      if (defaultSample) {
        await selectSample(defaultSample.id, controller.signal);
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      setSamples([]);
      setIsLoadingSamples(false);
      setError({
        code: err?.code ?? "BACKEND_OFFLINE",
        message: err?.message ?? "Unable to load QNX capture fixtures."
      });
    }
  }, [selectSample]);

  useEffect(() => {
    loadSamplesAndDefault();
    return () => {
      if (requestAbortRef.current) {
        requestAbortRef.current.abort();
      }
    };
  }, [loadSamplesAndDefault]);

  async function handleSelectSample(sampleId) {
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
    }
    const controller = new AbortController();
    requestAbortRef.current = controller;
    await selectSample(sampleId, controller.signal);
  }

  async function handleAnalyzeCustom({ filename, content, formatHint }) {
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
    }
    const controller = new AbortController();
    requestAbortRef.current = controller;

    setError(null);
    setIsAnalyzing(true);
    setSelectedTracePid(null);

    try {
      const parsed = await parseCustomTrace(
        { filename, content, formatHint },
        { signal: controller.signal }
      );
      if (controller.signal.aborted) {
        return;
      }
      setActiveSampleId(null);
      setActiveSourceLabel(`Custom (${parsed.summary.filename})`);
      setRawText(content);
      setAnalysis(parsed);
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      setError({
        code: err?.code ?? "PARSE_FAILED",
        message: err?.message ?? "Failed to parse custom QNX capture."
      });
    } finally {
      if (!controller.signal.aborted) {
        setIsAnalyzing(false);
      }
    }
  }

  const traceTopology = useMemo(() => buildTraceTopologyData(analysis), [analysis]);

  const summary = analysis?.summary ?? null;
  const durationMs = summary?.durationMs ?? 0;
  const activeFilename = summary?.filename ?? "No capture loaded";
  const healthStatus = summary?.healthStatus ?? "STANDBY";
  const captureKey = `${activeSampleId ?? "custom"}:${activeFilename}:${summary?.parsedLines ?? 0}:${analysis?.timeline?.length ?? 0}`;

  const stalledThread = useMemo(() => {
    const threads = Array.isArray(analysis?.threads) ? analysis.threads : [];
    return (
      threads.find((t) => t.blockedOnPid !== null || t.state === "STATE_MUTEX" || t.state === "STATE_REPLY") ??
      null
    );
  }, [analysis]);

  const boostedThread = useMemo(() => {
    const threads = Array.isArray(analysis?.threads) ? analysis.threads : [];
    return threads.find((t) => t.priorityBoosted) ?? null;
  }, [analysis]);

  const topologyMode =
    healthStatus === "CRITICAL"
      ? "PRIORITY_INVERSION"
      : healthStatus === "WARNING"
        ? "MUTEX_CONTENTION"
        : "NORMAL";

  return (
    <div className="space-y-3">
      {/* Compact 1-line IDE breadcrumb header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232A] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <FileSearch className="h-3.5 w-3.5 text-[#E56B2E]" strokeWidth={1.5} aria-hidden="true" />
          <h1 className="font-mono-code text-[13px] font-semibold tracking-tight text-[#ECEEF2]">
            TRACE &amp; CAPTURE WORKBENCH
          </h1>
          <span className="text-[11px] text-[#646875]">/</span>
          <StatusBadge variant={getHealthVariant(healthStatus)}>
            {healthStatus}
          </StatusBadge>
        </div>

        <span className="rounded-[2px] border border-[#23232A] bg-[#151519] px-2 py-0.5 font-mono-code text-[10.5px] text-[#ECEEF2]">
          {activeFilename}
        </span>
      </div>

      {/* Compact Top Capture Bar (collapsible Upload / Raw CLI drawer) */}
      <CaptureIngestionPanel
        samples={samples}
        activeSampleId={activeSampleId}
        rawText={rawText}
        isLoadingSamples={isLoadingSamples}
        isAnalyzing={isAnalyzing}
        error={error}
        onSelectSample={handleSelectSample}
        onAnalyzeCustom={handleAnalyzeCustom}
        onRetrySamples={loadSamplesAndDefault}
        onClearError={() => setError(null)}
      />

      {/* Compact Top MetricStrip (4 crisp KPIs) */}
      <MetricStrip columns={4}>
        <MetricReadout
          label="Peak Latency"
          value={summary ? formatLatencyUs(summary.peakLatencyUs) : "--"}
          tone={
            !summary
              ? "default"
              : summary.peakLatencyUs >= 2000
                ? "critical"
                : summary.peakLatencyUs >= 200
                  ? "warning"
                  : "nominal"
          }
          sublabel={summary ? `${summary.eventCount} events / ${durationMs} ms` : "Awaiting trace"}
        />
        <MetricReadout
          label="Anomalies"
          value={summary ? summary.anomalyCount : "--"}
          unit="findings"
          tone={
            !summary
              ? "default"
              : summary.anomalyCount === 0
                ? "nominal"
                : healthStatus === "CRITICAL"
                  ? "critical"
                  : "warning"
          }
          sublabel={summary ? `${summary.slogCount} slog2 records` : "pidin + slog2info"}
        />
        <MetricReadout
          label="Stalled Thread"
          value={stalledThread ? stalledThread.name : summary ? "None" : "--"}
          tone={stalledThread ? "critical" : summary ? "nominal" : "default"}
          sublabel={
            stalledThread
              ? `PID ${stalledThread.pid} · P${stalledThread.basePriority} (${stalledThread.state.replace("STATE_", "")})`
              : "Zero blocked threads"
          }
        />
        <MetricReadout
          label="QNX Mitigation"
          value={
            boostedThread
              ? `${boostedThread.basePriority} -> ${boostedThread.effectivePriority} PI`
              : summary
                ? summary.anomalyCount === 0
                  ? "SLA NOMINAL"
                  : "PTHREAD_PRIO_INHERIT"
                : "--"
          }
          tone={boostedThread ? "boosted" : summary?.anomalyCount === 0 ? "nominal" : "warning"}
          sublabel={boostedThread ? `${boostedThread.name} boosted` : "ChannelCreate(0)"}
        />
      </MetricStrip>

      {/* HERO AT THE TOP: Perfetto-Style Interactive Timeline Scrubber */}
      <TraceTimelineScrubber
        timeline={analysis?.timeline ?? []}
        threads={analysis?.threads ?? []}
        anomalies={analysis?.anomalies ?? []}
        durationMs={durationMs}
        captureKey={captureKey}
        selectedTracePid={selectedTracePid}
        onSelectTracePid={setSelectedTracePid}
      />

      {/* 2-Column Visual Telemetry Split: Bottleneck Topology + Dual-Track Latency/Priority Step Profiler */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-6">
          <IpcTopologyGraph
            threads={traceTopology.threads}
            ipcLinks={traceTopology.ipcLinks}
            mode={topologyMode}
            isConnected={Boolean(analysis)}
            isPaused={false}
            selectedPid={selectedTracePid}
            onSelectPid={setSelectedTracePid}
          />
        </div>

        <div className="min-w-0 xl:col-span-6">
          <Panel
            title="LATENCY SPIKE & PRIORITY STEP PROFILER"
            subtitle="Synchronized traceprinter delta & PI curve"
            icon={Activity}
          >
            <DualTrackProfilerChart
              data={analysis?.timeline ?? []}
              threads={analysis?.threads ?? []}
              emptyMessage="Load a QNX 8.0 capture to plot latency spikes and orthogonal Priority Inheritance step curves."
            />
          </Panel>
        </div>
      </div>

      {/* Visual Anomaly Decomposition Strip + Compact pidin & slog2info Tables */}
      <ParsedDiagnosticsPanel
        analysis={analysis}
        activeSourceLabel={activeSourceLabel}
        selectedTracePid={selectedTracePid}
        onSelectTracePid={setSelectedTracePid}
      />
    </div>
  );
}
