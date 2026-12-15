export const ALLOWED_COMMANDS = Object.freeze([
  "INJECT_PRIORITY_INVERSION",
  "INJECT_MUTEX_CONTENTION",
  "INJECT_DEADLINE_OVERRUN",
  "RESET"
]);

export const ALLOWED_MODES = Object.freeze([
  "NORMAL",
  "PRIORITY_INVERSION",
  "MUTEX_CONTENTION",
  "DEADLINE_OVERRUN"
]);

export const ALLOWED_QNX_STATES = Object.freeze([
  "STATE_RUNNING",
  "STATE_READY",
  "STATE_RECEIVE",
  "STATE_REPLY",
  "STATE_SEND",
  "STATE_MUTEX",
  "STATE_NANOSLEEP"
]);

const ALLOWED_COMMAND_SET = new Set(ALLOWED_COMMANDS);
const ALLOWED_MODE_SET = new Set(ALLOWED_MODES);
const ALLOWED_STATE_SET = new Set(ALLOWED_QNX_STATES);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    return false;
  }
  const keys = Object.getOwnPropertyNames(value);
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) {
      return false;
    }
  }
  return true;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function validateThread(thread) {
  if (!isPlainObject(thread)) {
    return null;
  }
  if (
    !isNonNegativeInt(thread.pid) ||
    !isNonNegativeInt(thread.tid) ||
    !isNonEmptyString(thread.name) ||
    !isNonEmptyString(thread.policy) ||
    !isFiniteNumber(thread.basePriority) ||
    !isFiniteNumber(thread.effectivePriority) ||
    typeof thread.priorityBoosted !== "boolean" ||
    !ALLOWED_STATE_SET.has(thread.state) ||
    !(thread.blockedOnPid === null || isNonNegativeInt(thread.blockedOnPid)) ||
    !isNonNegativeInt(thread.cpuCore) ||
    !isFiniteNumber(thread.cpuPercent) ||
    !isFiniteNumber(thread.stackUsedKb)
  ) {
    return null;
  }

  return {
    pid: thread.pid,
    tid: thread.tid,
    name: thread.name,
    policy: thread.policy,
    basePriority: thread.basePriority,
    effectivePriority: thread.effectivePriority,
    priorityBoosted: thread.priorityBoosted,
    state: thread.state,
    blockedOnPid: thread.blockedOnPid,
    cpuCore: thread.cpuCore,
    cpuPercent: thread.cpuPercent,
    stackUsedKb: thread.stackUsedKb
  };
}

function validateIpcLink(link) {
  if (!isPlainObject(link)) {
    return null;
  }
  if (
    !isNonEmptyString(link.id) ||
    !isNonNegativeInt(link.fromPid) ||
    !isNonNegativeInt(link.toPid) ||
    !isNonEmptyString(link.channel) ||
    !isNonEmptyString(link.mechanism) ||
    !isFiniteNumber(link.latencyUs) ||
    link.latencyUs < 0 ||
    !isFiniteNumber(link.jitterUs) ||
    link.jitterUs < 0 ||
    !isFiniteNumber(link.msgRatePerSec) ||
    link.msgRatePerSec < 0 ||
    !isNonEmptyString(link.status)
  ) {
    return null;
  }

  return {
    id: link.id,
    fromPid: link.fromPid,
    toPid: link.toPid,
    channel: link.channel,
    mechanism: link.mechanism,
    latencyUs: link.latencyUs,
    jitterUs: link.jitterUs,
    msgRatePerSec: link.msgRatePerSec,
    status: link.status
  };
}

function validateAlert(alert) {
  if (!isPlainObject(alert)) {
    return null;
  }
  if (
    !isNonEmptyString(alert.id) ||
    !isNonEmptyString(alert.severity) ||
    !isNonEmptyString(alert.code) ||
    !isNonEmptyString(alert.title) ||
    !isNonEmptyString(alert.detail) ||
    !Array.isArray(alert.affectedPids) ||
    !alert.affectedPids.every(isNonNegativeInt) ||
    !isNonEmptyString(alert.remediation) ||
    !isNonEmptyString(alert.timestamp)
  ) {
    return null;
  }

  return {
    id: alert.id,
    severity: alert.severity,
    code: alert.code,
    title: alert.title,
    detail: alert.detail,
    affectedPids: [...alert.affectedPids],
    remediation: alert.remediation,
    timestamp: alert.timestamp
  };
}

