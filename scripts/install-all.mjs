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

function runNpmInstall(targetName) {
  const cwd = path.join(ROOT_DIR, targetName);
  const { command, args } = resolveNpmCommand(["install"]);

  process.stdout.write(`[install:all] Installing dependencies in /${targetName}...\n`);

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `npm install in /${targetName} failed (${signal ? `signal ${signal}` : `exit code ${code}`})`
          )
        );
      }
    });
  });
}

async function main() {
  for (const dir of ["server", "dashboard"]) {
    await runNpmInstall(dir);
  }
  process.stdout.write("[install:all] All workspace dependencies verified.\n");
}

main().catch((err) => {
  process.stderr.write(`[install:all] ERROR: ${err.message}\n`);
  process.exit(1);
});
