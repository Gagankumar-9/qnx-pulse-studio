export const ALLOWED_BUILD_PROFILES = Object.freeze(["release", "debug"]);

const ALLOWED_SOURCE_EXTENSIONS = Object.freeze([
  ".c",
  ".cpp",
  ".cc",
  ".cxx",
  ".h",
  ".hpp"
]);
const ALLOWED_SOURCE_EXT_SET = new Set(ALLOWED_SOURCE_EXTENSIONS);
const CPP_EXT_SET = new Set([".cpp", ".cc", ".cxx", ".hpp"]);

function isAsciiIdentOrDash(code) {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 45 // -
  );
}

function isAsciiFilenameChar(code) {
  return isAsciiIdentOrDash(code) || code === 46; // .
}

function stripDirectorySegments(raw) {
  const normalized = raw.replace(/\\/g, "/");
  const segments = normalized.split("/");
  return segments[segments.length - 1] ?? "";
}

/**
 * Sanitize binary/project identifiers against shell, Makefile, and CMake injection.
 */
export function sanitizeBuildIdentifier(raw, fallback = "qnx_app") {
  if (typeof raw !== "string") {
    return fallback;
  }

  const base = stripDirectorySegments(raw).trim();
  if (base.length === 0) {
    return fallback;
  }

  let collapsed = "";
  let prevUnderscore = false;
  for (let i = 0; i < base.length; i += 1) {
    const ch = base[i];
    const code = ch.charCodeAt(0);
    if (isAsciiIdentOrDash(code)) {
      collapsed += ch;
      prevUnderscore = ch === "_";
    } else if (!prevUnderscore) {
      collapsed += "_";
      prevUnderscore = true;
    }
  }

  // Trim leading/trailing '_' and '-' punctuation
  let start = 0;
  let end = collapsed.length;
  while (start < end && (collapsed[start] === "_" || collapsed[start] === "-")) {
    start += 1;
  }
  while (end > start && (collapsed[end - 1] === "_" || collapsed[end - 1] === "-")) {
    end -= 1;
  }

  let cleaned = collapsed.slice(start, end).slice(0, 48);
  while (
    cleaned.length > 0 &&
    (cleaned[cleaned.length - 1] === "_" || cleaned[cleaned.length - 1] === "-")
  ) {
    cleaned = cleaned.slice(0, -1);
  }

  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Sanitize source filenames against traversal, flags starting with '-', and unsafe extensions.
 */
export function sanitizeSourceFilename(raw, fallback = "main.c") {
  if (typeof raw !== "string") {
    return fallback;
  }

  const base = stripDirectorySegments(raw).trim();
  if (base.length === 0) {
    return fallback;
  }

  let collapsed = "";
  let prevUnderscore = false;
  for (let i = 0; i < base.length; i += 1) {
    const ch = base[i];
    const code = ch.charCodeAt(0);
    if (isAsciiFilenameChar(code)) {
      collapsed += ch;
      prevUnderscore = ch === "_";
    } else if (!prevUnderscore) {
      collapsed += "_";
      prevUnderscore = true;
    }
  }

  // Prevent leading '-' or '.' (flag injection / hidden files)
  let start = 0;
  while (
    start < collapsed.length &&
    (collapsed[start] === "-" || collapsed[start] === "." || collapsed[start] === "_")
  ) {
    start += 1;
  }

  const cleaned = collapsed.slice(start, start + 120);
  if (cleaned.length === 0) {
    return fallback;
  }

  const dotIdx = cleaned.lastIndexOf(".");
  if (dotIdx <= 0) {
    return fallback;
  }

  const ext = cleaned.slice(dotIdx).toLowerCase();
  if (!ALLOWED_SOURCE_EXT_SET.has(ext)) {
    return fallback;
  }

  return cleaned;
}

/**
 * Detect C vs C++ toolchain and authentic QNX 8.0 link libraries.
 * Explicitly excludes Linux-only -lpthread and -lrt (built into QNX 8.0 libc).
 */
export function detectLanguageAndLibs(
  code = "",
  filename = "main.c",
  recommendedQcc = null,
  options = {}
) {
  const safeCode = typeof code === "string" ? code : "";
  const safeFile = typeof filename === "string" ? filename : "main.c";
  const dotIdx = safeFile.lastIndexOf(".");
  const ext = dotIdx >= 0 ? safeFile.slice(dotIdx).toLowerCase() : "";

  const isCpp =
    CPP_EXT_SET.has(ext) ||
    safeCode.includes("<iostream>") ||
    safeCode.includes("<vector>") ||
    safeCode.includes("<thread>");

  const compiler = isCpp ? "q++" : "qcc";
  const language = isCpp ? "C++" : "C";
  const stdFlag = isCpp ? "-std=c++17" : "-std=c11";

  const recLibs = Array.isArray(recommendedQcc?.libraries)
    ? recommendedQcc.libraries
    : [];

  const libs = [];
  const hasExplicitSlogToggle = typeof options?.enableSlog2 === "boolean";
  const wantsSlog2 = hasExplicitSlogToggle
    ? options.enableSlog2
    : safeCode.includes("slog2") || recLibs.includes("-lslog2");

  if (wantsSlog2) {
    libs.push("-lslog2");
  }

  if (safeCode.includes("<sys/socket.h>") || safeCode.includes("socket(")) {
    libs.push("-lsocket");
  }

  if (safeCode.includes("<math.h>") || safeCode.includes("<cmath>")) {
    libs.push("-lm");
  }

  // Never emit Linux-only -lpthread or -lrt on QNX 8.0
  const filteredLibs = libs.filter((lib) => lib !== "-lpthread" && lib !== "-lrt");

  return {
    isCpp,
    compiler,
    language,
    stdFlag,
    libraries: filteredLibs
  };
}

function getSourceStem(sourceFile) {
  const dotIdx = sourceFile.lastIndexOf(".");
  return dotIdx > 0 ? sourceFile.slice(0, dotIdx) : sourceFile;
}

/**
 * Generate QNX SDP 8.0 CLI command, Makefile, CMakeLists.txt, and qnx8-toolchain.cmake.
 */
export function generateQnxBuildArtifacts({
  filename = "main.c",
  binaryName,
  code = "",
  targetArch = "x86_64",
  profile = "release",
  enableHardening = true,
  enableSlog2 = true,
  recommendedQcc = null
} = {}) {
  const safeArch = targetArch === "aarch64" ? "aarch64" : "x86_64";
  const safeProfile = profile === "debug" ? "debug" : "release";
  const safeSourceFile = sanitizeSourceFilename(filename, "main.c");
  const defaultStem = getSourceStem(safeSourceFile);
  const safeBinaryName = sanitizeBuildIdentifier(
    binaryName !== undefined && binaryName !== "" ? binaryName : defaultStem,
    "qnx_app"
  );

  const variantFlag =
    safeArch === "aarch64" ? "-Vgcc_ntoaarch64le" : "-Vgcc_ntox86_64";
  const archDir = safeArch === "aarch64" ? "aarch64le" : "x86_64";
  const optFlags = safeProfile === "debug" ? "-O0 -g" : "-O2";

  const { isCpp, compiler, language, stdFlag, libraries } = detectLanguageAndLibs(
    code,
    safeSourceFile,
    recommendedQcc,
    { enableSlog2 }
  );

  const hardeningFlags = enableHardening
    ? "-fstack-protector-strong -D_FORTIFY_SOURCE=2 -Wall -Wextra -Werror=implicit-function-declaration"
    : "-Wall -Wextra";

  const compileFlags = [stdFlag, optFlags, "-D_QNX_SOURCE", hardeningFlags]
    .filter(Boolean)
    .join(" ");

  const libsString = libraries.join(" ");
  const libsSuffix = libsString ? ` ${libsString}` : "";

  const cliCommand = `source ~/qnx800/qnxsdp-env.sh && ${compiler} ${variantFlag} ${compileFlags} ${safeSourceFile} -o ${safeBinaryName}${libsSuffix}`;

  const makefile = [
    `# QNX SDP 8.0.0 GNU Makefile — Generated by QNX Pulse Studio`,
    `# Note: POSIX threads and monotonic timers are built into QNX 8.0 libc without extra link flags.`,
    ``,
    `ifndef QNX_TARGET`,
    `$(error QNX_TARGET is not set. Run: source ~/qnx800/qnxsdp-env.sh)`,
    `endif`,
    ``,
    `TARGET   := ${safeBinaryName}`,
    `SRCS     := ${safeSourceFile}`,
    `CC       := ${compiler}`,
    `VARIANT  := ${variantFlag}`,
    `ARCH_DIR := ${archDir}`,
    `BUILD_DIR := build/$(ARCH_DIR)/${safeProfile}`,
    `CFLAGS   := $(VARIANT) ${compileFlags}`,
    `LDFLAGS  := ${libsString}`,
    ``,
    `.PHONY: all clean info`,
    ``,
    `all: $(BUILD_DIR)/$(TARGET)`,
    ``,
    `$(BUILD_DIR)/$(TARGET): $(SRCS)`,
    `\t@mkdir -p $(BUILD_DIR)`,
    `\t$(CC) $(CFLAGS) $(SRCS) -o $@ $(LDFLAGS)`,
    ``,
    `clean:`,
    `\trm -rf build`,
    ``,
    `info:`,
    `\t@echo "Target:    $(TARGET)"`,
    `\t@echo "Compiler:  $(CC) $(VARIANT)"`,
    `\t@echo "Profile:   ${safeProfile}"`,
    `\t@echo "Libs:      $(if $(LDFLAGS),$(LDFLAGS),libc only)"`
  ].join("\n");

  const cmakeLinkLines =
    libraries.length > 0
      ? [
          `target_link_libraries(${safeBinaryName} PRIVATE`,
          ...libraries.map((lib) => `  ${lib.replace(/^-l/, "")}`),
          `)`
        ]
      : [`# POSIX threads and RT clocks are built into QNX 8.0 libc`];

  const cmakeFlagsList = [
    stdFlag,
    ...(safeProfile === "debug" ? ["-O0", "-g"] : ["-O2"]),
    "-D_QNX_SOURCE",
    ...(enableHardening
      ? [
          "-fstack-protector-strong",
          "-D_FORTIFY_SOURCE=2",
          "-Wall",
          "-Wextra",
          "-Werror=implicit-function-declaration"
        ]
      : ["-Wall", "-Wextra"])
  ];

  const cmakeLists = [
    `cmake_minimum_required(VERSION 3.20)`,
    `project(${safeBinaryName} LANGUAGES ${isCpp ? "CXX" : "C"})`,
    ``,
    `# QNX Neutrino 8.0 integrates POSIX threads and clock/timer APIs directly into libc`,
    `add_executable(${safeBinaryName} ${safeSourceFile})`,
    ``,
    `target_compile_options(${safeBinaryName} PRIVATE`,
    ...cmakeFlagsList.map((flag) => `  ${flag}`),
    `)`,
    ``,
    ...cmakeLinkLines
  ].join("\n");

  const cmakeProcessor = safeArch === "aarch64" ? "aarch64" : "x86_64";
  const toolchainCmake = [
    `# QNX SDP 8.0.0 CMake Cross-Compilation Toolchain`,
    `set(CMAKE_SYSTEM_NAME QNX)`,
    `set(CMAKE_SYSTEM_VERSION 8.0.0)`,
    `set(CMAKE_SYSTEM_PROCESSOR ${cmakeProcessor})`,
    ``,
    `if(NOT DEFINED ENV{QNX_HOST} OR NOT DEFINED ENV{QNX_TARGET})`,
    `  message(FATAL_ERROR "QNX_HOST / QNX_TARGET not set. Source qnxsdp-env.sh first.")`,
    `endif()`,
    ``,
    `set(QNX_VARIANT_FLAG "${variantFlag}")`,
    `set(CMAKE_C_COMPILER qcc)`,
    `set(CMAKE_CXX_COMPILER q++)`,
    `set(CMAKE_C_FLAGS_INIT "\${QNX_VARIANT_FLAG}")`,
    `set(CMAKE_CXX_FLAGS_INIT "\${QNX_VARIANT_FLAG}")`,
    `set(CMAKE_EXE_LINKER_FLAGS_INIT "\${QNX_VARIANT_FLAG}")`,
    `set(CMAKE_FIND_ROOT_PATH "$ENV{QNX_TARGET}/${archDir}")`,
    `set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)`,
    `set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)`,
    `set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)`
  ].join("\n");

  return {
    meta: {
      binaryName: safeBinaryName,
      sourceFile: safeSourceFile,
      targetArch: safeArch,
      variantFlag,
      compiler,
      language,
      profile: safeProfile,
      libraries,
      hardeningEnabled: Boolean(enableHardening)
    },
    cliCommand,
    makefile,
    cmakeLists,
    toolchainCmake
  };
}