function validateMetrics(metrics) {
  if (!isPlainObject(metrics)) {
    return null;
  }
  if (
    !isFiniteNumber(metrics.p50LatencyUs) ||
    !isFiniteNumber(metrics.p95LatencyUs) ||
    !isFiniteNumber(metrics.p99LatencyUs) ||
    !isFiniteNumber(metrics.maxLatencyUs) ||
    !isFiniteNumber(metrics.contextSwitchesPerSec) ||
    !isFiniteNumber(metrics.cpuLoadAvg)
  ) {
    return null;
  }

  return {
    p50LatencyUs: metrics.p50LatencyUs,
    p95LatencyUs: metrics.p95LatencyUs,
    p99LatencyUs: metrics.p99LatencyUs,
    maxLatencyUs: metrics.maxLatencyUs,
    contextSwitchesPerSec: metrics.contextSwitchesPerSec,
    cpuLoadAvg: metrics.cpuLoadAvg
  };
}

/**
 * Validates outgoing control commands against strict allowlist.
 */
export function validateOutgoingCommand(action) {
  return typeof action === "string" && ALLOWED_COMMAND_SET.has(action);
}

/**
 * Zero-trust parser and validator for incoming WebSocket JSON messages.
 * Never throws and never mutates prototypes.
 */
export function parseServerMessage(rawData) {
  if (typeof rawData !== "string") {
    return { kind: "invalid", reason: "Payload must be a JSON string." };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return { kind: "invalid", reason: "Malformed JSON payload." };
  }

  if (!isPlainObject(parsed)) {
    return { kind: "invalid", reason: "Payload must be a safe plain JSON object." };
  }

  // Structured server feedback message ({ ok: boolean, errorCode?, message? })
  if (typeof parsed.ok === "boolean") {
    const payload = {
      ok: parsed.ok,
      errorCode: typeof parsed.errorCode === "string" ? parsed.errorCode : undefined,
      message: typeof parsed.message === "string" ? parsed.message : undefined
    };
    if (!parsed.ok && !payload.errorCode && !payload.message) {
      return { kind: "invalid", reason: "Error feedback missing errorCode or message." };
    }
    return { kind: "feedback", payload };
  }

  // Telemetry frame validation
  if (
    !isNonEmptyString(parsed.timestamp) ||
    !isNonNegativeInt(parsed.sequenceId) ||
    !isNonEmptyString(parsed.nodeName) ||
    !isNonEmptyString(parsed.qnxVersion) ||
    !ALLOWED_MODE_SET.has(parsed.mode)
  ) {
    return { kind: "invalid", reason: "Missing or invalid top-level telemetry frame fields." };
  }

  const modeElapsedMs =
    parsed.modeElapsedMs === undefined ? 0 : parsed.modeElapsedMs;
  if (!isFiniteNumber(modeElapsedMs) || modeElapsedMs < 0) {
    return { kind: "invalid", reason: "Invalid modeElapsedMs value." };
  }

  if (parsed.arch !== undefined && !isNonEmptyString(parsed.arch)) {
    return { kind: "invalid", reason: "Invalid arch value." };
  }
  if (parsed.cpuCores !== undefined && (!isNonNegativeInt(parsed.cpuCores) || parsed.cpuCores === 0)) {
    return { kind: "invalid", reason: "Invalid cpuCores value." };
  }

  if (!Array.isArray(parsed.threads)) {
    return { kind: "invalid", reason: "Missing threads array." };
  }
  const threads = [];
  for (const item of parsed.threads) {
    const validated = validateThread(item);
    if (!validated) {
      return { kind: "invalid", reason: "Invalid thread entry in telemetry frame." };
    }
    threads.push(validated);
  }

  if (!Array.isArray(parsed.ipcLinks)) {
    return { kind: "invalid", reason: "Missing ipcLinks array." };
  }
  const ipcLinks = [];
  for (const item of parsed.ipcLinks) {
    const validated = validateIpcLink(item);
    if (!validated) {
      return { kind: "invalid", reason: "Invalid ipcLink entry in telemetry frame." };
    }
    ipcLinks.push(validated);
  }

  if (!Array.isArray(parsed.alerts)) {
    return { kind: "invalid", reason: "Missing alerts array." };
  }
  const alerts = [];
  for (const item of parsed.alerts) {
    const validated = validateAlert(item);
    if (!validated) {
      return { kind: "invalid", reason: "Invalid alert entry in telemetry frame." };
    }
    alerts.push(validated);
  }

  const metrics = validateMetrics(parsed.metrics);
  if (!metrics) {
    return { kind: "invalid", reason: "Missing or invalid metrics object." };
  }

  return {
    kind: "frame",
    frame: {
      timestamp: parsed.timestamp,
      sequenceId: parsed.sequenceId,
      nodeName: parsed.nodeName,
      arch: parsed.arch ?? "x86_64",
      cpuCores: parsed.cpuCores ?? 4,
      qnxVersion: parsed.qnxVersion,
      mode: parsed.mode,
      modeElapsedMs,
      threads,
      ipcLinks,
      alerts,
      metrics
    }
  };
}
