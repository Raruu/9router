import { saveRequestUsage, appendRequestLog, saveRequestDetail } from "@/lib/usageDb.js";
import { COLORS } from "../../utils/stream.js";
import { canonicalizeUsage } from "../../utils/usageTracking.js";

const OPTIONAL_PARAMS = [
  "temperature", "top_p", "top_k",
  "max_tokens", "max_completion_tokens",
  "thinking", "reasoning", "enable_thinking",
  "reasoning_effort", "output_config",
  "presence_penalty", "frequency_penalty",
  "seed", "stop", "tools", "tool_choice",
  "response_format", "prediction", "store", "metadata",
  "n", "logprobs", "top_logprobs", "logit_bias",
  "user", "parallel_tool_calls"
];

export function extractRequestConfig(body, stream) {
  const config = { messages: body.messages || [], model: body.model, stream };
  for (const param of OPTIONAL_PARAMS) {
    if (body[param] !== undefined) config[param] = body[param];
  }
  return config;
}

export function extractUsageFromResponse(responseBody) {
  if (!responseBody || typeof responseBody !== "object") return null;

  // Claude format
  // Note: OpenAI Responses usage ({input_tokens, input_tokens_details:{cached_tokens}})
  // also matches this branch. Its prompt is cache-INCLUSIVE and its cache rides in
  // input_tokens_details, so emit it as cached_tokens — the convention
  // canonicalizeUsage() passes through without folding. Reading it here keeps
  // cache accounting correct for /v1/responses and codex traffic.
  if (responseBody.usage?.input_tokens !== undefined) {
    return {
      prompt_tokens: responseBody.usage.input_tokens || 0,
      completion_tokens: responseBody.usage.output_tokens || 0,
      cached_tokens: responseBody.usage.cached_tokens ?? responseBody.usage.input_tokens_details?.cached_tokens,
      cache_read_input_tokens: responseBody.usage.cache_read_input_tokens,
      cache_creation_input_tokens: responseBody.usage.cache_creation_input_tokens,
      cache_creation_1h_input_tokens: responseBody.usage.cache_creation?.ephemeral_1h_input_tokens
    };
  }

  // OpenAI format
  if (responseBody.usage?.prompt_tokens !== undefined) {
    return {
      prompt_tokens: responseBody.usage.prompt_tokens || 0,
      completion_tokens: responseBody.usage.completion_tokens || 0,
      cached_tokens: responseBody.usage.cached_tokens ?? responseBody.usage.prompt_tokens_details?.cached_tokens,
      reasoning_tokens: responseBody.usage.completion_tokens_details?.reasoning_tokens
    };
  }

  // Gemini format. Antigravity / gemini-cli wrap the payload in { response: {...} }.
  const usageMetadata = responseBody.usageMetadata || responseBody.response?.usageMetadata;
  if (usageMetadata) {
    return {
      prompt_tokens: usageMetadata.promptTokenCount || 0,
      completion_tokens: usageMetadata.candidatesTokenCount || 0,
      cached_tokens: usageMetadata.cachedContentTokenCount || 0,
      reasoning_tokens: usageMetadata.thoughtsTokenCount || 0
    };
  }

  // Ollama format: prompt_eval_count/eval_count at top level (not nested under usage).
  // prompt_eval_cached_count is a cache-read subset of prompt_eval_count (cache-INCLUSIVE).
  if (responseBody.done === true &&
      (responseBody.prompt_eval_count !== undefined || responseBody.eval_count !== undefined)) {
    const prompt = responseBody.prompt_eval_count || 0;
    const completion = responseBody.eval_count || 0;
    const cached = responseBody.prompt_eval_cached_count || 0;
    return {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
      cached_tokens: cached
    };
  }

  return null;
}

// Human-readable summary of a thinking intent ("off" | "auto" | "8192" | "high").
// Mirrors the console fmtThink so the Details drawer and the log agree.
export function describeThinkingIntent(intent) {
  if (!intent || typeof intent !== "object") return null;
  if (intent.mode === "none") return "off";
  if (intent.mode === "auto") return "auto";
  if (intent.mode === "budget") return Number.isFinite(intent.budget) ? String(intent.budget) : null;
  if (intent.mode === "level" && typeof intent.level === "string") return intent.level;
  return null;
}

