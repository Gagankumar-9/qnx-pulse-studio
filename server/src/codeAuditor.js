import path from "node:path";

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

const SEVERITY_PENALTY = Object.freeze({
  CRITICAL: 18,
  HIGH: 10,
  MEDIUM: 6,
  LOW: 2
});

export const QNX_AUDIT_RULES = Object.freeze([
  Object.freeze({
    id: "QNX_MIG_EPOLL",
    category: "LINUX_API_MIGRATION",
    severity: "CRITICAL",
    title: "Linux epoll API is unavailable on QNX Neutrino 8.0",
    qnxApiRef: "dispatch_create() / ionotify() / poll()",
    remediation:
      "Replace <sys/epoll.h> and epoll_* calls with QNX Resource Manager dispatch_create()/resmgr_attach(), ionotify(), or POSIX poll()."
  }),
  Object.freeze({
    id: "QNX_MIG_INOTIFY",
    category: "LINUX_API_MIGRATION",
    severity: "HIGH",
    title: "Linux inotify filesystem watch API is unsupported on QNX",
    qnxApiRef: "ionotify() / io_notify",
    remediation:
      "Replace <sys/inotify.h> and inotify_* calls with QNX ionotify() or a custom Resource Manager io_notify() handler."
  }),
  Object.freeze({
    id: "QNX_MIG_TIMERFD",
    category: "LINUX_API_MIGRATION",
    severity: "HIGH",
    title: "Linux timerfd/eventfd descriptors are unsupported on QNX 8.0",
    qnxApiRef: "timer_create(CLOCK_MONOTONIC) + SIGEV_PULSE_INIT",
    remediation:
      "Replace timerfd/eventfd with POSIX timer_create(CLOCK_MONOTONIC, &sigev, &tid) armed with SIGEV_PULSE_INIT and MsgReceivePulse()."
  }),
  Object.freeze({
    id: "QNX_MIG_FORK_MT",
    category: "LINUX_API_MIGRATION",
    severity: "CRITICAL",
    title: "fork() in a multithreaded process fails with ENOSYS on QNX Neutrino",
    qnxApiRef: "posix_spawn() / spawn()",
    remediation:
      "Replace fork() with posix_spawn() or QNX spawn() whenever pthread_* APIs are linked in the process."
  }),
  Object.freeze({
    id: "QNX_MIG_PRCTL",
    category: "LINUX_API_MIGRATION",
    severity: "MEDIUM",
    title: "Linux prctl() syscall is not available on QNX 8.0",
    qnxApiRef: "pthread_setname_np() / ThreadCtl()",
    remediation:
      "Replace <sys/prctl.h> / prctl() with POSIX pthread_setname_np() or QNX ThreadCtl()."
  }),
  Object.freeze({
    id: "QNX_IPC_FIXED_PRIO",
    category: "QNX_IPC_REALTIME",
    severity: "CRITICAL",
    title: "_NTO_CHF_FIXED_PRIORITY disables QNX priority inheritance on channel",
    qnxApiRef: "ChannelCreate(0) / _NTO_CHF_UNBLOCK",
    remediation:
      "Remove _NTO_CHF_FIXED_PRIORITY from ChannelCreate() so MsgSend() automatically propagates caller priority to the server."
  }),
  Object.freeze({
    id: "QNX_IPC_UNBOUNDED_MSGSEND",
    category: "QNX_IPC_REALTIME",
    severity: "HIGH",
    title: "Unbounded MsgSend() without TimerTimeout() risks indefinite IPC stall",
    qnxApiRef: "TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, ...)",
    remediation:
      "Arm TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, NULL, &timeout_ns, NULL) directly before MsgSend()/MsgSendv()."
  }),
  Object.freeze({
    id: "QNX_RT_MUTEX_NO_PI",
    category: "QNX_IPC_REALTIME",
    severity: "HIGH",
    title: "POSIX mutex initialized without PTHREAD_PRIO_INHERIT protocol",
    qnxApiRef: "pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT)",
    remediation:
      "Initialize mutexes via pthread_mutexattr_t with pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT) to prevent priority inversion."
  }),
  Object.freeze({
    id: "QNX_RT_HEAP_IN_LOOP",
    category: "QNX_IPC_REALTIME",
    severity: "MEDIUM",
    title: "Dynamic heap allocation inside control loop introduces jitter",
    qnxApiRef: "Static / pre-allocated object pool",
    remediation:
      "Move malloc()/calloc()/realloc() out of real-time while/for loops and use pre-allocated static or ringbuffer storage."
  }),
  Object.freeze({
    id: "QNX_RT_SLEEP_DRIFT",
    category: "QNX_IPC_REALTIME",
    severity: "MEDIUM",
    title: "Relative sleep()/usleep() accumulates periodic control-loop drift",
    qnxApiRef: "clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, NULL)",
    remediation:
      "Replace sleep()/usleep() with absolute-time clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, NULL)."
  }),
  Object.freeze({
    id: "QNX_SEC_UNSAFE_CSTR",
    category: "QNX_SAFETY_HYGIENE",
    severity: "CRITICAL",
    title: "Unbounded C string function risks stack/heap buffer overflow",
    qnxApiRef: "strlcpy() / strlcat() / snprintf()",
    remediation:
      "Replace strcpy(), strcat(), sprintf(), and gets() with bounded strlcpy(), strlcat(), or snprintf()."
  }),
  Object.freeze({
    id: "QNX_HYG_PRINTF_LOG",
    category: "QNX_SAFETY_HYGIENE",
    severity: "LOW",
    title: "stdio printf()/fprintf(stderr) blocks or bypasses QNX slog2 ringbuffers",
    qnxApiRef: "slog2f() (<sys/slog2.h>)",
    remediation:
      "Route runtime telemetry and fault diagnostics through structured QNX slog2f() buffers instead of stdout/stderr."
  })
]);

