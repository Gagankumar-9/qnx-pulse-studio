export const MAX_CAPTURE_BYTES = 1_500_000;
export const MAX_CAPTURE_LINES = 25_000;

export const ALLOWED_CAPTURE_EXTENSIONS = Object.freeze([
  ".log",
  ".txt",
  ".out",
  ".trace"
]);

export const ALLOWED_FORMAT_HINTS = Object.freeze([
  "auto",
  "pidin",
  "traceprinter",
  "slog2info"
]);

const ALLOWED_EXTENSION_SET = new Set(ALLOWED_CAPTURE_EXTENSIONS);
const ALLOWED_FORMAT_HINT_SET = new Set(ALLOWED_FORMAT_HINTS);
const MAX_FILENAME_LENGTH = 120;
const DEFAULT_FILENAME = "pasted-capture.log";
const utf8Encoder = new TextEncoder();

/**
 * Compute exact UTF-8 byte length safely without Buffer dependency.
 */
export function getUtf8ByteLength(text) {
  if (typeof text !== "string") {
    return 0;
  }
  return utf8Encoder.encode(text).length;
}

/**
 * Strip directory prefixes (/ and \), trim whitespace, cap at 120 chars.
 */
export function sanitizeCaptureFilename(name) {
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
  const dotIndex = filename.lastIndexOf(".");
  if (dotIndex < 0) {
    return "";
  }
  return filename.slice(dotIndex).toLowerCase();
}

/**
 * Validate selected or dropped capture file metadata prior to reading/uploading.
 */
export function validateCaptureFileMeta({ name, size } = {}) {
  if (typeof name !== "string" || name.trim().length === 0) {
    return {
      ok: false,
      errorCode: "INVALID_FILE",
      message: "Selected file must have a valid filename."
    };
  }

  const sanitizedName = sanitizeCaptureFilename(name);
  const ext = getFileExtension(sanitizedName);
  if (!ALLOWED_EXTENSION_SET.has(ext)) {
    return {
      ok: false,
      errorCode: "UNSUPPORTED_EXTENSION",
      message: `Unsupported file extension '${ext || "(none)"}'. Accepted: ${ALLOWED_CAPTURE_EXTENSIONS.join(", ")}.`
    };
  }

  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
    return {
      ok: false,
      errorCode: "EMPTY_FILE",
      message: "Capture file is empty (0 bytes)."
    };
  }

  if (size > MAX_CAPTURE_BYTES) {
    return {
      ok: false,
      errorCode: "FILE_TOO_LARGE",
      message: `Capture file exceeds the 1.5 MB (${MAX_CAPTURE_BYTES} bytes) limit.`
    };
  }

  return {
    ok: true,
    sanitizedName
  };
}

/**
 * Zero-trust validation for capture text payloads before API submission.
 */
export function validateCapturePayload({
  filename,
  content,
  formatHint = "auto"
} = {}) {
  if (typeof content !== "string" || content.trim().length === 0) {
    return {
      ok: false,
      errorCode: "EMPTY_CAPTURE",
      message: "Capture content must be a non-empty UTF-8 string."
    };
  }

  if (content.includes("\0")) {
    return {
      ok: false,
      errorCode: "BINARY_REJECTED",
      message: "Binary or null-byte payloads are rejected; UTF-8 CLI text only."
    };
  }

  const byteLength = getUtf8ByteLength(content);
  if (byteLength > MAX_CAPTURE_BYTES) {
    return {
      ok: false,
      errorCode: "PAYLOAD_TOO_LARGE",
      message: `Capture exceeds maximum ${MAX_CAPTURE_BYTES} byte limit.`
    };
  }

  let lineCount = 1;
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) {
      lineCount += 1;
      if (lineCount > MAX_CAPTURE_LINES) {
        return {
          ok: false,
          errorCode: "TOO_MANY_LINES",
          message: `Capture exceeds maximum ${MAX_CAPTURE_LINES} line limit.`
        };
      }
    }
  }

  if (typeof formatHint !== "string" || !ALLOWED_FORMAT_HINT_SET.has(formatHint)) {
    return {
      ok: false,
      errorCode: "INVALID_FORMAT_HINT",
      message: `Invalid format hint. Expected one of: ${ALLOWED_FORMAT_HINTS.join(", ")}.`
    };
  }

  const hasCustomName = typeof filename === "string" && filename.trim().length > 0;
  const sanitizedFilename = hasCustomName
    ? sanitizeCaptureFilename(filename)
    : DEFAULT_FILENAME;

  const ext = getFileExtension(sanitizedFilename);
  if (!ALLOWED_EXTENSION_SET.has(ext)) {
    return {
      ok: false,
      errorCode: "UNSUPPORTED_EXTENSION",
      message: `Unsupported filename extension '${ext || "(none)"}'. Accepted: ${ALLOWED_CAPTURE_EXTENSIONS.join(", ")}.`
    };
  }

  return {
    ok: true,
    sanitizedFilename,
    byteLength,
    lineCount,
    formatHint
  };
}

/**
 * ReDoS-safe plain-text filter for slog2info records.
 */
export function filterSlogEntries(
  entries,
  { severity = "ALL", query = "" } = {}
) {
  if (!Array.isArray(entries)) {
    return [];
  }

  const normalizedSeverity =
    typeof severity === "string" ? severity.toLowerCase() : "all";
  const normalizedQuery =
    typeof query === "string" ? query.trim().toLowerCase() : "";

  return entries.filter((entry) => {
    if (!entry) {
      return false;
    }

    if (
      normalizedSeverity !== "all" &&
      String(entry.severity ?? "").toLowerCase() !== normalizedSeverity
    ) {
      return false;
    }

    if (normalizedQuery.length === 0) {
      return true;
    }

    const procMatch = String(entry.processName ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const pidMatch = String(entry.pid ?? "").includes(normalizedQuery);
    const bufMatch = String(entry.bufferName ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const summaryMatch = String(entry.summary ?? "")
      .toLowerCase()
      .includes(normalizedQuery);

    return procMatch || pidMatch || bufMatch || summaryMatch;
  });
}
