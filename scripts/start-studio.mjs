import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_DIR = path.join(ROOT_DIR, "server");
const DASHBOARD_DIR = path.join(ROOT_DIR, "dashboard");
const DIST_INDEX = path.join(DASHBOARD_DIR, "dist", "index.html");

function resolveNpmCommand(args) {
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) {
    return { command: process.execPath, args: [process.env.npm_execpath, ...args] };
  }

  const nodeBinDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeBinDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(nodeBinDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { command: process.execPath, args: [candidate, ...args] };
    }
  }

  return { command: "npm", args };
}

function buildDashboardDist() {
  const { command, args } = resolveNpmCommand(["run", "build"]);
  process.stdout.write("[start-studio] /dashboard/dist/index.html missing; building production UI...\n");

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: DASHBOARD_DIR, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Dashboard build failed with exit code ${code}`));
      }
    });
  });
}

function resolvePort() {
  const parsed = Number.parseInt(process.env.PORT ?? "", 10);
  if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
    return parsed;
  }
  return 8080;
}

async function probeHealth(port, timeoutMs = 800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: controller.signal
    });
    if (res.status !== 200) {
      return false;
    }
    const body = await res.json();
    return body?.status === "ok" && body?.service === "qnx-pulse-studio";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForServerHealth(port, child, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Telemetry server exited early with code ${child.exitCode}`);
    }
    if (await probeHealth(port, 800)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for http://127.0.0.1:${port}/api/health`);
}

function openBrowserUrl(port) {
  const safePort = Number(port);
  if (!Number.isInteger(safePort) || safePort < 1 || safePort > 65535) {
    return;
  }
  const safeUrl = `http://localhost:${safePort}`;
  let command;
  let args;

  if (process.platform === "win32") {
    command = "cmd";
    args = ["/c", "start", "", safeUrl];
  } else if (process.platform === "darwin") {
    command = "open";
    args = [safeUrl];
  } else {
    command = "xdg-open";
    args = [safeUrl];
  }

  try {
    const browserProc = spawn(command, args, {
      detached: true,
      stdio: "ignore"
    });
    browserProc.unref();
  } catch (err) {
    process.stderr.write(`[start-studio] Could not auto-open browser: ${err.message}\n`);
  }
}

function printBanner(port) {
  process.stdout.write("\n============================================================\n");
  process.stdout.write("QNX Pulse Studio (Single-Port Production Mode)\n");
  process.stdout.write(`  Workbench UI:      http://localhost:${port}\n`);
  process.stdout.write(`  Health Check:      http://localhost:${port}/api/health\n`);
  process.stdout.write(`  Live Telemetry WS: ws://localhost:${port}/ws/telemetry\n`);
  process.stdout.write("============================================================\n\n");
}

async function main() {
  const shouldOpen = process.argv.includes("--open");
  const port = resolvePort();

  if (await probeHealth(port, 800)) {
    process.stdout.write(`QNX Pulse Studio is already running at http://localhost:${port}\n`);
    if (shouldOpen) {
      openBrowserUrl(port);
    }
    process.exit(0);
  }

  if (!fs.existsSync(DIST_INDEX)) {
    await buildDashboardDist();
  }

  const serverEntry = path.join(SERVER_DIR, "src", "server.js");
  const serverChild = spawn(process.execPath, [serverEntry], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(port) },
    stdio: "inherit"
  });

  function forwardSignal(signal) {
    if (!serverChild.killed) {
      serverChild.kill(signal);
    }
  }

  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  serverChild.once("error", (err) => {
    process.stderr.write(`[start-studio] Failed to launch server: ${err.message}\n`);
    process.exit(1);
  });

  serverChild.once("exit", (code, signal) => {
    if (signal) {
      process.exit(0);
    }
    process.exit(code ?? 0);
  });

  await waitForServerHealth(port, serverChild);
  printBanner(port);

  if (shouldOpen) {
    openBrowserUrl(port);
  }
}

main().catch((err) => {
  process.stderr.write(`[start-studio] ERROR: ${err.message}\n`);
  process.exit(1);
});
