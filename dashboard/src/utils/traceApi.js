import { config } from "../config.js";
import { validateCapturePayload } from "./traceValidation.js";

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
 * Fetch allowlisted built-in QNX 8.0 capture fixtures from /api/traces/samples.
 */
export async function fetchTraceSamples({ signal } = {}) {
  let response;
  try {
    response = await fetch(`${config.API_BASE_URL}/api/traces/samples`, {
      method: "GET",
      signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(
      "NETWORK_ERROR",
      `Unable to reach trace backend at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (!response.ok || !data || data.ok !== true || !Array.isArray(data.samples)) {
    throw createApiError(
      data?.errorCode ?? "FETCH_SAMPLES_FAILED",
      data?.message ?? `Failed to load sample captures (HTTP ${response.status}).`
    );
  }

  return data.samples;
}

/**
 * Fetch and analyze a specific allowlisted sample capture by ID.
 */
export async function fetchTraceSampleById(sampleId, { signal } = {}) {
  const encoded = encodeURIComponent(String(sampleId ?? ""));
  let response;
  try {
    response = await fetch(
      `${config.API_BASE_URL}/api/traces/samples/${encoded}`,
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
      `Unable to reach trace backend at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (
    !response.ok ||
    !data ||
    data.ok !== true ||
    !data.sample ||
    typeof data.rawText !== "string" ||
    !data.analysis
  ) {
    throw createApiError(
      data?.errorCode ?? "SAMPLE_LOAD_FAILED",
      data?.message ?? `Failed to load sample capture (HTTP ${response.status}).`
    );
  }

  return {
    sample: data.sample,
    rawText: data.rawText,
    analysis: data.analysis
  };
}

/**
 * Validate client-side first, then submit raw CLI capture text to /api/traces/parse.
 */
export async function parseCustomTrace(
  { filename, content, formatHint = "auto" },
  { signal } = {}
) {
  const validation = validateCapturePayload({ filename, content, formatHint });
  if (!validation.ok) {
    throw createApiError(validation.errorCode, validation.message);
  }

  let response;
  try {
    response = await fetch(`${config.API_BASE_URL}/api/traces/parse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: validation.sanitizedFilename,
        content,
        formatHint: validation.formatHint
      }),
      signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(
      "NETWORK_ERROR",
      `Unable to reach trace parser endpoint at ${config.API_BASE_URL}.`
    );
  }

  const data = await readJsonSafe(response);
  if (!response.ok || !data || data.ok !== true || !data.analysis) {
    const fallbackMessage =
      response.status === 413
        ? "Capture payload exceeds server 2 MB request limit."
        : response.status === 429
          ? "Trace parser rate limit exceeded. Wait briefly before retrying."
          : `Trace parse rejected (HTTP ${response.status}).`;

    throw createApiError(
      data?.errorCode ?? "PARSE_FAILED",
      data?.message ?? fallbackMessage
    );
  }

  return data.analysis;
}
