import { useCallback, useEffect, useRef, useState } from "react";
import { config } from "../config.js";
import {
  parseServerMessage,
  validateOutgoingCommand
} from "../utils/telemetryGuard.js";

const MAX_HISTORY_FRAMES = 60;
const MAX_ALERT_HISTORY = 50;
const BACKOFF_SCHEDULE_MS = [1000, 2000, 4000, 8000, 10000];

function toHistoryEntry(frame) {
  return {
    timestamp: frame.timestamp,
    sequenceId: frame.sequenceId,
    mode: frame.mode,
    p50LatencyUs: frame.metrics.p50LatencyUs,
    p95LatencyUs: frame.metrics.p95LatencyUs,
    p99LatencyUs: frame.metrics.p99LatencyUs,
    maxLatencyUs: frame.metrics.maxLatencyUs,
    contextSwitchesPerSec: frame.metrics.contextSwitchesPerSec,
    cpuLoadAvg: frame.metrics.cpuLoadAvg
  };
}

function mergeAlerts(prevAlerts, incomingAlerts) {
  if (!Array.isArray(incomingAlerts) || incomingAlerts.length === 0) {
    return prevAlerts;
  }
  const incomingIds = new Set(incomingAlerts.map((a) => a.id));
  const remaining = prevAlerts.filter((a) => !incomingIds.has(a.id));
  // Newest incoming alerts first, preserving deduplication and bounded length
  return [...incomingAlerts.slice().reverse(), ...remaining].slice(
    0,
    MAX_ALERT_HISTORY
  );
}

/**
 * Single resilient WebSocket telemetry hook with zero-trust parsing,
 * bounded ring buffers, exponential backoff reconnect, and pause control.
 */
