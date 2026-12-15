import path from "node:path";

export const MAX_CAPTURE_BYTES = 1_500_000;
export const MAX_CAPTURE_LINES = 25_000;
export const ALLOWED_FILE_EXTENSIONS = Object.freeze([
  ".log",
  ".txt",
  ".out",
  ".trace"
]);

const ALLOWED_EXTENSION_SET = new Set(ALLOWED_FILE_EXTENSIONS);
const ALLOWED_FORMAT_HINTS = new Set(["auto", "pidin", "traceprinter", "slog2info"]);

const POLICY_BY_SUFFIX = Object.freeze({
  f: "SCHED_FIFO",
  r: "SCHED_RR",
  s: "SCHED_SPORADIC",
  o: "SCHED_OTHER"
});

const KNOWN_STATES = new Set([
  "RUNNING",
  "READY",
  "RECEIVE",
  "REPLY",
  "SEND",
  "MUTEX",
  "NANOSLEEP",
  "STATE_RUNNING",
  "STATE_READY",
  "STATE_RECEIVE",
  "STATE_REPLY",
  "STATE_SEND",
  "STATE_MUTEX",
  "STATE_NANOSLEEP"
]);

function invalidInput(message) {
  return {
    ok: false,
    errorCode: "INVALID_CAPTURE",
    message
  };
}

/**
 * Zero-trust validation for user-uploaded or pasted QNX capture payloads.
 */
export function validateCaptureInput({
  filename,
  content,
  formatHint = "auto"
} = {}) {
  if (typeof content !== "string" || content.trim().length === 0) {
    return invalidInput("Capture content must be a non-empty UTF-8 string.");
  }

  if (content.includes("\0")) {
    return invalidInput("Binary or null-byte payloads are not permitted.");
  }

  const byteLength = Buffer.byteLength(content, "utf8");
  if (byteLength > MAX_CAPTURE_BYTES) {
    return invalidInput(
      `Capture content exceeds maximum ${MAX_CAPTURE_BYTES} byte limit.`
    );
  }

  let lineCount = 1;
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) {
      lineCount += 1;
      if (lineCount > MAX_CAPTURE_LINES) {
        return invalidInput(
          `Capture content exceeds maximum ${MAX_CAPTURE_LINES} line limit.`
        );
      }
    }
  }

  if (formatHint !== undefined) {
    if (typeof formatHint !== "string" || !ALLOWED_FORMAT_HINTS.has(formatHint)) {
      return invalidInput(
        "formatHint must be one of: auto, pidin, traceprinter, slog2info."
      );
    }
  }

  let sanitizedFilename = "pasted-capture.log";
  if (filename !== undefined && filename !== "") {
    if (typeof filename !== "string") {
      return invalidInput("filename must be a string.");
    }
    const trimmedName = filename.trim();
    if (trimmedName.length === 0 || trimmedName.length > 120) {
      return invalidInput("filename length must be between 1 and 120 characters.");
    }
    if (
      trimmedName.includes("/") ||
      trimmedName.includes("\\") ||
      trimmedName.includes("..") ||
      trimmedName.includes("\0")
    ) {
      return invalidInput("filename must not contain path separators or traversal.");
    }
    const ext = path.extname(trimmedName).toLowerCase();
    if (!ALLOWED_EXTENSION_SET.has(ext)) {
      return invalidInput(
        `Unsupported file extension '${ext || "(none)"}'. Allowed: ${ALLOWED_FILE_EXTENSIONS.join(", ")}.`
      );
    }
    sanitizedFilename = trimmedName;
  }

  return {
    ok: true,
    filename: sanitizedFilename,
    formatHint: formatHint ?? "auto"
  };
}

function normalizeState(rawState) {
  if (!rawState) {
    return "STATE_READY";
  }
  const upper = rawState.toUpperCase();
  if (upper.startsWith("STATE_")) {
    return upper;
  }
  return `STATE_${upper}`;
}

function parsePrioToken(token) {
  if (!token || typeof token !== "string") {
    return null;
  }
  const arrowIdx = token.indexOf("->");
  if (arrowIdx !== -1) {
    const left = parseSinglePrio(token.slice(0, arrowIdx));
    const right = parseSinglePrio(token.slice(arrowIdx + 2));
    if (!left || !right) {
      return null;
    }
    return {
      policy: right.policy || left.policy,
      basePriority: left.priority,
      effectivePriority: right.priority,
      priorityBoosted: right.priority > left.priority
    };
  }

  const single = parseSinglePrio(token);
  if (!single) {
    return null;
  }
  return {
    policy: single.policy,
    basePriority: single.priority,
    effectivePriority: single.priority,
    priorityBoosted: false
  };
}

