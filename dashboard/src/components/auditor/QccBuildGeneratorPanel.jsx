import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Shield, Terminal, Wrench } from "lucide-react";
import { Panel } from "../ui/Panel.jsx";
import { ALLOWED_TARGET_ARCHS } from "../../utils/codeAuditValidation.js";
import {
  generateQnxBuildArtifacts,
  sanitizeBuildIdentifier,
  sanitizeSourceFilename
} from "../../utils/qccBuildGenerator.js";

const ARTIFACT_TABS = Object.freeze([
  { id: "makefile", label: "Makefile", downloadName: "Makefile" },
  { id: "cmake", label: "CMakeLists.txt", downloadName: "CMakeLists.txt" },
  {
    id: "toolchain",
    label: "qnx8-toolchain.cmake",
    downloadName: "qnx8-toolchain.cmake"
  }
]);

function deriveDefaultBinaryName(filename) {
  const safeFile = sanitizeSourceFilename(filename, "main.c");
  const dotIdx = safeFile.lastIndexOf(".");
  const stem = dotIdx > 0 ? safeFile.slice(0, dotIdx) : safeFile;
  return sanitizeBuildIdentifier(stem, "qnx_app");
}

/**
 * Interactive QNX SDP 8.0 qcc/CMake/Makefile build artifact generator.
 */
