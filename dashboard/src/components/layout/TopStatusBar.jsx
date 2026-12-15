import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  FileCode,
  FileText,
  Keyboard,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCw
} from "lucide-react";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import { useTelemetry } from "../../context/TelemetryContext.jsx";
import {
  buildReportFilename,
  buildSessionReportData,
  formatSessionReportJson,
  formatSessionReportMarkdown
} from "../../utils/sessionReportExporter.js";

function getModeVariant(mode) {
  switch (mode) {
    case "NORMAL":
      return "nominal";
    case "PRIORITY_INVERSION":
      return "critical";
    case "MUTEX_CONTENTION":
    case "DEADLINE_OVERRUN":
      return "warning";
    default:
      return "neutral";
  }
}

function getWsVariant(status) {
  switch (status) {
    case "CONNECTED":
      return "nominal";
    case "CONNECTING":
    case "RECONNECTING":
      return "warning";
    case "DISCONNECTED":
    default:
      return "critical";
  }
}

function formatSequenceId(sequenceId) {
  if (typeof sequenceId !== "number" || !Number.isFinite(sequenceId)) {
    return "#----";
  }
  return `#${String(sequenceId).padStart(4, "0")}`;
}

/**
 * Compact 40px native IDE top status bar with live Session Report Export.
 */