function parseSinglePrio(part) {
  if (!part) {
    return null;
  }
  const lower = part.toLowerCase();
  const lastChar = lower[lower.length - 1];
  let numStr = lower;
  let policy = "SCHED_FIFO";

  if (Object.hasOwn(POLICY_BY_SUFFIX, lastChar)) {
    policy = POLICY_BY_SUFFIX[lastChar];
    numStr = lower.slice(0, -1);
  }

  if (numStr.length === 0) {
    return null;
  }
  for (let i = 0; i < numStr.length; i += 1) {
    const code = numStr.charCodeAt(i);
    if (code < 48 || code > 57) {
      return null;
    }
  }
  const priority = Number.parseInt(numStr, 10);
  if (!Number.isFinite(priority) || priority < 0 || priority > 255) {
    return null;
  }
  return { priority, policy };
}

function parseIntStrict(str) {
  if (!str || typeof str !== "string") {
    return null;
  }
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    if (c < 48 || c > 57) {
      return null;
    }
  }
  const val = Number.parseInt(str, 10);
  return Number.isFinite(val) ? val : null;
}

function splitWhitespaceTokens(line) {
  const tokens = [];
  let start = -1;
  for (let i = 0; i <= line.length; i += 1) {
    const ch = i < line.length ? line.charCodeAt(i) : 32;
    const isWs = ch === 32 || ch === 9;
    if (!isWs && start === -1) {
      start = i;
    } else if (isWs && start !== -1) {
      tokens.push(line.slice(start, i));
      start = -1;
    }
  }
  return tokens;
}

function parsePidinLine(line) {
  const tokens = splitWhitespaceTokens(line);
  if (tokens.length < 5) {
    return null;
  }
  // Header row check
  if (tokens[0].toLowerCase() === "pid" && tokens[1].toLowerCase() === "tid") {
    return null;
  }

  const pid = parseIntStrict(tokens[0]);
  const tid = parseIntStrict(tokens[1]);
  if (pid === null || tid === null) {
    return null;
  }

  const name = tokens[2];
  const prioInfo = parsePrioToken(tokens[3]);
  const rawState = tokens[4].toUpperCase();
  if (!prioInfo || !KNOWN_STATES.has(rawState)) {
    return null;
  }

  let blockedOnPid = null;
  if (tokens.length >= 6) {
    const rawBlock = tokens[5].split(":")[0];
    const parsedBlock = parseIntStrict(rawBlock);
    if (parsedBlock !== null) {
      blockedOnPid = parsedBlock;
    }
  }

  return {
    pid,
    tid,
    name,
    policy: prioInfo.policy,
    basePriority: prioInfo.basePriority,
    effectivePriority: prioInfo.effectivePriority,
    priorityBoosted: prioInfo.priorityBoosted,
    state: normalizeState(rawState),
    blockedOnPid
  };
}

function parseTraceTimestampUs(tokens) {
  if (tokens.length === 0) {
    return null;
  }
  const first = tokens[0];
  if (first.startsWith("t:")) {
    const raw = first.slice(2).replace(/us$/i, "");
    const val = parseIntStrict(raw);
    return val;
  }
  if (first.toLowerCase().endsWith("us")) {
    return parseIntStrict(first.slice(0, -2));
  }
  return null;
}

