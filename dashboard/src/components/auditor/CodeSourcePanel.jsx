import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  FileCode2,
  FileUp,
  Pencil,
  Play,
  RotateCw,
  Trash2,
  Upload,
  WifiOff,
  X
} from "lucide-react";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import {
  ALLOWED_CODE_EXTENSIONS,
  ALLOWED_TARGET_ARCHS,
  MAX_CODE_BYTES,
  buildLineFindingMap,
  getCodeUtf8ByteLength,
  validateCodeAuditPayload,
  validateCodeFileMeta
} from "../../utils/codeAuditValidation.js";

function getGradeDotColor(expectedGrade) {
  switch (expectedGrade) {
    case "READY":
      return "bg-[#3FB950]";
    case "NEEDS_FIXES":
      return "bg-[#D29922]";
    case "BLOCKED":
      return "bg-[#F85149]";
    default:
      return "bg-[#646875]";
  }
}

function formatBytesCompact(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) {
    return "0 B";
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function getLineAccentColors(worstSeverity) {
  switch (worstSeverity) {
    case "CRITICAL":
      return {
        bar: "border-l-[#F85149]",
        dot: "bg-[#F85149]",
        gutter: "text-[#F85149]"
      };
    case "HIGH":
    case "MEDIUM":
      return {
        bar: "border-l-[#D29922]",
        dot: "bg-[#D29922]",
        gutter: "text-[#D29922]"
      };
    case "LOW":
      return {
        bar: "border-l-[#E56B2E]",
        dot: "bg-[#E56B2E]",
        gutter: "text-[#E56B2E]"
      };
    default:
      return {
        bar: "border-l-transparent",
        dot: "bg-transparent",
        gutter: "text-[#646875]"
      };
  }
}

/**
 * Compact top C/C++ source selector bar with collapsible Upload / Edit drawer.
 */
export function CodeSourceBar({
  samples = [],
  activeSampleId = null,
  filename = "untitled.c",
  code = "",
  targetArch = "x86_64",
  isLoadingSamples = false,
  isScanning = false,
  error = null,
  onSelectSample,
  onChangeFilename,
  onChangeCode,
  onChangeTargetArch,
  onUploadFile,
  onRunScan,
  onRetrySamples,
  onClearError
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState("upload"); // "upload" | "paste"
  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isLoadingSamples && samples.length === 0) {
      setDrawerOpen(true);
    }
  }, [isLoadingSamples, samples.length]);

  const codeStats = useMemo(() => {
    const bytes = getCodeUtf8ByteLength(code);
    const lines = code.length === 0 ? [] : code.split(/\r?\n/);
    return { bytes, lines };
  }, [code]);

  const combinedError = localError || error;

  function dismissError() {
    setLocalError(null);
    onClearError?.();
  }

  async function processFile(file) {
    if (!file) {
      return;
    }
    dismissError();

    const metaCheck = validateCodeFileMeta({
      name: file.name,
      size: file.size
    });
    if (!metaCheck.ok) {
      setLocalError({ code: metaCheck.errorCode, message: metaCheck.message });
      return;
    }

    let text;
    try {
      text = await file.text();
    } catch {
      setLocalError({
        code: "FILE_READ_ERROR",
        message: "Unable to read selected C/C++ source file as UTF-8 text."
      });
      return;
    }

    const payloadCheck = validateCodeAuditPayload({
      filename: metaCheck.sanitizedName,
      code: text,
      targetArch
    });
    if (!payloadCheck.ok) {
      setLocalError({
        code: payloadCheck.errorCode,
        message: payloadCheck.message
      });
      return;
    }

    onUploadFile?.({
      filename: payloadCheck.sanitizedFilename,
      code: text
    });
    setDrawerOpen(false);
  }

  function handleFileInputChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    processFile(file);
  }

  function handleDrop(event) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer?.files?.[0];
    processFile(file);
  }

  function handleRunEditorScan(event) {
    event.preventDefault();
    dismissError();
    const check = validateCodeAuditPayload({
      filename,
      code,
      targetArch
    });
    if (!check.ok) {
      setLocalError({ code: check.errorCode, message: check.message });
      return;
    }
    onRunScan?.({
      filename: check.sanitizedFilename,
      code,
      targetArch: check.targetArch
    });
  }

  return (
    <div className="rounded-[3px] border border-[#23232A] bg-[#101013]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono-code text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875]">
            SOURCES
          </span>

          {isLoadingSamples ? (
            <span className="font-mono-code text-[11px] text-[#989CA8]">
              Loading C samples...
            </span>
          ) : samples.length === 0 ? (
            <div className="flex items-center gap-2 text-[11px] text-[#D29922]">
              <WifiOff className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Auditor offline</span>
              {onRetrySamples ? (
                <button
                  type="button"
                  onClick={onRetrySamples}
                  className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#34343F] bg-[#151519] px-2 text-[10.5px] text-[#ECEEF2] hover:border-[#E56B2E]"
                >
                  <RotateCw className="h-3 w-3" strokeWidth={1.5} />
                  <span>Retry</span>
                </button>
              ) : null}
            </div>
          ) : (
            samples.map((sample) => {
              const isSelected = activeSampleId === sample.id;
              return (
                <button
                  key={sample.id}
                  type="button"
                  disabled={isScanning}
                  title={`${sample.title} (${sample.sourcePlatform}) · ${sample.description}`}
                  onClick={() => {
                    dismissError();
                    setDrawerOpen(false);
                    onSelectSample?.(sample.id);
                  }}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2.5 font-mono-code text-[11px] transition-colors ${
                    isSelected
                      ? "border-[#E56B2E] bg-[#151519] font-semibold text-[#ECEEF2]"
                      : "border-[#23232A] bg-[#0C0C0F] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-[1px] ${getGradeDotColor(sample.expectedGrade)}`}
                    aria-hidden="true"
                  />
                  <span>{sample.filename}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Target Architecture toggle */}
          <div className="inline-flex items-center rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
            {ALLOWED_TARGET_ARCHS.map((arch) => {
              const active = targetArch === arch;
              return (
                <button
                  key={arch}
                  type="button"
                  disabled={isScanning}
                  onClick={() => onChangeTargetArch?.(arch)}
                  className={`rounded px-2 py-0.5 font-mono-code text-[10px] font-medium transition-colors ${
                    active
                      ? "bg-[#151519] text-[#E56B2E]"
                      : "text-[#646875] hover:text-[#989CA8]"
                  }`}
                >
                  {arch}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            aria-expanded={drawerOpen}
            className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors ${
              drawerOpen
                ? "border-[#E56B2E] bg-[#E56B2E]/15 text-[#ECEEF2]"
                : "border-[#34343F] bg-[#151519] text-[#ECEEF2] hover:border-[#E56B2E] hover:text-[#E56B2E]"
            }`}
          >
            <Pencil className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>+ Upload / Edit C++</span>
            {drawerOpen ? (
              <ChevronUp className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Inline error bar */}
      {combinedError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-t border-[#F85149]/35 bg-[#F85149]/10 px-3 py-1.5 text-[11.5px] text-[#ECEEF2]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <StatusBadge variant="critical">{combinedError.code || "ERROR"}</StatusBadge>
            <span className="truncate">{combinedError.message}</span>
          </div>
          <button
            type="button"
            onClick={dismissError}
            aria-label="Dismiss auditor error"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border border-[#23232A] bg-[#101013] text-[#989CA8] hover:text-[#ECEEF2]"
          >
            <X className="h-3 w-3" strokeWidth={1.5} />
          </button>
        </div>
      ) : null}

      {/* Collapsible Upload / Edit C++ Drawer */}
      {drawerOpen ? (
        <div className="border-t border-[#23232A] bg-[#0C0C0F] p-3">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
              <button
                type="button"
                onClick={() => setDrawerTab("upload")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium ${
                  drawerTab === "upload"
                    ? "bg-[#151519] text-[#ECEEF2]"
                    : "text-[#646875] hover:text-[#989CA8]"
                }`}
              >
                <Upload className="h-3 w-3" strokeWidth={1.5} />
                <span>Upload File</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab("paste")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium ${
                  drawerTab === "paste"
                    ? "bg-[#151519] text-[#ECEEF2]"
                    : "text-[#646875] hover:text-[#989CA8]"
                }`}
              >
                <Pencil className="h-3 w-3" strokeWidth={1.5} />
                <span>Edit / Paste C++</span>
              </button>
            </div>

            <span className="font-mono-code text-[10.5px] text-[#646875]">
              {ALLOWED_CODE_EXTENSIONS.join(", ")} · Max 250 KB
            </span>
          </div>

          {drawerTab === "upload" ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-dashed bg-[#101013] px-4 py-4 transition-colors ${
                isDragging ? "border-[#E56B2E]" : "border-[#34343F]"
              }`}
            >
              <div className="flex items-center gap-3">
                <FileUp
                  className={`h-5 w-5 ${isDragging ? "text-[#E56B2E]" : "text-[#989CA8]"}`}
                  strokeWidth={1.5}
                />
                <div className="text-[12px]">
                  <div className="font-medium text-[#ECEEF2]">
                    Drop C/C++ source or header to scan for QNX SDP 8.0 compatibility
                  </div>
                  <div className="font-mono-code text-[10.5px] text-[#646875]">
                    12 QNX rules · UTF-8 text only
                  </div>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept={ALLOWED_CODE_EXTENSIONS.join(",")}
                onChange={handleFileInputChange}
                className="hidden"
              />

              <button
                type="button"
                disabled={isScanning}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#34343F] bg-[#151519] px-3 text-[11px] font-medium text-[#ECEEF2] hover:border-[#E56B2E] hover:text-[#E56B2E] disabled:opacity-50"
              >
                <Upload className="h-3 w-3" strokeWidth={1.5} />
                <span>{isScanning ? "Scanning..." : "Select C/C++ File"}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleRunEditorScan} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={filename}
                    maxLength={120}
                    onChange={(e) => onChangeFilename?.(e.target.value)}
                    placeholder="untitled.c"
                    aria-label="Source filename"
                    className="h-7 w-48 rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 font-mono-code text-[11px] text-[#ECEEF2] focus:border-[#E56B2E] focus:outline-none"
                  />
                  <span className="font-mono-num text-[10.5px] text-[#646875]">
                    {formatBytesCompact(codeStats.bytes)} / {formatBytesCompact(MAX_CODE_BYTES)} · {codeStats.lines.length} lines
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={code.length === 0}
                    onClick={() => {
                      dismissError();
                      onChangeCode?.("");
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#101013] px-2 text-[11px] text-[#989CA8] hover:text-[#ECEEF2] disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                    <span>Clear</span>
                  </button>
                  <button
                    type="submit"
                    disabled={isScanning || code.trim().length === 0}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#E56B2E]/50 bg-[#E56B2E]/15 px-3 text-[11px] font-semibold text-[#ECEEF2] hover:bg-[#E56B2E]/25 disabled:opacity-50"
                  >
                    <Play className="h-3 w-3" strokeWidth={1.5} />
                    <span>{isScanning ? "Scanning..." : "Re-Audit Code"}</span>
                  </button>
                </div>
              </div>

              <textarea
                value={code}
                onChange={(e) => onChangeCode?.(e.target.value)}
                spellCheck={false}
                rows={7}
                placeholder="Paste or edit C/C++ source code here..."
                aria-label="C/C++ source code editor"
                className="w-full rounded-[2px] border border-[#23232A] bg-[#101013] p-2.5 font-mono-num text-[11.5px] leading-relaxed text-[#ECEEF2] placeholder-[#646875] focus:border-[#E56B2E] focus:outline-none"
              />
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Annotated line-numbered C/C++ source inspector with severity gutter indicators.
 */
export function AnnotatedSourceInspector({
  filename = "untitled.c",
  code = "",
  findings = [],
  selectedLine = null,
  onSelectLine
}) {
  const lines = useMemo(
    () => (code.length > 0 ? code.split(/\r?\n/) : []),
    [code]
  );

  const lineFindingMap = useMemo(
    () => buildLineFindingMap(findings),
    [findings]
  );

  return (
    <Panel
      title="ANNOTATED SOURCE INSPECTOR"
      subtitle={`${filename || "untitled.c"} · ${lines.length} lines · ${lineFindingMap.size} flagged`}
      icon={FileCode2}
      padding="none"
      actions={
        selectedLine !== null ? (
          <button
            type="button"
            onClick={() => onSelectLine?.(null)}
            className="font-mono-num text-[10.5px] text-[#E56B2E] hover:underline"
          >
            Line {selectedLine} · Clear
          </button>
        ) : (
          <span className="font-mono-code text-[10px] text-[#646875]">
            Click flagged line
          </span>
        )
      }
    >
      {lines.length === 0 ? (
        <div className="px-4 py-12 text-center text-[12px] text-[#646875]">
          No C/C++ source loaded. Select a sample or upload/paste code above.
        </div>
      ) : (
        <div className="max-h-[420px] min-w-0 overflow-auto bg-[#0C0C0F] font-mono-num text-[11.5px] leading-[1.55]">
          {lines.map((lineText, idx) => {
            const lineNum = idx + 1;
            const hit = lineFindingMap.get(lineNum) ?? null;
            const isSelected = selectedLine === lineNum;
            const colors = getLineAccentColors(hit?.worstSeverity);

            return (
              <div
                key={lineNum}
                role={hit ? "button" : undefined}
                tabIndex={hit ? 0 : undefined}
                onClick={
                  hit
                    ? () => onSelectLine?.(isSelected ? null : lineNum)
                    : undefined
                }
                onKeyDown={
                  hit
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectLine?.(isSelected ? null : lineNum);
                        }
                      }
                    : undefined
                }
                className={`flex items-stretch border-l-2 ${colors.bar} ${
                  isSelected
                    ? "bg-[#1B1614]"
                    : hit
                      ? "cursor-pointer bg-[#101013]/70 hover:bg-[#151519]"
                      : "hover:bg-[#101013]/30"
                }`}
              >
                <span
                  className={`flex w-12 shrink-0 select-none items-center justify-end gap-1.5 border-r border-[#23232A] px-2 text-[10.5px] ${colors.gutter}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-[1px] ${colors.dot}`}
                    aria-hidden="true"
                  />
                  <span>{lineNum}</span>
                </span>
                <pre className="m-0 min-w-0 flex-1 whitespace-pre px-3 py-0.5 font-mono-code text-[11.5px] text-[#ECEEF2]">
                  {lineText.length > 0 ? lineText : " "}
                </pre>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

// Preserve named export alias for backward compatibility
export const CodeSourcePanel = CodeSourceBar;
