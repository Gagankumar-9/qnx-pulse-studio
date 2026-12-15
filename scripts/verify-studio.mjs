import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UNSAFE_PATTERNS = Object.freeze([
  "dangerouslySetInnerHTML",
  "eval(",
  "new Function(",
  "new RegExp(",
  "javascript:"
]);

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

function runStep(label, relDir, npmArgs) {
  const cwd = path.join(ROOT_DIR, relDir);
  const { command, args } = resolveNpmCommand(npmArgs);
  const startedAt = performance.now();

  process.stdout.write(`\n[verify] >>> ${label} (/${relDir})\n`);

  return new Promise((resolve) => {
    let stdoutText = "";
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      stdoutText += text;
      process.stdout.write(text);
    });

    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
    });

    child.once("error", (err) => {
      const durationMs = performance.now() - startedAt;
      process.stderr.write(`[verify] Spawn error: ${err.message}\n`);
      resolve({ label, status: "FAIL", durationMs, detail: err.message });
    });

    child.once("exit", (code) => {
      const durationMs = performance.now() - startedAt;
      const passMatch = stdoutText.match(/pass\s+(\d+)/i);
      const failMatch = stdoutText.match(/fail\s+(\d+)/i);
      let detail = code === 0 ? "ok" : `exit ${code}`;
      if (passMatch) {
        const failCount = failMatch ? failMatch[1] : "0";
        detail = `${passMatch[1]} pass, ${failCount} fail`;
      } else if (stdoutText.includes("built in")) {
        detail = "production bundle clean";
      }

      resolve({
        label,
        status: code === 0 ? "PASS" : "FAIL",
        durationMs,
        detail
      });
    });
  });
}

function collectSourceFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(js|jsx|mjs|cjs|ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

function runStaticSecurityAudit() {
  const startedAt = performance.now();
  process.stdout.write("\n[verify] >>> Static Unsafe-Pattern Security Audit (/server/src, /dashboard/src)\n");

  const roots = [
    path.join(ROOT_DIR, "server", "src"),
    path.join(ROOT_DIR, "dashboard", "src")
  ];

  const findings = [];
  let scannedFiles = 0;

  for (const root of roots) {
    for (const filePath of collectSourceFiles(root)) {
      scannedFiles += 1;
      const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const pattern of UNSAFE_PATTERNS) {
          if (line.includes(pattern)) {
            findings.push({
              file: path.relative(ROOT_DIR, filePath),
              line: idx + 1,
              pattern
            });
          }
        }
      });
    }
  }

  if (findings.length > 0) {
    for (const hit of findings) {
      process.stderr.write(`[verify] UNSAFE PATTERN: ${hit.file}:${hit.line} -> ${hit.pattern}\n`);
    }
  } else {
    process.stdout.write(`[verify] Scanned ${scannedFiles} source files: 0 unsafe pattern hits.\n`);
  }

  return {
    label: "Static Security Scan",
    status: findings.length === 0 ? "PASS" : "FAIL",
    durationMs: performance.now() - startedAt,
    detail: `${scannedFiles} files, ${findings.length} hits`
  };
}

function printSummary(results, totalDurationMs) {
  process.stdout.write("\n====================================================================\n");
  process.stdout.write("QNX PULSE STUDIO — VERIFICATION SUMMARY\n");
  process.stdout.write("--------------------------------------------------------------------\n");
  for (const r of results) {
    const nameCol = r.label.padEnd(28, " ");
    const statusCol = r.status.padEnd(6, " ");
    const timeCol = `${(r.durationMs / 1000).toFixed(2)}s`.padStart(7, " ");
    process.stdout.write(`${nameCol} ${statusCol} ${timeCol}   (${r.detail})\n`);
  }
  process.stdout.write("--------------------------------------------------------------------\n");
  process.stdout.write(`Total Duration: ${(totalDurationMs / 1000).toFixed(2)}s\n`);
  process.stdout.write("====================================================================\n");
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const buildOnly = args.has("--build-only");
  const testOnly = args.has("--test-only");
  const totalStart = performance.now();
  const results = [];

  if (buildOnly) {
    results.push(await runStep("Dashboard Build", "dashboard", ["run", "build"]));
  } else if (testOnly) {
    results.push(await runStep("Dashboard Unit Tests", "dashboard", ["test"]));
    results.push(await runStep("Server & Security Tests", "server", ["test"]));
    results.push(runStaticSecurityAudit());
  } else {
    results.push(await runStep("Dashboard Unit Tests", "dashboard", ["test"]));
    results.push(await runStep("Dashboard Build", "dashboard", ["run", "build"]));
    results.push(await runStep("Server & Security Tests", "server", ["test"]));
    results.push(runStaticSecurityAudit());
  }

  const totalDurationMs = performance.now() - totalStart;
  printSummary(results, totalDurationMs);

  const hasFailure = results.some((r) => r.status !== "PASS");
  process.exit(hasFailure ? 1 : 0);
}

main();
