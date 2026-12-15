import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditQnxCode } from "./codeAuditor.js";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const QNX_AGENT_DIR = path.resolve(MODULE_DIR, "../../qnx-agent");

/**
 * Frozen allowlist catalog of /qnx-agent reference files.
 * Prevents path traversal by mapping only static IDs to fixed relative paths.
 */
export const AGENT_FILE_CATALOG = Object.freeze({
  "qnxpulse-agent-c": Object.freeze({
    id: "qnxpulse-agent-c",
    filename: "qnxpulse_agent.c",
    relativePath: "src/qnxpulse_agent.c",
    language: "c",
    role: "QNX 8.0 Resource Manager & /proc Sampler",
    description:
      "Mounts /dev/qnxpulse via dispatch_create/resmgr_attach and samples DCMD_PROC_TIDSTATUS with zero loop heap allocations."
  }),
  "qnxpulse-proto-h": Object.freeze({
    id: "qnxpulse-proto-h",
    filename: "qnxpulse_proto.h",
    relativePath: "src/qnxpulse_proto.h",
    language: "c-header",
    role: "Fixed-Size Telemetry ABI Header",
    description:
      "Defines QNXPULSE_DEV_PATH, qnxpulse_thread_sample_t, and static qnxpulse_snapshot_t ring buffer layout."
  }),
  "qnxpulse-makefile": Object.freeze({
    id: "qnxpulse-makefile",
    filename: "Makefile",
    relativePath: "Makefile",
    language: "makefile",
    role: "QNX SDP 8.0 Cross-Compilation Makefile",
    description:
      "Builds x86_64 (-Vgcc_ntox86_64) and aarch64 (-Vgcc_ntoaarch64le) binaries using qcc with stack hardening and -lslog2."
  }),
  "qnxpulse-readme": Object.freeze({
    id: "qnxpulse-readme",
    filename: "README.md",
    relativePath: "README.md",
    language: "markdown",
    role: "Architecture & Target Deployment Guide",
    description:
      "Documents /proc -> DCMD_PROC_TIDSTATUS -> /dev/qnxpulse data flow, qcc build steps, and target verification."
  })
});

function countLines(text) {
  if (!text) {
    return 0;
  }
  return text.split(/\r?\n/).length;
}

function readCatalogFile(entry) {
  const filePath = path.resolve(QNX_AGENT_DIR, entry.relativePath);
  const content = fs.readFileSync(filePath, "utf8");
  return {
    content,
    bytes: Buffer.byteLength(content, "utf8"),
    lineCount: countLines(content)
  };
}

/**
 * Compute aggregate self-audit summary across qnxpulse_agent.c and qnxpulse_proto.h.
 */
export function computeAgentSelfAudit() {
  const agentC = readCatalogFile(AGENT_FILE_CATALOG["qnxpulse-agent-c"]);
  const protoH = readCatalogFile(AGENT_FILE_CATALOG["qnxpulse-proto-h"]);

  const auditC = auditQnxCode(agentC.content, {
    filename: "qnxpulse_agent.c",
    targetArch: "x86_64"
  });
  const auditH = auditQnxCode(protoH.content, {
    filename: "qnxpulse_proto.h",
    targetArch: "x86_64"
  });

  const findingCount =
    auditC.summary.findingCount + auditH.summary.findingCount;
  const readinessScore = Math.min(
    auditC.summary.readinessScore,
    auditH.summary.readinessScore
  );
  const readinessGrade =
    findingCount === 0 && readinessScore === 100
      ? "READY"
      : auditC.summary.readinessGrade === "BLOCKED" ||
          auditH.summary.readinessGrade === "BLOCKED"
        ? "BLOCKED"
        : "NEEDS_FIXES";

  return {
    readinessScore,
    readinessGrade,
    findingCount,
    perFile: {
      "qnxpulse-agent-c": auditC.summary,
      "qnxpulse-proto-h": auditH.summary
    }
  };
}

/**
 * List metadata and aggregate self-audit status for all allowlisted /qnx-agent files.
 */
export function listAgentFiles() {
  const files = Object.values(AGENT_FILE_CATALOG).map((entry) => {
    const { bytes, lineCount } = readCatalogFile(entry);
    return {
      ...entry,
      bytes,
      lineCount
    };
  });

  return {
    selfAudit: computeAgentSelfAudit(),
    files
  };
}

/**
 * Load an allowlisted /qnx-agent file strictly by ID, including static audit for C/H files.
 */
export function loadAgentFileById(fileId) {
  if (typeof fileId !== "string" || !Object.hasOwn(AGENT_FILE_CATALOG, fileId)) {
    return null;
  }
  const entry = AGENT_FILE_CATALOG[fileId];
  const { content, bytes, lineCount } = readCatalogFile(entry);

  const isSource = entry.language === "c" || entry.language === "c-header";
  const audit = isSource
    ? auditQnxCode(content, { filename: entry.filename, targetArch: "x86_64" })
    : null;

  return {
    file: {
      ...entry,
      bytes,
      lineCount
    },
    content,
    audit
  };
}