function parseTraceprinterLine(line, index) {
  const tokens = splitWhitespaceTokens(line);
  if (tokens.length < 4) {
    return null;
  }

  const timestampUs = parseTraceTimestampUs(tokens);
  if (timestampUs === null) {
    return null;
  }

  let cursor = 1;
  if (tokens[cursor] && tokens[cursor].toLowerCase() === "us") {
    cursor += 1;
  }

  let cpu = 0;
  if (tokens[cursor] && tokens[cursor].toUpperCase().startsWith("CPU:")) {
    const parsedCpu = parseIntStrict(tokens[cursor].slice(4));
    if (parsedCpu !== null) {
      cpu = parsedCpu;
    }
    cursor += 1;
  }

  if (cursor + 1 >= tokens.length) {
    return null;
  }

  const eventClass = tokens[cursor].toUpperCase();
  const eventType = tokens[cursor + 1].toUpperCase();
  cursor += 2;

  let pid = null;
  let tid = 1;
  let targetPid = null;
  let blockedOnPid = null;
  let latencyUs = null;
  let oldPrio = null;
  let newPrio = null;
  let reason = "";
  let status = "";

  for (let i = cursor; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const colon = tok.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    const k = tok.slice(0, colon).toLowerCase();
    const v = tok.slice(colon + 1);
    if (k === "pid") {
      pid = parseIntStrict(v);
    } else if (k === "tid") {
      tid = parseIntStrict(v) ?? 1;
    } else if (k === "target_pid" || k === "holder_pid") {
      targetPid = parseIntStrict(v);
    } else if (k === "blocked_on_pid") {
      blockedOnPid = parseIntStrict(v);
    } else if (k === "latency_us") {
      latencyUs = parseIntStrict(v);
    } else if (k === "old_prio") {
      oldPrio = parseIntStrict(v);
    } else if (k === "new_prio") {
      newPrio = parseIntStrict(v);
    } else if (k === "reason") {
      reason = v;
    } else if (k === "status") {
      status = v;
    }
  }

  let severity = "info";
  if (
    (latencyUs !== null && latencyUs >= 2000) ||
    eventType === "SCHED_DEADLINE" ||
    reason === "PRIO_INVERSION"
  ) {
    severity = "critical";
  } else if (
    (latencyUs !== null && latencyUs >= 200) ||
    eventType === "THPRI_CHANGE" ||
    eventType === "THMUTEX"
  ) {
    severity = "warning";
  }

  const parts = [`${eventClass}/${eventType}`];
  if (pid !== null) {
    parts.push(`pid ${pid}`);
  }
  if (targetPid !== null) {
    parts.push(`-> pid ${targetPid}`);
  } else if (blockedOnPid !== null) {
    parts.push(`blocked on pid ${blockedOnPid}`);
  }
  if (oldPrio !== null && newPrio !== null) {
    parts.push(`prio ${oldPrio}->${newPrio}`);
  }
  if (latencyUs !== null) {
    parts.push(`${latencyUs} us`);
  }
  if (reason) {
    parts.push(`(${reason})`);
  } else if (status) {
    parts.push(`[${status}]`);
  }

  return {
    id: `trace-${index}`,
    index,
    timestampUs,
    relativeMs: 0,
    cpu,
    source: "traceprinter",
    eventClass,
    eventType,
    pid,
    tid,
    targetPid,
    blockedOnPid,
    latencyUs,
    oldPrio,
    newPrio,
    severity,
    summary: parts.join(" "),
    rawLine: line
  };
}

const MONTHS = Object.freeze({
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11
});

function parseTimeHmsMsToUs(timeStr) {
  // Expected: HH:MM:SS.mmm
  const parts = timeStr.split(":");
  if (parts.length !== 3) {
    return null;
  }
  const hh = parseIntStrict(parts[0]);
  const mm = parseIntStrict(parts[1]);
  const secParts = parts[2].split(".");
  const ss = parseIntStrict(secParts[0]);
  const ms = secParts.length > 1 ? parseIntStrict(secParts[1].slice(0, 3).padEnd(3, "0")) : 0;
  if (hh === null || mm === null || ss === null || ms === null) {
    return null;
  }
  return ((hh * 3600 + mm * 60 + ss) * 1000 + ms) * 1000;
}

function mapSlogLevelToSeverity(level) {
  if (level <= 2) {
    return "critical";
  }
  if (level === 3) {
    return "warning";
  }
  return "info";
}

