import { config } from "../config.js";

function createApiError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Fetch allowlisted /qnx-agent artifacts and live self-audit status from /api/agent/files.
 */
export async function fetchAgentFiles({ signal } = {}) {
  let response;
  try {
    response = await fetch(`${config.API_BASE_URL}/api/agent/files`, {
      method: "GET",
      signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(
      "NETWORK_ERROR",
      `Unable to reach agent catalog backend at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (
    !response.ok ||
    !data ||
    data.ok !== true ||
    !Array.isArray(data.files) ||
    !data.selfAudit
  ) {
    throw createApiError(
      data?.errorCode ?? "FETCH_AGENT_FILES_FAILED",
      data?.message ?? `Failed to load QNX target agent files (HTTP ${response.status}).`
    );
  }

  return {
    targetSpec: data.targetSpec ?? "QNX SDP 8.0.0",
    devicePath: data.devicePath ?? "/dev/qnxpulse",
    selfAudit: data.selfAudit,
    files: data.files
  };
}

/**
 * Fetch an allowlisted /qnx-agent artifact by ID from /api/agent/files/:id.
 */
export async function fetchAgentFileById(fileId, { signal } = {}) {
  const encoded = encodeURIComponent(String(fileId ?? ""));
  let response;
  try {
    response = await fetch(`${config.API_BASE_URL}/api/agent/files/${encoded}`, {
      method: "GET",
      signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(
      "NETWORK_ERROR",
      `Unable to reach agent backend at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (
    !response.ok ||
    !data ||
    data.ok !== true ||
    !data.file ||
    typeof data.content !== "string"
  ) {
    throw createApiError(
      data?.errorCode ?? "LOAD_AGENT_FILE_FAILED",
      data?.message ?? `Failed to load agent file (HTTP ${response.status}).`
    );
  }

  return {
    file: data.file,
    content: data.content,
    audit: data.audit ?? null
  };
}
