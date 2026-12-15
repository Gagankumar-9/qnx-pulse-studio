export const MAX_CODE_BYTES = 250_000;
export const MAX_CODE_LINES = 5_000;

export const ALLOWED_CODE_EXTENSIONS = Object.freeze([
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cc",
  ".cxx"
]);

export const ALLOWED_TARGET_ARCHS = Object.freeze(["x86_64", "aarch64"]);

const ALLOWED_EXTENSION_SET = new Set(ALLOWED_CODE_EXTENSIONS);
const ALLOWED_ARCH_SET = new Set(ALLOWED_TARGET_ARCHS);
const SEVERITY_RANK = Object.freeze({
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1
});

const DEFAULT_FILENAME = "untitled.c";
const MAX_FILENAME_LENGTH = 120;
const utf8Encoder = new TextEncoder();

/**
 * Strip Unix / and Windows \ path segments, trim whitespace, cap at 120 chars.
 */
export function sanitizeCodeFilename(name) {
  if (typeof name !== "string") {
    return DEFAULT_FILENAME;
  }
  const normalized = name.replace(/\\/g, "/");
  const segments = normalized.split("/");
  const base = (segments[segments.length - 1] ?? "").trim();
  if (base.length === 0) {
    return DEFAULT_FILENAME;
  }
  return base.slice(0, MAX_FILENAME_LENGTH);
}

function getFileExtension(filename) {
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx < 0) {
    return "";
  }
  return filename.slice(dotIdx).toLowerCase();
}

export function getCodeUtf8ByteLength(code) {
  if (typeof code !== "string") {
    return 0;
  }
  return utf8Encoder.encode(code).length;
}

/**
 * Validate selected or dropped C/C++ file metadata prior to reading.
 */
export function validateCodeFileMeta({ name, size } = {}) {
  if (typeof name !== "string" || name.trim().length === 0) {
    return {
      ok: false,
      errorCode: "INVALID_FILENAME",
      message: "Selected file must have a valid C/C++ filename."
    };
  }

  const sanitizedName = sanitizeCodeFilename(name);
  const ext = getFileExtension(sanitizedName);
  if (!ALLOWED_EXTENSION_SET.has(ext)) {
    return {
      ok: false,
      errorCode: "UNSUPPORTED_EXTENSION",
      message: `Unsupported file extension '${ext || "(none)"}'. Accepted: ${ALLOWED_CODE_EXTENSIONS.join(", ")}.`
    };
  }

  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
    return {
      ok: false,
      errorCode: "EMPTY_FILE",
      message: "Selected C/C++ file is empty (0 bytes)."
    };
  }

  if (size > MAX_CODE_BYTES) {
    return {
      ok: false,
      errorCode: "FILE_TOO_LARGE",
      message: `File exceeds the 250 KB (${MAX_CODE_BYTES} bytes) source limit.`
    };
  }

  return {
    ok: true,
    sanitizedName
  };
}

/**
 * Zero-trust validation for C/C++ audit payloads prior to /api/auditor/scan.
 */
export function validateCodeAuditPayload({
  filename,
  code,
  targetArch = "x86_64"
} = {}) {
  if (typeof code !== "string" || code.trim().length === 0) {
    return {
      ok: false,
      errorCode: "EMPTY_CODE",
      message: "Source code must be a non-empty UTF-8 string."
    };
  }

  if (code.includes("\0")) {
    return {
      ok: false,
      errorCode: "BINARY_REJECTED",
      message: "Binary or null-byte payloads are rejected; UTF-8 C/C++ text only."
    };
  }

  const byteLength = getCodeUtf8ByteLength(code);
  if (byteLength > MAX_CODE_BYTES) {
    return {
      ok: false,
      errorCode: "PAYLOAD_TOO_LARGE",
      message: `Source code exceeds maximum ${MAX_CODE_BYTES} byte limit.`
    };
  }

  let lineCount = 1;
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) === 10) {
      lineCount += 1;
      if (lineCount > MAX_CODE_LINES) {
        return {
          ok: false,
          errorCode: "TOO_MANY_LINES",
          message: `Source code exceeds maximum ${MAX_CODE_LINES} line limit.`
        };
      }
    }
  }

  if (typeof targetArch !== "string" || !ALLOWED_ARCH_SET.has(targetArch)) {
    return {
      ok: false,
      errorCode: "INVALID_TARGET_ARCH",
      message: `Unsupported target architecture. Allowed: ${ALLOWED_TARGET_ARCHS.join(", ")}.`
    };
  }

  const hasCustomName =
    typeof filename === "string" && filename.trim().length > 0;
  const sanitizedFilename = hasCustomName
    ? sanitizeCodeFilename(filename)
    : DEFAULT_FILENAME;

  const ext = getFileExtension(sanitizedFilename);
  if (ext.length > 0 && !ALLOWED_EXTENSION_SET.has(ext)) {
    return {
      ok: false,
      errorCode: "UNSUPPORTED_EXTENSION",
      message: `Unsupported file extension '${ext}'. Accepted: ${ALLOWED_CODE_EXTENSIONS.join(", ")}.`
    };
  }

  return {
    ok: true,
    sanitizedFilename,
    targetArch,
    byteLength,
    lineCount
  };
}

/**
 * ReDoS-safe plain-text filter for QNX C/C++ static audit findings.
 */
export function filterAuditFindings(
  findings,
  { severity = "ALL", category = "ALL", query = "" } = {}
) {
  if (!Array.isArray(findings)) {
    return [];
  }

  const sevFilter =
    typeof severity === "string" ? severity.toUpperCase() : "ALL";
  const catFilter =
    typeof category === "string" ? category.toUpperCase() : "ALL";
  const normalizedQuery =
    typeof query === "string" ? query.trim().toLowerCase() : "";

  return findings.filter((item) => {
    if (!item) {
      return false;
    }

    if (
      sevFilter !== "ALL" &&
      String(item.severity ?? "").toUpperCase() !== sevFilter
    ) {
      return false;
    }

    if (
      catFilter !== "ALL" &&
      String(item.category ?? "").toUpperCase() !== catFilter
    ) {
      return false;
    }

    if (normalizedQuery.length === 0) {
      return true;
    }

    const ruleMatch = String(item.ruleId ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const titleMatch = String(item.title ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const msgMatch = String(item.message ?? item.remediation ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const apiMatch = String(item.qnxApiRef ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const lineMatch = String(item.line ?? "").includes(normalizedQuery);

    return ruleMatch || titleMatch || msgMatch || apiMatch || lineMatch;
  });
}

/**
 * Group findings by 1-based line number and resolve worstSeverity per line.
 */
export function buildLineFindingMap(findings) {
  const lineMap = new Map();
  if (!Array.isArray(findings)) {
    return lineMap;
  }

  for (const item of findings) {
    if (!item || typeof item.line !== "number" || !Number.isInteger(item.line)) {
      continue;
    }
    const existing = lineMap.get(item.line);
    if (!existing) {
      lineMap.set(item.line, {
        count: 1,
        worstSeverity: item.severity,
        findings: [item]
      });
    } else {
      existing.count += 1;
      existing.findings.push(item);
      const currentRank = SEVERITY_RANK[existing.worstSeverity] ?? 0;
      const incomingRank = SEVERITY_RANK[item.severity] ?? 0;
      if (incomingRank > currentRank) {
        existing.worstSeverity = item.severity;
      }
    }
  }

  return lineMap;
}