export function TopStatusBar({
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenShortcuts
}) {
  const {
    connectionStatus,
    frame,
    history,
    alertHistory,
    framesReceived,
    isPaused,
    backendHealth,
    reconnectNow
  } = useTelemetry();

  const [exportOpen, setExportOpen] = useState(false);
  const [exportedFeedback, setExportedFeedback] = useState(false);
  const exportMenuRef = useRef(null);
  const exportTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (exportTimerRef.current !== null) {
        clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!exportOpen) {
      return undefined;
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setExportOpen(false);
      }
    }

    function handleOutsideClick(event) {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target)
      ) {
        setExportOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handleOutsideClick);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handleOutsideClick);
    };
  }, [exportOpen]);

  function handleExport(format) {
    const reportData = buildSessionReportData({
      frame,
      history,
      alertHistory,
      connectionStatus,
      framesReceived
    });
    const content =
      format === "json"
        ? formatSessionReportJson(reportData)
        : formatSessionReportMarkdown(reportData);
    const mimeType =
      format === "json"
        ? "application/json;charset=utf-8"
        : "text/markdown;charset=utf-8";
    const filename = buildReportFilename(format, reportData.generatedAt);

    const blob = new Blob([content], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }

    setExportOpen(false);
    setExportedFeedback(true);
    if (exportTimerRef.current !== null) {
      clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = setTimeout(() => {
      setExportedFeedback(false);
    }, 1800);
  }

  const nodeName = frame?.nodeName ?? "qnx8-adas-ecu01";
  const nodeArch = frame?.arch ?? "x86_64";
  const nodeCores = frame?.cpuCores ?? 4;

  const kernelMode =
    connectionStatus === "CONNECTED" && frame ? frame.mode : "STANDBY";
  const modeVariant =
    connectionStatus === "CONNECTED" && frame
      ? getModeVariant(frame.mode)
      : "neutral";

  const wsVariant = getWsVariant(connectionStatus);
  const specBadge = backendHealth?.qnxTargetSpec
    ? backendHealth.qnxTargetSpec.replace(/^QNX\s+/i, "")
    : "SDP 8.0.0";

  return (
    <header className="flex h-10 shrink-0 items-center justify-between border-b border-[#23232A] bg-[#101013] px-3">
      {/* Left: Copper geometric pulse mark + Title + hairline divider + SDP 8.0.0 */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#23232A] bg-[#151519] text-[#989CA8] transition-colors hover:border-[#34343F] hover:text-[#ECEEF2] lg:hidden"
          title={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
          aria-label="Toggle navigation sidebar"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" strokeWidth={1.5} />
          )}
        </button>

        <div className="flex items-center gap-2">
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="1.5"
              y="1.5"
              width="17"
              height="17"
              rx="2"
              stroke="#E56B2E"
              strokeWidth="1.5"
            />
            <path
              d="M4.5 10H7L8.5 6.5L11.5 13.5L13 10H15.5"
              stroke="#ECEEF2"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="font-mono-code text-[12px] font-semibold tracking-[0.04em] text-[#ECEEF2]">
            QNX PULSE STUDIO
          </span>
          <span className="hidden h-3.5 w-px bg-[#23232A] sm:inline-block" />
          <span className="hidden font-mono-code text-[10.5px] text-[#646875] sm:inline-block">
            {specBadge}
          </span>
        </div>
      </div>

      {/* Center: Inline telemetry breadcrumb + Mode + Paused */}
      <div className="hidden items-center gap-2 md:flex">
        <span className="font-mono-code text-[11px] text-[#989CA8]">
          <span className="text-[#ECEEF2]">{nodeName}</span>
          <span className="mx-1.5 text-[#646875]">/</span>
          <span>{nodeArch}</span>
          <span className="mx-1.5 text-[#646875]">/</span>
          <span className="font-mono-num">{nodeCores}c</span>
        </span>
        <StatusBadge
          variant={modeVariant}
          pulse={connectionStatus === "CONNECTED" && kernelMode !== "NORMAL"}
        >
          {kernelMode}
        </StatusBadge>
        {isPaused ? <StatusBadge variant="warning">PAUSED</StatusBadge> : null}
      </div>

      {/* Right: WS State + Export Dropdown + Shortcuts */}
      <div className="flex items-center gap-1.5">
        <StatusBadge variant={wsVariant} pulse={connectionStatus === "CONNECTED"}>
          {connectionStatus === "CONNECTED" && frame
            ? `CONNECTED · ${formatSequenceId(frame.sequenceId)}`
            : connectionStatus}
        </StatusBadge>

        {connectionStatus === "DISCONNECTED" || connectionStatus === "RECONNECTING" ? (
          <button
            type="button"
            onClick={reconnectNow}
            title="Retry WebSocket connection"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#34343F] bg-[#151519] px-2 text-[10.5px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E] hover:text-[#E56B2E]"
          >
            <RotateCw className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>Retry</span>
          </button>
        ) : null}

        {/* Functional Session Report Exporter */}
        <div className="relative" ref={exportMenuRef}>
          <button
            type="button"
            onClick={() => setExportOpen((prev) => !prev)}
            aria-expanded={exportOpen}
            aria-haspopup="menu"
            title="Export live session diagnostic report (.md or .json)"
            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 text-[10.5px] font-medium text-[#ECEEF2] transition-colors hover:border-[#34343F] hover:text-[#E56B2E]"
          >
            {exportedFeedback ? (
              <>
                <Check className="h-3 w-3 text-[#3FB950]" strokeWidth={1.5} aria-hidden="true" />
                <span className="text-[#3FB950]">Exported</span>
              </>
            ) : (
              <>
                <Download className="h-3 w-3 text-[#989CA8]" strokeWidth={1.5} aria-hidden="true" />
                <span className="hidden sm:inline">Export</span>
                <ChevronDown className="h-3 w-3 text-[#646875]" strokeWidth={1.5} aria-hidden="true" />
              </>
            )}
          </button>

          {exportOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-50 mt-1 w-48 rounded-[3px] border border-[#34343F] bg-[#101013] py-1"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => handleExport("md")}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11.5px] text-[#ECEEF2] transition-colors hover:bg-[#151519] hover:text-[#E56B2E]"
              >
                <FileText className="h-3.5 w-3.5 text-[#989CA8]" strokeWidth={1.5} aria-hidden="true" />
                <span>Markdown Report (.md)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => handleExport("json")}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11.5px] text-[#ECEEF2] transition-colors hover:bg-[#151519] hover:text-[#E56B2E]"
              >
                <FileCode className="h-3.5 w-3.5 text-[#989CA8]" strokeWidth={1.5} aria-hidden="true" />
                <span>JSON Snapshot (.json)</span>
              </button>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onOpenShortcuts}
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard shortcuts"
          className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-1.5 font-mono-code text-[10.5px] text-[#989CA8] transition-colors hover:border-[#34343F] hover:text-[#ECEEF2]"
        >
          <Keyboard className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
          <span>[?]</span>
        </button>
      </div>
    </header>
  );
}