export function useQnxTelemetry() {
  const [connectionStatus, setConnectionStatus] = useState("CONNECTING");
  const [displayedFrame, setDisplayedFrame] = useState(null);
  const [history, setHistory] = useState([]);
  const [alertHistory, setAlertHistory] = useState([]);
  const [isPaused, setIsPaused] = useState(false);
  const [bufferedWhilePaused, setBufferedWhilePaused] = useState(0);
  const [framesReceived, setFramesReceived] = useState(0);
  const [droppedFrames, setDroppedFrames] = useState(0);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState(null);
  const [lastFeedback, setLastFeedback] = useState(null);
  const [backendHealth, setBackendHealth] = useState({
    ok: false,
    uptimeSec: null,
    qnxTargetSpec: "QNX SDP 8.0.0"
  });

  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const healthAbortRef = useRef(null);
  const unmountedRef = useRef(false);
  const backoffIndexRef = useRef(0);
  const hasConnectedRef = useRef(false);
  const isPausedRef = useRef(false);
  const latestFrameRef = useRef(null);

  const checkBackendHealth = useCallback(async () => {
    if (healthAbortRef.current) {
      healthAbortRef.current.abort();
    }
    const controller = new AbortController();
    healthAbortRef.current = controller;

    try {
      const response = await fetch(`${config.API_BASE_URL}/api/health`, {
        method: "GET",
        signal: controller.signal
      });
      if (!response.ok) {
        if (!unmountedRef.current) {
          setBackendHealth({
            ok: false,
            uptimeSec: null,
            qnxTargetSpec: "QNX SDP 8.0.0"
          });
        }
        return;
      }
      const data = await response.json();
      if (!unmountedRef.current && data && typeof data === "object") {
        setBackendHealth({
          ok: data.status === "ok",
          uptimeSec:
            typeof data.uptimeSec === "number" && Number.isFinite(data.uptimeSec)
              ? data.uptimeSec
              : null,
          qnxTargetSpec:
            typeof data.qnxTargetSpec === "string" && data.qnxTargetSpec.length > 0
              ? data.qnxTargetSpec
              : "QNX SDP 8.0.0"
        });
      }
    } catch {
      if (!unmountedRef.current && !controller.signal.aborted) {
        setBackendHealth({
          ok: false,
          uptimeSec: null,
          qnxTargetSpec: "QNX SDP 8.0.0"
        });
      }
    }
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const connect = useCallback(() => {
    if (unmountedRef.current) {
      return;
    }

    clearReconnectTimer();

    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // Ignore socket teardown errors
      }
      wsRef.current = null;
    }

    setConnectionStatus(hasConnectedRef.current ? "RECONNECTING" : "CONNECTING");
    checkBackendHealth();

    let socket;
    try {
      socket = new WebSocket(config.WS_TELEMETRY_URL);
    } catch {
      setConnectionStatus("DISCONNECTED");
      return;
    }

    wsRef.current = socket;

    socket.onopen = () => {
      if (unmountedRef.current || wsRef.current !== socket) {
        return;
      }
      hasConnectedRef.current = true;
      backoffIndexRef.current = 0;
      setConnectionStatus("CONNECTED");
      checkBackendHealth();
    };

    socket.onmessage = (event) => {
      if (unmountedRef.current || wsRef.current !== socket) {
        return;
      }

      const result = parseServerMessage(event.data);
      if (result.kind === "invalid") {
        setDroppedFrames((prev) => prev + 1);
        return;
      }

      if (result.kind === "feedback") {
        const { payload } = result;
        setLastFeedback({
          type: payload.ok ? "info" : "error",
          code: payload.errorCode ?? (payload.ok ? "COMMAND_ACK" : "SERVER_ERROR"),
          message:
            payload.message ??
            (payload.ok ? "Command acknowledged." : "Command rejected by telemetry server."),
          timestamp: new Date().toISOString()
        });
        return;
      }

      const { frame } = result;
      latestFrameRef.current = frame;
      setFramesReceived((prev) => prev + 1);
      setLastHeartbeatAt(frame.timestamp);
      setHistory((prev) => [...prev.slice(-(MAX_HISTORY_FRAMES - 1)), toHistoryEntry(frame)]);
      setAlertHistory((prev) => mergeAlerts(prev, frame.alerts));

      if (isPausedRef.current) {
        setBufferedWhilePaused((prev) => prev + 1);
      } else {
        setDisplayedFrame(frame);
      }
    };

    socket.onerror = () => {
      // Handled cleanly in onclose
    };

    socket.onclose = () => {
      if (unmountedRef.current || wsRef.current !== socket) {
        return;
      }
      wsRef.current = null;

      const delayMs =
        BACKOFF_SCHEDULE_MS[
          Math.min(backoffIndexRef.current, BACKOFF_SCHEDULE_MS.length - 1)
        ];
      backoffIndexRef.current = Math.min(
        backoffIndexRef.current + 1,
        BACKOFF_SCHEDULE_MS.length - 1
      );

      setConnectionStatus(hasConnectedRef.current ? "RECONNECTING" : "DISCONNECTED");

      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        connect();
      }, delayMs);
    };
  }, [checkBackendHealth, clearReconnectTimer]);

  useEffect(() => {
    unmountedRef.current = false;
    connect();

    return () => {
      unmountedRef.current = true;
      clearReconnectTimer();
      if (healthAbortRef.current) {
        healthAbortRef.current.abort();
      }
      if (wsRef.current) {
        try {
          wsRef.current.onopen = null;
          wsRef.current.onmessage = null;
          wsRef.current.onerror = null;
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // Ignore close errors on unmount
        }
        wsRef.current = null;
      }
    };
  }, [clearReconnectTimer, connect]);

  const reconnectNow = useCallback(() => {
    backoffIndexRef.current = 0;
    connect();
  }, [connect]);

  const togglePause = useCallback(() => {
    setIsPaused((prev) => {
      const nextPaused = !prev;
      isPausedRef.current = nextPaused;
      if (!nextPaused) {
        if (latestFrameRef.current) {
          setDisplayedFrame(latestFrameRef.current);
        }
        setBufferedWhilePaused(0);
      }
      return nextPaused;
    });
  }, []);

  const sendCommand = useCallback((action) => {
    const timestamp = new Date().toISOString();
    if (!validateOutgoingCommand(action)) {
      setLastFeedback({
        type: "error",
        code: "INVALID_COMMAND",
        message: "Rejected disallowed telemetry command action.",
        timestamp
      });
      return false;
    }

    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setLastFeedback({
        type: "warning",
        code: "WS_NOT_CONNECTED",
        message: "Cannot send command while telemetry WebSocket is not connected.",
        timestamp
      });
      return false;
    }

    socket.send(JSON.stringify({ action }));
    setLastFeedback({
      type: "info",
      code: "COMMAND_SENT",
      message: `Dispatched ${action} to kernel simulator.`,
      timestamp
    });
    return true;
  }, []);

  const clearFeedback = useCallback(() => {
    setLastFeedback(null);
  }, []);

  return {
    connectionStatus,
    frame: displayedFrame,
    history,
    alertHistory,
    isPaused,
    bufferedWhilePaused,
    framesReceived,
    droppedFrames,
    lastHeartbeatAt,
    lastFeedback,
    backendHealth,
    togglePause,
    sendCommand,
    clearFeedback,
    reconnectNow
  };
}
