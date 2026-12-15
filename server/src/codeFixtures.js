import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const CODE_SAMPLES_DIR = path.resolve(MODULE_DIR, "../../fixtures/code-samples");

/**
 * Frozen allowlist catalog of built-in C reference samples.
 * Prevents path traversal by mapping only static IDs to fixed filenames.
 */
export const SAMPLE_CODE_CATALOG = Object.freeze({
  "linux-lidar-daemon": Object.freeze({
    id: "linux-lidar-daemon",
    title: "Linux LiDAR Sensor Daemon (POSIX Porting Target)",
    domain: "Autonomous Perception",
    sourcePlatform: "Linux (glibc)",
    targetArch: "x86_64",
    expectedGrade: "BLOCKED",
    description:
      "Linux C daemon using epoll_create1, timerfd_create, inotify_init, fork() with pthreads, strcpy(), and printf().",
    filename: "linux-lidar-daemon.c"
  }),
  "qnx-brake-ipc-buggy": Object.freeze({
    id: "qnx-brake-ipc-buggy",
    title: "QNX Brake Controller (Real-Time Anti-Patterns)",
    domain: "Automotive ADAS Braking",
    sourcePlatform: "QNX Neutrino (Buggy)",
    targetArch: "x86_64",
    expectedGrade: "BLOCKED",
    description:
      "Braking controller containing _NTO_CHF_FIXED_PRIORITY, unbounded MsgSend(), non-PI mutex, loop malloc(), usleep(), and sprintf().",
    filename: "qnx-brake-ipc-buggy.c"
  }),
  "qnx-clean-resmgr": Object.freeze({
    id: "qnx-clean-resmgr",
    title: "QNX 8.0 Clean Real-Time IPC Module",
    domain: "Safety-Critical Control",
    sourcePlatform: "QNX SDP 8.0.0",
    targetArch: "aarch64",
    expectedGrade: "READY",
    description:
      "Reference QNX 8.0 C module using ChannelCreate(0), TimerTimeout() + MsgSend(), PTHREAD_PRIO_INHERIT, clock_nanosleep(), snprintf(), and slog2f().",
    filename: "qnx-clean-resmgr.c"
  })
});

function countLines(text) {
  if (!text) {
    return 0;
  }
  return text.split(/\r?\n/).length;
}

/**
 * List metadata and file sizes for all allowlisted C sample files.
 */
export function listSampleCodeFiles() {
  return Object.values(SAMPLE_CODE_CATALOG).map((entry) => {
    const filePath = path.resolve(CODE_SAMPLES_DIR, entry.filename);
    const rawCode = fs.readFileSync(filePath, "utf8");
    return {
      ...entry,
      bytes: Buffer.byteLength(rawCode, "utf8"),
      lineCount: countLines(rawCode)
    };
  });
}

/**
 * Load a built-in C sample strictly by allowlisted sampleId.
 * Returns null if sampleId is unknown or attempts traversal.
 */
export function loadSampleCodeById(sampleId) {
  if (typeof sampleId !== "string" || !Object.hasOwn(SAMPLE_CODE_CATALOG, sampleId)) {
    return null;
  }
  const entry = SAMPLE_CODE_CATALOG[sampleId];
  const filePath = path.resolve(CODE_SAMPLES_DIR, entry.filename);
  const rawCode = fs.readFileSync(filePath, "utf8");

  return {
    sample: {
      ...entry,
      bytes: Buffer.byteLength(rawCode, "utf8"),
      lineCount: countLines(rawCode)
    },
    rawCode
  };
}
