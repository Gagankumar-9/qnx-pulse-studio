export const SVG_VIEWBOX = Object.freeze({
  width: 840,
  height: 340,
  nodeWidth: 168,
  nodeHeight: 58
});

const TIER_X = Object.freeze({
  0: 32,
  1: 336,
  2: 640
});

const CANONICAL_SLOTS = Object.freeze({
  101: Object.freeze({ tier: 0, x: TIER_X[0], y: 36 }),
  102: Object.freeze({ tier: 0, x: TIER_X[0], y: 141 }),
  103: Object.freeze({ tier: 0, x: TIER_X[0], y: 246 }),
  104: Object.freeze({ tier: 1, x: TIER_X[1], y: 141 }),
  105: Object.freeze({ tier: 2, x: TIER_X[2], y: 36 }),
  106: Object.freeze({ tier: 2, x: TIER_X[2], y: 141 }),
  107: Object.freeze({ tier: 2, x: TIER_X[2], y: 246 })
});

const FALLBACK_SLOTS = Object.freeze([
  Object.freeze({ tier: 1, x: TIER_X[1], y: 36 }),
  Object.freeze({ tier: 1, x: TIER_X[1], y: 246 }),
  Object.freeze({ tier: 0, x: TIER_X[0], y: 8 }),
  Object.freeze({ tier: 2, x: TIER_X[2], y: 8 })
]);

function deriveVisualStatus(thread) {
  if (thread.priorityBoosted === true) {
    return "boosted";
  }
  if (
    thread.state === "STATE_MUTEX" ||
    (thread.state === "STATE_REPLY" && thread.blockedOnPid !== null)
  ) {
    return "critical";
  }
  if (thread.state === "STATE_RUNNING") {
    return "nominal";
  }
  return "neutral";
}

function cubicPointAtMid(p0, c1, c2, p1) {
  return 0.125 * p0 + 0.375 * c1 + 0.375 * c2 + 0.125 * p1;
}

