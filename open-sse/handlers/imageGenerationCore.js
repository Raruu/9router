import { createErrorResult, parseUpstreamError, formatProviderError } from "../utils/error.js";
import { providerDisplayLabel } from "../utils/providerLabel.js";
import { HTTP_STATUS } from "../config/runtimeConfig.js";
import { refreshWithRetry } from "../services/tokenRefresh.js";
import { getExecutor } from "../executors/index.js";
import { getImageAdapter } from "./imageProviders/index.js";
import { withEditImageDataUrls } from "./imageProviders/_base.js";
import { readImageUsage, urlToBase64 } from "./imageProviders/_base.js";
import { detectImageMime } from "../translator/concerns/image.js";

function serializeRequestBody(requestBody) {
  if (typeof FormData !== "undefined" && requestBody instanceof FormData) return requestBody;
  if (typeof requestBody === "string") return requestBody;
  return JSON.stringify(requestBody);
}

// A custom gateway may reject the edit shape (multipart vs JSON vs img2img)
// with a format-class error. Those never created a job, so trying the next
// candidate is safe; 429/5xx are not retried.
const EDIT_FORMAT_RETRY_STATUSES = new Set([400, 404, 405, 415, 422]);

// Raw image bytes response. Content-Type comes from the bytes' magic signature;
// falls back to the requested output_format when the bytes are unrecognized.
function binaryImageResponse(b64, outputFormat, extraHeaders = null) {
  const buf = Buffer.from(b64, "base64");
  const fmt = (outputFormat || "png").toLowerCase();
  const mime = detectImageMime(buf)
    || (fmt === "jpeg" || fmt === "jpg" ? "image/jpeg" : fmt === "webp" ? "image/webp" : "image/png");
  const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
  return new Response(buf, {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `inline; filename="image.${ext}"`,
      "Access-Control-Allow-Origin": "*",
      ...(extraHeaders || {}),
    },
  });
}

/**
 * Core image generation handler — orchestrator only.
 * Provider-specific URL/headers/body/parse/normalize live in `./imageProviders/{id}.js`.
 *
 * @param {object} options
 * @param {object} options.body - Request body { model, prompt, n, size, ... }
 * @param {object} options.modelInfo - { provider, model }
 * @param {object} options.credentials - Provider credentials
 * @param {object} [options.log] - Logger
 * @param {boolean} [options.streamToClient] - Pipe SSE to client (codex)
 * @param {boolean} [options.binaryOutput] - Return raw image bytes
 * @param {function} [options.onCredentialsRefreshed]
 * @param {function} [options.onRequestSuccess]
 * @param {function} [options.onUsage] - Receives exact provider-reported usage when available
 * @returns {Promise<{ success: boolean, response: Response, status?: number, error?: string }>}
 */