function parseSlog2Line(line, index) {
  const tokens = splitWhitespaceTokens(line);
  if (tokens.length < 7) {
    return null;
  }

  let timestampStr = "";
  let timestampUs = null;
  let procIdx = 0;

  if (Object.hasOwn(MONTHS, tokens[0])) {
    const day = parseIntStrict(tokens[1]);
    const timeUs = parseTimeHmsMsToUs(tokens[2]);
    if (day === null || timeUs === null) {
      return null;
    }
    timestampStr = `${tokens[0]} ${tokens[1]} ${tokens[2]}`;
    timestampUs = day * 86_400_000_000 + timeUs;
    procIdx = 3;
  } else if (tokens[0].includes("T")) {
    const parsedMs = Date.parse(tokens[0]);
    if (Number.isNaN(parsedMs)) {
      return null;
    }
    timestampStr = tokens[0];
    timestampUs = parsedMs * 1000;
    procIdx = 1;
  } else {
    return null;
  }

  if (procIdx + 3 >= tokens.length) {
    return null;
  }

  const procToken = tokens[procIdx];
  const dotIdx = procToken.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === procToken.length - 1) {
    return null;
  }
  const processName = procToken.slice(0, dotIdx);
  const pid = parseIntStrict(procToken.slice(dotIdx + 1));
  if (pid === null) {
    return null;
  }

  const bufferName = tokens[procIdx + 1].replace(/\*$/, "");
  const slogLevel = parseIntStrict(tokens[procIdx + 2]);
  if (slogLevel === null || slogLevel < 0 || slogLevel > 7) {
    return null;
  }

  const summary = tokens.slice(procIdx + 3).join(" ");
  const severity = mapSlogLevelToSeverity(slogLevel);

  return {
    id: `slog-${index}`,
    index,
    timestampStr,
    timestampUs,
    relativeMs: 0,
    source: "slog2info",
    processName,
    pid,
    bufferName,
    slogLevel,
    severity,
    summary,
    rawLine: line
  };
}

function detectSectionHeader(trimmedLine) {
  if (!trimmedLine.startsWith("===") || !trimmedLine.endsWith("===")) {
    return null;
  }
  const inner = trimmedLine.slice(3, -3).trim().toLowerCase();
  if (inner === "pidin" || inner === "traceprinter" || inner === "slog2info") {
    return inner;
  }
  return null;
}

