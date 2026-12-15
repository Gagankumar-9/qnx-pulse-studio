import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createPulseServer } from "../src/server.js";
import { listSampleCodeFiles, loadSampleCodeById } from "../src/codeFixtures.js";
import {
  MAX_CODE_BYTES,
  QNX_AUDIT_RULES,
  auditQnxCode,
  stripCommentsPreserveLines,
  validateCodeAuditInput
} from "../src/codeAuditor.js";

describe("codeAuditor - Comment Stripping & Static Rules Engine", () => {
  it("exports 12 QNX audit rules and strips comments/strings while preserving line numbers", () => {
    assert.equal(QNX_AUDIT_RULES.length, 12);

    const sample = [
      "#include <pthread.h>",
      "// prctl(PR_SET_NAME, \"commented\");",
      "/* multi-line",
      "   fork(); strcpy(a, b); */",
      "int main(void) {",
      "    const char *msg = \"do not call fork() or strcpy()\";",
      "    return 0;",
      "}"
    ].join("\n");

    const stripped = stripCommentsPreserveLines(sample);
    assert.equal(stripped.split("\n").length, sample.split("\n").length);

    const audit = auditQnxCode(sample, { filename: "clean_comments.c" });
    assert.equal(audit.summary.findingCount, 0);
    assert.equal(audit.summary.readinessScore, 100);
    assert.equal(audit.summary.readinessGrade, "READY");
  });

  it("audits all 3 /fixtures/code-samples/*.c files accurately", () => {
    const samples = listSampleCodeFiles();
    assert.equal(samples.length, 3);

    // 1. linux-lidar-daemon.c
    const linuxSample = loadSampleCodeById("linux-lidar-daemon");
    assert.ok(linuxSample);
    const linuxAudit = auditQnxCode(linuxSample.rawCode, {
      filename: linuxSample.sample.filename,
      targetArch: linuxSample.sample.targetArch
    });
    const linuxRules = new Set(linuxAudit.findings.map((f) => f.ruleId));
    for (const expectedRule of [
      "QNX_MIG_EPOLL",
      "QNX_MIG_TIMERFD",
      "QNX_MIG_INOTIFY",
      "QNX_MIG_FORK_MT",
      "QNX_RT_MUTEX_NO_PI",
      "QNX_SEC_UNSAFE_CSTR",
      "QNX_HYG_PRINTF_LOG"
    ]) {
      assert.ok(linuxRules.has(expectedRule), `Expected ${expectedRule} in linux-lidar-daemon.c`);
    }
    assert.equal(linuxRules.has("QNX_MIG_PRCTL"), false);
    assert.equal(linuxAudit.summary.readinessGrade, "BLOCKED");

    // 2. qnx-brake-ipc-buggy.c
    const buggySample = loadSampleCodeById("qnx-brake-ipc-buggy");
    assert.ok(buggySample);
    const buggyAudit = auditQnxCode(buggySample.rawCode, {
      filename: buggySample.sample.filename,
      targetArch: buggySample.sample.targetArch
    });
    const buggyRules = new Set(buggyAudit.findings.map((f) => f.ruleId));
    for (const expectedRule of [
      "QNX_IPC_FIXED_PRIO",
      "QNX_IPC_UNBOUNDED_MSGSEND",
      "QNX_RT_MUTEX_NO_PI",
      "QNX_RT_HEAP_IN_LOOP",
      "QNX_RT_SLEEP_DRIFT",
      "QNX_SEC_UNSAFE_CSTR"
    ]) {
      assert.ok(buggyRules.has(expectedRule), `Expected ${expectedRule} in qnx-brake-ipc-buggy.c`);
    }
    assert.equal(buggyAudit.summary.readinessGrade, "BLOCKED");

    // 3. qnx-clean-resmgr.c
    const cleanSample = loadSampleCodeById("qnx-clean-resmgr");
    assert.ok(cleanSample);
    const cleanAudit = auditQnxCode(cleanSample.rawCode, {
      filename: cleanSample.sample.filename,
      targetArch: cleanSample.sample.targetArch
    });
    assert.equal(cleanAudit.summary.findingCount, 0);
    assert.equal(cleanAudit.summary.readinessScore, 100);
    assert.equal(cleanAudit.summary.readinessGrade, "READY");
    assert.equal(cleanAudit.recommendedQcc.variantFlag, "-Vgcc_ntoaarch64le");
  });

  it("outputs -Vgcc_ntoaarch64le in recommendedQcc when targetArch is aarch64", () => {
    const audit = auditQnxCode("int main(void) { return 0; }\n", {
      filename: "servo.c",
      targetArch: "aarch64"
    });
    assert.equal(audit.recommendedQcc.targetArch, "aarch64");
    assert.equal(audit.recommendedQcc.variantFlag, "-Vgcc_ntoaarch64le");
    assert.match(audit.recommendedQcc.commandPreview, /qcc -Vgcc_ntoaarch64le/);
  });
});

