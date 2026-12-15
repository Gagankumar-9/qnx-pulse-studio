import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  GitCompare,
  Layers,
  Search,
  ShieldCheck,
  X
} from "lucide-react";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import { ReadinessGaugeSvg } from "../ui/ReadinessGaugeSvg.jsx";
import { AnnotatedSourceInspector } from "./CodeSourcePanel.jsx";
import { filterAuditFindings } from "../../utils/codeAuditValidation.js";

function getGradeTone(grade) {
  switch (grade) {
    case "READY":
      return "nominal";
    case "NEEDS_FIXES":
      return "warning";
    case "BLOCKED":
      return "critical";
    default:
      return "default";
  }
}

function getSeverityBadgeVariant(severity) {
  switch (severity) {
    case "CRITICAL":
      return "critical";
    case "HIGH":
    case "MEDIUM":
      return "warning";
    case "LOW":
    default:
      return "info";
  }
}

function getSeverityColor(severity) {
  switch (severity) {
    case "CRITICAL":
      return "#F85149";
    case "HIGH":
      return "#E56B2E";
    case "MEDIUM":
      return "#D29922";
    default:
      return "#7AA2F7";
  }
}

/**
 * Visual-First Tab 3 Diagnostics:
 *  - Hero Row: Native SVG Circular Readiness Gauge + Visual API Migration Map
 *  - Split Workspace: Line-Numbered Source Inspector | Side-by-Side Diffs & 1-Line Findings
 */