const RULE_BY_ID = Object.freeze(
  Object.fromEntries(QNX_AUDIT_RULES.map((r) => [r.id, r]))
);

function invalidAuditInput(message) {
  return {
    ok: false,
    errorCode: "INVALID_CODE_INPUT",
    message
  };
}

/**
 * Zero-trust validator for user-submitted C/C++ audit payloads.
 */
export function validateCodeAuditInput({
  filename,
  code,
  targetArch = "x86_64"
} = {}) {
  if (typeof code !== "string" || code.trim().length === 0) {
    return invalidAuditInput("Source code must be a non-empty UTF-8 string.");
  }

  if (code.includes("\0")) {
    return invalidAuditInput("Binary or null-byte payloads are not permitted.");
  }

  const byteLength = Buffer.byteLength(code, "utf8");
  if (byteLength > MAX_CODE_BYTES) {
    return invalidAuditInput(
      `Source code exceeds maximum ${MAX_CODE_BYTES} byte limit.`
    );
  }

  let lineCount = 1;
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) === 10) {
      lineCount += 1;
      if (lineCount > MAX_CODE_LINES) {
        return invalidAuditInput(
          `Source code exceeds maximum ${MAX_CODE_LINES} line limit.`
        );
      }
    }
  }

  if (typeof targetArch !== "string" || !ALLOWED_ARCH_SET.has(targetArch)) {
    return invalidAuditInput(
      `Unsupported targetArch. Allowed: ${ALLOWED_TARGET_ARCHS.join(", ")}.`
    );
  }

  let sanitizedFilename = "untitled.c";
  if (filename !== undefined && filename !== "") {
    if (typeof filename !== "string") {
      return invalidAuditInput("filename must be a string.");
    }
    const normalized = filename.replace(/\\/g, "/");
    const parts = normalized.split("/");
    const base = (parts[parts.length - 1] ?? "").trim();
    if (base.length === 0 || base.length > 120) {
      return invalidAuditInput(
        "filename must be between 1 and 120 characters after stripping directories."
      );
    }
    if (base.includes("..") || base.includes("\0")) {
      return invalidAuditInput("filename contains invalid traversal characters.");
    }
    const ext = path.extname(base).toLowerCase();
    if (ext.length > 0 && !ALLOWED_EXTENSION_SET.has(ext)) {
      return invalidAuditInput(
        `Unsupported C/C++ file extension '${ext}'. Allowed: ${ALLOWED_CODE_EXTENSIONS.join(", ")}.`
      );
    }
    sanitizedFilename = base;
  }

  return {
    ok: true,
    filename: sanitizedFilename,
    targetArch
  };
}

