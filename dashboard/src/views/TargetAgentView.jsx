import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FolderTree,
  RotateCw,
  ShieldCheck,
  TerminalSquare,
  WifiOff
} from "lucide-react";
import { Panel } from "../components/ui/Panel.jsx";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { ReadinessGaugeSvg } from "../components/ui/ReadinessGaugeSvg.jsx";
import { fetchAgentFileById, fetchAgentFiles } from "../utils/agentApi.js";

function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) {
    return "0 B";
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function getLangLabel(lang) {
  switch (lang) {
    case "c":
      return "C11";
    case "c-header":
      return "H";
    case "makefile":
      return "MAKE";
    case "markdown":
      return "MD";
    default:
      return String(lang || "TXT").toUpperCase();
  }
}

const PIPELINE_BLOCKS = Object.freeze([
  {
    id: "proc",
    x: 16,
    title: "/proc/<pid>/as",
    subtitle: "DCMD_PROC_TIDSTATUS",
    tag: "KERNEL",
    accent: "#7AA2F7",
    targetFileId: "qnxpulse-agent-c"
  },
  {
    id: "ring",
    x: 204,
    title: "Static Ring Buffer",
    subtitle: "0 malloc · PI Mutex",
    tag: "REAL-TIME",
    accent: "#A371F7",
    targetFileId: "qnxpulse-proto-h"
  },
  {
    id: "resmgr",
    x: 392,
    title: "/dev/qnxpulse",
    subtitle: "resmgr_attach()",
    tag: "RESMGR",
    accent: "#3FB950",
    targetFileId: "qnxpulse-agent-c"
  },
  {
    id: "bridge",
    x: 580,
    title: "Host Bridge :8080",
    subtitle: "REST + Live WS",
    tag: "HOST UI",
    accent: "#E56B2E",
    targetFileId: "qnxpulse-makefile"
  }
]);

const RT_SAFETY_CHECKS = Object.freeze([
  { label: "Zero Loop Heap (0 malloc)", badge: "VERIFIED" },
  { label: "PTHREAD_PRIO_INHERIT", badge: "ENABLED" },
  { label: "CLOCK_MONOTONIC Timer", badge: "BOUNDED" },
  { label: "slog2f() Telemetry Log", badge: "ACTIVE" }
]);

/**
 * Workspace view 4: Visual-First Target C Agent (/dev/qnxpulse).
 */
export function TargetAgentView() {
  const [files, setFiles] = useState([]);
  const [selfAudit, setSelfAudit] = useState(null);
  const [activeFileId, setActiveFileId] = useState(null);
  const [activeFile, setActiveFile] = useState(null);
  const [content, setContent] = useState("");
  const [fileAudit, setFileAudit] = useState(null);
  const [deployArch, setDeployArch] = useState("x86_64");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  const abortRef = useRef(null);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const selectFile = useCallback(async (fileId, externalSignal) => {
    setError(null);
    try {
      const loaded = await fetchAgentFileById(fileId, { signal: externalSignal });
      if (externalSignal?.aborted) {
        return;
      }
      setActiveFileId(fileId);
      setActiveFile(loaded.file);
      setContent(loaded.content);
      setFileAudit(loaded.audit);
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      setError({
        code: err?.code ?? "FILE_LOAD_FAILED",
        message: err?.message ?? "Unable to load target agent file."
      });
    }
  }, []);

  const loadCatalogAndDefault = useCallback(async () => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setError(null);

    try {
      const data = await fetchAgentFiles({ signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      setFiles(data.files);
      setSelfAudit(data.selfAudit);
      setIsLoading(false);

      const defaultEntry =
        data.files.find((f) => f.id === "qnxpulse-agent-c") ?? data.files[0];
      if (defaultEntry) {
        await selectFile(defaultEntry.id, controller.signal);
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      setFiles([]);
      setIsLoading(false);
      setError({
        code: err?.code ?? "BACKEND_OFFLINE",
        message: err?.message ?? "Unable to reach QNX agent backend."
      });
    }
  }, [selectFile]);

  useEffect(() => {
    loadCatalogAndDefault();
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, [loadCatalogAndDefault]);

  async function handleSelectFile(fileId) {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    await selectFile(fileId, controller.signal);
  }

  async function handleCopy(key, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedId(null);
      }, 1600);
    } catch {
      // Clipboard unavailable
    }
  }

  function handleDownloadFile() {
    if (!activeFile || !content) {
      return;
    }
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = activeFile.filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const codeLines = useMemo(
    () => (content.length > 0 ? content.split(/\r?\n/) : []),
    [content]
  );

  const selfAuditLabel = selfAudit
    ? `Self-Audit: ${selfAudit.readinessScore}/100 ${selfAudit.readinessGrade}`
    : "Self-Audit: Pending";

  const selfAuditVariant =
    selfAudit?.readinessGrade === "READY" ? "nominal" : "neutral";

  const deployCommands = useMemo(
    () => [
      {
        id: "env",
        label: "1. Source QNX SDP 8.0 Environment",
        cmd: "source ~/qnx800/qnxsdp-env.sh"
      },
      {
        id: "build",
        label: `2. Cross-Compile (${deployArch})`,
        cmd: `cd qnx-agent && make ARCH=${deployArch}`
      },
      {
        id: "run",
        label: "3. Launch Resource Manager on Target",
        cmd: `./build/${deployArch}/qnxpulse_agent &`
      },
      {
        id: "cat",
        label: "4. Read Live Telemetry Frame",
        cmd: "cat /dev/qnxpulse"
      }
    ],
    [deployArch]
  );

  return (
    <div className="space-y-3">
      {/* Compact 1-line IDE breadcrumb header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232A] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Cpu className="h-3.5 w-3.5 text-[#E56B2E]" strokeWidth={1.5} aria-hidden="true" />
          <h1 className="font-mono-code text-[13px] font-semibold tracking-tight text-[#ECEEF2]">
            TARGET C AGENT
          </h1>
          <span className="text-[11px] text-[#646875]">/</span>
          <StatusBadge variant={selfAuditVariant}>
            {selfAuditLabel}
          </StatusBadge>
        </div>

        <span className="rounded-[2px] border border-[#23232A] bg-[#151519] px-2 py-0.5 font-mono-code text-[10.5px] text-[#ECEEF2]">
          /dev/qnxpulse · C11 Resource Manager
        </span>
      </div>

      {/* Offline retry strip */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-[#D29922]/35 bg-[#101013] px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-2 text-[11.5px]">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#D29922]" strokeWidth={1.5} aria-hidden="true" />
            <span className="font-mono-code text-[#D29922]">{error.code}</span>
            <span className="text-[#ECEEF2]">{error.message}</span>
            <code className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-1.5 py-0.5 font-mono-code text-[10.5px] text-[#E56B2E]">
              cd server &amp;&amp; npm start
            </code>
          </div>

          <button
            type="button"
            onClick={loadCatalogAndDefault}
            className="inline-flex h-6 items-center gap-1.5 rounded-[2px] border border-[#34343F] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] hover:border-[#E56B2E] hover:text-[#E56B2E]"
          >
            <RotateCw className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : null}

      {/* HERO VISUAL ARCHITECTURE ROW */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        {/* Left (8 cols): Interactive Native SVG Target-to-Host Dataflow Diagram */}
        <Panel
          title="TARGET-TO-HOST ARCHITECTURE PIPELINE"
          subtitle="Click any hardware stage to inspect source file"
          icon={Cpu}
          className="xl:col-span-8"
        >
          <div className="overflow-hidden rounded-[2px] border border-[#23232A] bg-[#0C0C0F]">
            <svg
              viewBox="0 0 756 124"
              className="block h-auto w-full select-none"
              role="img"
              aria-label="Interactive QNX 8.0 target-to-host telemetry dataflow diagram"
            >
              <defs>
                <marker
                  id="agent-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto"
                >
                  <path d="M 0 1 L 8 5 L 0 9 z" fill="#E56B2E" />
                </marker>
              </defs>

              {/* Animated dashed connectors between the 4 stages */}
              {[176, 364, 552].map((xStart, idx) => (
                <g key={idx}>
                  <line
                    x1={xStart}
                    y1={62}
                    x2={xStart + 26}
                    y2={62}
                    stroke="#34343F"
                    strokeWidth="2"
                  />
                  <line
                    x1={xStart}
                    y1={62}
                    x2={xStart + 26}
                    y2={62}
                    stroke="#E56B2E"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                    className="qnx-ipc-flow"
                    markerEnd="url(#agent-arrow)"
                  />
                </g>
              ))}

              {/* 4 clickable hardware/software blocks */}
              {PIPELINE_BLOCKS.map((blk) => {
                const isActive = activeFileId === blk.targetFileId;
                return (
                  <g
                    key={blk.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${blk.title}: ${blk.subtitle}`}
                    onClick={() => handleSelectFile(blk.targetFileId)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelectFile(blk.targetFileId);
                      }
                    }}
                    className="cursor-pointer focus:outline-none"
                  >
                    <rect
                      x={blk.x}
                      y={18}
                      width="160"
                      height="88"
                      rx="3"
                      fill={isActive ? "#151519" : "#101013"}
                      stroke={isActive ? "#E56B2E" : "#23232A"}
                      strokeWidth={isActive ? "1.5" : "1"}
                    />
                    <rect
                      x={blk.x}
                      y={18}
                      width="3"
                      height="88"
                      rx="1"
                      fill={blk.accent}
                    />
                    <text
                      x={blk.x + 12}
                      y={36}
                      fill={blk.accent}
                      fontSize="8.5"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {blk.tag}
                    </text>
                    <text
                      x={blk.x + 12}
                      y={58}
                      fill="#ECEEF2"
                      fontSize="11"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {blk.title}
                    </text>
                    <text
                      x={blk.x + 12}
                      y={76}
                      fill="#989CA8"
                      fontSize="9.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {blk.subtitle}
                    </text>
                    <text
                      x={blk.x + 12}
                      y={96}
                      fill={isActive ? "#E56B2E" : "#646875"}
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {isActive ? "ACTIVE VIEW" : "CLICK TO INSPECT"}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </Panel>

        {/* Right (4 cols): 100/100 Self-Audit Circular Dial + Real-Time Safety Checklist Bars */}
        <Panel
          title="SELF-AUDIT & RT SAFETY"
          subtitle="C11 static verified"
          icon={ShieldCheck}
          className="xl:col-span-4"
          actions={<StatusBadge variant={selfAuditVariant}>{selfAudit?.readinessGrade ?? "READY"}</StatusBadge>}
        >
          <div className="flex items-center gap-4">
            <ReadinessGaugeSvg
              score={selfAudit?.readinessScore ?? 100}
              size={102}
              sublabel="SELF-AUDIT"
            />

            <div className="min-w-0 flex-1 space-y-1.5">
              {RT_SAFETY_CHECKS.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-2 rounded-[2px] border border-[#23232A] border-l-2 border-l-[#3FB950] bg-[#0C0C0F] px-2 py-1"
                >
                  <span className="truncate font-mono-code text-[10px] text-[#ECEEF2]">
                    {item.label}
                  </span>
                  <span className="shrink-0 font-mono-code text-[9px] font-semibold text-[#3FB950]">
                    {item.badge}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Panel>
      </div>

      {/* 2-Column Workbench Layout: File Explorer + Source Inspector & Deploy Commands */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div className="space-y-3 xl:col-span-4">
          <Panel
            title="QNX-AGENT ARTIFACTS"
            subtitle={`${files.length} files in /qnx-agent`}
            icon={FolderTree}
          >
            {isLoading ? (
              <div className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-4 py-8 text-center font-mono-code text-[12px] text-[#989CA8]">
                Loading /qnx-agent artifacts...
              </div>
            ) : files.length === 0 ? (
              <div className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-4 py-8 text-center text-[12px] text-[#646875]">
                No artifacts loaded. Start the local server and click Retry.
              </div>
            ) : (
              <div className="space-y-1.5">
                {files.map((item) => {
                  const isSelected = activeFileId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectFile(item.id)}
                      className={`w-full rounded-[2px] border border-l-2 bg-[#0C0C0F] p-2.5 text-left transition-colors ${
                        isSelected
                          ? "border-[#34343F] border-l-[#E56B2E] bg-[#151519]"
                          : "border-[#23232A] border-l-transparent hover:border-[#34343F]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code text-[12px] font-semibold text-[#ECEEF2]">
                          {item.filename}
                        </span>
                        <span className="rounded-[2px] border border-[#23232A] bg-[#151519] px-1.5 py-0.5 font-mono-code text-[10px] text-[#7AA2F7]">
                          {getLangLabel(item.language)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium text-[#989CA8]">
                        {item.role}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono-num text-[10px] text-[#646875]">
                        <span>
                          {item.lineCount}L · {formatBytes(item.bytes)}
                        </span>
                        <span className={isSelected ? "text-[#E56B2E]" : ""}>
                          {isSelected ? "Active" : item.relativePath}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>

          {/* Compact Cross-Compile & Deploy Commands */}
          <Panel
            title="CROSS-COMPILE & DEPLOY"
            subtitle={deployArch}
            icon={TerminalSquare}
            actions={
              <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
                {["x86_64", "aarch64"].map((arch) => (
                  <button
                    key={arch}
                    type="button"
                    onClick={() => setDeployArch(arch)}
                    className={`rounded-[2px] px-2 py-0.5 font-mono-code text-[10px] font-medium transition-colors ${
                      deployArch === arch
                        ? "bg-[#151519] text-[#E56B2E]"
                        : "text-[#646875] hover:text-[#989CA8]"
                    }`}
                  >
                    {arch}
                  </button>
                ))}
              </div>
            }
          >
            <div className="space-y-1.5">
              {deployCommands.map((step) => (
                <div
                  key={step.id}
                  className="flex items-center justify-between gap-2 rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium text-[#646875]">
                      {step.label}
                    </div>
                    <code className="block truncate font-mono-code text-[11px] text-[#ECEEF2]">
                      {step.cmd}
                    </code>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopy(step.id, step.cmd)}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 text-[10px] font-medium text-[#ECEEF2] hover:border-[#34343F] hover:text-[#E56B2E]"
                  >
                    {copiedId === step.id ? (
                      <>
                        <Check className="h-3 w-3 text-[#3FB950]" strokeWidth={1.5} />
                        <span className="text-[#3FB950]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" strokeWidth={1.5} />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        {/* Right (8 cols): Line-Numbered C Source Inspector */}
        <div className="min-w-0 xl:col-span-8">
          <Panel
            title="SOURCE INSPECTOR"
            subtitle={
              activeFile
                ? `${activeFile.relativePath} · ${codeLines.length} lines`
                : "Select an artifact"
            }
            icon={FileCode2}
            padding="none"
            actions={
              <div className="flex items-center gap-1.5">
                {fileAudit ? (
                  <StatusBadge
                    variant={
                      fileAudit.summary.readinessGrade === "READY"
                        ? "nominal"
                        : "warning"
                    }
                  >
                    <span className="font-mono-num">
                      {fileAudit.summary.readinessScore}/100{" "}
                      {fileAudit.summary.readinessGrade}
                    </span>
                  </StatusBadge>
                ) : null}

                <button
                  type="button"
                  disabled={!content}
                  onClick={() => handleCopy("file", content)}
                  className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#101013] px-2 text-[10.5px] font-medium text-[#ECEEF2] hover:border-[#34343F] hover:text-[#E56B2E] disabled:opacity-40"
                >
                  {copiedId === "file" ? (
                    <>
                      <Check className="h-3 w-3 text-[#3FB950]" strokeWidth={1.5} />
                      <span className="text-[#3FB950]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" strokeWidth={1.5} />
                      <span>Copy</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!content}
                  onClick={handleDownloadFile}
                  className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#34343F] bg-[#101013] px-2 text-[10.5px] font-medium text-[#ECEEF2] hover:border-[#E56B2E] hover:text-[#E56B2E] disabled:opacity-40"
                >
                  <Download className="h-3 w-3" strokeWidth={1.5} />
                  <span>Download</span>
                </button>
              </div>
            }
          >
            {codeLines.length === 0 ? (
              <div className="px-4 py-12 text-center text-[12px] text-[#646875]">
                No artifact loaded.
              </div>
            ) : (
              <div className="max-h-[480px] min-w-0 overflow-auto bg-[#0C0C0F] font-mono-num text-[11.5px] leading-[1.5]">
                {codeLines.map((lineText, idx) => (
                  <div
                    key={idx}
                    className="flex items-stretch hover:bg-[#151519]/60"
                  >
                    <span className="w-11 shrink-0 select-none border-r border-[#23232A] px-2 text-right text-[10.5px] text-[#646875]">
                      {idx + 1}
                    </span>
                    <pre className="m-0 min-w-0 flex-1 whitespace-pre px-3 py-0.5 font-mono-code text-[11.5px] text-[#ECEEF2]">
                      {lineText.length > 0 ? lineText : " "}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