function buildEdgeGeometry(fromNode, toNode, overlapOffset = 0) {
  let x1;
  let y1;
  let x2;
  let y2;
  let cx1;
  let cy1;
  let cx2;
  let cy2;

  if (fromNode.tier < toNode.tier) {
    x1 = fromNode.x + fromNode.width;
    y1 = fromNode.cy + overlapOffset * 8;
    x2 = toNode.x;
    y2 = toNode.cy + overlapOffset * 8;
    const dx = Math.max(40, (x2 - x1) * 0.48);
    cx1 = x1 + dx;
    cy1 = y1;
    cx2 = x2 - dx;
    cy2 = y2;
  } else if (fromNode.tier > toNode.tier) {
    x1 = fromNode.x;
    y1 = fromNode.cy + overlapOffset * 8;
    x2 = toNode.x + toNode.width;
    y2 = toNode.cy + overlapOffset * 8;
    const dx = Math.max(40, (x1 - x2) * 0.48);
    cx1 = x1 - dx;
    cy1 = y1;
    cx2 = x2 + dx;
    cy2 = y2;
  } else if (fromNode.y < toNode.y) {
    x1 = fromNode.cx;
    y1 = fromNode.y + fromNode.height;
    x2 = toNode.cx;
    y2 = toNode.y;
    const arc = 42 + overlapOffset * 14;
    cx1 = x1 + arc;
    cy1 = y1 + (y2 - y1) * 0.3;
    cx2 = x2 + arc;
    cy2 = y2 - (y2 - y1) * 0.3;
  } else if (fromNode.y > toNode.y) {
    x1 = fromNode.cx;
    y1 = fromNode.y;
    x2 = toNode.cx;
    y2 = toNode.y + toNode.height;
    const arc = 42 + overlapOffset * 14;
    cx1 = x1 - arc;
    cy1 = y1 - (y1 - y2) * 0.3;
    cx2 = x2 - arc;
    cy2 = y2 + (y1 - y2) * 0.3;
  } else {
    x1 = fromNode.cx - 24;
    y1 = fromNode.y;
    x2 = toNode.cx + 24;
    y2 = toNode.y;
    cx1 = x1;
    cy1 = y1 - 36;
    cx2 = x2;
    cy2 = y2 - 36;
  }

  const d = `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;
  const labelX = Math.round(cubicPointAtMid(x1, cx1, cx2, x2));
  const labelY = Math.round(
    cubicPointAtMid(y1, cy1, cy2, y2) + overlapOffset * 10
  );

  return { d, labelX, labelY };
}

function buildBlockedArcGeometry(fromNode, toNode) {
  // Route across top/bottom channel when crossing over Tier 1 center node
  if (Math.abs(fromNode.tier - toNode.tier) === 2) {
    const x1 = fromNode.cx;
    const y1 = fromNode.y;
    const x2 = toNode.cx;
    const y2 = toNode.y;
    const archY = Math.min(y1, y2) >= 120 ? 52 : 292;
    const d = `M ${x1} ${y1} C ${x1 + 90} ${archY}, ${x2 - 90} ${archY}, ${x2} ${y2}`;
    const labelX = Math.round(cubicPointAtMid(x1, x1 + 90, x2 - 90, x2));
    const labelY = Math.round(cubicPointAtMid(y1, archY, archY, y2));
    return { d, labelX, labelY };
  }

  return buildEdgeGeometry(fromNode, toNode, 1);
}

function classifyEdgeSeverity(link, fromNode, toNode) {
  if (link.status === "CRITICAL" || link.latencyUs >= 2000) {
    return "critical";
  }
  if (link.status === "DEGRADED" || link.latencyUs >= 200) {
    return "warning";
  }
  if (
    (fromNode.priorityBoosted === true || toNode.priorityBoosted === true) &&
    link.latencyUs < 2000
  ) {
    return "boosted";
  }
  return "nominal";
}

/**
 * Pure deterministic layout engine for QNX 8.0 MsgSend/MsgReceive IPC topology.
 */
export function computeTopologyGraph(threads, ipcLinks) {
  const safeThreads = Array.isArray(threads) ? threads : [];
  const safeLinks = Array.isArray(ipcLinks) ? ipcLinks : [];

  const nodes = [];
  const nodeByPid = new Map();
  let unknownIndex = 0;

  for (const thread of safeThreads) {
    if (!thread || typeof thread.pid !== "number") {
      continue;
    }

    let slot = CANONICAL_SLOTS[thread.pid];
    if (!slot) {
      if (unknownIndex < FALLBACK_SLOTS.length) {
        slot = FALLBACK_SLOTS[unknownIndex];
      } else {
        const extra = unknownIndex - FALLBACK_SLOTS.length;
        const tier = extra % 3;
        slot = {
          tier,
          x: TIER_X[tier],
          y: Math.min(270, 20 + Math.floor(extra / 3) * 68)
        };
      }
      unknownIndex += 1;
    }

    const node = {
      ...thread,
      x: slot.x,
      y: slot.y,
      cx: slot.x + SVG_VIEWBOX.nodeWidth / 2,
      cy: slot.y + SVG_VIEWBOX.nodeHeight / 2,
      width: SVG_VIEWBOX.nodeWidth,
      height: SVG_VIEWBOX.nodeHeight,
      tier: slot.tier,
      visualStatus: deriveVisualStatus(thread)
    };

    nodes.push(node);
    nodeByPid.set(node.pid, node);
  }

  const pairCounts = new Map();
  const connectedPairs = new Set();
  const edges = [];

  let totalMsgRatePerSec = 0;
  let degradedCount = 0;
  let criticalCount = 0;
  let maxLatencyUs = 0;

  for (const link of safeLinks) {
    if (!link) {
      continue;
    }
    const fromNode = nodeByPid.get(link.fromPid);
    const toNode = nodeByPid.get(link.toPid);
    if (!fromNode || !toNode) {
      continue;
    }

    const low = Math.min(link.fromPid, link.toPid);
    const high = Math.max(link.fromPid, link.toPid);
    const pairKey = `${low}:${high}`;
    connectedPairs.add(pairKey);

    const seenCount = pairCounts.get(pairKey) ?? 0;
    pairCounts.set(pairKey, seenCount + 1);
    const overlapOffset = seenCount === 0 ? 0 : seenCount % 2 === 1 ? 1 : -1;

    const { d, labelX, labelY } = buildEdgeGeometry(fromNode, toNode, overlapOffset);
    const edgeSeverity = classifyEdgeSeverity(link, fromNode, toNode);

    if (edgeSeverity === "critical") {
      criticalCount += 1;
    } else if (edgeSeverity === "warning") {
      degradedCount += 1;
    }
    totalMsgRatePerSec += Number(link.msgRatePerSec ?? 0);
    maxLatencyUs = Math.max(maxLatencyUs, Number(link.latencyUs ?? 0));

    edges.push({
      ...link,
      fromName: fromNode.name,
      toName: toNode.name,
      d,
      labelX,
      labelY,
      edgeSeverity
    });
  }

  // Emit dashed dependency arcs when a thread blocks on a PID without a direct ipcLink
  const blockedArcs = [];
  for (const node of nodes) {
    if (node.blockedOnPid === null || node.blockedOnPid === undefined) {
      continue;
    }
    const target = nodeByPid.get(node.blockedOnPid);
    if (!target) {
      continue;
    }
    const low = Math.min(node.pid, target.pid);
    const high = Math.max(node.pid, target.pid);
    const pairKey = `${low}:${high}`;
    if (connectedPairs.has(pairKey)) {
      continue;
    }

    const { d, labelX, labelY } = buildBlockedArcGeometry(node, target);
    blockedArcs.push({
      id: `block-${node.pid}-${target.pid}`,
      fromPid: node.pid,
      toPid: target.pid,
      fromName: node.name,
      toName: target.name,
      reason: node.state === "STATE_MUTEX" ? "MUTEX WAIT" : "BLOCKED",
      severity: node.state === "STATE_MUTEX" ? "critical" : "warning",
      d,
      labelX,
      labelY
    });
  }

  return {
    nodes,
    edges,
    blockedArcs,
    summary: {
      totalLinks: edges.length,
      totalMsgRatePerSec,
      degradedCount,
      criticalCount,
      maxLatencyUs
    }
  };
}

/**
 * Aggregate incoming/outgoing IPC links and neighbor PIDs for a given thread PID.
 */
export function getNodeIpcSummary(pid, edges, nodes) {
  const safeEdges = Array.isArray(edges) ? edges : [];
  const safeNodes = Array.isArray(nodes) ? nodes : [];
  const validNodePids = new Set(safeNodes.map((n) => n.pid));

  const incoming = [];
  const outgoing = [];
  const neighborSet = new Set();
  let totalMsgRatePerSec = 0;
  let worstLatencyUs = 0;

  for (const edge of safeEdges) {
    if (edge.toPid === pid) {
      incoming.push(edge);
      if (validNodePids.has(edge.fromPid) || edge.fromPid !== undefined) {
        neighborSet.add(edge.fromPid);
      }
      totalMsgRatePerSec += Number(edge.msgRatePerSec ?? 0);
      worstLatencyUs = Math.max(worstLatencyUs, Number(edge.latencyUs ?? 0));
    }
    if (edge.fromPid === pid) {
      outgoing.push(edge);
      if (validNodePids.has(edge.toPid) || edge.toPid !== undefined) {
        neighborSet.add(edge.toPid);
      }
      totalMsgRatePerSec += Number(edge.msgRatePerSec ?? 0);
      worstLatencyUs = Math.max(worstLatencyUs, Number(edge.latencyUs ?? 0));
    }
  }

  return {
    incoming,
    outgoing,
    connectedPids: Array.from(neighborSet),
    totalMsgRatePerSec,
    worstLatencyUs
  };
}