// Observability payload for the Details drawer: what the client asked for, what
// was actually written to the upstream body (after per-model clamps/mappings),
// and which classifier profile picked the level (null when none did). The
// classifier's per-question scores ride along so the drawer can show why it
// chose that level; the API trims them to the winner when request bodies are
// hidden from the dashboard. `classifierModel` names the model that answered
// (absent on the fallback path, where no model did) and `classifierMs` is how
// long that call took — both are metadata, never gated by the bodies toggle.
export function buildThinkingTrace({ requested, applied, classifier }) {
  const requestedLabel = describeThinkingIntent(requested);
  const appliedLabel = describeThinkingIntent(applied);
  if (!requestedLabel && !appliedLabel && !classifier) return undefined;
  const scores = Array.isArray(classifier?.scores) && classifier.scores.length > 0
    ? classifier.scores
    : null;
  const classifierModel = typeof classifier?.usedModel === "string" && classifier.usedModel
    ? classifier.usedModel
    : null;
  const classifierMs = Number.isFinite(classifier?.latencyMs) ? classifier.latencyMs : null;
  return {
    ...(requestedLabel ? { requested: requestedLabel } : {}),
    ...(appliedLabel ? { applied: appliedLabel } : {}),
    ...(classifier ? { classifier: classifier.profile, requestedTier: classifier.requested, fallback: classifier.fallback === true } : {}),
    ...(classifierModel ? { classifierModel } : {}),
    ...(classifierMs !== null ? { classifierMs } : {}),
    ...(scores ? { scores } : {}),
  };
}

export function buildRequestDetail(base, overrides = {}) {
  return {
    provider: base.provider || "unknown",
    model: base.model || "unknown",
    connectionId: base.connectionId || undefined,
    timestamp: new Date().toISOString(),
    latency: base.latency || { ttft: 0, total: 0 },
    tokens: base.tokens || { prompt_tokens: 0, completion_tokens: 0 },
    request: base.request,
    providerRequest: base.providerRequest || null,
    providerResponse: base.providerResponse || null,
    response: base.response || {},
    pxpipe: base.pxpipe || undefined,
    thinking: base.thinking || undefined,
    status: base.status || "success",
    ...overrides
  };
}

// Build the "done" summary: duration, ttft, in/out tokens with cache breakdown
export function formatDoneLine({ usage, latency, aborted, partialBytes = 0 }) {
  const u = canonicalizeUsage(usage) || usage || {};
  const inTok = u.prompt_tokens ?? u.input_tokens ?? 0;
  const outTok = u.completion_tokens ?? u.output_tokens ?? 0;
  const cacheRead = u.cached_tokens ?? u.cache_read_input_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheCreate = u.cache_creation_input_tokens ?? 0;
  const ttftStr = latency?.ttft ? ` · TTFT ${latency.ttft}ms` : "";
  let inStr = `IN ${inTok}`;
  if (cacheRead || cacheCreate) {
    const parts = [];
    if (cacheRead) parts.push(`↻${cacheRead}`);
    if (cacheCreate) parts.push(`+${cacheCreate}`);
    inStr += ` (CACHE ${parts.join(" ")})`;
  }
  const usageStr = `${inStr} · OUT ${outTok}`;
  // Same marker as logUsage(): a count we guessed must not read like a
  // measured one.
  const estimatedStr = u.estimated ? " (estimated)" : "";
  if (!aborted) return `DONE ${latency?.total ?? 0}ms${ttftStr} · ${usageStr}${estimatedStr}`;
  // Interrupted: name the reason, and report what was recovered — either the
  // estimated tokens of the partial turn or, when nothing was forwarded yet,
  // how many bytes of it there were.
  const recovered = inTok || outTok ? usageStr : partialBytes > 0 ? `partial ${partialBytes}B` : "no usage";
  return `DONE ${latency?.total ?? 0}ms${ttftStr} · ABORTED (${aborted}) · ${recovered}${inTok || outTok ? estimatedStr : ""}`;
}

export function saveUsageStats({ provider, model, tokens, connectionId, apiKey, endpoint, label = "USAGE", silent = false, ttft = 0, totalLatency = 0 }) {
  if (!tokens || typeof tokens !== "object") return;

  const inTokens = tokens.input_tokens ?? tokens.prompt_tokens ?? 0;
  const outTokens = tokens.output_tokens ?? tokens.completion_tokens ?? 0;

  if (inTokens === 0 && outTokens === 0) return;

  if (!silent) {
    const time = new Date().toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const accountSuffix = connectionId ? ` | account=${connectionId.slice(0, 8)}...` : "";
    console.log(`${COLORS.green}[${time}] 📊 [${label}] ${provider.toUpperCase()} | in=${inTokens} | out=${outTokens}${accountSuffix}${COLORS.reset}`);
  }

  // Canonicalize to one storage convention (prompt_tokens cache-inclusive) so
  // cached/cache-creation tokens survive to cost calc + stats. See canonicalizeUsage.
  const normalized = canonicalizeUsage(tokens) || {
    prompt_tokens: tokens.prompt_tokens ?? tokens.input_tokens ?? 0,
    completion_tokens: tokens.completion_tokens ?? tokens.output_tokens ?? 0
  };

  saveRequestUsage({
    provider: provider || "unknown",
    model: model || "unknown",
    tokens: normalized,
    timestamp: new Date().toISOString(),
    connectionId: connectionId || undefined,
    apiKey: apiKey || undefined,
    endpoint: endpoint || null,
    ttft,
    totalLatency,
  }).catch(() => {});
}