/**
 * Single-pass O(n) character scanner replacing // and /* ... *\/ comments and
 * non-#include string literal contents with spaces while preserving every \n.
 */
export function stripCommentsPreserveLines(code) {
  if (typeof code !== "string" || code.length === 0) {
    return "";
  }

  const out = [];
  const len = code.length;
  let state = "NORMAL";
  let atLineStart = true;
  let isIncludeLine = false;

  for (let i = 0; i < len; i += 1) {
    const ch = code[i];
    const next = i + 1 < len ? code[i + 1] : "";

    if (state === "LINE_COMMENT") {
      if (ch === "\n") {
        out.push("\n");
        state = "NORMAL";
        atLineStart = true;
        isIncludeLine = false;
      } else {
        out.push(ch === "\r" ? "\r" : " ");
      }
      continue;
    }

    if (state === "BLOCK_COMMENT") {
      if (ch === "*" && next === "/") {
        out.push(" ", " ");
        i += 1;
        state = "NORMAL";
      } else if (ch === "\n") {
        out.push("\n");
        atLineStart = true;
        isIncludeLine = false;
      } else {
        out.push(ch === "\r" ? "\r" : " ");
      }
      continue;
    }

    if (state === "STRING_LITERAL") {
      if (ch === "\\" && i + 1 < len) {
        if (next === "\n") {
          out.push(" ", "\n");
          atLineStart = true;
          isIncludeLine = false;
        } else {
          out.push(" ", " ");
        }
        i += 1;
        continue;
      }
      if (ch === '"') {
        out.push('"');
        state = "NORMAL";
        continue;
      }
      if (ch === "\n") {
        out.push("\n");
        state = "NORMAL";
        atLineStart = true;
        isIncludeLine = false;
      } else {
        out.push(ch === "\r" ? "\r" : " ");
      }
      continue;
    }

    if (state === "CHAR_LITERAL") {
      if (ch === "\\" && i + 1 < len) {
        out.push(" ", " ");
        i += 1;
        continue;
      }
      if (ch === "'") {
        out.push("'");
        state = "NORMAL";
        continue;
      }
      if (ch === "\n") {
        out.push("\n");
        state = "NORMAL";
        atLineStart = true;
        isIncludeLine = false;
      } else {
        out.push(ch === "\r" ? "\r" : " ");
      }
      continue;
    }

    // NORMAL state
    if (ch === "\n") {
      out.push("\n");
      atLineStart = true;
      isIncludeLine = false;
      continue;
    }

    if (atLineStart && (ch === " " || ch === "\t" || ch === "\r")) {
      out.push(ch);
      continue;
    }

    if (atLineStart) {
      atLineStart = false;
      if (ch === "#") {
        const slice = code.slice(i, i + 24).trimStart();
        if (slice.startsWith("#include")) {
          isIncludeLine = true;
        }
      }
    }

    if (ch === "/" && next === "/") {
      out.push(" ", " ");
      i += 1;
      state = "LINE_COMMENT";
      continue;
    }

    if (ch === "/" && next === "*") {
      out.push(" ", " ");
      i += 1;
      state = "BLOCK_COMMENT";
      continue;
    }

    if (ch === '"' && !isIncludeLine) {
      out.push('"');
      state = "STRING_LITERAL";
      continue;
    }

    if (ch === "'" && !isIncludeLine) {
      out.push("'");
      state = "CHAR_LITERAL";
      continue;
    }

    out.push(ch);
  }

  return out.join("");
}

