/**
 * Upstream stream failures (OpenAI Responses `error` / `response.failed`,
 * Claude `error`, plain OpenAI `{error}` frames) are failures, not assistant
 * content. This module normalizes them and renders the client-format event.
 *
 * The status is a best-effort classification used only for combo retry policy;
 * the HTTP response is already committed (200) when these events arrive.
 */
import { FORMATS } from "../formats.js";
import { RESPONSES_EVENT } from "../schema/streamEvents.js";

const RATE_LIMIT_RE = /rate[\s_-]*limit|too[\s_-]*many|token[\s_-]*rate|throttl/i;
const QUOTA_RE = /quota|insufficient_quota/i;
const OVERLOAD_RE = /overload|server[\s_-]*error|internal[\s_-]*error|temporarily[\s_-]*unavailable|timeout|capacity/i;
const INVALID_RE = /invalid|unsupported|bad[\s_-]*request|context[\s_-]*length|validation|malformed/i;
const AUTH_RE = /auth|permission|forbidden|unauthorized/i;
const NOT_FOUND_RE = /model[\s_-]*not[\s_-]*found|not[\s_-]*found/i;

function numericStatus(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 400 && n <= 599 ? n : null;
}

function retryAfterMsFrom(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    // The Responses error payload has no standard unit; values <= 3600 are
    // overwhelmingly seconds, larger values are already milliseconds.
    return value <= 3600 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber >= 0) return retryAfterMsFrom(asNumber);
    const date = Date.parse(value);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return 0;
}

/**
 * Effective HTTP status for an in-stream error. Numeric status wins; otherwise
 * match the code/type first and the message last. Unknown faults are transient
 * (502) so a configured combo retry can still consider them.
 */
export function classifyStreamErrorStatus(error) {
  const raw = error && typeof error === "object" ? error : { message: String(error ?? "") };
  const numeric = numericStatus(raw.status)
    ?? numericStatus(raw.status_code)
    ?? numericStatus(raw.statusCode)
    ?? numericStatus(raw.code);
  if (numeric) return numeric;

  const codeText = `${raw.code ?? ""} ${raw.type ?? ""}`.toLowerCase();
  const message = String(raw.message ?? raw.error ?? "");

  // Rate/quota wins even when the provider labels the error as a generic
  // invalid request (Azure sometimes sends type "invalid_request_error" for a
  // token-rate limit). A real 4xx validation error has no rate-limit wording.
  if (RATE_LIMIT_RE.test(codeText) || QUOTA_RE.test(codeText)) return 429;
  if (RATE_LIMIT_RE.test(message) || QUOTA_RE.test(message)) return 429;
  if (OVERLOAD_RE.test(codeText) || OVERLOAD_RE.test(message)) return 503;
  if (NOT_FOUND_RE.test(codeText) || NOT_FOUND_RE.test(message)) return 404;
  if (AUTH_RE.test(codeText) || AUTH_RE.test(message)) return 401;
  if (INVALID_RE.test(codeText) || INVALID_RE.test(message)) return 400;
  return 502;
}

/**
 * Normalize any upstream error shape into the fields the stream layer and the
 * combo retry policy need. Idempotent for already-normalized objects.
 */
export function normalizeStreamError(error) {
  const raw = error && typeof error === "object" ? error : { message: String(error ?? "") };
  const message = typeof raw.message === "string" && raw.message.trim()
    ? raw.message.trim()
    : (typeof raw.error === "string" ? raw.error.trim() : "");
  const code = raw.code ?? raw.error?.code ?? null;
  const type = raw.type ?? raw.error?.type ?? null;
  const param = raw.param ?? raw.error?.param ?? null;
  const status = classifyStreamErrorStatus(raw);
  // Explicit *_ms fields are already milliseconds; retry_after is seconds.
  const explicitMs = [raw.retryAfterMs, raw.retry_after_ms].find(
    (value) => typeof value === "number" && Number.isFinite(value) && value >= 0,
  );
  const retryAfterMs = explicitMs != null
    ? Math.round(explicitMs)
    : (retryAfterMsFrom(raw.retry_after)
      || retryAfterMsFrom(raw.retryAfter)
      || retryAfterMsFrom(raw.response?.retry_after)
      || 0);

  return {
    message,
    type: type == null ? null : String(type),
    code: code == null ? null : String(code),
    param: param == null ? null : String(param),
    status,
    retryAfterMs,
  };
}

/**
 * Render a normalized upstream error as the client's native stream-error event.
 * OpenAI-compatible clients get the standard `{ error }` frame; Claude gets
 * `type: "error"`; Responses clients get `response.failed`.
 */
export function formatStreamErrorForClient(error, sourceFormat) {
  const normalized = normalizeStreamError(error);
  const payload = {
    message: normalized.message || "Upstream response failed",
    type: normalized.type || "upstream_error",
    ...(normalized.code ? { code: normalized.code } : {}),
    ...(normalized.param ? { param: normalized.param } : {}),
  };

  if (sourceFormat === FORMATS.CLAUDE) {
    return { type: "error", error: { type: payload.type, message: payload.message } };
  }

  if (sourceFormat === FORMATS.OPENAI_RESPONSES) {
    return {
      event: RESPONSES_EVENT.FAILED,
      data: {
        type: RESPONSES_EVENT.FAILED,
        response: {
          object: "response",
          status: "failed",
          error: payload,
        },
      },
    };
  }

  return { error: payload };
}