describe("Code Auditor REST API & Security Controls", () => {
  const serversToStop = [];

  after(async () => {
    for (const srv of serversToStop) {
      await srv.stop();
    }
  });

  it("GET /api/auditor/samples returns 3 samples with helmet/CORS headers and rejects path-traversal probes with 404", async () => {
    const server = createPulseServer({ port: 0 });
    serversToStop.push(server);
    const { port } = await server.start();

    const listRes = await fetch(`http://127.0.0.1:${port}/api/auditor/samples`, {
      headers: { Origin: "http://localhost:5173" }
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(listRes.headers.get("access-control-allow-origin"), "http://localhost:5173");
    const listBody = await listRes.json();
    assert.equal(listBody.ok, true);
    assert.equal(listBody.samples.length, 3);

    const detailRes = await fetch(
      `http://127.0.0.1:${port}/api/auditor/samples/qnx-clean-resmgr`
    );
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.ok, true);
    assert.equal(detailBody.audit.summary.readinessScore, 100);
    assert.equal(detailBody.audit.summary.readinessGrade, "READY");

    for (const probe of ["..%2F..%2Fpackage.json", "__proto__", "constructor", "missing-id"]) {
      const probeRes = await fetch(`http://127.0.0.1:${port}/api/auditor/samples/${probe}`);
      assert.equal(probeRes.status, 404, `Expected 404 for ${probe}`);
    }
  });

  it("POST /api/auditor/scan validates inputs, enforces 250KB/350KB caps, and rate limits bursts", async () => {
    const server = createPulseServer({
      port: 0,
      auditorRateLimitWindowMs: 60000,
      auditorRateLimitMaxRequests: 20
    });
    serversToStop.push(server);
    const { port } = await server.start();
    const url = `http://127.0.0.1:${port}/api/auditor/scan`;

    // 1. Empty code -> 400
    const emptyRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "   \n " })
    });
    assert.equal(emptyRes.status, 400);

    // 2. Null-byte binary payload -> 400
    const nullRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "int main(void) { return 0; }\0" })
    });
    assert.equal(nullRes.status, 400);

    // 3. Unsupported .exe extension -> 400
    const extRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "evil.exe", code: "int main(void) { return 0; }" })
    });
    assert.equal(extRes.status, 400);

    // 4. Invalid targetArch -> 400
    const archRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "int main(void) { return 0; }", targetArch: "mips64" })
    });
    assert.equal(archRes.status, 400);

    // 5. >250KB code -> 400 from validateCodeAuditInput
    const over250kb = "int x = 1;\n".repeat(26000);
    assert.ok(Buffer.byteLength(over250kb, "utf8") > MAX_CODE_BYTES);
    const overRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: over250kb })
    });
    assert.ok(overRes.status === 400 || overRes.status === 413);

    // 6. >350KB JSON body -> 413 PAYLOAD_TOO_LARGE
    const over350kbBody = JSON.stringify({ code: "a".repeat(380_000) });
    const over350Res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: over350kbBody
    });
    assert.equal(over350Res.status, 413);

    // 7. Verify global 16KB cap remains active on non-scan/parse routes
    const largeNormalRes = await fetch(`http://127.0.0.1:${port}/api/unknown`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pad: "x".repeat(20_000) })
    });
    assert.equal(largeNormalRes.status, 413);

    // 8. Enforce per-IP rate limit (429) on burst requests
    let hit429 = false;
    for (let i = 0; i < 18; i += 1) {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: "test.c",
          code: "int main(void) { return 0; }",
          targetArch: "x86_64"
        })
      });
      if (r.status === 429) {
        const body = await r.json();
        assert.equal(body.errorCode, "RATE_LIMITED");
        hit429 = true;
        break;
      }
      assert.equal(r.status, 200);
    }
    assert.equal(hit429, true);

    // Direct validator sanity check
    assert.equal(validateCodeAuditInput({ code: "int main(){}", targetArch: "x86_64" }).ok, true);
  });
});