function isIdentChar(ch) {
  if (!ch) {
    return false;
  }
  const c = ch.charCodeAt(0);
  return (
    (c >= 48 && c <= 57) || // 0-9
    (c >= 65 && c <= 90) || // A-Z
    (c >= 97 && c <= 122) || // a-z
    c === 95 // _
  );
}

/**
 * O(n) boundary-safe check for C function calls like `fnName(`.
 */
function hasCallToken(line, fnName) {
  let pos = 0;
  while (pos < line.length) {
    const idx = line.indexOf(fnName, pos);
    if (idx === -1) {
      return false;
    }
    const before = idx > 0 ? line[idx - 1] : "";
    if (!isIdentChar(before)) {
      let cursor = idx + fnName.length;
      while (cursor < line.length && (line[cursor] === " " || line[cursor] === "\t")) {
        cursor += 1;
      }
      if (line[cursor] === "(") {
        return true;
      }
    }
    pos = idx + fnName.length;
  }
  return false;
}

/**
 * O(n) boundary-safe check for identifier tokens (constants, keywords).
 */
function hasIdentifierToken(line, ident) {
  let pos = 0;
  while (pos < line.length) {
    const idx = line.indexOf(ident, pos);
    if (idx === -1) {
      return false;
    }
    const before = idx > 0 ? line[idx - 1] : "";
    const after = idx + ident.length < line.length ? line[idx + ident.length] : "";
    if (!isIdentChar(before) && !isIdentChar(after)) {
      return true;
    }
    pos = idx + ident.length;
  }
  return false;
}

function hasFprintfStderr(line) {
  if (!hasCallToken(line, "fprintf")) {
    return false;
  }
  const idx = line.indexOf("fprintf");
  const openParen = line.indexOf("(", idx);
  if (openParen === -1) {
    return false;
  }
  const afterParen = line.slice(openParen + 1).trimStart();
  return afterParen.startsWith("stderr");
}

function hasNullMutexInit(line) {
  if (hasIdentifierToken(line, "PTHREAD_MUTEX_INITIALIZER")) {
    return true;
  }
  if (!hasCallToken(line, "pthread_mutex_init")) {
    return false;
  }
  const idx = line.indexOf("pthread_mutex_init");
  const open = line.indexOf("(", idx);
  const close = line.indexOf(")", open + 1);
  if (open === -1 || close === -1) {
    return false;
  }
  const args = line.slice(open + 1, close);
  const comma = args.lastIndexOf(",");
  if (comma === -1) {
    return false;
  }
  const secondArg = args.slice(comma + 1).trim();
  return secondArg === "NULL" || secondArg === "0" || secondArg === "nullptr";
}

function buildSuggestedLine(ruleId, originalLine) {
  const indentMatch = originalLine.match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1] : "";

  switch (ruleId) {
    case "QNX_MIG_EPOLL":
      return `${indent}/* QNX 8.0: use dispatch_create() / ionotify() / poll() */`;
    case "QNX_MIG_INOTIFY":
      return `${indent}/* QNX 8.0: use ionotify() or resmgr io_notify handler */`;
    case "QNX_MIG_TIMERFD":
      return `${indent}/* QNX 8.0: timer_create(CLOCK_MONOTONIC, &sigev, &tid) + SIGEV_PULSE_INIT */`;
    case "QNX_MIG_FORK_MT":
      return `${indent}posix_spawn(&child, argv[0], NULL, NULL, argv, environ);`;
    case "QNX_MIG_PRCTL":
      return `${indent}pthread_setname_np(pthread_self(), "qnx_worker");`;
    case "QNX_IPC_FIXED_PRIO":
      return `${indent}int chid = ChannelCreate(0); /* Enable priority inheritance */`;
    case "QNX_IPC_UNBOUNDED_MSGSEND":
      return `${indent}TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, NULL, &timeout_ns, NULL);`;
    case "QNX_RT_MUTEX_NO_PI":
      return `${indent}pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT);`;
    case "QNX_RT_HEAP_IN_LOOP":
      return `${indent}/* Pre-allocate fixed static/ring buffer outside control loop */`;
    case "QNX_RT_SLEEP_DRIFT":
      return `${indent}clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, NULL);`;
    case "QNX_SEC_UNSAFE_CSTR":
      if (originalLine.includes("strcpy")) {
        return `${indent}strlcpy(dst, src, sizeof(dst));`;
      }
      if (originalLine.includes("strcat")) {
        return `${indent}strlcat(dst, src, sizeof(dst));`;
      }
      return `${indent}snprintf(buf, sizeof(buf), "%s", msg);`;
    case "QNX_HYG_PRINTF_LOG":
      return `${indent}slog2f(slog_handle, 1, SLOG2_INFO, "%s", msg);`;
    default:
      return `${indent}/* Replace with QNX 8.0 deterministic equivalent */`;
  }
}

