import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_CAPTURE_EXTENSIONS,
  MAX_CAPTURE_BYTES,
  MAX_CAPTURE_LINES,
  filterSlogEntries,
  getUtf8ByteLength,
  sanitizeCaptureFilename,
  validateCaptureFileMeta,
  validateCapturePayload
} from "../src/utils/traceValidation.js";

describe("traceValidation - Client-Side Capture Guard & Slog2 Filter", () => {
  it("accepts .log, .txt, .out, .trace within 1.5MB and rejects .exe, .sh, 0-byte, and >1.5MB files", () => {
    for (const ext of ALLOWED_CAPTURE_EXTENSIONS) {
      const ok = validateCaptureFileMeta({
        name: `adas-trace${ext.toUpperCase()}`,
        size: 4096
      });
      assert.equal(ok.ok, true);
      assert.equal(ok.sanitizedName, `adas-trace${ext.toUpperCase()}`);
    }

    const rejected = [
      { name: "malware.exe", size: 1024, expected: "UNSUPPORTED_EXTENSION" },
      { name: "inject.sh", size: 512, expected: "UNSUPPORTED_EXTENSION" },
      { name: "empty.log", size: 0, expected: "EMPTY_FILE" },
      { name: "huge.log", size: MAX_CAPTURE_BYTES + 1, expected: "FILE_TOO_LARGE" }
    ];

    for (const item of rejected) {
      const res = validateCaptureFileMeta({ name: item.name, size: item.size });
      assert.equal(res.ok, false);
      assert.equal(res.errorCode, item.expected);
    }
  });

  it("rejects empty strings, null-byte binary payloads, >1.5MB UTF-8 payloads, >25k lines, and invalid formatHint", () => {
    assert.equal(validateCapturePayload({ content: "   \n\t  " }).ok, false);
    assert.equal(
      validateCapturePayload({ content: "abc\0def" }).errorCode,
      "BINARY_REJECTED"
    );

    const oversized = "A".repeat(MAX_CAPTURE_BYTES + 10);
    assert.equal(getUtf8ByteLength(oversized), MAX_CAPTURE_BYTES + 10);
    assert.equal(
      validateCapturePayload({ content: oversized }).errorCode,
      "PAYLOAD_TOO_LARGE"
    );

    const tooManyLines = "x\n".repeat(MAX_CAPTURE_LINES + 5);
    assert.equal(
      validateCapturePayload({ content: tooManyLines }).errorCode,
      "TOO_MANY_LINES"
    );

    assert.equal(
      validateCapturePayload({
        content: "101 1 brake_ctrl 60f RUNNING",
        formatHint: "bash"
      }).errorCode,
      "INVALID_FORMAT_HINT"
    );

    const valid = validateCapturePayload({
      filename: "capture.trace",
      content: "101 1 brake_ctrl 60f RUNNING",
      formatHint: "pidin"
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.sanitizedFilename, "capture.trace");
    assert.equal(valid.lineCount, 1);
  });

  it("sanitizes Unix and Windows traversal paths to safe basenames", () => {
    assert.equal(sanitizeCaptureFilename("../../etc/passwd"), "passwd");
    assert.equal(
      sanitizeCaptureFilename("C:\\Users\\operator\\logs\\file.log"),
      "file.log"
    );
    assert.equal(sanitizeCaptureFilename("   "), "pasted-capture.log");
    assert.equal(sanitizeCaptureFilename(null), "pasted-capture.log");
    assert.equal(sanitizeCaptureFilename(`${"a".repeat(150)}.log`).length, 120);
  });

  it("filters slog2 entries by severity and treats regex metacharacters safely as plain text", () => {
    const entries = [
      {
        id: "s1",
        processName: "brake_ctrl",
        pid: 101,
        bufferName: "adas_ctrl",
        severity: "critical",
        summary: "MsgSend stalled 9420 us"
      },
      {
        id: "s2",
        processName: "procnto",
        pid: 1,
        bufferName: "kernel_slog",
        severity: "warning",
        summary: "Priority inversion detected"
      },
      {
        id: "s3",
        processName: "ipc_broker",
        pid: 104,
        bufferName: "qnxpulse",
        severity: "info",
        summary: "Channel drained cleanly"
      }
    ];

    assert.equal(
      filterSlogEntries(entries, { severity: "critical" }).length,
      1
    );
    assert.equal(
      filterSlogEntries(entries, { query: "104" }).map((e) => e.id)[0],
      "s3"
    );
    assert.equal(filterSlogEntries(entries, { query: ".*" }).length, 0);
    assert.equal(filterSlogEntries(entries, { query: "[invalid" }).length, 0);
  });
});
