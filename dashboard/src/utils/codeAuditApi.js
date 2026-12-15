import { config } from "../config.js";
import { validateCodeAuditPayload } from "./codeAuditValidation.js";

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
 * Fetch allowlisted built-in C/C++ reference samples from /api/auditor/samples.
 */
export async function fetchCodeSamples({ signal } = {}) {
  let response;
  try {
    response = await fetch(`${config.API_BASE_URL}/api/auditor/samples`, {
      method: "GET",
      signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(
      "NETWORK_ERROR",
      `Unable to reach auditor backend at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (!response.ok || !data || data.ok !== true || !Array.isArray(data.samples)) {
    throw createApiError(
      data?.errorCode ?? "FETCH_SAMPLES_FAILED",
      data?.message ?? `Failed to load C/C++ code samples (HTTP ${response.status}).`
    );
  }

  return data.samples;
}

/**
 * Fetch and audit a specific allowlisted C reference sample by ID.
 */
export async function fetchCodeSampleById(sampleId, { signal } = {}) {
  const encoded = encodeURIComponent(String(sampleId ?? ""));
  let response;
  try {
    response = await fetch(
      `${config.API_BASE_URL}/api/auditor/samples/${encoded}`,
      {
        method: "GET",
        signal
      }
    );
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(
      "NETWORK_ERROR",
      `Unable to reach auditor backend at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (
    !response.ok ||
    !data ||
    data.ok !== true ||
    !data.sample ||
    typeof data.rawCode !== "string" ||
    !data.audit
  ) {
    throw createApiError(
      data?.errorCode ?? "SAMPLE_LOAD_FAILED",
      data?.message ?? `Failed to load code sample (HTTP ${response.status}).`
    );
  }

  return {
    sample: data.sample,
    rawCode: data.rawCode,
    audit: data.audit
  };
}

/**
 * Validate client-side first, then submit C/C++ code to /api/auditor/scan.
 */
export async function scanCustomCode(
  { filename, code, targetArch = "x86_64" },
  { signal } = {}
) {
  const validation = validateCodeAuditPayload({ filename, code, targetArch });
  if (!validation.ok) {
    throw createApiError(validation.errorCode, validation.message);
  }

  let response;
  try {
    response = await fetch(`${config.API_BASE_URL}/api/auditor/scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: validation.sanitizedFilename,
        code,
        targetArch: validation.targetArch
      }),
      signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(
      "NETWORK_ERROR",
      `Unable to reach auditor scan endpoint at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (!response.ok || !data || data.ok !== true || !data.audit) {
    const fallbackMessage =
      response.status === 413
        ? "Source payload exceeds server 350 KB request limit."
        : response.status === 429
          ? "Code auditor rate limit exceeded. Wait briefly before retrying."
          : `Code audit rejected (HTTP ${response.status}).`;

    throw createApiError(
      data?.errorCode ?? "SCAN_FAILED",
      data?.message ?? fallbackMessage
    );
  }

  return data.audit;
}
