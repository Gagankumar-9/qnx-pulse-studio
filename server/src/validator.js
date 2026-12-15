import { config } from "./config.js";

export const ALLOWED_ACTIONS = Object.freeze([
  "INJECT_PRIORITY_INVERSION",
  "INJECT_MUTEX_CONTENTION",
  "INJECT_DEADLINE_OVERRUN",
  "RESET"
]);

const ALLOWED_ACTION_SET = new Set(ALLOWED_ACTIONS);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_ACTION_LENGTH = 64;

function invalid(message) {
  return {
    ok: false,
    errorCode: "INVALID_COMMAND",
    message
  };
}

/**
 * Zero-trust validator for incoming WebSocket JSON commands.
 * Never throws and never exposes stack traces.
 */
export function validateCommand(rawInput) {
  let text;
  if (typeof rawInput === "string") {
    text = rawInput;
  } else if (Buffer.isBuffer(rawInput)) {
    if (rawInput.byteLength > config.MAX_WS_PAYLOAD_BYTES) {
      return invalid("Payload exceeds maximum allowed byte size.");
    }
    text = rawInput.toString("utf8");
  } else {
    return invalid("Command payload must be a UTF-8 JSON string.");
  }

  if (Buffer.byteLength(text, "utf8") > config.MAX_WS_PAYLOAD_BYTES) {
    return invalid("Payload exceeds maximum allowed byte size.");
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalid("Malformed JSON command payload.");
  }

  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.getPrototypeOf(parsed) !== Object.prototype
  ) {
    return invalid("Command payload must be a plain JSON object.");
  }

  const ownKeys = Object.getOwnPropertyNames(parsed);
  for (const key of ownKeys) {
    if (FORBIDDEN_KEYS.has(key)) {
      return invalid("Forbidden key detected in command payload.");
    }
  }

  if (ownKeys.length !== 1 || ownKeys[0] !== "action") {
    return invalid("Command object must contain only the 'action' key.");
  }

  const { action } = parsed;
  if (typeof action !== "string") {
    return invalid("Command 'action' must be a string.");
  }

  if (action.length === 0 || action.length > MAX_ACTION_LENGTH) {
    return invalid("Command 'action' length is out of bounds.");
  }

  if (!ALLOWED_ACTION_SET.has(action)) {
    return invalid("Unsupported command action.");
  }

  return {
    ok: true,
    action
  };
}
