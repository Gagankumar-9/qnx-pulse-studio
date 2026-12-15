import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createPulseServer } from "../src/server.js";
import { auditQnxCode } from "../src/codeAuditor.js";
import {
  AGENT_FILE_CATALOG,
  listAgentFiles,
  loadAgentFileById
} from "../src/agentFixtures.js";

describe("agentFixtures - Target QNX 8.0 C Reference Agent & Self-Audit", () => {
  it("loads all 4 /qnx-agent artifacts cleanly via allowlist", () => {
    const { selfAudit, files } = listAgentFiles();
    assert.equal(files.length, 4);
    assert.equal(Object.keys(AGENT_FILE_CATALOG).length, 4);
    assert.equal(selfAudit.readinessScore, 100);
    assert.equal(selfAudit.readinessGrade, "READY");
    assert.equal(selfAudit.findingCount, 0);

    for (const entry of files) {
      const loaded = loadAgentFileById(entry.id);
      assert.ok(loaded);
      assert.equal(loaded.file.id, entry.id);
      assert.ok(loaded.content.length > 0);
    }
  });

  it("verifies qnxpulse_agent.c and qnxpulse_proto.h score 100/100 READY with 0 findings", () => {
    const agentC = loadAgentFileById("qnxpulse-agent-c");
    const protoH = loadAgentFileById("qnxpulse-proto-h");
    assert.ok(agentC && protoH);

    const auditC = auditQnxCode(agentC.content, {
      filename: "qnxpulse_agent.c",
      targetArch: "x86_64"
    });
    assert.equal(auditC.summary.readinessScore, 100);
    assert.equal(auditC.summary.readinessGrade, "READY");
    assert.equal(auditC.summary.findingCount, 0);

    const auditH = auditQnxCode(protoH.content, {
      filename: "qnxpulse_proto.h",
      targetArch: "x86_64"
    });
    assert.equal(auditH.summary.readinessScore, 100);
    assert.equal(auditH.summary.readinessGrade, "READY");
    assert.equal(auditH.summary.findingCount, 0);
  });
});

describe("Agent Files REST API & Security Controls", () => {
  const serversToStop = [];

  after(async () => {
    for (const srv of serversToStop) {
      await srv.stop();
    }
  });

  it("GET /api/agent/files returns 200 with helmet/CORS headers and selfAudit 100/100", async () => {
    const server = createPulseServer({ port: 0 });
    serversToStop.push(server);
    const { port } = await server.start();

    const listRes = await fetch(`http://127.0.0.1:${port}/api/agent/files`, {
      headers: { Origin: "http://localhost:5173" }
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      listRes.headers.get("access-control-allow-origin"),
      "http://localhost:5173"
    );

    const body = await listRes.json();
    assert.equal(body.ok, true);
    assert.equal(body.devicePath, "/dev/qnxpulse");
    assert.equal(body.selfAudit.readinessScore, 100);
    assert.equal(body.files.length, 4);

    const detailRes = await fetch(
      `http://127.0.0.1:${port}/api/agent/files/qnxpulse-agent-c`
    );
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.ok, true);
    assert.equal(detail.file.filename, "qnxpulse_agent.c");
    assert.equal(detail.audit.summary.readinessScore, 100);
  });

  it("rejects path-traversal probes and prototype keys on GET /api/agent/files/:id with 404", async () => {
    const server = createPulseServer({ port: 0 });
    serversToStop.push(server);
    const { port } = await server.start();

    for (const probe of [
      "..%2F..%2Fpackage.json",
      "../server/package.json",
      "__proto__",
      "constructor",
      "unknown-file"
    ]) {
      const res = await fetch(`http://127.0.0.1:${port}/api/agent/files/${probe}`);
      assert.equal(res.status, 404, `Expected 404 for ${probe}`);
      const body = await res.json();
      assert.equal(body.ok, false);
    }
  });
});