function runAnomalyDiagnostics(threads, timeline, slogEntries) {
  const anomalies = [];
  const threadByPid = new Map(threads.map((t) => [t.pid, t]));

  // 1. Priority Inversion detection
  for (const t of threads) {
    if (t.state === "STATE_REPLY" && t.blockedOnPid !== null) {
      const target = threadByPid.get(t.blockedOnPid);
      if (
        (t.basePriority >= 40 || t.effectivePriority >= 40) &&
        (!target || target.basePriority < t.basePriority)
      ) {
        anomalies.push({
          id: `anom-prio-inv-${t.pid}`,
          code: "QNX_CAPTURE_PRIO_INV",
          severity: "critical",
          title: `Priority Inversion: ${t.name} (pid ${t.pid}) blocked on ${target ? target.name : `pid ${t.blockedOnPid}`}`,
          detail: `High-priority thread ${t.name} (${t.basePriority}) is stalled in STATE_REPLY awaiting lower-priority ${target ? `${target.name} (${target.basePriority})` : `pid ${t.blockedOnPid}`}.`,
          affectedPids: target ? [t.pid, target.pid] : [t.pid, t.blockedOnPid],
          remediation:
            "Ensure ChannelCreate() omits _NTO_CHF_FIXED_PRIORITY so MsgSend() propagates sender priority, and configure worker mutexes with PTHREAD_PRIO_INHERIT.",
          timestampUs: null,
          relativeMs: 0
        });
      }
    }
  }

  // High-latency IPC event detection when pidin snapshot did not capture STATE_REPLY directly
  if (!anomalies.some((a) => a.code === "QNX_CAPTURE_PRIO_INV")) {
    const spikeEvent = timeline.find(
      (ev) =>
        ev.eventClass === "COMMUNICATION" &&
        ev.latencyUs !== null &&
        ev.latencyUs > 2000
    );
    if (spikeEvent) {
      const affected = [spikeEvent.pid, spikeEvent.targetPid].filter(
        (p) => p !== null
      );
      anomalies.push({
        id: `anom-prio-inv-ev-${spikeEvent.index}`,
        code: "QNX_CAPTURE_PRIO_INV",
        severity: "critical",
        title: `IPC Latency Spike (${spikeEvent.latencyUs} us) on ${spikeEvent.eventType}`,
        detail: `${spikeEvent.summary} exceeded real-time 2000 us threshold.`,
        affectedPids: affected,
        remediation:
          "Inspect ChannelCreate() priority inheritance flags and preempting medium-priority threads.",
        timestampUs: spikeEvent.timestampUs,
        relativeMs: spikeEvent.relativeMs
      });
    }
  }

  // 2. Priority Inheritance Boost detection
  const boostedThreads = threads.filter((t) => t.priorityBoosted);
  const prioChangeEvents = timeline.filter(
    (ev) =>
      ev.eventType === "THPRI_CHANGE" &&
      ev.oldPrio !== null &&
      ev.newPrio !== null &&
      ev.newPrio > ev.oldPrio
  );
  if (boostedThreads.length > 0 || prioChangeEvents.length > 0) {
    const pids = new Set([
      ...boostedThreads.map((t) => t.pid),
      ...prioChangeEvents.map((e) => e.pid).filter((p) => p !== null)
    ]);
    const ev = prioChangeEvents[0] ?? null;
    const bt = boostedThreads[0] ?? null;
    anomalies.push({
      id: "anom-prio-boost",
      code: "QNX_CAPTURE_PRIO_BOOST",
      severity: "boosted",
      title: bt
        ? `QNX Priority Inheritance Boost Observed on ${bt.name} (${bt.basePriority} -> ${bt.effectivePriority})`
        : `QNX Priority Inheritance Boost Observed (${ev.oldPrio} -> ${ev.newPrio})`,
      detail:
        "Neutrino kernel elevated server thread priority via MsgSend/MsgReceive inheritance to drain blocked high-priority work.",
      affectedPids: Array.from(pids),
      remediation:
        "Verify resource manager work completes promptly once boosted and avoid blocking inside low-priority disk/network calls.",
      timestampUs: ev?.timestampUs ?? null,
      relativeMs: ev?.relativeMs ?? 0
    });
  }

  // 3. Mutex Contention detection
  const mutexThreads = threads.filter((t) => t.state === "STATE_MUTEX");
  const mutexEvents = timeline.filter(
    (ev) =>
      ev.eventType === "THMUTEX" ||
      ev.eventType === "SCHED_DEADLINE" ||
      (ev.eventType === "SYNC_MUTEX_UNLK" && ev.latencyUs !== null && ev.latencyUs >= 500)
  );
  if (mutexThreads.length > 0 || mutexEvents.length > 0) {
    const pids = new Set();
    for (const t of mutexThreads) {
      pids.add(t.pid);
      if (t.blockedOnPid !== null) {
        pids.add(t.blockedOnPid);
      }
    }
    for (const ev of mutexEvents) {
      if (ev.pid !== null) {
        pids.add(ev.pid);
      }
      if (ev.blockedOnPid !== null) {
        pids.add(ev.blockedOnPid);
      }
    }
    const maxMutexLatency = mutexEvents.reduce(
      (max, e) => Math.max(max, e.latencyUs ?? 0),
      0
    );
    const isCritical =
      maxMutexLatency >= 2000 ||
      mutexThreads.some((t) => t.basePriority >= 40);
    const firstEv = mutexEvents[0] ?? null;
    const firstThread = mutexThreads[0] ?? null;

    anomalies.push({
      id: "anom-mutex-wait",
      code: "QNX_CAPTURE_MUTEX_WAIT",
      severity: isCritical ? "critical" : "warning",
      title: firstThread
        ? `Mutex Contention: ${firstThread.name} (pid ${firstThread.pid}) stalled in STATE_MUTEX`
        : "Mutex Contention / Deadline Stall Detected in Kernel Trace",
      detail: `Real-time execution stalled on shared mutex (${maxMutexLatency > 0 ? `${maxMutexLatency} us wait` : "contended holder"}) without priority inheritance protocol.`,
      affectedPids: Array.from(pids),
      remediation:
        "Initialize shared locks with pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT) or decouple telemetry with a lock-free ringbuffer.",
      timestampUs: firstEv?.timestampUs ?? null,
      relativeMs: firstEv?.relativeMs ?? 0
    });
  }

  // 4. slog2info fault entries (level <= 3)
  const faultSlogs = slogEntries.filter((s) => s.slogLevel <= 3);
  if (faultSlogs.length > 0) {
    const hasCritical = faultSlogs.some((s) => s.slogLevel <= 2);
    const pids = Array.from(new Set(faultSlogs.map((s) => s.pid)));
    const firstFault = faultSlogs[0];
    anomalies.push({
      id: "anom-slog-fault",
      code: "QNX_CAPTURE_SLOG_FAULT",
      severity: hasCritical ? "critical" : "warning",
      title: `${faultSlogs.length} Fault Record${faultSlogs.length > 1 ? "s" : ""} Logged in slog2info`,
      detail: firstFault.summary,
      affectedPids: pids,
      remediation:
        "Correlate slog2info fault timestamps with traceprinter events to isolate the root scheduling or IPC bottleneck.",
      timestampUs: firstFault.timestampUs,
      relativeMs: firstFault.relativeMs
    });
  }

  return anomalies;
}

