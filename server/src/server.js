import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import helmet from "helmet";
import { WebSocket, WebSocketServer } from "ws";
import { config } from "./config.js";
import { QnxKernelSimulator } from "./simulator.js";
import { validateCommand } from "./validator.js";
import { listSampleCaptures, loadSampleCaptureById } from "./traceFixtures.js";
import { parseQnxCapture, validateCaptureInput } from "./traceParser.js";
import { listSampleCodeFiles, loadSampleCodeById } from "./codeFixtures.js";
import { auditQnxCode, validateCodeAuditInput } from "./codeAuditor.js";
import { listAgentFiles, loadAgentFileById } from "./agentFixtures.js";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DASHBOARD_DIST_DIR = path.resolve(MODULE_DIR, "../../dashboard/dist");

/**
 * Create a hardened HTTP + WebSocket telemetry server instance.
 */
export function createPulseServer({
  host = config.HOST,
  port = config.PORT,
  wsPath = config.WS_PATH,
  tickIntervalMs = config.TICK_INTERVAL_MS,
  maxWsPayloadBytes = config.MAX_WS_PAYLOAD_BYTES,
  maxWsClients = config.MAX_WS_CLIENTS,
  wsHeartbeatIntervalMs = config.WS_HEARTBEAT_INTERVAL_MS,
  serveDashboardDist = config.SERVE_DASHBOARD_DIST,
  dashboardDistDir = DEFAULT_DASHBOARD_DIST_DIR,
  rateLimitWindowMs = config.RATE_LIMIT_WINDOW_MS,
  rateLimitMaxCommands = config.RATE_LIMIT_MAX_COMMANDS,
  traceParseMaxBody = config.TRACE_PARSE_MAX_BODY,
  traceRateLimitWindowMs = config.TRACE_RATE_LIMIT_WINDOW_MS,
  traceRateLimitMaxRequests = config.TRACE_RATE_LIMIT_MAX_REQUESTS,
  auditorScanMaxBody = config.AUDITOR_SCAN_MAX_BODY,
  auditorRateLimitWindowMs = config.AUDITOR_RATE_LIMIT_WINDOW_MS,
  auditorRateLimitMaxRequests = config.AUDITOR_RATE_LIMIT_MAX_REQUESTS,
  allowedOrigins = config.ALLOWED_ORIGINS,
  nowFn = () => Date.now(),
  simulator = new QnxKernelSimulator({ nowFn })
} = {}) {
  const startedAtMs = nowFn();
  const allowedOriginSet = new Set(allowedOrigins);

  const app = express();
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:"],
          connectSrc: [
            "'self'",
            "ws://localhost:8080",
            "ws://127.0.0.1:8080",
            "ws:",
            "wss:"
          ],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: null
        }
      },
      frameguard: { action: "deny" },
      referrerPolicy: { policy: "no-referrer" },
      crossOriginResourcePolicy: { policy: "same-site" }
    })
  );

  // Strict CORS restricted exclusively to allowedOrigins (explicitly reject Origin: null)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (origin === "null" || !allowedOriginSet.has(origin)) {
        return res.status(403).json({
          ok: false,
          errorCode: "FORBIDDEN_ORIGIN",
          message: "Origin not allowed."
        });
      }
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      if (req.method === "OPTIONS") {
        return res.status(204).end();
      }
    }
    return next();
  });

  const strictJsonParser = express.json({ limit: "16kb" });
  const traceJsonParser = express.json({ limit: traceParseMaxBody });
  const auditorJsonParser = express.json({ limit: auditorScanMaxBody });

  app.use((req, res, next) => {
    if (
      req.method === "POST" &&
      (req.path === "/api/traces/parse" || req.path === "/api/auditor/scan")
    ) {
      return next();
    }
    return strictJsonParser(req, res, next);
  });

  function createIpRateLimiter(windowMs, maxRequests, label) {
    const buckets = new Map();
    return (req, res, next) => {
      const clientIp = req.ip || req.socket?.remoteAddress || "unknown";
      const now = nowFn();
      const windowStart = now - windowMs;
      const timestamps = buckets.get(clientIp) ?? [];

      while (timestamps.length > 0 && timestamps[0] <= windowStart) {
        timestamps.shift();
      }

      if (timestamps.length >= maxRequests) {
        buckets.set(clientIp, timestamps);
        return res.status(429).json({
          ok: false,
          errorCode: "RATE_LIMITED",
          message: `${label} rate limit exceeded (max ${maxRequests} requests per ${windowMs}ms).`
        });
      }

      timestamps.push(now);
      buckets.set(clientIp, timestamps);
      return next();
    };
  }

  const traceRateLimiter = createIpRateLimiter(
    traceRateLimitWindowMs,
    traceRateLimitMaxRequests,
    "Trace parse"
  );
  const auditorRateLimiter = createIpRateLimiter(
    auditorRateLimitWindowMs,
    auditorRateLimitMaxRequests,
    "Code auditor"
  );

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxWsPayloadBytes
  });

  app.get("/api/health", (_req, res) => {
    const uptimeSec = Math.floor((nowFn() - startedAtMs) / 1000);
    res.status(200).json({
      status: "ok",
      service: "qnx-pulse-studio",
      version: "1.0.0",
      qnxTargetSpec: "QNX SDP 8.0.0",
      uptimeSec,
      connectedClients: wss.clients.size
    });
  });

  app.get("/api/traces/samples", (_req, res) => {
    const samples = listSampleCaptures();
    res.status(200).json({
      ok: true,
      samples
    });
  });

  app.get("/api/traces/samples/:id", (req, res) => {
    const loaded = loadSampleCaptureById(req.params.id);
    if (!loaded) {
      return res.status(404).json({
        ok: false,
        errorCode: "SAMPLE_NOT_FOUND",
        message: "Requested sample capture fixture was not found."
      });
    }
    const analysis = parseQnxCapture(loaded.rawText, {
      filename: loaded.sample.filename,
      formatHint: "auto"
    });
    return res.status(200).json({
      ok: true,
      sample: loaded.sample,
      rawText: loaded.rawText,
      analysis
    });
  });

  app.post("/api/traces/parse", traceRateLimiter, traceJsonParser, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const validation = validateCaptureInput({
      filename: body.filename,
      content: body.content,
      formatHint: body.formatHint
    });

    if (!validation.ok) {
      return res.status(400).json(validation);
    }

    const analysis = parseQnxCapture(body.content, {
      filename: validation.filename,
      formatHint: validation.formatHint
    });

    return res.status(200).json({
      ok: true,
      analysis
    });
  });

  app.get("/api/auditor/samples", (_req, res) => {
    const samples = listSampleCodeFiles();
    res.status(200).json({
      ok: true,
      samples
    });
  });

  app.get("/api/auditor/samples/:id", (req, res) => {
    const loaded = loadSampleCodeById(req.params.id);
    if (!loaded) {
      return res.status(404).json({
        ok: false,
        errorCode: "SAMPLE_NOT_FOUND",
        message: "Requested sample code fixture was not found."
      });
    }
    const audit = auditQnxCode(loaded.rawCode, {
      filename: loaded.sample.filename,
      targetArch: loaded.sample.targetArch
    });
    return res.status(200).json({
      ok: true,
      sample: loaded.sample,
      rawCode: loaded.rawCode,
      audit
    });
  });

  app.post("/api/auditor/scan", auditorRateLimiter, auditorJsonParser, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const validation = validateCodeAuditInput({
      filename: body.filename,
      code: body.code,
      targetArch: body.targetArch
    });

    if (!validation.ok) {
      return res.status(400).json(validation);
    }

    const audit = auditQnxCode(body.code, {
      filename: validation.filename,
      targetArch: validation.targetArch
    });

    return res.status(200).json({
      ok: true,
      audit
    });
  });

  app.get("/api/agent/files", (_req, res) => {
    const { selfAudit, files } = listAgentFiles();
    res.status(200).json({
      ok: true,
      targetSpec: "QNX SDP 8.0.0",
      devicePath: "/dev/qnxpulse",
      selfAudit,
      files
    });
  });

  app.get("/api/agent/files/:id", (req, res) => {
    const loaded = loadAgentFileById(req.params.id);
    if (!loaded) {
      return res.status(404).json({
        ok: false,
        errorCode: "AGENT_FILE_NOT_FOUND",
        message: "Requested target agent artifact was not found."
      });
    }
    return res.status(200).json({
      ok: true,
      file: loaded.file,
      content: loaded.content,
      audit: loaded.audit
    });
  });

  // Strict JSON-only 404 handler for any unmatched /api/* route before static/SPA fallback
  app.use((req, res, next) => {
    if (req.path === "/api" || req.path.startsWith("/api/")) {
      return res.status(404).json({
        ok: false,
        errorCode: "NOT_FOUND",
        message: "API endpoint not found."
      });
    }
    return next();
  });

  // Secure Single-Port Production Serving of /dashboard/dist
  const distIndexPath = path.join(dashboardDistDir, "index.html");
  if (serveDashboardDist && fs.existsSync(distIndexPath)) {
    app.use((req, res, next) => {
      let decodedPath = req.path;
      try {
        decodedPath = decodeURIComponent(req.path);
      } catch {
        return res.status(400).json({
          ok: false,
          errorCode: "BAD_REQUEST",
          message: "Malformed request path."
        });
      }

      const hasDotfileSegment = decodedPath
        .split("/")
        .some((segment) => segment.startsWith("."));
      if (hasDotfileSegment) {
        return res.status(404).json({
          ok: false,
          errorCode: "NOT_FOUND",
          message: "Resource not found."
        });
      }
      return next();
    });

    app.use(
      express.static(dashboardDistDir, {
        dotfiles: "deny",
        etag: true,
        index: "index.html",
        maxAge: "1h",
        fallthrough: true
      })
    );

    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return next();
      }
      if (
        req.path === "/api" ||
        req.path.startsWith("/api/") ||
        req.path === wsPath ||
        req.path.startsWith("/ws/")
      ) {
        return next();
      }
      if (path.posix.extname(req.path)) {
        return next();
      }
      return res.sendFile(distIndexPath, (err) => {
        if (err) {
          next(err);
        }
      });
    });
  }

  app.use((_req, res) => {
    res.status(404).json({
      ok: false,
      errorCode: "NOT_FOUND",
      message: "Endpoint not found."
    });
  });

  // Safe JSON body / error handler without stack trace leakage
  app.use((err, _req, res, _next) => {
    if (err && (err.type === "entity.parse.failed" || err instanceof SyntaxError)) {
      return res.status(400).json({
        ok: false,
        errorCode: "INVALID_JSON",
        message: "Malformed JSON request body."
      });
    }
    if (err && err.type === "entity.too.large") {
      return res.status(413).json({
        ok: false,
        errorCode: "PAYLOAD_TOO_LARGE",
        message: "Request body exceeds allowed size limit."
      });
    }
    return res.status(500).json({
      ok: false,
      errorCode: "INTERNAL_ERROR",
      message: "Unexpected server error."
    });
  });

  function sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastFrame(frame) {
    const serialized = JSON.stringify(frame);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  httpServer.on("upgrade", (req, socket, head) => {
    let pathname = "";
    try {
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      pathname = parsedUrl.pathname;
    } catch {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (pathname !== wsPath) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const origin = req.headers.origin;
    if (origin !== undefined && (origin === "null" || !allowedOriginSet.has(origin))) {
      socket.write(
        "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n" +
          JSON.stringify({
            ok: false,
            errorCode: "FORBIDDEN_ORIGIN",
            message: "Origin not allowed."
          })
      );
      socket.destroy();
      return;
    }

    if (wss.clients.size >= maxWsClients) {
      socket.write(
        "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n" +
          JSON.stringify({
            ok: false,
            errorCode: "MAX_CLIENTS_REACHED",
            message: "Maximum WebSocket client capacity reached."
          })
      );
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws) => {
    const commandTimestamps = [];
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    // Send immediate telemetry snapshot upon client connection
    sendJson(ws, simulator.nextFrame());

    ws.on("message", (rawData) => {
      const now = nowFn();
      const windowStart = now - rateLimitWindowMs;
      while (commandTimestamps.length > 0 && commandTimestamps[0] <= windowStart) {
        commandTimestamps.shift();
      }

      if (commandTimestamps.length >= rateLimitMaxCommands) {
        sendJson(ws, {
          ok: false,
          errorCode: "RATE_LIMITED",
          message: `Command rate limit exceeded (max ${rateLimitMaxCommands} per ${rateLimitWindowMs}ms).`
        });
        return;
      }

      commandTimestamps.push(now);

      const validation = validateCommand(rawData);
      if (!validation.ok) {
        sendJson(ws, validation);
        return;
      }

      simulator.applyAction(validation.action);
      broadcastFrame(simulator.nextFrame());
    });

    ws.on("error", () => {
      // Absorb socket/payload errors cleanly (e.g., maxPayload overflow closes with 1009)
    });
  });

  let tickTimer = null;
  let heartbeatTimer = null;

  function start() {
    return new Promise((resolve, reject) => {
      const onError = (err) => reject(err);
      httpServer.once("error", onError);
      httpServer.listen(port, host, () => {
        httpServer.removeListener("error", onError);
        tickTimer = setInterval(() => {
          if (wss.clients.size > 0) {
            broadcastFrame(simulator.nextFrame());
          }
        }, tickIntervalMs);
        tickTimer.unref?.();

        heartbeatTimer = setInterval(() => {
          for (const client of wss.clients) {
            if (client.isAlive === false) {
              try {
                client.terminate();
              } catch {
                // Ignore termination error on dead socket
              }
              continue;
            }
            client.isAlive = false;
            try {
              client.ping();
            } catch {
              try {
                client.terminate();
              } catch {
                // Ignore termination error
              }
            }
          }
        }, wsHeartbeatIntervalMs);
        heartbeatTimer.unref?.();

        const address = httpServer.address();
        resolve({
          port: typeof address === "object" && address ? address.port : port
        });
      });
    });
  }

  function stop() {
    return new Promise((resolve) => {
      if (tickTimer !== null) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }

      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // Ignore close errors during shutdown
        }
      }

      wss.close(() => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        httpServer.close(() => resolve());
      });
    });
  }

  return {
    app,
    httpServer,
    wss,
    simulator,
    start,
    stop
  };
}

export const createQnxPulseServer = createPulseServer;

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const pulseServer = createPulseServer();

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    process.stdout.write(`\n[qnx-pulse-studio] Received ${signal}, shutting down...\n`);
    await pulseServer.stop();
    process.exit(0);
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  pulseServer.start().then(({ port }) => {
    process.stdout.write(
      `[qnx-pulse-studio] Telemetry server listening on http://localhost:${port} (WS: ${config.WS_PATH})\n`
    );
  });
}
