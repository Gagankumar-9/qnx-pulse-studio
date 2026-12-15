import React, { useMemo, useState } from "react";
import { GitBranch, X } from "lucide-react";
import { config } from "../../config.js";
import { Panel } from "../ui/Panel.jsx";
import { StatusBadge } from "../ui/StatusBadge.jsx";
import { QNX_STATE_META } from "../../utils/threadFormatters.js";
import {
  SVG_VIEWBOX,
  computeTopologyGraph,
  getNodeIpcSummary
} from "../../utils/ipcTopologyLayout.js";

const EDGE_COLORS = Object.freeze({
  nominal: { stroke: "#3FB950", text: "#3FB950", marker: "url(#qnx-arrow-nominal)" },
  warning: { stroke: "#D29922", text: "#D29922", marker: "url(#qnx-arrow-warning)" },
  critical: { stroke: "#F85149", text: "#F85149", marker: "url(#qnx-arrow-critical)" },
  boosted: { stroke: "#A371F7", text: "#A371F7", marker: "url(#qnx-arrow-boosted)" },
  muted: { stroke: "#646875", text: "#989CA8", marker: "url(#qnx-arrow-muted)" }
});

function getNodeBorderAndAccent(node, isSelected) {
  if (isSelected) {
    return { border: "#E56B2E", accent: "#E56B2E", prioColor: "#E56B2E" };
  }
  switch (node.visualStatus) {
    case "boosted":
      return { border: "#A371F7", accent: "#A371F7", prioColor: "#A371F7" };
    case "critical":
      return { border: "#F85149", accent: "#F85149", prioColor: "#F85149" };
    case "nominal":
      return { border: "#34343F", accent: "#3FB950", prioColor: "#ECEEF2" };
    default:
      return { border: "#23232A", accent: "#646875", prioColor: "#989CA8" };
  }
}

function getLinkBadgeVariant(edgeSeverity) {
  switch (edgeSeverity) {
    case "critical":
      return "critical";
    case "warning":
      return "warning";
    case "boosted":
      return "boosted";
    default:
      return "nominal";
  }
}

/**
 * Interactive SVG QNX 8.0 MsgSend / MsgReceive IPC Topology Graph.
 */