/**
 * Linear-time, ReDoS-safe QNX 8.0 CLI capture parser for pidin, traceprinter, and slog2info.
 */
export function parseQnxCapture(
  rawText,
  { filename = "pasted-capture.log", formatHint = "auto" } = {}
) {
  const lines = String(rawText ?? "").split(/\r?\n/);
  let currentSection = formatHint === "auto" ? null : formatHint;

  const threads = [];
  const timeline = [];
  const slogEntries = [];
  const detectedSet = new Set();

  let parsedLines = 0;
  let ignoredLines = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      ignoredLines += 1;
      continue;
    }

    const section = detectSectionHeader(trimmed);
    if (section !== null) {
      currentSection = section;
      parsedLines += 1;
      continue;
    }

    let matched = false;

    if (currentSection === "pidin" || currentSection === null) {
      const thread = parsePidinLine(trimmed);
      if (thread) {
        threads.push(thread);
        detectedSet.add("pidin");
        parsedLines += 1;
        matched = true;
      }
    }

    if (!matched && (currentSection === "traceprinter" || currentSection === null)) {
      const ev = parseTraceprinterLine(trimmed, timeline.length + 1);
      if (ev) {
        timeline.push(ev);
        detectedSet.add("traceprinter");
        parsedLines += 1;
        matched = true;
      }
    }

    if (!matched && (currentSection === "slog2info" || currentSection === null)) {
      const slog = parseSlog2Line(trimmed, slogEntries.length + 1);
      if (slog) {
        slogEntries.push(slog);
        detectedSet.add("slog2info");
        parsedLines += 1;
        matched = true;
      }
    }

    if (!matched) {
      ignoredLines += 1;
    }
  }

  // Sort chronologically and compute relativeMs starting at 0
  timeline.sort((a, b) => a.timestampUs - b.timestampUs);
  let durationMs = 0;
  let peakLatencyUs = 0;

  if (timeline.length > 0) {
    const baseUs = timeline[0].timestampUs;
    const endUs = timeline[timeline.length - 1].timestampUs;
    durationMs = Math.round(((endUs - baseUs) / 1000) * 10) / 10;
    for (const ev of timeline) {
      ev.relativeMs = Math.round(((ev.timestampUs - baseUs) / 1000) * 10) / 10;
      if (ev.latencyUs !== null && ev.latencyUs > peakLatencyUs) {
        peakLatencyUs = ev.latencyUs;
      }
    }
  }

  slogEntries.sort((a, b) => a.timestampUs - b.timestampUs);
  if (slogEntries.length > 0) {
    const slogBaseUs = slogEntries[0].timestampUs;
    const slogEndUs = slogEntries[slogEntries.length - 1].timestampUs;
    if (timeline.length === 0) {
      durationMs = Math.round(((slogEndUs - slogBaseUs) / 1000) * 10) / 10;
    }
    for (const entry of slogEntries) {
      entry.relativeMs = Math.round(((entry.timestampUs - slogBaseUs) / 1000) * 10) / 10;
    }
  }

  const anomalies = runAnomalyDiagnostics(threads, timeline, slogEntries);

  let healthStatus = "NOMINAL";
  if (anomalies.some((a) => a.severity === "critical")) {
    healthStatus = "CRITICAL";
  } else if (anomalies.some((a) => a.severity === "warning")) {
    healthStatus = "WARNING";
  }

  return {
    summary: {
      filename,
      detectedFormats: Array.from(detectedSet),
      totalLines: lines.length,
      parsedLines,
      ignoredLines,
      threadCount: threads.length,
      eventCount: timeline.length,
      slogCount: slogEntries.length,
      anomalyCount: anomalies.length,
      peakLatencyUs,
      durationMs,
      healthStatus
    },
    threads,
    timeline,
    slogEntries,
    anomalies
  };
}
