import React, { useCallback, useEffect, useRef, useState } from "react";
import { FileCode2 } from "lucide-react";
import { StatusBadge } from "../components/ui/StatusBadge.jsx";
import { CodeSourcePanel } from "../components/auditor/CodeSourcePanel.jsx";
import { CodeDiagnosticsPanel } from "../components/auditor/CodeDiagnosticsPanel.jsx";
import { QccBuildGeneratorPanel } from "../components/auditor/QccBuildGeneratorPanel.jsx";
import {
  fetchCodeSampleById,
  fetchCodeSamples,
  scanCustomCode
} from "../utils/codeAuditApi.js";

function getGradeVariant(grade) {
  switch (grade) {
    case "READY":
      return "nominal";
    case "NEEDS_FIXES":
      return "warning";
    case "BLOCKED":
      return "critical";
    default:
      return "neutral";
  }
}

/**
 * Workspace view 3: POSIX -> QNX 8.0 C/C++ Static Code Auditor.
 */
export function CodeAuditorView() {
  const [samples, setSamples] = useState([]);
  const [activeSampleId, setActiveSampleId] = useState(null);
  const [filename, setFilename] = useState("untitled.c");
  const [code, setCode] = useState("");
  const [targetArch, setTargetArch] = useState("x86_64");
  const [audit, setAudit] = useState(null);
  const [selectedLine, setSelectedLine] = useState(null);
  const [isLoadingSamples, setIsLoadingSamples] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState(null);

  const requestAbortRef = useRef(null);

  const runScanRequest = useCallback(
    async ({ scanFilename, scanCode, scanArch }, externalSignal) => {
      setError(null);
      setIsScanning(true);
      setSelectedLine(null);

      try {
        const result = await scanCustomCode(
          { filename: scanFilename, code: scanCode, targetArch: scanArch },
          { signal: externalSignal }
        );
        if (externalSignal?.aborted) {
          return;
        }
        setAudit(result);
      } catch (err) {
        if (err && err.name === "AbortError") {
          return;
        }
        setError({
          code: err?.code ?? "SCAN_FAILED",
          message: err?.message ?? "Failed to scan C/C++ source code."
        });
      } finally {
        if (!externalSignal?.aborted) {
          setIsScanning(false);
        }
      }
    },
    []
  );

  const selectSample = useCallback(async (sampleId, externalSignal) => {
    setError(null);
    setIsScanning(true);
    setSelectedLine(null);

    try {
      const result = await fetchCodeSampleById(sampleId, {
        signal: externalSignal
      });
      if (externalSignal?.aborted) {
        return;
      }
      setActiveSampleId(sampleId);
      setFilename(result.sample.filename);
      setCode(result.rawCode);
      setTargetArch(result.sample.targetArch || "x86_64");
      setAudit(result.audit);
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      setError({
        code: err?.code ?? "SAMPLE_LOAD_FAILED",
        message: err?.message ?? "Unable to load selected C reference file."
      });
    } finally {
      if (!externalSignal?.aborted) {
        setIsScanning(false);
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
      const list = await fetchCodeSamples({ signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      setSamples(list);
      setIsLoadingSamples(false);

      const defaultSample =
        list.find((s) => s.id === "linux-lidar-daemon") ?? list[0];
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
        message: err?.message ?? "Unable to reach QNX code auditor backend."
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

  async function handleChangeTargetArch(nextArch) {
    if (nextArch === targetArch) {
      return;
    }
    setTargetArch(nextArch);
    if (code.trim().length === 0) {
      return;
    }
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
    }
    const controller = new AbortController();
    requestAbortRef.current = controller;
    await runScanRequest(
      { scanFilename: filename, scanCode: code, scanArch: nextArch },
      controller.signal
    );
  }

  async function handleUploadFile({ filename: uploadedName, code: uploadedCode }) {
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
    }
    const controller = new AbortController();
    requestAbortRef.current = controller;

    setActiveSampleId(null);
    setFilename(uploadedName);
    setCode(uploadedCode);

    await runScanRequest(
      {
        scanFilename: uploadedName,
        scanCode: uploadedCode,
        scanArch: targetArch
      },
      controller.signal
    );
  }

  async function handleRunScan({
    filename: customFilename,
    code: customCode,
    targetArch: customArch
  }) {
    if (requestAbortRef.current) {
      requestAbortRef.current.abort();
    }
    const controller = new AbortController();
    requestAbortRef.current = controller;

    setActiveSampleId(null);
    await runScanRequest(
      {
        scanFilename: customFilename,
        scanCode: customCode,
        scanArch: customArch
      },
      controller.signal
    );
  }

  const grade = audit?.summary?.readinessGrade ?? "STANDBY";

  return (
    <div className="space-y-3">
      {/* Compact 1-line IDE breadcrumb header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232A] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <FileCode2 className="h-3.5 w-3.5 text-[#E56B2E]" strokeWidth={1.5} aria-hidden="true" />
          <h1 className="font-mono-code text-[13px] font-semibold tracking-tight text-[#ECEEF2]">
            POSIX -&gt; QNX CODE AUDITOR
          </h1>
          <span className="text-[11px] text-[#646875]">/</span>
          <StatusBadge variant={getGradeVariant(grade)}>{grade}</StatusBadge>
        </div>

        <span className="rounded-[2px] border border-[#23232A] bg-[#151519] px-2 py-0.5 font-mono-code text-[10.5px] text-[#ECEEF2]">
          {filename} · {targetArch}
        </span>
      </div>

      {/* Compact Top C/C++ Source Selector Bar */}
      <CodeSourcePanel
        samples={samples}
        activeSampleId={activeSampleId}
        filename={filename}
        code={code}
        targetArch={targetArch}
        isLoadingSamples={isLoadingSamples}
        isScanning={isScanning}
        error={error}
        onSelectSample={handleSelectSample}
        onChangeFilename={(val) => {
          setActiveSampleId(null);
          setFilename(val);
        }}
        onChangeCode={(val) => {
          setActiveSampleId(null);
          setCode(val);
        }}
        onChangeTargetArch={handleChangeTargetArch}
        onUploadFile={handleUploadFile}
        onRunScan={handleRunScan}
        onRetrySamples={loadSamplesAndDefault}
        onClearError={() => setError(null)}
      />

      {/* Visual Readiness Hero (Circular Gauge + API Migration Map) + Split Source/Diffs */}
      <CodeDiagnosticsPanel
        audit={audit}
        filename={filename}
        code={code}
        selectedLine={selectedLine}
        onSelectLine={setSelectedLine}
      />

      {/* QNX 8.0 qcc Build File Generator */}
      <QccBuildGeneratorPanel
        filename={filename}
        code={code}
        targetArch={targetArch}
        recommendedQcc={audit?.recommendedQcc ?? null}
        onChangeTargetArch={handleChangeTargetArch}
      />
    </div>
  );
}