export function QccBuildGeneratorPanel({
  filename = "main.c",
  code = "",
  targetArch = "x86_64",
  recommendedQcc = null,
  onChangeTargetArch
}) {
  const [binaryName, setBinaryName] = useState(() =>
    deriveDefaultBinaryName(filename)
  );
  const [profile, setProfile] = useState("release");
  const [enableHardening, setEnableHardening] = useState(true);
  const [enableSlog2, setEnableSlog2] = useState(true);
  const [activeArtifactTab, setActiveArtifactTab] = useState("makefile");
  const [copiedTarget, setCopiedTarget] = useState(null); // "artifact" | "cli" | null
  const copyTimerRef = useRef(null);

  useEffect(() => {
    setBinaryName(deriveDefaultBinaryName(filename));
  }, [filename]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const artifacts = useMemo(
    () =>
      generateQnxBuildArtifacts({
        filename,
        binaryName,
        code,
        targetArch,
        profile,
        enableHardening,
        enableSlog2,
        recommendedQcc
      }),
    [
      filename,
      binaryName,
      code,
      targetArch,
      profile,
      enableHardening,
      enableSlog2,
      recommendedQcc
    ]
  );

  const activeTabMeta =
    ARTIFACT_TABS.find((t) => t.id === activeArtifactTab) ?? ARTIFACT_TABS[0];

  const activeText =
    activeArtifactTab === "cmake"
      ? artifacts.cmakeLists
      : activeArtifactTab === "toolchain"
        ? artifacts.toolchainCmake
        : artifacts.makefile;

  const previewLines = useMemo(() => activeText.split("\n"), [activeText]);
  const showSanitizedHint =
    binaryName.trim().length > 0 && binaryName !== artifacts.meta.binaryName;

  async function handleCopy(kind, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(kind);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedTarget(null);
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  function handleDownload() {
    const blob = new Blob([activeText], { type: "text/plain;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = activeTabMeta.downloadName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const libsSummary =
    artifacts.meta.libraries.length > 0
      ? artifacts.meta.libraries.join(" ")
      : "libc only";

  return (
    <Panel
      title="QNX 8.0 QCC BUILD GENERATOR"
      subtitle={
        <span className="font-mono-code">
          {artifacts.meta.compiler} · {artifacts.meta.variantFlag} · {libsSummary}
        </span>
      }
      icon={Wrench}
      padding="md"
      actions={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleCopy("artifact", activeText)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#23232A] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] transition-colors hover:border-[#34343F] hover:text-[#E56B2E]"
          >
            {copiedTarget === "artifact" ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#3FB950]" strokeWidth={1.5} />
                <span className="text-[#3FB950]">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Copy</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-[#34343F] bg-[#151519] px-2.5 text-[11px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E]/60 hover:text-[#E56B2E]"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            <span>Download</span>
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Compact engineering configuration bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            {/* Binary name input */}
            <div className="flex items-center gap-2">
              <label
                htmlFor="qcc-binary-name"
                className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#646875]"
              >
                Output Binary
              </label>
              <input
                id="qcc-binary-name"
                type="text"
                value={binaryName}
                maxLength={48}
                onChange={(e) => setBinaryName(e.target.value)}
                placeholder="qnx_app"
                className="h-7 w-40 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 font-mono-num text-[11px] text-[#ECEEF2] placeholder-[#646875] focus:border-[#E56B2E] focus:outline-none"
              />
              {showSanitizedHint ? (
                <span className="font-mono-code text-[10px] text-[#D29922]">
                  sanitized: {artifacts.meta.binaryName}
                </span>
              ) : null}
            </div>

            {/* Target Arch sync pills */}
            <div className="inline-flex items-center rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
              {ALLOWED_TARGET_ARCHS.map((arch) => {
                const active = targetArch === arch;
                return (
                  <button
                    key={arch}
                    type="button"
                    onClick={() => onChangeTargetArch?.(arch)}
                    className={`rounded px-2 py-0.5 font-mono-code text-[10.5px] font-medium transition-colors ${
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

            {/* Build Profile pills */}
            <div className="inline-flex items-center rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
              {[
                { id: "release", label: "Release -O2" },
                { id: "debug", label: "Debug -O0 -g" }
              ].map((item) => {
                const active = profile === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setProfile(item.id)}
                    className={`rounded px-2 py-0.5 font-mono-code text-[10.5px] font-medium transition-colors ${
                      active
                        ? "bg-[#151519] text-[#ECEEF2]"
                        : "text-[#646875] hover:text-[#989CA8]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Hardening & -lslog2 toggle pills */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={enableHardening}
              onClick={() => setEnableHardening((prev) => !prev)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors ${
                enableHardening
                  ? "border-[#3FB950]/50 bg-[#3FB950]/10 text-[#ECEEF2]"
                  : "border-[#23232A] bg-[#151519] text-[#989CA8] hover:text-[#ECEEF2]"
              }`}
            >
              <Shield
                className={`h-3.5 w-3.5 ${
                  enableHardening ? "text-[#3FB950]" : "text-[#646875]"
                }`}
                strokeWidth={1.5}
              />
              <span>Stack Hardening</span>
            </button>

            <button
              type="button"
              aria-pressed={enableSlog2}
              onClick={() => setEnableSlog2((prev) => !prev)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-[2px] border px-2.5 font-mono-code text-[11px] font-medium transition-colors ${
                enableSlog2
                  ? "border-[#E56B2E]/50 bg-[#E56B2E]/10 text-[#ECEEF2]"
                  : "border-[#23232A] bg-[#151519] text-[#989CA8] hover:text-[#ECEEF2]"
              }`}
            >
              <span>Link -lslog2</span>
            </button>
          </div>
        </div>

        {/* Single-line Quick qcc CLI strip */}
        <div className="flex items-center justify-between gap-2 rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Terminal
              className="h-3.5 w-3.5 shrink-0 text-[#E56B2E]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#646875]">
              Quick qcc CLI
            </span>
            <code className="truncate font-mono-code text-[11px] text-[#ECEEF2]">
              {artifacts.cliCommand}
            </code>
          </div>

          <button
            type="button"
            onClick={() => handleCopy("cli", artifacts.cliCommand)}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 text-[10.5px] font-medium text-[#ECEEF2] hover:border-[#34343F] hover:text-[#E56B2E]"
          >
            {copiedTarget === "cli" ? (
              <>
                <Check className="h-3 w-3 text-[#3FB950]" strokeWidth={1.5} />
                <span className="text-[#3FB950]">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" strokeWidth={1.5} />
                <span>Copy CLI</span>
              </>
            )}
          </button>
        </div>

        {/* Artifact Tabs + Line-Numbered Preview */}
        <div className="overflow-hidden rounded-[2px] border border-[#23232A] bg-[#0C0C0F]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232A] bg-[#101013] px-3 py-1.5">
            <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
              {ARTIFACT_TABS.map((tab) => {
                const active = activeArtifactTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveArtifactTab(tab.id)}
                    className={`rounded px-2.5 py-0.5 font-mono-code text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-[#151519] text-[#ECEEF2]"
                        : "text-[#646875] hover:text-[#989CA8]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <span className="font-mono-num text-[10.5px] text-[#646875]">
              {previewLines.length} lines · {artifacts.meta.language}
            </span>
          </div>

          <div className="max-h-[340px] overflow-auto font-mono-num text-[11.5px] leading-[1.55]">
            {previewLines.map((lineText, idx) => (
              <div key={idx} className="flex items-stretch hover:bg-[#101013]/40">
                <span className="w-10 shrink-0 select-none border-r border-[#23232A] px-2 text-right text-[10.5px] text-[#646875]">
                  {idx + 1}
                </span>
                <pre className="m-0 min-w-0 flex-1 whitespace-pre px-3 py-0.5 font-mono-code text-[11.5px] text-[#ECEEF2]">
                  {lineText.length > 0 ? lineText : " "}
                </pre>
              </div>
            ))}
          </div>
        </div>

        {/* QNX 8.0 libc note */}
        <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-3 py-2 text-[11px] text-[#989CA8]">
          QNX Neutrino 8.0 links POSIX threads (pthread_*) and monotonic timers (clock_nanosleep, timer_create) inside libc — no Linux -lpthread or -lrt flags required.
        </div>
      </div>
    </Panel>
  );
}
