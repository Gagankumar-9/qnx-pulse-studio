import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

function attachPrefixedStream(stream, prefix, target) {
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      target.write(`[${prefix}] ${line}\n`);
    }
  });
  stream.on("end", () => {
    if (buffer.length > 0) {
      target.write(`[${prefix}] ${buffer}\n`);
      buffer = "";
    }
  });
}

function main() {
  process.stdout.write("\n============================================================\n");
  process.stdout.write("QNX Pulse Studio (Concurrent Dev Mode)\n");
  process.stdout.write("  Vite HMR UI:       http://localhost:5173\n");
  process.stdout.write("  API & Telemetry:   http://localhost:8080\n");
  process.stdout.write("  Live Telemetry WS: ws://localhost:8080/ws/telemetry\n");
  process.stdout.write("============================================================\n\n");

  const serverCmd = resolveNpmCommand(["start"]);
  const dashboardCmd = resolveNpmCommand(["run", "dev"]);

  const serverChild = spawn(serverCmd.command, serverCmd.args, {
    cwd: path.join(ROOT_DIR, "server"),
    stdio: ["ignore", "pipe", "pipe"]
  });

  const dashboardChild = spawn(dashboardCmd.command, dashboardCmd.args, {
    cwd: path.join(ROOT_DIR, "dashboard"),
    stdio: ["ignore", "pipe", "pipe"]
  });

  attachPrefixedStream(serverChild.stdout, "server", process.stdout);
  attachPrefixedStream(serverChild.stderr, "server", process.stderr);
  attachPrefixedStream(dashboardChild.stdout, "dashboard", process.stdout);
  attachPrefixedStream(dashboardChild.stderr, "dashboard", process.stderr);

  let shuttingDown = false;
  function shutdown(exitCode = 0) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    for (const child of [serverChild, dashboardChild]) {
      if (!child.killed) {
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore kill errors during teardown
        }
      }
    }

    setTimeout(() => process.exit(exitCode), 150).unref();
  }

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));

  serverChild.once("exit", (code) => {
    if (!shuttingDown) {
      process.stderr.write(`[dev-studio] Server exited unexpectedly (code ${code ?? 0}). Stopping dashboard.\n`);
      shutdown(code && code !== 0 ? code : 1);
    }
  });

  dashboardChild.once("exit", (code) => {
    if (!shuttingDown) {
      process.stderr.write(`[dev-studio] Dashboard exited unexpectedly (code ${code ?? 0}). Stopping server.\n`);
      shutdown(code && code !== 0 ? code : 1);
    }
  });
}

main();
