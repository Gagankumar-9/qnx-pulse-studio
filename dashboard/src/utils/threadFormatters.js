export const QNX_STATE_META = Object.freeze({
  STATE_RUNNING: Object.freeze({
    shortLabel: "RUNNING",
    variant: "nominal",
    description: "Actively executing on assigned CPU core."
  }),
  STATE_READY: Object.freeze({
    shortLabel: "READY",
    variant: "info",
    description: "Runnable in kernel priority queue awaiting core dispatch."
  }),
  STATE_RECEIVE: Object.freeze({
    shortLabel: "RECEIVE",
    variant: "neutral",
    description: "Blocked in MsgReceive() awaiting incoming IPC message or pulse."
  }),
  STATE_REPLY: Object.freeze({
    shortLabel: "REPLY",
    variant: "warning",
    description: "Blocked in MsgSend() awaiting server MsgReply()."
  }),
  STATE_SEND: Object.freeze({
    shortLabel: "SEND",
    variant: "info",
    description: "Blocked in MsgSend() waiting for server thread to enter STATE_RECEIVE."
  }),
  STATE_MUTEX: Object.freeze({
    shortLabel: "MUTEX",
    variant: "critical",
    description: "Blocked contending on a kernel synchronization mutex."
  }),
  STATE_NANOSLEEP: Object.freeze({
    shortLabel: "NANOSLEEP",
    variant: "neutral",
    description: "Suspended on deterministic high-resolution timer sleep."
  })
});

export const QNX_POLICY_META = Object.freeze({
  SCHED_FIFO: Object.freeze({
    shortLabel: "FIFO",
    summary:
      "First-In First-Out real-time scheduling: runs until blocking, yielding, or preemption by a higher-priority thread."
  }),
  SCHED_RR: Object.freeze({
    shortLabel: "RR",
    summary:
      "Round-Robin real-time scheduling: fixed-priority scheduling with quantum rotation among equal-priority peers."
  }),
  SCHED_SPORADIC: Object.freeze({
    shortLabel: "SPORADIC",
    summary:
      "Sporadic server scheduling: executes at foreground priority up to an execution budget before dropping to background priority."
  }),
  SCHED_OTHER: Object.freeze({
    shortLabel: "OTHER",
    summary:
      "Time-sharing scheduling policy for non-real-time UI rendering and best-effort background tasks."
  })
});

const SUPPORTED_SORT_KEYS = new Set([
  "effectivePriority",
  "pid",
  "name",
  "cpuPercent",
  "stackUsedKb",
  "state"
]);

/**
 * Compute integer priority inheritance delta (effectivePriority - basePriority).
 */
export function computePriorityDelta(thread) {
  if (
    !thread ||
    typeof thread.effectivePriority !== "number" ||
    typeof thread.basePriority !== "number" ||
    !Number.isFinite(thread.effectivePriority) ||
    !Number.isFinite(thread.basePriority)
  ) {
    return 0;
  }
  return Math.trunc(thread.effectivePriority - thread.basePriority);
}

/**
 * Resolve blocking target PID to { pid, name }, or null if not blocked.
 */
export function resolveBlockedTarget(blockedOnPid, threads) {
  if (blockedOnPid === null || blockedOnPid === undefined) {
    return null;
  }
  if (Array.isArray(threads)) {
    const match = threads.find((t) => t && t.pid === blockedOnPid);
    if (match) {
      return { pid: match.pid, name: match.name };
    }
  }
  return { pid: blockedOnPid, name: "unknown" };
}

/**
 * Pure, ReDoS-safe plain-text filter and deterministic sort for QNX thread rows.
 */
export function filterAndSortThreads(
  threads,
  {
    query = "",
    filterMode = "ALL",
    sortBy = "effectivePriority",
    sortDir = "desc"
  } = {}
) {
  if (!Array.isArray(threads)) {
    return [];
  }

  const normalizedQuery =
    typeof query === "string" ? query.trim().toLowerCase() : "";

  const filtered = threads.filter((thread) => {
    if (!thread) {
      return false;
    }

    if (filterMode === "CRITICAL_STATE") {
      const isCritical =
        thread.priorityBoosted === true ||
        thread.blockedOnPid !== null ||
        thread.state === "STATE_MUTEX" ||
        thread.state === "STATE_REPLY";
      if (!isCritical) {
        return false;
      }
    } else if (filterMode === "SCHED_FIFO") {
      if (thread.policy !== "SCHED_FIFO") {
        return false;
      }
    } else if (filterMode === "BOOSTED") {
      if (thread.priorityBoosted !== true) {
        return false;
      }
    }

    if (normalizedQuery.length === 0) {
      return true;
    }

    const nameMatch = String(thread.name ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const pidMatch = String(thread.pid ?? "").includes(normalizedQuery);
    const policyMatch = String(thread.policy ?? "")
      .toLowerCase()
      .includes(normalizedQuery);
    const stateMatch = String(thread.state ?? "")
      .toLowerCase()
      .includes(normalizedQuery);

    return nameMatch || pidMatch || policyMatch || stateMatch;
  });

  const activeSortBy = SUPPORTED_SORT_KEYS.has(sortBy)
    ? sortBy
    : "effectivePriority";
  const direction = sortDir === "asc" ? 1 : -1;

  return filtered.slice().sort((a, b) => {
    let cmp = 0;

    if (activeSortBy === "name" || activeSortBy === "state") {
      const valA = String(a[activeSortBy] ?? "");
      const valB = String(b[activeSortBy] ?? "");
      cmp = valA < valB ? -1 : valA > valB ? 1 : 0;
    } else {
      const valA = Number(a[activeSortBy] ?? 0);
      const valB = Number(b[activeSortBy] ?? 0);
      cmp = valA - valB;
    }

    if (cmp !== 0) {
      return cmp * direction;
    }

    // Deterministic PID tie-breaker
    return Number(a.pid ?? 0) - Number(b.pid ?? 0);
  });
}
