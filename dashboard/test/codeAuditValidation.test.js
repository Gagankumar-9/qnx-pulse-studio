import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_CODE_EXTENSIONS,
  MAX_CODE_BYTES,
  MAX_CODE_LINES,
  buildLineFindingMap,
  filterAuditFindings,
  getCodeUtf8ByteLength,
  sanitizeCodeFilename,
  validateCodeAuditPayload,
  validateCodeFileMeta
} from "../src/utils/codeAuditValidation.js";

describe("codeAuditValidation - C/C++ Source Guard & Findings Filter", () => {
  it("accepts .c/.h/.cpp/.hpp/.cc/.cxx within 250KB and rejects .exe, .js, 0-byte, and >250KB files", () => {
    for (const ext of ALLOWED_CODE_EXTENSIONS) {
      const ok = validateCodeFileMeta({
        name: `module${ext.toUpperCase()}`,
        size: 2048
      });
      assert.equal(ok.ok, true);
      assert.equal(ok.sanitizedName, `module${ext.toUpperCase()}`);
    }

    assert.equal(
      validateCodeFileMeta({ name: "dropper.exe", size: 1024 }).errorCode,
      "UNSUPPORTED_EXTENSION"
    );
    assert.equal(
      validateCodeFileMeta({ name: "script.js", size: 512 }).errorCode,
      "UNSUPPORTED_EXTENSION"
    );
    assert.equal(
      validateCodeFileMeta({ name: "empty.c", size: 0 }).errorCode,
      "EMPTY_FILE"
    );
    assert.equal(
      validateCodeFileMeta({ name: "huge.cpp", size: MAX_CODE_BYTES + 1 }).errorCode,
      "FILE_TOO_LARGE"
    );
  });

  it("rejects empty code, null-byte binary payloads, >250KB UTF-8 strings, >5000 lines, and invalid targetArch", () => {
    assert.equal(validateCodeAuditPayload({ code: "  \n\t " }).errorCode, "EMPTY_CODE");
    assert.equal(
      validateCodeAuditPayload({ code: "int main() {\0 return 0; }" }).errorCode,
      "BINARY_REJECTED"
    );

    const overBytes = "x".repeat(MAX_CODE_BYTES + 5);
    assert.equal(getCodeUtf8ByteLength(overBytes), MAX_CODE_BYTES + 5);
    assert.equal(
      validateCodeAuditPayload({ code: overBytes }).errorCode,
      "PAYLOAD_TOO_LARGE"
    );

    const overLines = "int x = 0;\n".repeat(MAX_CODE_LINES + 2);
    assert.equal(
      validateCodeAuditPayload({ code: overLines }).errorCode,
      "TOO_MANY_LINES"
    );

    assert.equal(
      validateCodeAuditPayload({
        code: "int main(void) { return 0; }",
        targetArch: "riscv64"
      }).errorCode,
      "INVALID_TARGET_ARCH"
    );

    const valid = validateCodeAuditPayload({
      filename: "controller.cpp",
      code: "int main(void) { return 0; }",
      targetArch: "aarch64"
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.sanitizedFilename, "controller.cpp");
    assert.equal(valid.targetArch, "aarch64");
  });

  it("sanitizes Unix and Windows traversal paths cleanly", () => {
    assert.equal(sanitizeCodeFilename("../../etc/passwd"), "passwd");
    assert.equal(sanitizeCodeFilename("C:\\dir\\sub\\file.c"), "file.c");
    assert.equal(sanitizeCodeFilename("   "), "untitled.c");
    assert.equal(sanitizeCodeFilename(null), "untitled.c");
    assert.equal(sanitizeCodeFilename(`${"x".repeat(150)}.c`).length, 120);
  });

  it("filters audit findings by severity/category and treats regex metacharacters safely as plain text", () => {
    const findings = [
      {
        id: "f1",
        ruleId: "QNX_MIG_EPOLL",
        category: "LINUX_API_MIGRATION",
        severity: "CRITICAL",
        line: 14,
        title: "Linux epoll API unavailable",
        remediation: "Use ionotify()",
        qnxApiRef: "ionotify()"
      },
      {
        id: "f2",
        ruleId: "QNX_HYG_PRINTF_LOG",
        category: "QNX_SAFETY_HYGIENE",
        severity: "LOW",
        line: 22,
        title: "Avoid printf in RT loop",
        remediation: "Use slog2f()",
        qnxApiRef: "slog2f()"
      }
    ];

    assert.equal(
      filterAuditFindings(findings, { severity: "CRITICAL" }).length,
      1
    );
    assert.equal(
      filterAuditFindings(findings, { category: "QNX_SAFETY_HYGIENE" }).length,
      1
    );
    assert.equal(
      filterAuditFindings(findings, { query: "ionotify" }).map((f) => f.id)[0],
      "f1"
    );
    assert.equal(filterAuditFindings(findings, { query: ".*" }).length, 0);
    assert.equal(filterAuditFindings(findings, { query: "[bad" }).length, 0);
  });

  it("resolves worstSeverity accurately in buildLineFindingMap when a line has LOW and CRITICAL hits", () => {
    const map = buildLineFindingMap([
      { id: "a", line: 12, severity: "LOW", ruleId: "QNX_HYG_PRINTF_LOG" },
      { id: "b", line: 12, severity: "CRITICAL", ruleId: "QNX_SEC_UNSAFE_CSTR" },
      { id: "c", line: 12, severity: "MEDIUM", ruleId: "QNX_RT_SLEEP_DRIFT" },
      { id: "d", line: 30, severity: "HIGH", ruleId: "QNX_RT_MUTEX_NO_PI" }
    ]);

    assert.equal(map.size, 2);
    const line12 = map.get(12);
    assert.equal(line12.count, 3);
    assert.equal(line12.worstSeverity, "CRITICAL");
    assert.equal(line12.findings.length, 3);

    const line30 = map.get(30);
    assert.equal(line30.count, 1);
    assert.equal(line30.worstSeverity, "HIGH");
  });
});