export function CodeDiagnosticsPanel({
  audit = null,
  filename = "untitled.c",
  code = "",
  selectedLine = null,
  onSelectLine
}) {
  const [severityFilter, setSeverityFilter] = useState("ALL");
  const [query, setQuery] = useState("");
  const [expandedFindingId, setExpandedFindingId] = useState(null);
  const [copiedLineKey, setCopiedLineKey] = useState(null);
  const [rightTab, setRightTab] = useState("diffs"); // "diffs" | "findings"
  const copyTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const summary = audit?.summary ?? null;
  const findings = useMemo(
    () => (Array.isArray(audit?.findings) ? audit.findings : []),
    [audit]
  );
  const categoryBreakdown = audit?.categoryBreakdown ?? {};
  const recommendedQcc = audit?.recommendedQcc ?? null;
  const patchHunks = useMemo(
    () => (Array.isArray(audit?.patchHunks) ? audit.patchHunks : []),
    [audit]
  );

  // Build grouped Visual API Migration Map rows ([Legacy/Linux API] -> [QNX 8.0 API])
  const apiMigrationRows = useMemo(() => {
    const groups = new Map();
    for (const f of findings) {
      const key = f.ruleId;
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          ruleId: f.ruleId,
          legacyToken: f.matchedToken || f.title,
          qnxApiRef: f.qnxApiRef,
          severity: f.severity,
          category: f.category,
          lines: [f.line]
        });
      } else {
        if (!existing.lines.includes(f.line)) {
          existing.lines.push(f.line);
        }
      }
    }
    return Array.from(groups.values());
  }, [findings]);

  const filteredFindings = useMemo(
    () =>
      filterAuditFindings(findings, {
        severity: severityFilter,
        category: "ALL",
        query
      }),
    [findings, severityFilter, query]
  );

  const visibleHunks = useMemo(() => {
    if (selectedLine === null) {
      return patchHunks;
    }
    const matching = patchHunks.filter((h) => h.line === selectedLine);
    return matching.length > 0 ? matching : patchHunks;
  }, [patchHunks, selectedLine]);

  async function handleCopyFix(hunkKey, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLineKey(hunkKey);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedLineKey(null);
      }, 1600);
    } catch {
      // Clipboard unavailable
    }
  }

  if (!audit || !summary) {
    return (
      <Panel
        title="QNX 8.0 READINESS & MIGRATION MAP"
        subtitle="Awaiting C/C++ audit scan"
        icon={ShieldCheck}
      >
        <div className="px-4 py-10 text-center text-[12px] text-[#989CA8]">
          Select a built-in C reference file or upload/paste C/C++ code to visualize migration readiness and side-by-side QNX 8.0 fixes.
        </div>
      </Panel>
    );
  }

  const gradeTone = getGradeTone(summary.readinessGrade);
  const totalFindings = Math.max(1, summary.findingCount);
  const sevBars = [
    { label: "CRIT", count: summary.criticalCount, color: "#F85149" },
    { label: "HIGH", count: summary.highCount, color: "#E56B2E" },
    { label: "MED", count: summary.mediumCount, color: "#D29922" },
    { label: "LOW", count: summary.lowCount, color: "#7AA2F7" }
  ];

  return (
    <div className="space-y-3">
      {/* 1. VISUAL READINESS HERO ROW */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        {/* Left (4 cols): Native SVG Circular Readiness Gauge + Stacked Severity Bar */}
        <Panel
          title="READINESS GAUGE"
          subtitle={recommendedQcc?.variantFlag ?? "-Vgcc_ntox86_64"}
          icon={ShieldCheck}
          className="xl:col-span-4"
          actions={<StatusBadge variant={gradeTone}>{summary.readinessGrade}</StatusBadge>}
        >
          <div className="flex items-center gap-4">
            <ReadinessGaugeSvg score={summary.readinessScore} size={102} sublabel="SCORE" />

            <div className="min-w-0 flex-1 space-y-2.5">
              {/* Proportional Stacked Severity Bar */}
              <div>
                <div className="mb-1 flex items-center justify-between font-mono-num text-[10px] text-[#989CA8]">
                  <span>SEVERITY DISTRIBUTION</span>
                  <span>{summary.findingCount} hits</span>
                </div>
                <div className="flex h-2 w-full overflow-hidden rounded-[2px] border border-[#23232A] bg-[#09090B]">
                  {summary.findingCount === 0 ? (
                    <div className="h-full w-full bg-[#3FB950]" />
                  ) : (
                    sevBars.map((bar) =>
                      bar.count > 0 ? (
                        <div
                          key={bar.label}
                          title={`${bar.label}: ${bar.count}`}
                          style={{
                            width: `${(bar.count / totalFindings) * 100}%`,
                            backgroundColor: bar.color
                          }}
                          className="h-full"
                        />
                      ) : null
                    )
                  )}
                </div>
              </div>

              {/* Compact 4-cell counts */}
              <div className="grid grid-cols-4 gap-1 font-mono-num text-[10px]">
                {sevBars.map((bar) => (
                  <div
                    key={bar.label}
                    className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-1.5 py-1 text-center"
                  >
                    <div className="text-[8.5px] text-[#646875]">{bar.label}</div>
                    <div
                      className="font-semibold"
                      style={{ color: bar.count > 0 ? bar.color : "#989CA8" }}
                    >
                      {bar.count}
                    </div>
                  </div>
                ))}
              </div>

              {/* Category hits compact bar */}
              <div className="flex flex-wrap gap-1.5 font-mono-code text-[9.5px] text-[#989CA8]">
                <span className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-1.5 py-0.5">
                  Linux API: {categoryBreakdown.LINUX_API_MIGRATION ?? 0}
                </span>
                <span className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-1.5 py-0.5">
                  QNX IPC: {categoryBreakdown.QNX_IPC_REALTIME ?? 0}
                </span>
                <span className="rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-1.5 py-0.5">
                  Safety: {categoryBreakdown.QNX_SAFETY_HYGIENE ?? 0}
                </span>
              </div>
            </div>
          </div>
        </Panel>

        {/* Right (8 cols): Visual API Migration Map ([Legacy] -> [QNX 8.0 Native]) */}
        <Panel
          title="VISUAL API MIGRATION MAP"
          subtitle={`${apiMigrationRows.length} unique transformations`}
          icon={Layers}
          className="xl:col-span-8"
          actions={
            <span className="font-mono-code text-[10px] text-[#646875]">
              Click any Line pill to inspect
            </span>
          }
        >
          {apiMigrationRows.length === 0 ? (
            <div className="flex min-h-[104px] items-center justify-center gap-2.5 rounded-[2px] border border-[#3FB950]/30 bg-[#3FB950]/5 px-4 text-center">
              <CheckCircle2 className="h-4 w-4 text-[#3FB950]" strokeWidth={1.5} aria-hidden="true" />
              <span className="font-mono-code text-[12px] font-semibold text-[#3FB950]">
                0 Migration Blockers · All Calls POSIX / QNX SDP 8.0 Native
              </span>
            </div>
          ) : (
            <div className="max-h-[144px] space-y-1.5 overflow-y-auto pr-1">
              {apiMigrationRows.map((row) => (
                <div
                  key={row.ruleId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2 font-mono-code text-[11px]">
                    <span
                      className="h-2 w-2 shrink-0 rounded-[1px]"
                      style={{ backgroundColor: getSeverityColor(row.severity) }}
                    />
                    <span className="rounded-[2px] border border-[#F85149]/40 bg-[#F85149]/10 px-1.5 py-0.5 text-[#F85149]">
                      {row.legacyToken}
                    </span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-[#646875]" strokeWidth={1.5} aria-hidden="true" />
                    <span className="rounded-[2px] border border-[#3FB950]/40 bg-[#3FB950]/10 px-1.5 py-0.5 text-[#3FB950]">
                      {row.qnxApiRef}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {row.lines.map((ln) => {
                      const active = selectedLine === ln;
                      return (
                        <button
                          key={ln}
                          type="button"
                          onClick={() => onSelectLine?.(active ? null : ln)}
                          className={`rounded-[2px] border px-1.5 py-0.5 font-mono-num text-[10px] transition-colors ${
                            active
                              ? "border-[#E56B2E] bg-[#E56B2E]/20 text-[#ECEEF2]"
                              : "border-[#23232A] bg-[#151519] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
                          }`}
                        >
                          L{ln}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* 2. PRIMARY SPLIT WORKSPACE: Annotated Source (6 cols) | Diff Cards & Findings (6 cols) */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-6">
          <AnnotatedSourceInspector
            filename={filename}
            code={code}
            findings={findings}
            selectedLine={selectedLine}
            onSelectLine={onSelectLine}
          />
        </div>

        <Panel
          title={rightTab === "diffs" ? "SIDE-BY-SIDE QNX 8.0 DIFFS" : "STATIC FINDINGS STRIP"}
          subtitle={
            selectedLine !== null
              ? `Line ${selectedLine} focused`
              : `${patchHunks.length} patch hunks · ${findings.length} hits`
          }
          icon={GitCompare}
          padding="none"
          className="min-w-0 xl:col-span-6"
          actions={
            <div className="flex items-center gap-1.5">
              {selectedLine !== null ? (
                <button
                  type="button"
                  onClick={() => onSelectLine?.(null)}
                  className="inline-flex h-6 items-center rounded-[2px] border border-[#34343F] bg-[#151519] px-2 text-[10px] text-[#E56B2E]"
                >
                  All Lines
                </button>
              ) : null}

              <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
                <button
                  type="button"
                  onClick={() => setRightTab("diffs")}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    rightTab === "diffs"
                      ? "bg-[#151519] text-[#ECEEF2]"
                      : "text-[#646875] hover:text-[#989CA8]"
                  }`}
                >
                  Diffs ({patchHunks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("findings")}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    rightTab === "findings"
                      ? "bg-[#151519] text-[#ECEEF2]"
                      : "text-[#646875] hover:text-[#989CA8]"
                  }`}
                >
                  Findings ({findings.length})
                </button>
              </div>
            </div>
          }
        >
          {rightTab === "diffs" ? (
            <div className="max-h-[420px] overflow-y-auto bg-[#0C0C0F] p-3">
              {visibleHunks.length === 0 ? (
                <div className="flex min-h-[200px] flex-col items-center justify-center rounded-[2px] border border-dashed border-[#23232A] bg-[#09090B]/40 px-4 text-center">
                  <CheckCircle2 className="h-5 w-5 text-[#3FB950]" strokeWidth={1.5} aria-hidden="true" />
                  <p className="mt-2 text-[12px] text-[#989CA8]">
                    Zero migration diff hunks required — source complies with QNX SDP 8.0.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {visibleHunks.map((hunk, idx) => {
                    const hunkKey = `${hunk.line}-${hunk.ruleId}-${idx}`;
                    const isSelected = selectedLine === hunk.line;
                    const isCopied = copiedLineKey === hunkKey;

                    return (
                      <div
                        key={hunkKey}
                        onClick={() => onSelectLine?.(hunk.line)}
                        className={`cursor-pointer overflow-hidden rounded-[2px] border transition-colors ${
                          isSelected ? "border-[#E56B2E]" : "border-[#23232A] hover:border-[#34343F]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232A] bg-[#101013] px-2.5 py-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num text-[10.5px] font-semibold text-[#ECEEF2]">
                              Line {hunk.line}
                            </span>
                            <code className="rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-code text-[10px] text-[#989CA8]">
                              {hunk.ruleId}
                            </code>
                            <code className="font-mono-code text-[10px] text-[#7AA2F7]">
                              {hunk.qnxApiRef}
                            </code>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopyFix(hunkKey, hunk.suggestedLine);
                            }}
                            className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#23232A] bg-[#151519] px-2 text-[10px] font-medium text-[#ECEEF2] hover:border-[#E56B2E]/60 hover:text-[#E56B2E]"
                          >
                            {isCopied ? (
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

                        <div className="grid grid-cols-1 divide-y divide-[#23232A] md:grid-cols-2 md:divide-x md:divide-y-0">
                          <div className="bg-[#F85149]/[0.05] px-2.5 py-1.5">
                            <div className="mb-0.5 font-mono-num text-[9px] font-semibold uppercase text-[#F85149]">
                              - Original
                            </div>
                            <pre className="m-0 overflow-x-auto whitespace-pre font-mono-code text-[10.5px] text-[#ECEEF2]">
                              {hunk.originalLine}
                            </pre>
                          </div>
                          <div className="bg-[#3FB950]/[0.05] px-2.5 py-1.5">
                            <div className="mb-0.5 font-mono-code text-[9px] font-semibold uppercase text-[#3FB950]">
                              + QNX 8.0 Fix
                            </div>
                            <pre className="m-0 overflow-x-auto whitespace-pre font-mono-code text-[10.5px] text-[#ECEEF2]">
                              {hunk.suggestedLine}
                            </pre>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div>
              {/* Filter strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#23232A] bg-[#09090B]/50 px-3 py-2">
                <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
                  {["ALL", "CRITICAL", "HIGH", "MEDIUM", "LOW"].map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setSeverityFilter(sev)}
                      className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                        severityFilter === sev
                          ? "bg-[#151519] text-[#ECEEF2]"
                          : "text-[#646875] hover:text-[#989CA8]"
                      }`}
                    >
                      {sev === "ALL" ? "All" : sev[0] + sev.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>

                <div className="relative min-w-[160px] flex-1 sm:max-w-[200px]">
                  <Search
                    className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#646875]"
                    strokeWidth={1.5}
                  />
                  <input
                    type="text"
                    value={query}
                    maxLength={64}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter rule, API..."
                    aria-label="Filter audit findings"
                    className="h-6 w-full rounded-[2px] border border-[#23232A] bg-[#151519] pl-6 pr-6 text-[11px] text-[#ECEEF2] placeholder-[#646875] focus:border-[#E56B2E] focus:outline-none"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#989CA8] hover:text-[#ECEEF2]"
                    >
                      <X className="h-3 w-3" strokeWidth={1.5} />
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Streamlined 1-line findings rows with click-to-expand */}
              <div className="max-h-[378px] space-y-1.5 overflow-y-auto bg-[#0C0C0F] p-3">
                {filteredFindings.length === 0 ? (
                  <div className="px-4 py-10 text-center text-[12px] text-[#646875]">
                    {findings.length === 0 ? "0 findings — 100/100 READY." : "No findings match filter."}
                  </div>
                ) : (
                  filteredFindings.map((finding) => {
                    const isExpanded = expandedFindingId === finding.id;
                    const isLineSelected = selectedLine === finding.line;
                    return (
                      <div
                        key={finding.id}
                        className={`rounded-[2px] border border-[#23232A] bg-[#101013] ${
                          isLineSelected ? "border-[#E56B2E]" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedFindingId((prev) =>
                                prev === finding.id ? null : finding.id
                              )
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3 w-3 shrink-0 text-[#646875]" strokeWidth={1.5} />
                            ) : (
                              <ChevronRight className="h-3 w-3 shrink-0 text-[#646875]" strokeWidth={1.5} />
                            )}
                            <StatusBadge variant={getSeverityBadgeVariant(finding.severity)}>
                              {finding.severity}
                            </StatusBadge>
                            <code className="shrink-0 font-mono-code text-[10px] text-[#989CA8]">
                              {finding.ruleId}
                            </code>
                            <span className="truncate text-[11.5px] font-medium text-[#ECEEF2]">
                              {finding.title}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              onSelectLine?.(isLineSelected ? null : finding.line)
                            }
                            className={`shrink-0 rounded-[2px] border px-1.5 py-0.5 font-mono-num text-[10px] ${
                              isLineSelected
                                ? "border-[#E56B2E] bg-[#E56B2E]/20 text-[#ECEEF2]"
                                : "border-[#23232A] bg-[#151519] text-[#989CA8] hover:text-[#ECEEF2]"
                            }`}
                          >
                            L{finding.line}
                          </button>
                        </div>

                        {isExpanded ? (
                          <div className="space-y-1.5 border-t border-[#23232A] bg-[#09090B]/50 px-3 py-2">
                            <p className="text-[11px] leading-snug text-[#989CA8]">
                              {finding.remediation}
                            </p>
                            <code className="inline-block rounded-[2px] border border-[#23232A] bg-[#0C0C0F] px-2 py-0.5 font-mono-code text-[10px] text-[#7AA2F7]">
                              {finding.qnxApiRef}
                            </code>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
