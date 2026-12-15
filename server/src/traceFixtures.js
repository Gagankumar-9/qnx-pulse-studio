import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(MODULE_DIR, "../../fixtures");

/**
 * Frozen allowlist catalog of built-in QNX 8.0 capture fixtures.
 * Prevents path traversal by mapping only known static IDs to fixed filenames.
 */
export const SAMPLE_CAPTURE_CATALOG = Object.freeze({
  "adas-priority-inversion": Object.freeze({
    id: "adas-priority-inversion",
    title: "ADAS Emergency Braking — Priority Inversion & PI Boost",
    domain: "Automotive ADAS ECU",
    targetArch: "x86_64",
    qnxVersion: "8.0.0",
    expectedSeverity: "CRITICAL",
    description:
      "brake_ctrl (60f) stalls in STATE_REPLY on ipc_broker (20f) for 9.4 ms before QNX priority inheritance boosts ipc_broker to 60f.",
    filename: "adas-priority-inversion.qnx.log"
  }),
  "robotics-servo-mutex": Object.freeze({
    id: "robotics-servo-mutex",
    title: "6-DOF Servo Controller — Unprotected Mutex Contention",
    domain: "Industrial Robotics",
    targetArch: "aarch64",
    qnxVersion: "8.0.0",
    expectedSeverity: "CRITICAL",
    description:
      "servo_ctrl (55f) stalls 4.15 ms in STATE_MUTEX behind diag_uploader (15r) without PTHREAD_PRIO_INHERIT, missing a 1 ms EtherCAT control tick.",
    filename: "robotics-servo-mutex.qnx.log"
  }),
  "automotive-nominal-baseline": Object.freeze({
    id: "automotive-nominal-baseline",
    title: "Automotive Gateway — Nominal Real-Time Baseline",
    domain: "Automotive TSN Gateway",
    targetArch: "x86_64",
    qnxVersion: "8.0.0",
    expectedSeverity: "NOMINAL",
    description:
      "Healthy QNX 8.0 gateway baseline with 18–44 us MsgSend/MsgReceive round-trips and zero scheduling or slog2 faults.",
    filename: "automotive-nominal-baseline.qnx.log"
  })
});

function countLines(text) {
  if (!text) {
    return 0;
  }
  return text.split(/\r?\n/).length;
}

/**
 * List metadata and file stats for all allowlisted sample capture fixtures.
 */
export function listSampleCaptures() {
  return Object.values(SAMPLE_CAPTURE_CATALOG).map((entry) => {
    const filePath = path.resolve(FIXTURES_DIR, entry.filename);
    const rawText = fs.readFileSync(filePath, "utf8");
    return {
      ...entry,
      bytes: Buffer.byteLength(rawText, "utf8"),
      lineCount: countLines(rawText)
    };
  });
}

/**
 * Load a built-in capture fixture strictly by allowlisted sampleId.
 * Returns null if sampleId is unknown or attempts traversal.
 */
export function loadSampleCaptureById(sampleId) {
  if (typeof sampleId !== "string" || !Object.hasOwn(SAMPLE_CAPTURE_CATALOG, sampleId)) {
    return null;
  }
  const entry = SAMPLE_CAPTURE_CATALOG[sampleId];
  const filePath = path.resolve(FIXTURES_DIR, entry.filename);
  const rawText = fs.readFileSync(filePath, "utf8");

  return {
    sample: {
      ...entry,
      bytes: Buffer.byteLength(rawText, "utf8"),
      lineCount: countLines(rawText)
    },
    rawText
  };
}