export async function handleImageGenerationCore({
  body,
  modelInfo,
  credentials,
  log,
  action = "generations",
  jobTimeoutMs,
  modelOptions = {},
  streamToClient = false,
  binaryOutput = false,
  onCredentialsRefreshed,
  onRequestSuccess,
  onUsage,
}) {
  const { provider, model } = modelInfo;
  // Display-only label: compatible nodes read as their prefix, not the
  // generated provider id, in client errors and logs.
  const displayProvider = providerDisplayLabel(provider, credentials?.providerSpecificData);

  if (!body.prompt) {
    return createErrorResult(HTTP_STATUS.BAD_REQUEST, "Missing required field: prompt");
  }

  const adapter = getImageAdapter(provider);
  if (!adapter) {
    return createErrorResult(
      HTTP_STATUS.BAD_REQUEST,
      `Provider '${displayProvider}' does not support image generation`
    );
  }

  // Edits are opt-in per adapter: a native buildEditRequest(s), or the normal
  // generations/executor path when the adapter consumes image inputs.
  if (action === "edits") {
    const canEdit = typeof adapter.buildEditRequest === "function"
      || typeof adapter.buildEditRequests === "function"
      || adapter.editViaGeneration === true;
    if (!canEdit) {
      return createErrorResult(
        HTTP_STATUS.BAD_REQUEST,
        `Provider '${displayProvider}' does not support image edits (use /v1/images/generations)`
      );
    }
    // Multipart builders need the original File parts; image-input adapters
    // need data URLs. Convert only for the latter, before the executor branch.
    if (adapter.editViaGeneration) body = await withEditImageDataUrls(body);
  }

  async function reportSuccess(tokens) {
    if (tokens) await onUsage?.(tokens);
    await onRequestSuccess?.(tokens);
  }

  async function normalizeResult(raw) {
    const normalized = adapter.normalize(raw, body.prompt);
    const result = normalized.created && Array.isArray(normalized.data) ? normalized : raw;
    // Some adapters return a prompt-only placeholder when no image was generated.
    const hasImage = Array.isArray(result?.data) && result.data.some((item) => item?.b64_json || item?.url);
    if (hasImage && !raw.error && !raw.response?.error) {
      const usage = readImageUsage(raw.usageMetadata ?? raw.response?.usageMetadata ?? raw.usage);
      await reportSuccess(usage?.tokens);
    }
    return result;
  }

  // Executor-delegating adapters: skip manual URL/headers/body, use the proven executor flow
  if (adapter.useExecutor && adapter.executeViaExecutor) {
    try {
      log?.debug?.("IMAGE", `${displayProvider.toUpperCase()} | ${model} | prompt="${body.prompt.slice(0, 50)}..." (executor)`);
      const responseBody = await adapter.executeViaExecutor(model, body, credentials, log, modelOptions);
      const finalBody = await normalizeResult(responseBody);

      if (binaryOutput) {
        const first = finalBody.data?.[0];
        let b64 = first?.b64_json;
        if (!b64 && first?.url) {
          try { b64 = await urlToBase64(first.url); } catch {}
        }
        if (b64) {
          return { success: true, response: binaryImageResponse(b64, body.output_format) };
        }
      }

      return {
        success: true,
        response: new Response(JSON.stringify(finalBody), {
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        }),
      };
    } catch (error) {
      const status = error.status || HTTP_STATUS.BAD_GATEWAY;
      const errMsg = formatProviderError(error, provider, model, status);
      log?.debug?.("IMAGE", `Executor error: ${errMsg}`);
      return createErrorResult(status, errMsg, error.resetsAtMs);
    }
  }

  let url;
  let headers;
  let requestBody;
  let pollBaseUrl;
  let editCandidates = null;

  const buildEditCandidates = async () => {
    if (typeof adapter.buildEditRequests === "function") {
      const list = await adapter.buildEditRequests({ model, body, credentials, options: modelOptions });
      return Array.isArray(list) ? list.filter(Boolean) : [];
    }
    const single = await adapter.buildEditRequest({ model, body, credentials, options: modelOptions });
    return single ? [single] : [];
  };

  try {
    if (action === "edits" && !adapter.editViaGeneration) {
      editCandidates = await buildEditCandidates();
      if (editCandidates.length === 0) throw new Error("No image edit request could be built");
    } else {
      url = adapter.buildUrl(model, credentials, body, modelOptions);
      requestBody = await adapter.buildBody(model, body, modelOptions);
      headers = adapter.buildHeaders(credentials, requestBody, model, body);
    }
  } catch (error) {
    return createErrorResult(HTTP_STATUS.BAD_REQUEST, error.message || `Invalid ${displayProvider} image request`);
  }

  log?.debug?.("IMAGE", `${displayProvider.toUpperCase()} | ${model} | prompt="${body.prompt.slice(0, 50)}..."`);

  const sendRequest = async () => {
    if (action !== "edits" || adapter.editViaGeneration) {
      return await fetch(url, {
        method: "POST",
        headers,
        body: serializeRequestBody(requestBody),
      });
    }
    for (let index = 0; index < editCandidates.length; index += 1) {
      const candidate = editCandidates[index];
      ({ url, headers, body: requestBody } = candidate);
      pollBaseUrl = candidate.pollBaseUrl;
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: serializeRequestBody(requestBody),
      });
      const hasNext = index < editCandidates.length - 1;
      if (hasNext && EDIT_FORMAT_RETRY_STATUSES.has(response.status)) {
        log?.debug?.("IMAGE", `${displayProvider.toUpperCase()} | edit shape ${index + 1}/${editCandidates.length} rejected (HTTP ${response.status}); trying the next`);
        continue;
      }
      return response;
    }
    throw new Error("No image edit request could be built");
  };

  let providerResponse;
  try {
    providerResponse = await sendRequest();
  } catch (error) {
    const errMsg = formatProviderError(error, provider, model, HTTP_STATUS.BAD_GATEWAY);
    log?.debug?.("IMAGE", `Fetch error: ${errMsg}`);
    return createErrorResult(HTTP_STATUS.BAD_GATEWAY, errMsg);
  }

  // Handle 401/403 — try token refresh (skipped for noAuth providers)
  const executor = getExecutor(provider);
  if (
    !executor?.noAuth &&
    !adapter.noAuth &&
    (providerResponse.status === HTTP_STATUS.UNAUTHORIZED ||
      providerResponse.status === HTTP_STATUS.FORBIDDEN)
  ) {
    const newCredentials = await refreshWithRetry(
      () => executor.refreshCredentials(credentials, log),
      3,
      log
    );

    if (newCredentials?.accessToken || newCredentials?.apiKey) {
      log?.info?.("TOKEN", `${displayProvider.toUpperCase()} | refreshed for image generation`);
      Object.assign(credentials, newCredentials);
      if (onCredentialsRefreshed) await onCredentialsRefreshed(newCredentials);

      try {
        if (action === "edits" && !adapter.editViaGeneration) {
          editCandidates = await buildEditCandidates();
        } else {
          requestBody = await adapter.buildBody(model, body, modelOptions);
          headers = adapter.buildHeaders(credentials, requestBody, model, body);
          url = adapter.buildUrl(model, credentials, body, modelOptions);
        }
        providerResponse = await sendRequest();
      } catch {
        log?.warn?.("TOKEN", `${displayProvider.toUpperCase()} | retry after refresh failed`);
      }
    } else {
      log?.warn?.("TOKEN", `${displayProvider.toUpperCase()} | refresh failed`);
    }
  }

  // Adapter may rewrite a rejected request once, before the failure locks the account
  if (!providerResponse.ok && adapter.buildFallbackBody) {
    const errorText = await providerResponse.clone().text().catch(() => "");
    const fallbackBody = adapter.buildFallbackBody(requestBody, providerResponse.status, errorText);
    if (fallbackBody) {
      log?.warn?.("IMAGE", `${provider.toUpperCase()} | ${model} | retrying with fallback request`);
      try {
        const fallbackHeaders = adapter.buildHeaders(credentials, fallbackBody, model, body);
        providerResponse = await fetch(url, {
          method: "POST",
          headers: fallbackHeaders,
          body: serializeRequestBody(fallbackBody),
        });
        requestBody = fallbackBody;
        headers = fallbackHeaders;
      } catch {
        log?.warn?.("IMAGE", `${provider.toUpperCase()} | fallback request failed`);
      }
    }
  }

  if (!providerResponse.ok) {
    const { statusCode, message } = await parseUpstreamError(providerResponse);
    const errMsg = formatProviderError(new Error(message), provider, model, statusCode);
    log?.debug?.("IMAGE", `Provider error: ${errMsg}`);
    return createErrorResult(statusCode, errMsg);
  }

  // Parse provider response — adapter may override (codex SSE / async polling / binary)
  let parsed;
  try {
    if (adapter.parseResponse) {
      parsed = await adapter.parseResponse(providerResponse, {
        headers,
        log,
        streamToClient,
        onRequestSuccess: reportSuccess,
        url,
        requestBody,
        model,
        body,
        action,
        jobTimeoutMs,
        pollBaseUrl,
      });
      // The stream reports success only after receiving a final image.
      if (parsed?.sseResponse) {
        return { success: true, response: parsed.sseResponse };
      }
    } else {
      parsed = await providerResponse.json();
    }
  } catch (parseError) {
    return createErrorResult(HTTP_STATUS.BAD_GATEWAY, parseError.message || `Invalid response from ${displayProvider}`);
  }

  const finalBody = await normalizeResult(parsed);

  // Binary output: decode first b64_json (or fetch url) into raw bytes
  if (binaryOutput) {
    const first = finalBody.data?.[0];
    let b64 = first?.b64_json;
    if (!b64 && first?.url) {
      try { b64 = await urlToBase64(first.url); } catch {}
    }
    if (b64) {
      // Content-Type comes from the bytes (magic signature) and the adapter may
      // attach per-provider headers (Codex image token usage).
      return {
        success: true,
        response: binaryImageResponse(b64, body.output_format, adapter.binaryResponseHeaders?.(finalBody)),
      };
    }
  }

  return {
    success: true,
    response: new Response(JSON.stringify(finalBody), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    }),
  };
}