/**
 * Pure, linear-time C/C++ POSIX-to-QNX 8.0 static code auditor.
 */
export function auditQnxCode(
  rawCode,
  { filename = "untitled.c", targetArch = "x86_64" } = {}
) {
  const rawString = String(rawCode ?? "");
  const stripped = stripCommentsPreserveLines(rawString);

  const rawLines = rawString.split(/\r?\n/);
  const strippedLines = stripped.split(/\r?\n/);

  const hasPthreads = stripped.includes("pthread_");
  const hasTimerTimeout = hasCallToken(stripped, "TimerTimeout");
  const hasPrioInherit = hasIdentifierToken(stripped, "PTHREAD_PRIO_INHERIT");

  const findings = [];
  const seenPerLineRule = new Set();

  function addFinding(ruleId, lineNumber, matchedToken) {
    const dedupeKey = `${lineNumber}:${ruleId}`;
    if (seenPerLineRule.has(dedupeKey)) {
      return;
    }
    seenPerLineRule.add(dedupeKey);

    const rule = RULE_BY_ID[ruleId];
    const originalLine = rawLines[lineNumber - 1] ?? "";
    findings.push({
      id: `finding-${lineNumber}-${ruleId}`,
      ruleId: rule.id,
      category: rule.category,
      severity: rule.severity,
      line: lineNumber,
      matchedToken,
      title: rule.title,
      remediation: rule.remediation,
      qnxApiRef: rule.qnxApiRef,
      snippet: originalLine.trim()
    });
  }

  let braceDepth = 0;
  let pendingLoopHeader = false;
  const activeLoopDepths = [];
  let codeLines = 0;

  for (let i = 0; i < strippedLines.length; i += 1) {
    const lineNo = i + 1;
    const line = strippedLines[i];
    const trimmed = line.trim();

    if (trimmed.length > 0) {
      codeLines += 1;
    }

    // Track while / for loop scope linearly using brace depth
    if (hasCallToken(line, "while") || hasCallToken(line, "for")) {
      pendingLoopHeader = true;
    }

    const inLoopBeforeBraces = activeLoopDepths.length > 0;
    let enteredLoopOnLine = false;

    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      if (ch === "{") {
        braceDepth += 1;
        if (pendingLoopHeader) {
          activeLoopDepths.push(braceDepth);
          pendingLoopHeader = false;
          enteredLoopOnLine = true;
        }
      } else if (ch === "}") {
        while (
          activeLoopDepths.length > 0 &&
          activeLoopDepths[activeLoopDepths.length - 1] >= braceDepth
        ) {
          activeLoopDepths.pop();
        }
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ";" && pendingLoopHeader) {
        pendingLoopHeader = false;
      }
    }

    const inActiveLoop = inLoopBeforeBraces || enteredLoopOnLine || activeLoopDepths.length > 0;

    // 1. QNX_MIG_EPOLL
    if (line.includes("<sys/epoll.h>")) {
      addFinding("QNX_MIG_EPOLL", lineNo, "<sys/epoll.h>");
    } else if (hasCallToken(line, "epoll_create1")) {
      addFinding("QNX_MIG_EPOLL", lineNo, "epoll_create1()");
    } else if (hasCallToken(line, "epoll_create")) {
      addFinding("QNX_MIG_EPOLL", lineNo, "epoll_create()");
    } else if (hasCallToken(line, "epoll_wait")) {
      addFinding("QNX_MIG_EPOLL", lineNo, "epoll_wait()");
    } else if (hasCallToken(line, "epoll_ctl")) {
      addFinding("QNX_MIG_EPOLL", lineNo, "epoll_ctl()");
    }

    // 2. QNX_MIG_INOTIFY
    if (line.includes("<sys/inotify.h>")) {
      addFinding("QNX_MIG_INOTIFY", lineNo, "<sys/inotify.h>");
    } else if (hasCallToken(line, "inotify_init1")) {
      addFinding("QNX_MIG_INOTIFY", lineNo, "inotify_init1()");
    } else if (hasCallToken(line, "inotify_init")) {
      addFinding("QNX_MIG_INOTIFY", lineNo, "inotify_init()");
    } else if (hasCallToken(line, "inotify_add_watch")) {
      addFinding("QNX_MIG_INOTIFY", lineNo, "inotify_add_watch()");
    }

    // 3. QNX_MIG_TIMERFD
    if (line.includes("<sys/timerfd.h>")) {
      addFinding("QNX_MIG_TIMERFD", lineNo, "<sys/timerfd.h>");
    } else if (line.includes("<sys/eventfd.h>")) {
      addFinding("QNX_MIG_TIMERFD", lineNo, "<sys/eventfd.h>");
    } else if (hasCallToken(line, "timerfd_create")) {
      addFinding("QNX_MIG_TIMERFD", lineNo, "timerfd_create()");
    } else if (hasCallToken(line, "eventfd")) {
      addFinding("QNX_MIG_TIMERFD", lineNo, "eventfd()");
    }

    // 4. QNX_MIG_FORK_MT
    if (hasPthreads && hasCallToken(line, "fork")) {
      addFinding("QNX_MIG_FORK_MT", lineNo, "fork()");
    }

    // 5. QNX_MIG_PRCTL
    if (line.includes("<sys/prctl.h>")) {
      addFinding("QNX_MIG_PRCTL", lineNo, "<sys/prctl.h>");
    } else if (hasCallToken(line, "prctl")) {
      addFinding("QNX_MIG_PRCTL", lineNo, "prctl()");
    }

    // 6. QNX_IPC_FIXED_PRIO
    if (hasIdentifierToken(line, "_NTO_CHF_FIXED_PRIORITY")) {
      addFinding("QNX_IPC_FIXED_PRIO", lineNo, "_NTO_CHF_FIXED_PRIORITY");
    }

    // 7. QNX_IPC_UNBOUNDED_MSGSEND
    if (!hasTimerTimeout) {
      if (hasCallToken(line, "MsgSend")) {
        addFinding("QNX_IPC_UNBOUNDED_MSGSEND", lineNo, "MsgSend()");
      } else if (hasCallToken(line, "MsgSendv")) {
        addFinding("QNX_IPC_UNBOUNDED_MSGSEND", lineNo, "MsgSendv()");
      }
    }

    // 8. QNX_RT_MUTEX_NO_PI
    if (!hasPrioInherit && hasNullMutexInit(line)) {
      addFinding(
        "QNX_RT_MUTEX_NO_PI",
        lineNo,
        line.includes("PTHREAD_MUTEX_INITIALIZER")
          ? "PTHREAD_MUTEX_INITIALIZER"
          : "pthread_mutex_init(..., NULL)"
      );
    }

    // 9. QNX_RT_HEAP_IN_LOOP
    if (inActiveLoop) {
      if (hasCallToken(line, "malloc")) {
        addFinding("QNX_RT_HEAP_IN_LOOP", lineNo, "malloc()");
      } else if (hasCallToken(line, "calloc")) {
        addFinding("QNX_RT_HEAP_IN_LOOP", lineNo, "calloc()");
      } else if (hasCallToken(line, "realloc")) {
        addFinding("QNX_RT_HEAP_IN_LOOP", lineNo, "realloc()");
      }
    }

    // 10. QNX_RT_SLEEP_DRIFT
    if (hasCallToken(line, "usleep")) {
      addFinding("QNX_RT_SLEEP_DRIFT", lineNo, "usleep()");
    } else if (hasCallToken(line, "sleep")) {
      addFinding("QNX_RT_SLEEP_DRIFT", lineNo, "sleep()");
    }

    // 11. QNX_SEC_UNSAFE_CSTR
    if (hasCallToken(line, "strcpy")) {
      addFinding("QNX_SEC_UNSAFE_CSTR", lineNo, "strcpy()");
    } else if (hasCallToken(line, "strcat")) {
      addFinding("QNX_SEC_UNSAFE_CSTR", lineNo, "strcat()");
    } else if (hasCallToken(line, "sprintf")) {
      addFinding("QNX_SEC_UNSAFE_CSTR", lineNo, "sprintf()");
    } else if (hasCallToken(line, "gets")) {
      addFinding("QNX_SEC_UNSAFE_CSTR", lineNo, "gets()");
    }

    // 12. QNX_HYG_PRINTF_LOG
    if (hasCallToken(line, "printf")) {
      addFinding("QNX_HYG_PRINTF_LOG", lineNo, "printf()");
    } else if (hasFprintfStderr(line)) {
      addFinding("QNX_HYG_PRINTF_LOG", lineNo, "fprintf(stderr, ...)");
    }
  }

  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let totalPenalty = 0;

  const categoryBreakdown = {
    LINUX_API_MIGRATION: 0,
    QNX_IPC_REALTIME: 0,
    QNX_SAFETY_HYGIENE: 0
  };

  for (const f of findings) {
    totalPenalty += SEVERITY_PENALTY[f.severity] ?? 0;
    categoryBreakdown[f.category] = (categoryBreakdown[f.category] ?? 0) + 1;

    if (f.severity === "CRITICAL") {
      criticalCount += 1;
    } else if (f.severity === "HIGH") {
      highCount += 1;
    } else if (f.severity === "MEDIUM") {
      mediumCount += 1;
    } else {
      lowCount += 1;
    }
  }

  const readinessScore = Math.max(0, Math.min(100, 100 - totalPenalty));
  let readinessGrade = "NEEDS_FIXES";
  if (criticalCount === 0 && highCount === 0 && readinessScore >= 85) {
    readinessGrade = "READY";
  } else if (criticalCount > 0 || readinessScore < 50) {
    readinessGrade = "BLOCKED";
  }

  const variantFlag =
    targetArch === "aarch64" ? "-Vgcc_ntoaarch64le" : "-Vgcc_ntox86_64";
  const flags = ["-D_QNX_SOURCE", "-O2", "-Wall", "-Wextra", "-fstack-protector-strong"];
  const libraries = ["-lslog2"];
  if (hasPthreads) {
    libraries.push("-lpthread");
  }
  if (
    stripped.includes("clock_nanosleep") ||
    stripped.includes("timer_create") ||
    findings.some((f) => f.ruleId === "QNX_MIG_TIMERFD" || f.ruleId === "QNX_RT_SLEEP_DRIFT")
  ) {
    libraries.push("-lrt");
  }

  const outputStem = path.basename(filename, path.extname(filename)) || "app";
  const commandPreview = `qcc ${variantFlag} ${flags.join(" ")} ${filename} -o ${outputStem} ${libraries.join(" ")}`;

  const patchHunks = findings.map((f) => {
    const originalLine = rawLines[f.line - 1] ?? "";
    return {
      line: f.line,
      ruleId: f.ruleId,
      severity: f.severity,
      originalLine,
      suggestedLine: buildSuggestedLine(f.ruleId, originalLine),
      qnxApiRef: f.qnxApiRef
    };
  });

  return {
    summary: {
      filename,
      targetArch,
      totalLines: rawLines.length,
      codeLines,
      findingCount: findings.length,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      readinessScore,
      readinessGrade
    },
    findings,
    categoryBreakdown,
    recommendedQcc: {
      targetArch,
      compiler: "qcc",
      variantFlag,
      flags,
      libraries,
      commandPreview
    },
    patchHunks
  };
}
