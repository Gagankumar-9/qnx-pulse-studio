import { computeLatencyChartModel, formatLatencyUs } from "./latencyChartMath.js";

/**
 * Build a deterministic, null-safe QNX 8.0 telemetry session report structure.
 */
export function buildSessionReportData({
  frame = null,
  history = [],
  alertHistory = [],
  connectionStatus = "DISCONNECTED",
  framesReceived = 0
} = {}) {
  const safeHistory = Array.isArray(history) ? history : [];
  const chartModel = computeLatencyChartModel(safeHistory, { scaleMode: "linear" });

  const safeFrame = frame && typeof frame === "object" ? frame : null;
  const rawThreads = Array.isArray(safeFrame?.threads) ? safeFrame.threads : [];
  const sortedThreads = rawThreads.slice().sort((a, b) => {
    const prioDiff = Number(b.effectivePriority ?? 0) - Number(a.effectivePriority ?? 0);
    if (prioDiff !== 0) {
      return prioDiff;
    }
    return Number(a.pid ?? 0) - Number(b.pid ?? 0);
  });

  const ipcLinks = Array.isArray(safeFrame?.ipcLinks)
    ? safeFrame.ipcLinks.slice()
    : [];

  const mergedAlerts = [];
  const seenAlertIds = new Set();
  const activeAlerts = Array.isArray(safeFrame?.alerts) ? safeFrame.alerts : [];
  const safeAlertHistory = Array.isArray(alertHistory) ? alertHistory : [];

  for (const item of [...activeAlerts, ...safeAlertHistory]) {
    if (item && typeof item.id === "string" && !seenAlertIds.has(item.id)) {
      seenAlertIds.add(item.id);
      mergedAlerts.push(item);
    }
  }

  return {
    generatedAt: safeFrame?.timestamp ?? new Date().toISOString(),
    connectionStatus,
    framesReceived:
      typeof framesReceived === "number" && Number.isFinite(framesReceived)
        ? framesReceived
        : 0,
    targetNode: {
      nodeName: safeFrame?.nodeName ?? "qnx8-adas-ecu01",
      arch: safeFrame?.arch ?? "x86_64",
      cpuCores: safeFrame?.cpuCores ?? 4,
      qnxVersion: safeFrame?.qnxVersion ?? "8.0.0",
      activeMode: safeFrame?.mode ?? "STANDBY",
      sequenceId: safeFrame?.sequenceId ?? null
    },
    latencySummary: {
      sampleCount: chartModel.stats.sampleCount,
      minP50Us: chartModel.stats.windowMinP50Us,
      avgP95Us: chartModel.stats.windowAvgP95Us,
      peakP99Us: chartModel.stats.windowPeakP99Us,
      slaBreachCount: chartModel.stats.slaBreachCount,
      latestCtxPerSec: chartModel.stats.latestCtxPerSec
    },
    threads: sortedThreads,
    ipcLinks,
    alerts: mergedAlerts
  };
}

/**
 * Render an engineering QNX 8.0 incident report in Markdown.
 */
export function formatSessionReportMarkdown(reportData) {
  const data = reportData && typeof reportData === "object"
    ? reportData
    : buildSessionReportData();

  const node = data.targetNode;
  const lat = data.latencySummary;
  const boostedOrBlocked = data.threads.filter(
    (t) =>
      t.priorityBoosted === true ||
      t.blockedOnPid !== null ||
      t.state === "STATE_MUTEX" ||
      t.state === "STATE_REPLY"
  );

  const lines = [
    "# QNX Pulse Studio — Kernel Telemetry Incident Report",
    "",
    `- **Generated:** ${data.generatedAt}`,
    `- **Connection Status:** ${data.connectionStatus} (Frames Received: ${data.framesReceived})`,
    `- **Target Node:** ${node.nodeName} (${node.arch}, ${node.cpuCores} cores, QNX SDP ${node.qnxVersion})`,
    `- **Kernel Mode:** ${node.activeMode}${node.sequenceId !== null ? ` · SEQ #${String(node.sequenceId).padStart(4, "0")}` : ""}`,
    "",
    "## Latency SLA Summary (Rolling Window)",
    "",
    "| Metric | Value |",
    "| :--- | :--- |",
    `| Window Samples | ${lat.sampleCount} |`,
    `| Min p50 Latency | ${lat.sampleCount > 0 ? formatLatencyUs(lat.minP50Us) : "—"} |`,
    `| Avg p95 Latency | ${lat.sampleCount > 0 ? formatLatencyUs(lat.avgP95Us) : "—"} |`,
    `| Peak p99 Latency | ${lat.sampleCount > 0 ? formatLatencyUs(lat.peakP99Us) : "—"} |`,
    `| RT SLA Breaches (>1.0 ms) | ${lat.slaBreachCount} |`,
    `| Latest Context Switches | ${lat.latestCtxPerSec} ctx/s |`,
    "",
    "## Priority-Boosted & Blocked Threads",
    ""
  ];

  if (boostedOrBlocked.length === 0) {
    lines.push("No priority-boosted or blocked threads in the current snapshot.");
  } else {
    lines.push(
      "| PID:TID | Thread | Policy | Priority | QNX State | Blocked On |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |"
    );
    for (const t of boostedOrBlocked) {
      const prioStr = t.priorityBoosted
        ? `${t.basePriority} -> ${t.effectivePriority} (PI)`
        : `${t.effectivePriority}`;
      const blockedStr = t.blockedOnPid !== null ? `PID ${t.blockedOnPid}` : "—";
      lines.push(
        `| ${t.pid}:${t.tid} | ${t.name} | ${t.policy} | ${prioStr} | ${t.state} | ${blockedStr} |`
      );
    }
  }

  lines.push("", "## Active & Recent Alerts", "");
  if (data.alerts.length === 0) {
    lines.push("No kernel fault alerts recorded.");
  } else {
    for (const a of data.alerts) {
      lines.push(
        `### [${a.severity}] ${a.code} — ${a.title}`,
        `- **Detail:** ${a.detail}`,
        `- **Affected PIDs:** ${Array.isArray(a.affectedPids) ? a.affectedPids.join(", ") : "—"}`,
        `- **QNX Remediation:** \`${a.remediation}\``,
        ""
      );
    }
  }

  return lines.join("\n");
}

/**
 * Render deterministic 2-space pretty JSON snapshot of the session report.
 */
export function formatSessionReportJson(reportData) {
  return JSON.stringify(reportData ?? buildSessionReportData(), null, 2);
}

/**
 * Build a strictly sanitized [a-z0-9._-] export filename.
 */
export function buildReportFilename(format = "md", timestamp) {
  const ext = format === "json" ? "json" : "md";
  let stamp = "";

  const parsed = timestamp ? new Date(timestamp) : new Date();
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;

  const y = String(safeDate.getUTCFullYear());
  const mo = String(safeDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(safeDate.getUTCDate()).padStart(2, "0");
  const h = String(safeDate.getUTCHours()).padStart(2, "0");
  const mi = String(safeDate.getUTCMinutes()).padStart(2, "0");
  const s = String(safeDate.getUTCSeconds()).padStart(2, "0");
  stamp = `${y}${mo}${d}-${h}${mi}${s}`;

  const raw = `qnx-pulse-report-${stamp}.${ext}`;
  let safe = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i].toLowerCase();
    const code = ch.charCodeAt(0);
    const ok =
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      ch === "." ||
      ch === "_" ||
      ch === "-";
    safe += ok ? ch : "-";
  }
  return safe;
}