export function IpcTopologyGraph({
  threads = [],
  ipcLinks = [],
  mode = "NORMAL",
  isConnected = false,
  isPaused = false,
  selectedPid = null,
  onSelectPid
}) {
  const [metricMode, setMetricMode] = useState("latency"); // "latency" | "rate"
  const [selectedLinkId, setSelectedLinkId] = useState(null);

  const graph = useMemo(
    () => computeTopologyGraph(threads, ipcLinks),
    [threads, ipcLinks]
  );

  const focusInfo = useMemo(() => {
    if (selectedPid === null) {
      return null;
    }
    const ipcSummary = getNodeIpcSummary(selectedPid, graph.edges, graph.nodes);
    const connectedSet = new Set([selectedPid, ...ipcSummary.connectedPids]);
    for (const arc of graph.blockedArcs) {
      if (arc.fromPid === selectedPid || arc.toPid === selectedPid) {
        connectedSet.add(arc.fromPid);
        connectedSet.add(arc.toPid);
      }
    }
    return {
      connectedSet,
      ipcSummary
    };
  }, [selectedPid, graph.edges, graph.nodes, graph.blockedArcs]);

  const selectedEdge = useMemo(() => {
    if (!selectedLinkId) {
      return null;
    }
    return graph.edges.find((e) => e.id === selectedLinkId) ?? null;
  }, [selectedLinkId, graph.edges]);

  const hasFocus = selectedPid !== null || selectedEdge !== null;

  function handleClearFocus() {
    setSelectedLinkId(null);
    onSelectPid?.(null);
  }

  function handleNodeActivate(pid) {
    setSelectedLinkId(null);
    onSelectPid?.(selectedPid === pid ? null : pid);
  }

  function handleEdgeActivate(edgeId) {
    setSelectedLinkId((prev) => (prev === edgeId ? null : edgeId));
  }

  function isNodeFocused(node) {
    if (focusInfo) {
      return focusInfo.connectedSet.has(node.pid);
    }
    if (selectedEdge) {
      return node.pid === selectedEdge.fromPid || node.pid === selectedEdge.toPid;
    }
    return true;
  }

  function isEdgeFocused(edge) {
    if (focusInfo) {
      return edge.fromPid === selectedPid || edge.toPid === selectedPid;
    }
    if (selectedEdge) {
      return edge.id === selectedEdge.id;
    }
    return true;
  }

  function isBlockedArcFocused(arc) {
    if (focusInfo) {
      return arc.fromPid === selectedPid || arc.toPid === selectedPid;
    }
    if (selectedEdge) {
      return false;
    }
    return true;
  }

  return (
    <Panel
      title="IPC TOPOLOGY GRAPH"
      subtitle={
        <span className="font-mono-num">
          {graph.summary.totalLinks} channels · {graph.summary.totalMsgRatePerSec} msg/s
          {mode !== "NORMAL" ? ` · ${mode}` : ""}
        </span>
      }
      icon={GitBranch}
      padding="none"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {hasFocus ? (
            <button
              type="button"
              onClick={handleClearFocus}
              className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-[#34343F] bg-[#151519] px-2 text-[10px] font-medium text-[#ECEEF2] transition-colors hover:border-[#E56B2E]/60 hover:text-[#E56B2E]"
            >
              <X className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
              <span>Clear Focus</span>
            </button>
          ) : null}

          <div className="inline-flex rounded-[2px] border border-[#23232A] bg-[#09090B] p-0.5">
            <button
              type="button"
              onClick={() => setMetricMode("latency")}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                metricMode === "latency"
                  ? "bg-[#151519] text-[#ECEEF2]"
                  : "text-[#646875] hover:text-[#989CA8]"
              }`}
            >
              Latency (us)
            </button>
            <button
              type="button"
              onClick={() => setMetricMode("rate")}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                metricMode === "rate"
                  ? "bg-[#151519] text-[#ECEEF2]"
                  : "text-[#646875] hover:text-[#989CA8]"
              }`}
            >
              Rate (msg/s)
            </button>
          </div>
        </div>
      }
    >
      {/* Empty offline state */}
      {!isConnected && graph.nodes.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <div className="font-mono-code text-[12px] text-[#ECEEF2]">
            Awaiting IPC topology stream on {config.WS_TELEMETRY_URL}
          </div>
          <p className="mt-1 text-[12px] text-[#646875]">
            Connect the local telemetry server to visualize MsgSend/MsgReceive channels and priority inheritance paths.
          </p>
        </div>
      ) : (
        <div className="bg-[#0C0C0F] p-3">
          {/* Tier header labels */}
          <div className="mb-1.5 grid grid-cols-3 px-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#646875]">
            <span>Real-Time Clients / Drivers</span>
            <span className="text-center">Resource Manager (/dev/qnxpulse)</span>
            <span className="text-right">System Services / UI</span>
          </div>

          <svg
            viewBox={`0 0 ${SVG_VIEWBOX.width} ${SVG_VIEWBOX.height}`}
            className="h-auto w-full select-none rounded-[2px] border border-[#23232A] bg-[#0C0C0F]"
            role="img"
            aria-label="QNX 8.0 MsgSend and MsgReceive IPC topology graph"
          >
            <defs>
              <pattern
                id="qnx-dot-grid"
                width="20"
                height="20"
                patternUnits="userSpaceOnUse"
              >
                <circle cx="10" cy="10" r="0.8" fill="#23232A" />
              </pattern>

              {[
                { id: "qnx-arrow-nominal", fill: "#3FB950" },
                { id: "qnx-arrow-warning", fill: "#D29922" },
                { id: "qnx-arrow-critical", fill: "#F85149" },
                { id: "qnx-arrow-boosted", fill: "#A371F7" },
                { id: "qnx-arrow-muted", fill: "#646875" }
              ].map((marker) => (
                <marker
                  key={marker.id}
                  id={marker.id}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={marker.fill} />
                </marker>
              ))}
            </defs>

            <rect
              width={SVG_VIEWBOX.width}
              height={SVG_VIEWBOX.height}
              fill="url(#qnx-dot-grid)"
            />

            {/* IPC Edges */}
            <g>
              {graph.edges.map((edge) => {
                const palette = EDGE_COLORS[edge.edgeSeverity] ?? EDGE_COLORS.nominal;
                const focused = isEdgeFocused(edge);
                const isSelectedEdge = selectedEdge?.id === edge.id;
                const labelText =
                  metricMode === "latency"
                    ? `${edge.latencyUs} us`
                    : `${edge.msgRatePerSec}/s`;
                const pillWidth = Math.max(54, labelText.length * 7 + 14);

                return (
                  <g
                    key={edge.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${edge.fromName} to ${edge.toName} via ${edge.channel}, ${labelText}`}
                    onClick={() => handleEdgeActivate(edge.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleEdgeActivate(edge.id);
                      }
                    }}
                    style={{ opacity: focused ? 1 : 0.32 }}
                    className="cursor-pointer transition-opacity focus:outline-none"
                  >
                    {/* Invisible wider hit target */}
                    <path d={edge.d} fill="none" stroke="transparent" strokeWidth="14" />

                    {/* Base path */}
                    <path
                      d={edge.d}
                      fill="none"
                      stroke={palette.stroke}
                      strokeOpacity={isSelectedEdge ? 0.95 : 0.4}
                      strokeWidth={isSelectedEdge ? 2.4 : 1.6}
                      markerEnd={palette.marker}
                    />

                    {/* Animated MsgSend/MsgReceive flow overlay */}
                    <path
                      d={edge.d}
                      fill="none"
                      stroke={palette.stroke}
                      strokeWidth={isSelectedEdge ? 2.4 : 1.6}
                      strokeDasharray="6 6"
                      className={`ipc-flow-animated ${
                        isPaused || !isConnected ? "ipc-flow-paused" : ""
                      }`}
                    />

                    {/* Midpoint metric pill */}
                    <g transform={`translate(${edge.labelX}, ${edge.labelY})`}>
                      <rect
                        x={-pillWidth / 2}
                        y={-10}
                        width={pillWidth}
                        height={20}
                        rx="4"
                        fill="#101013"
                        stroke={isSelectedEdge ? "#E56B2E" : palette.stroke}
                        strokeWidth={isSelectedEdge ? 1.5 : 1}
                      />
                      <text
                        x="0"
                        y="3.5"
                        textAnchor="middle"
                        fill={isSelectedEdge ? "#ECEEF2" : palette.text}
                        fontSize="10"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                        style={{ fontVariantNumeric: "tabular-nums" }}
                      >
                        {labelText}
                      </text>
                    </g>
                  </g>
                );
              })}
            </g>

            {/* Blocked Dependency Arcs (e.g. MUTEX_CONTENTION) */}
            <g>
              {graph.blockedArcs.map((arc) => {
                const palette =
                  arc.severity === "critical"
                    ? EDGE_COLORS.critical
                    : EDGE_COLORS.warning;
                const focused = isBlockedArcFocused(arc);
                const pillWidth = arc.reason.length * 6.5 + 16;

                return (
                  <g
                    key={arc.id}
                    style={{ opacity: focused ? 1 : 0.32 }}
                    className="transition-opacity"
                  >
                    <path
                      d={arc.d}
                      fill="none"
                      stroke={palette.stroke}
                      strokeWidth="1.8"
                      strokeDasharray="4 4"
                      markerEnd={palette.marker}
                    />
                    <g transform={`translate(${arc.labelX}, ${arc.labelY})`}>
                      <rect
                        x={-pillWidth / 2}
                        y={-10}
                        width={pillWidth}
                        height={20}
                        rx="4"
                        fill="#101013"
                        stroke={palette.stroke}
                        strokeWidth="1"
                      />
                      <text
                        x="0"
                        y="3.5"
                        textAnchor="middle"
                        fill={palette.text}
                        fontSize="10"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, ui-monospace, monospace"
                      >
                        {arc.reason}
                      </text>
                    </g>
                  </g>
                );
              })}
            </g>

            {/* Thread / Process Nodes */}
            <g>
              {graph.nodes.map((node) => {
                const isSelected = selectedPid === node.pid;
                const focused = isNodeFocused(node);
                const colors = getNodeBorderAndAccent(node, isSelected);
                const prioLabel = node.priorityBoosted
                  ? `${node.basePriority}->${node.effectivePriority}`
                  : `P${node.effectivePriority}`;
                const stateShort =
                  QNX_STATE_META[node.state]?.shortLabel ?? node.state;

                return (
                  <g
                    key={node.pid}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    aria-label={`${node.name}, PID ${node.pid}, priority ${prioLabel}, state ${stateShort}`}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => handleNodeActivate(node.pid)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleNodeActivate(node.pid);
                      }
                    }}
                    style={{ opacity: focused ? 1 : 0.32 }}
                    className="cursor-pointer transition-opacity focus:outline-none"
                  >
                    {/* Main card rect */}
                    <rect
                      x="0"
                      y="0"
                      width={node.width}
                      height={node.height}
                      rx="6"
                      fill="#101013"
                      stroke={colors.border}
                      strokeWidth={isSelected ? 1.6 : 1}
                    />

                    {/* 2px Left status accent bar */}
                    <rect
                      x="1"
                      y="6"
                      width="3"
                      height={node.height - 12}
                      rx="1.5"
                      fill={colors.accent}
                    />

                    {/* Top line: Thread name + Priority badge */}
                    <text
                      x="12"
                      y="22"
                      fill="#ECEEF2"
                      fontSize="12"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {node.name}
                    </text>

                    <text
                      x={node.width - 10}
                      y="22"
                      textAnchor="end"
                      fill={node.priorityBoosted ? "#A371F7" : colors.prioColor}
                      fontSize="10"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      {prioLabel}
                    </text>

                    {/* Bottom line: PID + Core on left, QNX state on right */}
                    <text
                      x="12"
                      y="43"
                      fill="#646875"
                      fontSize="10"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      PID {node.pid} · C{node.cpuCore}
                    </text>

                    <text
                      x={node.width - 10}
                      y="43"
                      textAnchor="end"
                      fill={
                        node.visualStatus === "critical"
                          ? "#F85149"
                          : node.visualStatus === "boosted"
                            ? "#A371F7"
                            : node.visualStatus === "nominal"
                              ? "#3FB950"
                              : "#989CA8"
                      }
                      fontSize="10"
                      fontWeight="500"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {stateShort}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      )}

      {/* Compact Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#23232A] bg-[#101013] px-4 py-2 text-[11px] text-[#989CA8]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px] bg-[#3FB950]" />
            <span>Nominal IPC</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px] bg-[#D29922]" />
            <span>Degraded / Warning</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px] bg-[#F85149]" />
            <span>Critical Bottleneck</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px] bg-[#A371F7]" />
            <span>Priority Inheritance Boost</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 border-t border-dashed border-[#D29922]" />
            <span>Mutex / Block Wait</span>
          </span>
        </div>

        <span className="font-mono-code text-[10px] text-[#646875]">
          Click node or edge to inspect
        </span>
      </div>

      {/* Inline IPC Channel Inspector when an edge is selected */}
      {selectedEdge ? (
        <div className="border-t border-[#34343F] bg-[#151519] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-code text-[12px] font-semibold text-[#ECEEF2]">
                {selectedEdge.fromName} ({selectedEdge.fromPid}) -&gt;{" "}
                {selectedEdge.toName} ({selectedEdge.toPid})
              </span>
              <code className="rounded-[2px] border border-[#23232A] bg-[#09090B] px-1.5 py-0.5 font-mono-code text-[11px] text-[#E56B2E]">
                {selectedEdge.channel}
              </code>
              <StatusBadge variant={getLinkBadgeVariant(selectedEdge.edgeSeverity)}>
                {selectedEdge.status}
              </StatusBadge>
            </div>

            <button
              type="button"
              onClick={() => setSelectedLinkId(null)}
              aria-label="Close IPC channel inspector"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#23232A] bg-[#101013] text-[#989CA8] hover:border-[#34343F] hover:text-[#ECEEF2]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Mechanism
              </div>
              <div className="mt-0.5 font-mono-code text-[11px] text-[#ECEEF2]">
                {selectedEdge.mechanism}
              </div>
            </div>

            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Latency
              </div>
              <div className="mt-0.5 font-mono-num text-[11px] text-[#ECEEF2]">
                {selectedEdge.latencyUs} us
              </div>
            </div>

            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Jitter
              </div>
              <div className="mt-0.5 font-mono-num text-[11px] text-[#ECEEF2]">
                {selectedEdge.jitterUs} us
              </div>
            </div>

            <div className="rounded-[2px] border border-[#23232A] bg-[#101013] px-2.5 py-1.5">
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#646875]">
                Throughput
              </div>
              <div className="mt-0.5 font-mono-num text-[11px] text-[#ECEEF2]">
                {selectedEdge.msgRatePerSec} msg/s
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
