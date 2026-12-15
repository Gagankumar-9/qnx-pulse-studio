import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  FileUp,
  Play,
  RotateCw,
  Terminal,
  Trash2,
  Upload,
  WifiOff,
  X
} from "lucide-react";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import {
  ALLOWED_CAPTURE_EXTENSIONS,
  MAX_CAPTURE_BYTES,
  getUtf8ByteLength,
  validateCaptureFileMeta,
  validateCapturePayload
} from "../../utils/traceValidation.js";

function getDotColor(expectedSeverity) {
  switch (expectedSeverity) {
    case "CRITICAL":
      return "bg-[#F85149]";
    case "WARNING":
      return "bg-[#D29922]";
    case "NOMINAL":
      return "bg-[#3FB950]";
    default:
      return "bg-[#646875]";
  }
}

function formatBytesCompact(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) {
    return "0 B";
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

/**
 * Compact top QNX 8.0 Capture Selector Bar with collapsible Upload / Raw CLI drawer.
 */
export function CaptureIngestionPanel({
  samples = [],
  activeSampleId = null,
  rawText = "",
  isLoadingSamples = false,
  isAnalyzing = false,
  error = null,
  onSelectSample,
  onAnalyzeCustom,
  onRetrySamples,
  onClearError
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState("upload"); // "upload" | "paste"
  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState(null);
  const [pasteFilename, setPasteFilename] = useState("custom-capture.log");
  const [pasteFormatHint, setPasteFormatHint] = useState("auto");
  const [pasteContent, setPasteContent] = useState("");
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isLoadingSamples && samples.length === 0) {
      setDrawerOpen(true);
    }
  }, [isLoadingSamples, samples.length]);

  const pasteMetrics = useMemo(() => {
    const bytes = getUtf8ByteLength(pasteContent);
    const lines = pasteContent.length === 0 ? 0 : pasteContent.split(/\r?\n/).length;
    return { bytes, lines };
  }, [pasteContent]);

  const activeSample = useMemo(
    () => samples.find((s) => s.id === activeSampleId) ?? null,
    [samples, activeSampleId]
  );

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

    const metaCheck = validateCaptureFileMeta({
      name: file.name,
      size: file.size
    });
    if (!metaCheck.ok) {
      setLocalError({ code: metaCheck.errorCode, message: metaCheck.message });
      return;
    }

    let content;
    try {
      content = await file.text();
    } catch {
      setLocalError({
        code: "FILE_READ_ERROR",
        message: "Unable to read selected capture file as UTF-8 text."
      });
      return;
    }

    const payloadCheck = validateCapturePayload({
      filename: metaCheck.sanitizedName,
      content,
      formatHint: "auto"
    });
    if (!payloadCheck.ok) {
      setLocalError({
        code: payloadCheck.errorCode,
        message: payloadCheck.message
      });
      return;
    }

    onAnalyzeCustom?.({
      filename: payloadCheck.sanitizedFilename,
      content,
      formatHint: "auto"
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

  function handlePasteSubmit(event) {
    event.preventDefault();
    dismissError();
    const check = validateCapturePayload({
      filename: pasteFilename,
      content: pasteContent,
      formatHint: pasteFormatHint
    });
    if (!check.ok) {
      setLocalError({ code: check.errorCode, message: check.message });
      return;
    }
    onAnalyzeCustom?.({
      filename: check.sanitizedFilename,
      content: pasteContent,
      formatHint: check.formatHint
    });
    setDrawerOpen(false);
  }

  return (
    <div className="rounded-[3px] border border-[#23232A] bg-[#101013]">
      {/* Compact single-row capture pill bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-mono-code text-[10px] font-semibold uppercase tracking-[0.08em] text-[#646875]">
            CAPTURES
          </span>

          {isLoadingSamples ? (
            <span className="font-mono-code text-[11px] text-[#989CA8]">
              Loading QNX fixtures...
            </span>
          ) : samples.length === 0 ? (
            <div className="flex items-center gap-2 text-[11px] text-[#D29922]">
              <WifiOff className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Fixtures offline</span>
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
                  disabled={isAnalyzing}
                  title={`${sample.domain} · ${sample.targetArch} · ${sample.description}`}
                  onClick={() => {
                    dismissError();
                    setDrawerOpen(false);
                    onSelectSample?.(sample.id);
                  }}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors ${
                    isSelected
                      ? "border-[#E56B2E] bg-[#151519] text-[#ECEEF2]"
                      : "border-[#23232A] bg-[#0C0C0F] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-[1px] ${getDotColor(sample.expectedSeverity)}`}
                    aria-hidden="true"
                  />
                  <span>{sample.title}</span>
                  <span className="hidden font-mono-code text-[9.5px] text-[#646875] sm:inline">
                    {sample.targetArch}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeSample ? (
            <span className="hidden rounded-[2px] border border-[#23232A] bg-[#09090B] px-2 py-0.5 font-mono-num text-[10px] text-[#989CA8] xl:inline-block">
              {activeSample.domain} · {activeSample.targetArch} · {activeSample.lineCount}L
            </span>
          ) : null}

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
            <Upload className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
            <span>+ Upload / Paste Capture</span>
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
            aria-label="Dismiss capture error"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border border-[#23232A] bg-[#101013] text-[#989CA8] hover:text-[#ECEEF2]"
          >
            <X className="h-3 w-3" strokeWidth={1.5} />
          </button>
        </div>
      ) : null}

      {/* Collapsible Upload & Raw CLI Drawer */}
      {drawerOpen ? (
        <div className="border-t border-[#23232A] bg-[#0C0C0F] p-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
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
                <Upload className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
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
                <Terminal className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                <span>Paste Raw CLI</span>
              </button>
            </div>

            <span className="font-mono-code text-[10.5px] text-[#646875]">
              {ALLOWED_CAPTURE_EXTENSIONS.join(", ")} · Max 1.5 MB · UTF-8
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
                  aria-hidden="true"
                />
                <div className="text-[12px]">
                  <div className="font-medium text-[#ECEEF2]">
                    Drop QNX 8.0 pidin / traceprinter / slog2info capture
                  </div>
                  <div className="font-mono-code text-[10.5px] text-[#646875]">
                    Linear O(n) parser · binary/null-byte payloads rejected
                  </div>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept={ALLOWED_CAPTURE_EXTENSIONS.join(",")}
                onChange={handleFileInputChange}
                className="hidden"
              />

              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#34343F] bg-[#151519] px-3 text-[11px] font-medium text-[#ECEEF2] hover:border-[#E56B2E] hover:text-[#E56B2E] disabled:opacity-50"
              >
                <Upload className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                <span>{isAnalyzing ? "Parsing..." : "Select Capture File"}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handlePasteSubmit} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={pasteFilename}
                    maxLength={120}
                    onChange={(e) => setPasteFilename(e.target.value)}
                    placeholder="capture.log"
                    aria-label="Capture filename"
                    className="h-7 w-44 rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 font-mono-code text-[11px] text-[#ECEEF2] focus:border-[#E56B2E] focus:outline-none"
                  />
                  <select
                    value={pasteFormatHint}
                    onChange={(e) => setPasteFormatHint(e.target.value)}
                    aria-label="CLI format hint"
                    className="h-7 rounded-[2px] border border-[#23232A] bg-[#101013] px-2 text-[11px] text-[#ECEEF2] focus:border-[#E56B2E] focus:outline-none"
                  >
                    <option value="auto">Auto-Detect</option>
                    <option value="pidin">pidin</option>
                    <option value="traceprinter">traceprinter</option>
                    <option value="slog2info">slog2info</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!rawText}
                    onClick={() => {
                      dismissError();
                      setPasteContent(rawText);
                    }}
                    className="inline-flex h-7 items-center rounded-[2px] border border-[#23232A] bg-[#151519] px-2.5 text-[11px] text-[#989CA8] hover:text-[#ECEEF2] disabled:opacity-40"
                  >
                    Load Active Raw
                  </button>
                  <button
                    type="button"
                    disabled={pasteContent.length === 0}
                    onClick={() => {
                      dismissError();
                      setPasteContent("");
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#101013] px-2 text-[11px] text-[#989CA8] hover:text-[#ECEEF2] disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                    <span>Clear</span>
                  </button>
                </div>
              </div>

              <textarea
                value={pasteContent}
                onChange={(e) => setPasteContent(e.target.value)}
                spellCheck={false}
                rows={5}
                placeholder="Paste raw pidin, traceprinter, or slog2info CLI output here..."
                aria-label="Raw QNX CLI capture text"
                className="w-full rounded-[2px] border border-[#23232A] bg-[#101013] p-2.5 font-mono-num text-[11.5px] leading-relaxed text-[#ECEEF2] placeholder-[#646875] focus:border-[#E56B2E] focus:outline-none"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-num text-[10.5px] text-[#646875]">
                  {formatBytesCompact(pasteMetrics.bytes)} / {formatBytesCompact(MAX_CAPTURE_BYTES)} · {pasteMetrics.lines} lines
                </span>
                <button
                  type="submit"
                  disabled={isAnalyzing || pasteContent.trim().length === 0}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#E56B2E]/50 bg-[#E56B2E]/15 px-3 text-[11px] font-semibold text-[#ECEEF2] hover:bg-[#E56B2E]/25 disabled:opacity-50"
                >
                  <Play className="h-3 w-3" strokeWidth={1.5} />
                  <span>{isAnalyzing ? "Parsing..." : "Run QNX Parser"}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}
