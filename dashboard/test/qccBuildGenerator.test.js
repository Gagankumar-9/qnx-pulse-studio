import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_BUILD_PROFILES,
  detectLanguageAndLibs,
  generateQnxBuildArtifacts,
  sanitizeBuildIdentifier,
  sanitizeSourceFilename
} from "../src/utils/qccBuildGenerator.js";

describe("qccBuildGenerator - Sanitization & QNX SDP 8.0 Build Synthesis", () => {
  it("exports frozen ALLOWED_BUILD_PROFILES", () => {
    assert.ok(Object.isFrozen(ALLOWED_BUILD_PROFILES));
    assert.deepEqual(ALLOWED_BUILD_PROFILES, ["release", "debug"]);
  });

  it("neutralizes shell, Makefile, and CMake injection attempts in identifiers and filenames", () => {
    assert.equal(sanitizeBuildIdentifier("$(whoami); rm -rf /"), "qnx_app");
    assert.equal(sanitizeBuildIdentifier("`id`"), "id");
    assert.equal(sanitizeBuildIdentifier("app\nMALICIOUS:="), "app_MALICIOUS");
    assert.equal(sanitizeBuildIdentifier("../../evil_bin"), "evil_bin");
    assert.equal(sanitizeBuildIdentifier(`${"a".repeat(80)}`).length, 48);

    assert.equal(sanitizeSourceFilename("../../evil.c"), "evil.c");
    assert.equal(sanitizeSourceFilename("--bad-flag.c"), "bad-flag.c");
    assert.equal(sanitizeSourceFilename("payload.exe"), "main.c");
    assert.equal(sanitizeSourceFilename("C:\\src\\sensor_node.cpp"), "sensor_node.cpp");
  });

  it("generates exact -Vgcc_ntox86_64 vs -Vgcc_ntoaarch64le flags across CLI, Makefile, and toolchain", () => {
    const x86 = generateQnxBuildArtifacts({
      filename: "brake_ctrl.c",
      targetArch: "x86_64"
    });
    assert.equal(x86.meta.variantFlag, "-Vgcc_ntox86_64");
    assert.match(x86.cliCommand, /-Vgcc_ntox86_64/);
    assert.match(x86.makefile, /VARIANT\s+:=\s+-Vgcc_ntox86_64/);
    assert.match(x86.toolchainCmake, /CMAKE_SYSTEM_PROCESSOR x86_64/);
    assert.match(x86.toolchainCmake, /-Vgcc_ntox86_64/);

    const arm = generateQnxBuildArtifacts({
      filename: "servo_ctrl.c",
      targetArch: "aarch64"
    });
    assert.equal(arm.meta.variantFlag, "-Vgcc_ntoaarch64le");
    assert.match(arm.cliCommand, /-Vgcc_ntoaarch64le/);
    assert.match(arm.makefile, /VARIANT\s+:=\s+-Vgcc_ntoaarch64le/);
    assert.match(arm.toolchainCmake, /CMAKE_SYSTEM_PROCESSOR aarch64/);
    assert.match(arm.toolchainCmake, /-Vgcc_ntoaarch64le/);
  });

  it("auto-detects C (qcc -std=c11) vs C++ (q++ -std=c++17)", () => {
    const cDet = detectLanguageAndLibs("int main(void) { return 0; }", "node.c", null);
    assert.equal(cDet.compiler, "qcc");
    assert.equal(cDet.stdFlag, "-std=c11");

    const cppDet = detectLanguageAndLibs(
      "#include <vector>\nint main() { return 0; }",
      "fusion.cpp",
      null
    );
    assert.equal(cppDet.compiler, "q++");
    assert.equal(cppDet.stdFlag, "-std=c++17");
  });

  it("links authentic QNX 8.0 libs (-lslog2, -lsocket, -lm) and NEVER emits -lpthread or -lrt", () => {
    const code = [
      "#include <math.h>",
      "#include <sys/socket.h>",
      "#include <sys/slog2.h>",
      "int main(void) { int s = socket(AF_INET, SOCK_STREAM, 0); return s; }"
    ].join("\n");

    const result = generateQnxBuildArtifacts({
      filename: "net_sensor.c",
      code,
      enableSlog2: true,
      recommendedQcc: { libraries: ["-lslog2", "-lpthread", "-lrt"] }
    });

    assert.deepEqual(result.meta.libraries, ["-lslog2", "-lsocket", "-lm"]);
    assert.equal(result.cliCommand.includes("-lpthread"), false);
    assert.equal(result.cliCommand.includes("-lrt"), false);
    assert.equal(result.makefile.includes("-lpthread"), false);
    assert.equal(result.makefile.includes("-lrt"), false);
    assert.equal(result.cmakeLists.includes("pthread"), false);
  });

  it("toggles debug vs release profiles and stack hardening flags accurately", () => {
    const debugNoHarden = generateQnxBuildArtifacts({
      filename: "diag.c",
      profile: "debug",
      enableHardening: false,
      enableSlog2: false
    });

    assert.equal(debugNoHarden.meta.profile, "debug");
    assert.equal(debugNoHarden.meta.hardeningEnabled, false);
    assert.match(debugNoHarden.cliCommand, /-O0 -g/);
    assert.equal(debugNoHarden.cliCommand.includes("-fstack-protector-strong"), false);
    assert.equal(debugNoHarden.cliCommand.includes("-lslog2"), false);

    const releaseHarden = generateQnxBuildArtifacts({
      filename: "diag.c",
      profile: "release",
      enableHardening: true,
      enableSlog2: true
    });
    assert.match(releaseHarden.cliCommand, /-O2/);
    assert.match(releaseHarden.cliCommand, /-fstack-protector-strong/);
    assert.match(releaseHarden.cliCommand, /-D_FORTIFY_SOURCE=2/);
    assert.match(releaseHarden.cliCommand, /-lslog2/);
  });
});
