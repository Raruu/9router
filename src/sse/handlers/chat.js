import "open-sse/index.js";

import {
  getProviderCredentials,
  markAccountUnavailable,
  clearAccountError,
  extractApiKey,
  resolveProviderDisplayLabel,
  validateApiKeyWithRules,
} from "../services/auth.js";
import { handleAntigravityQuotaError, clearAntigravityStrikes } from "../services/antigravityQuota.js";
import { getSettings, getProviderConnections, getProviderNodes, getCombos, getModelAliases } from "@/lib/localDb";
import { getModelInfo, getComboModels } from "../services/model.js";
import { handleChatCore } from "open-sse/handlers/chatCore.js";
import { DEFAULT_HEADROOM_URL } from "@/lib/headroom/detect";
import { getTransform as getPxpipeTransform } from "@/lib/pxpipe/loader.js";
import { appendPxpipeEvent } from "@/lib/pxpipe/events.js";
import { errorResponse, unavailableResponse } from "open-sse/utils/error.js";
import { classifyClaudeError } from "open-sse/utils/claudeCloaking.js";
import { upstreamResponseHeaders } from "open-sse/utils/upstreamHeaders.js";
import { handleComboChat, handleFusionChat, detectRequiredCapabilities } from "open-sse/services/combo.js";
import { comboMemberCapabilities } from "open-sse/providers/comboCapabilities.js";
import { buildProviderIdByPrefix } from "@/lib/providerPrefixMap.js";
import { checkFallbackError } from "open-sse/services/accountFallback.js";
import { augmentModelsWithCapacityAdapter, withCapacityAdapterStripping, getActiveAdapterStrategy } from "open-sse/services/capacityAdapter.js";
import { handleBypassRequest } from "open-sse/utils/bypassHandler.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { providerModelTag } from "open-sse/utils/providerLabel.js";
import { resolveProviderTimeouts } from "open-sse/config/timeouts.js";
import { resolveProviderRetries, shouldRetrySameKey } from "open-sse/config/retries.js";
import { detectFormatByEndpoint } from "open-sse/translator/formats.js";
import { resolveSessionIdentity } from "open-sse/utils/sessionManager.js";
import * as log from "../utils/logger.js";
import { updateProviderCredentials, checkAndRefreshToken } from "../services/tokenRefresh.js";
import { getProjectIdForConnection } from "open-sse/services/projectId.js";
import { stripModelContextMarker } from "open-sse/utils/modelMarkers.js";
import { getKeyAccessContext, enforceKeyAccess, filterAdapterModels } from "../services/keyAccess.js";
import { applyThinkingClassifier } from "../services/thinkingClassifier.js";
import { resolveSmartChoice } from "../services/systemoneRouter.js";
import { isAborted, sleepUnlessAborted, abortedResponse } from "open-sse/utils/abort.js";
import { detectClientTool } from "open-sse/utils/clientDetector.js";
import { CLAUDE_COMPACT_HEADER, CLAUDE_COMPACT_TRIGGERS, isValidClaudeCompactModel } from "@/shared/constants/cliTools.js";

function getClaudeCompactModel({ headers, endpoint }, body) {
  const model = headers?.[CLAUDE_COMPACT_HEADER];
  if (!model || !isValidClaudeCompactModel(model)) return null;
  if (!/^\/(?:api\/)?v1\/(?:v1\/)?messages\/?$/.test(endpoint)) return null;
  if (detectClientTool(headers, body) !== "claude") return null;
  if (!CLAUDE_COMPACT_TRIGGERS.includes(headers["x-claude-code-compaction"])) return null;
  const requestClass = headers["x-claude-code-request-class"];
  if (requestClass && requestClass !== "compaction") return null;
  return model.trim();
}

/**
 * Handle chat completion request
 * Supports: OpenAI, Claude, Gemini, OpenAI Responses API formats
 * Format detection and translation handled by translator
 */
export async function handleChat(request, clientRawRequest = null) {
  // The client can cancel before (or at any point during) the retry chain. The
  // signal is threaded into combo/fusion and the core so no further member,
  // account or upstream call is started for a response nobody will read.
  const clientSignal = request?.signal ?? null;
  if (isAborted(clientSignal)) return abortedResponse();

  let body;
  try {
    body = await request.json();
  } catch {
    log.warn("CHAT", "Invalid JSON body");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid JSON body");
  }

  // Build clientRawRequest for logging (if not provided)
  if (!clientRawRequest) {
    const url = new URL(request.url);
    clientRawRequest = {
      endpoint: url.pathname,
      body,
      headers: Object.fromEntries(request.headers.entries())
    };
  }
  // Claude Code marks a 1M-context request as `<model>[1m]`; the marker matches
  // no combo, alias or provider/model pair, so it must not reach resolution.
  // The capability travels in the anthropic-beta header, forwarded as-is.
  const { model: originalModel, contextMarker: originalMarker } = stripModelContextMarker(body.model);
  if (originalMarker) body.model = originalModel;

  const compactModel = getClaudeCompactModel(clientRawRequest, body);
  // This per-client preference is private to the gateway, including on normal turns.
  if (clientRawRequest.headers?.[CLAUDE_COMPACT_HEADER] !== undefined) {
    const headers = { ...clientRawRequest.headers };
    delete headers[CLAUDE_COMPACT_HEADER];
    clientRawRequest = { ...clientRawRequest, headers };
  }
  const session = resolveSessionIdentity({ headers: clientRawRequest?.headers, body });
  const sessionId = session?.sessionId || null;

  // Request summary is emitted as the unified "▶" line in chatCore (has fmt/thinking/account)

  // Log API key (masked)
  const authHeader = request.headers.get("Authorization");
  const apiKey = extractApiKey(request);
  if (authHeader && apiKey) {
    const masked = log.maskKey(apiKey);
    log.debug("AUTH", `API Key: ${masked}`);
  } else {
    log.debug("AUTH", "No API key provided (local mode)");
  }

  // Enforce the API key when required, and always apply its per-key rules
  // (limits, allowed models) when one is presented.
  const settings = await getSettings();
  // The effective model (Claude Code compaction target when present), resolved
  // before the per-key model allow-list check below.
  const { model: modelStr, contextMarker } = compactModel
    ? stripModelContextMarker(compactModel)
    : { model: originalModel, contextMarker: originalMarker };
  if (apiKey) {
    const keyCheck = await validateApiKeyWithRules(apiKey, modelStr);
    if (!keyCheck.valid) {
      log.warn("AUTH", `${keyCheck.error} (key=${log.maskKey(apiKey)})`);
      return errorResponse(keyCheck.status || HTTP_STATUS.UNAUTHORIZED, keyCheck.error);
    }
  } else if (settings.requireApiKey) {
    log.warn("AUTH", "Missing API key (requireApiKey=true)");
    return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
  }

  if (!originalModel) {
    log.warn("CHAT", "Missing model");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing model");
  }

  // Both targets must be authorized before bypass, combo expansion or credential lookup.
  const keyAccess = await getKeyAccessContext(request);
  const keyAccessDenied = await enforceKeyAccess(keyAccess, originalModel);
  if (keyAccessDenied) return keyAccessDenied;

  if (modelStr !== originalModel) {
    const compactDenied = await enforceKeyAccess(keyAccess, modelStr);
    if (compactDenied) return compactDenied;
    body.model = modelStr;
  }

  // Bypass naming/warmup requests before combo rotation to avoid wasting rotation slots
  const userAgent = request?.headers?.get("user-agent") || "";
  const bypassResponse = handleBypassRequest(body, modelStr, userAgent, !!settings.ccFilterNaming);
  if (bypassResponse) return bypassResponse.response || bypassResponse;

  // Combo lookup happens before the classifier so the first-supported pick can
  // use the union of the combo's member levels. Pure DB read — the access and
  // bypass decisions above are unaffected.
  const comboModels = await getComboModels(modelStr);

  // Thinking Effort Classifier: a client selects a classifier profile by sending
  // its name as the effort value (advertised in capabilities.effort_tiers). The
  // name is replaced here, before combo expansion, so every member of a combo
  // gets the same decided level; the per-member thinking clamp then applies as
  // usual. Fail-open: an unknown/inactive name or a classifier error falls back
  // to the profile's fallbackLevel, and no name at all is a no-op — unless a
  // defaultClassifier is configured, which then decides the level for requests
  // that carry no thinking intent of their own.
  const classifierDecision = await applyThinkingClassifier(body, log, {
    modelStr,
    comboModels,
    defaultClassifier: settings.defaultClassifier,
  });

  const requiredCapabilities = detectRequiredCapabilities(body);

  if (comboModels) {
    // Check for combo-specific strategy first, fallback to global
    const comboStrategies = settings.comboStrategies || {};
    const comboSpecificStrategy = comboStrategies[modelStr]?.fallbackStrategy;
    const comboStrategy = comboSpecificStrategy || settings.comboStrategy || "fallback";
    const augmentedModels = await filterAdapterModels(keyAccess, augmentModelsWithCapacityAdapter(comboModels, requiredCapabilities, settings), comboModels);
    const adapterAdded = augmentedModels.filter((m) => !comboModels.includes(m));

    if (comboStrategy === "fusion") {
      log.info("CHAT", `Combo "${modelStr}" with ${comboModels.length} models (strategy: fusion)`);
      return handleFusionChat({
        body,
        models: comboModels,
        handleSingleModel: (b, m, isPanel) => {
          let cleanRawReq = clientRawRequest;
          if (isPanel && clientRawRequest) {
            const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
            cleanRawReq = { ...clientRawRequest, body: cleanBody };
          }
          return handleSingleModelChat(b, m, cleanRawReq, request, apiKey, modelStr, false, null, classifierDecision);
        },
        log,
        comboName: modelStr,
        judgeModel: comboStrategies[modelStr]?.judgeModel,
        tuning: comboStrategies[modelStr]?.fusionTuning,
        signal: clientSignal,
      });
    }

    const comboStickyLimit = settings.comboStickyRoundRobinLimit;
    const comboCfg = comboStrategies[modelStr] || {};
    const resolveMemberContext = await memberContextResolver(settings);
    log.info("CHAT", `Combo "${modelStr}" with ${augmentedModels.length} models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
    return handleComboChat({
      body,
      models: augmentedModels,
      handleSingleModel: withCapacityAdapterStripping(
        (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, modelStr, true, null, classifierDecision),
        adapterAdded
      ),
      log,
      comboName: modelStr,
      comboStrategy,
      comboStickyLimit,
      resolveMemberRetries: memberRetryResolver(settings),
      contextFit: !!settings.comboContextFit,
      resolveMemberContext,
      sessionId,
      smartPolicy: comboCfg.smartPolicy || "smart",
      sessionSticky: comboCfg.sessionSticky !== false,
      confidenceThreshold: typeof comboCfg.confidenceThreshold === "number" ? comboCfg.confidenceThreshold : 0.8,
      signal: clientSignal,
      resolveSmartChoice: comboStrategy === "smart"
        ? (b, m) => resolveSmartChoice({
            body: b,
            models: m,
            routerModel: comboCfg.routerModel,
            log,
          })
        : null,
    });
  }

  // Single model request — may still switch to a capacity-adapter model if the
  // target lacks a capability the request needs (e.g. no vision, request has an image).
  const soloAugmented = await filterAdapterModels(keyAccess, augmentModelsWithCapacityAdapter([modelStr], requiredCapabilities, settings), [modelStr]);
  if (soloAugmented.length > 1) {
    const adapterAdded = soloAugmented.filter((m) => m !== modelStr);
    log.info("CHAT", `Capacity adapter for [${[...requiredCapabilities].join(",")}] on "${modelStr}" → trying ${soloAugmented.join(", ")}`);
    return handleComboChat({
      body,
      models: soloAugmented,
      handleSingleModel: withCapacityAdapterStripping(
        (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, null, true, null, classifierDecision),
        adapterAdded
      ),
      log,
      comboName: modelStr,
      comboStrategy: getActiveAdapterStrategy(requiredCapabilities, settings),
      resolveMemberRetries: memberRetryResolver(settings),
      signal: clientSignal
    });
  }

  return handleSingleModelChat(body, modelStr, clientRawRequest, request, apiKey, contextMarker ? `${modelStr.slice(modelStr.indexOf("/") + 1)}[${contextMarker}]` : null, false, null, classifierDecision);
}

/**
 * Handle single model chat request
 *
 * @param {string|null} responseModelOverride - Combo name to echo back as the
 *   response `model` (opt-in via the comboNameInResponse setting). Set by the
 *   combo branches; an outer combo wins over a nested one via `??`.
 * @param {string|null} requestedModel - The model string the client actually
 *   asked for (with its context marker), used by account selection to filter
 *   Codex connections by `enabledModels`. Combo members pass the member id.
 * @param {boolean} comboRetryContext - True when called from the combo loop so
 *   providerRetries apply to per-key retries.
 */

// In-process retry signal for combo same-member retries. Attached as a plain
// property (never a header) so it stays server-side: the combo loop reads the
// serving provider id, the underlying error status, and how long until the
// accounts are usable again. The outer response status alone can't express
// this (e.g. a 503 from 429-locked accounts is retryable after the lock, a
// 503 from 401-locked accounts is not). Fail-open: advisory only.
function withRetrySignal(response, provider, status, retryAfterMs) {
  try {
    response.retrySignal = {
      providerId: provider,
      status: status ?? null,
      retryAfterMs: typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs)
        ? Math.max(0, retryAfterMs)
        : 0,
    };
  } catch {
    // Ignore — a missing signal just means "advance", never a throw.
  }
  return response;
}

// Milliseconds until rate-limited accounts are usable again, from the ISO
// retryAfter date the credentials layer reports. Falls back to the
// classification cooldown when the date is missing or unparseable.
function resolveRetryWaitMs(retryAfter, status, errorText) {
  const remaining = Date.parse(retryAfter) - Date.now();
  if (Number.isFinite(remaining)) return Math.max(0, remaining);
  try {
    return checkFallbackError(status || 503, errorText || "").cooldownMs || 0;
  } catch {
    return 0;
  }
}

// Per-provider combo retry lookup for handleComboChat, built from settings.
function memberRetryResolver(settings) {
  const providerRetries = (settings && settings.providerRetries) || {};
  return (providerId) => resolveProviderRetries(providerRetries[providerId]);
}

// Context-window resolver for combo context-fit routing, built once per request.
// Reads the same capability context the /v1/models route uses, so a member's
// window matches what the dashboard advertises: custom node prefixes, model
// aliases and nested combos all resolve, and getCapabilitiesForModel floors at
// the 200K default for unknown models (identical to every other consumer).
// Returns null when the feature is off or nothing resolves, so handleComboChat
// keeps its exact current behavior.
async function memberContextResolver(settings) {
  if (!settings?.comboContextFit) return null;
  try {
    const [connections, nodes, combos, modelAliases] = await Promise.all([
      getProviderConnections(),
      getProviderNodes(),
      getCombos(),
      getModelAliases(),
    ]);
    const comboByName = new Map();
    for (const combo of combos || []) {
      if (typeof combo?.name === "string" && !comboByName.has(combo.name)) comboByName.set(combo.name, combo);
    }
    const ctx = { providerIdByPrefix: buildProviderIdByPrefix(connections, nodes), modelAliases, comboByName };
    return (member) => {
      try {
        return comboMemberCapabilities(member, ctx, 0, new Set())?.contextWindow || 0;
      } catch {
        return 0; // unresolvable member -> treated as fitting, position preserved
      }
    };
  } catch (error) {
    log.warn("CHAT", `context-fit resolver unavailable: ${error.message}`);
    return null;
  }
}
async function handleSingleModelChat(body, modelStr, clientRawRequest = null, request = null, apiKey = null, responseModelOverride = null, comboRetryContext = false, requestedModel = null, classifierDecision = null) {
  // Same client signal as handleChat: every nested combo/fusion and every
  // account attempt below must stop once the caller is gone.
  const clientSignal = request?.signal ?? null;
  if (isAborted(clientSignal)) return abortedResponse();

  const modelInfo = await getModelInfo(modelStr);

  // If provider is null, this might be a combo name - check and handle
  if (!modelInfo.provider) {
    const comboModels = await getComboModels(modelStr);
    if (comboModels) {
      const chatSettings = await getSettings();
      // Check for combo-specific strategy first, fallback to global
      const comboStrategies = chatSettings.comboStrategies || {};
      const comboSpecificStrategy = comboStrategies[modelStr]?.fallbackStrategy;
      const comboStrategy = comboSpecificStrategy || chatSettings.comboStrategy || "fallback";
      const requiredCapabilities = detectRequiredCapabilities(body);
      // Nested combo (a combo member that is itself a combo): the access decision
      // was made on the outer target; only drop adapter models the key may not call.
      const keyAccess = await getKeyAccessContext(request);
      const augmentedModels = await filterAdapterModels(keyAccess, augmentModelsWithCapacityAdapter(comboModels, requiredCapabilities, chatSettings), comboModels);
      const adapterAdded = augmentedModels.filter((m) => !comboModels.includes(m));
      const nestedOverride = responseModelOverride ?? modelStr;

      if (comboStrategy === "fusion") {
        log.info("CHAT", `Combo "${modelStr}" with ${comboModels.length} models (strategy: fusion)`);
        return handleFusionChat({
          body,
          models: comboModels,
          handleSingleModel: (b, m, isPanel) => {
            let cleanRawReq = clientRawRequest;
            if (isPanel && clientRawRequest) {
              const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
              cleanRawReq = { ...clientRawRequest, body: cleanBody };
            }
            return handleSingleModelChat(b, m, cleanRawReq, request, apiKey, nestedOverride, false, null, classifierDecision);
          },
          log,
          comboName: modelStr,
          judgeModel: comboStrategies[modelStr]?.judgeModel,
          tuning: comboStrategies[modelStr]?.fusionTuning,
          signal: clientSignal,
        });
      }

      const comboStickyLimit = chatSettings.comboStickyRoundRobinLimit;
      const comboCfg = comboStrategies[modelStr] || {};
      const nestedSession = resolveSessionIdentity({ headers: clientRawRequest?.headers, body });
      const nestedSessionId = nestedSession?.sessionId || null;
      const resolveMemberContext = await memberContextResolver(chatSettings);
      log.info("CHAT", `Combo "${modelStr}" with ${augmentedModels.length} models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
      return handleComboChat({
        body,
        models: augmentedModels,
        handleSingleModel: withCapacityAdapterStripping(
          (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, nestedOverride, true, null, classifierDecision),
          adapterAdded
        ),
        log,
        comboName: modelStr,
        comboStrategy,
        comboStickyLimit,
        resolveMemberRetries: memberRetryResolver(chatSettings),
        contextFit: !!chatSettings.comboContextFit,
        resolveMemberContext,
        sessionId: nestedSessionId,
        smartPolicy: comboCfg.smartPolicy || "smart",
        sessionSticky: comboCfg.sessionSticky !== false,
        confidenceThreshold: typeof comboCfg.confidenceThreshold === "number" ? comboCfg.confidenceThreshold : 0.8,
        signal: clientSignal,
        resolveSmartChoice: comboStrategy === "smart"
          ? (b, m) => resolveSmartChoice({
              body: b,
              models: m,
              routerModel: comboCfg.routerModel,
              log,
            })
          : null,
      });
    }
    log.warn("CHAT", "Invalid model format", { model: modelStr });
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid model format");
  }

  const { provider, model } = modelInfo;

  // Routing shown in the unified "▶" line (client model → provider/model)

  // Extract userAgent from request
  const userAgent = request?.headers?.get("user-agent") || "";

  // Try with available accounts (fallback on errors)
  const excludeConnectionIds = new Set();
  let lastError = null;
  let lastStatus = null;
  let lastHeaders = null;
  // Cooldown computed by the last failed attempt. Always-unlock keys persist no
  // lock, so this is what keeps Combo Retries' backoff intact at the terminal
  // "no more accounts" response.
  let lastFailureCooldownMs = 0;

  while (true) {
    if (isAborted(clientSignal)) return abortedResponse();

    const credentials = await getProviderCredentials(provider, excludeConnectionIds, model, { requestedModel: requestedModel || model });

    // All accounts unavailable
    if (!credentials || credentials.allRateLimited) {
      if (credentials?.allRateLimited) {
        const errorMsg = lastError || credentials.lastError || "Unavailable";
        const status = HTTP_STATUS.SERVICE_UNAVAILABLE;
        const tag = providerModelTag(provider, credentials.providerSpecificData, model);
        log.warn("CHAT", `[${tag}] ${errorMsg} (${credentials.retryAfterHuman})`);
        return withRetrySignal(
          unavailableResponse(status, `[${tag}] ${errorMsg}`, credentials.retryAfter, credentials.retryAfterHuman, lastHeaders),
          provider,
          lastStatus,
          resolveRetryWaitMs(credentials.retryAfter, lastStatus, errorMsg)
        );
      }
      if (excludeConnectionIds.size === 0) {
        const label = await resolveProviderDisplayLabel(provider);
        log.warn("AUTH", `No active credentials for provider: ${label}`);
        return errorResponse(HTTP_STATUS.NOT_FOUND, `No active credentials for provider: ${label}`);
      }
      log.warn("CHAT", "No more accounts available", { provider: await resolveProviderDisplayLabel(provider) });
      return withRetrySignal(
        errorResponse(lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE, lastError || "All accounts unavailable", lastHeaders),
        provider,
        lastStatus,
        lastFailureCooldownMs > 0
          ? lastFailureCooldownMs
          : resolveRetryWaitMs(null, lastStatus, lastError)
      );
    }

    // Account selection shown in the unified "▶" line (acc:...)
    const refreshedCredentials = await checkAndRefreshToken(provider, credentials);
    // Per-key policy: never persist an automatic cooldown for this connection.
    // Manual locks remain effective (they are stored independently).
    const alwaysUnlock = refreshedCredentials?.alwaysUnlock === true
      || refreshedCredentials?._connection?.alwaysUnlock === true;

    // Ensure real project ID is available for providers that need it (P0 fix: cold miss)
    if ((provider === "antigravity" || provider === "gemini-cli") && !refreshedCredentials.projectId) {
      const pid = await getProjectIdForConnection(credentials.connectionId, refreshedCredentials.accessToken, provider);
      if (pid) {
        refreshedCredentials.projectId = pid;
        // Persist to DB in background so subsequent requests have it immediately
        updateProviderCredentials(credentials.connectionId, { projectId: pid }).catch(() => { });
      }
    }

    // Use shared chatCore
    const chatSettings = await getSettings();
    const { active, presets } = chatSettings.customPromptConfig || {};
    const promptPreset = chatSettings.customPromptEnabled && presets?.find(p => p.name === active);
    const providerThinking = (chatSettings.providerThinking || {})[provider] || null;
    const timeoutOverrides = resolveProviderTimeouts((chatSettings.providerTimeouts || {})[provider]);
    const providerRetryConfig = comboRetryContext
      ? resolveProviderRetries((chatSettings.providerRetries || {})[provider])
      : null;

    // Per-key retry (combo "per-key" mode): re-run this key up to `tries` times
    // after a transient failure before rotating. The lock markAccountUnavailable
    // writes is intentionally ignored for the retry — it only steers other
    // requests away from the key.
    let keyAttempt = 0;
    let failedResult = null;
    while (true) {
      const result = await handleChatCore({
        body: { ...body, model: `${provider}/${model}` },
        modelInfo: { provider, model },
        credentials: refreshedCredentials,
        log,
        clientRawRequest,
        connectionId: credentials.connectionId,
        signal: clientSignal,
        userAgent,
        apiKey,
        // Echo the combo name back instead of the member that served the request.
        responseModelOverride: chatSettings.comboNameInResponse ? responseModelOverride : null,
        ccFilterNaming: !!chatSettings.ccFilterNaming,
        rtkEnabled: !!chatSettings.rtkEnabled,
        headroomEnabled: !!chatSettings.headroomEnabled,
        headroomUrl: chatSettings.headroomUrl || DEFAULT_HEADROOM_URL,
        headroomCompressUserMessages: !!chatSettings.headroomCompressUserMessages,
        headroomTimeoutMs: chatSettings.headroomTimeoutMs,
        cavemanEnabled: !!chatSettings.cavemanEnabled,
        cavemanLevel: chatSettings.cavemanLevel || "full",
        ponytailEnabled: !!chatSettings.ponytailEnabled,
        ponytailLevel: chatSettings.ponytailLevel || "full",
        customPromptEnabled: !!chatSettings.customPromptEnabled,
        customPrompt: promptPreset?.system ?? chatSettings.customPrompt ?? "",
        customPromptPairs: promptPreset?.pairs,
        reaAllowEnabled: !!chatSettings.reaAllowEnabled,
        pxpipeEnabled: !!chatSettings.pxpipeEnabled,
        pxpipeMinChars: chatSettings.pxpipeMinChars,
        pxpipeTimeoutMs: chatSettings.pxpipeTimeoutMs,
        // Lazily warms the in-process module on first use; null when not installed (fail-open)
        pxpipeTransform: chatSettings.pxpipeEnabled ? await getPxpipeTransform() : null,
        onPxpipeEvent: appendPxpipeEvent,
        providerThinking,
        // Thinking Effort Classifier decision (profile name + level), or null.
        classifierDecision,
        // Per-provider user overrides (custom headers / connect timeout) from settings
        providerOverrides: (chatSettings.providerOverrides || {})[provider] || null,
        // Per-provider timeout overrides (ms); empty object means global defaults.
        timeoutOverrides,
        // Detect source format by endpoint + body
        sourceFormatOverride: request?.url ? detectFormatByEndpoint(new URL(request.url).pathname, body) : null,
        onCredentialsRefreshed: async (newCreds) => {
          await updateProviderCredentials(credentials.connectionId, {
            ...newCreds,
            existingProviderSpecificData: credentials.providerSpecificData,
            testStatus: "active"
          });
        },
        onRequestSuccess: async () => {
          await clearAccountError(credentials.connectionId, credentials, model);
          // "Consecutive" strikes: a success clears the breaker for this pair.
          clearAntigravityStrikes(credentials.connectionId, model);
        }
      });

      if (result.success) {
        // A 2xx stream can still fail in-band (custom Responses providers send
        // rate limits as response.failed after HTTP 200). Attach the provider id
        // so the combo peek/retry path can resolve providerRetries for this
        // actual node, not the user-visible prefix.
        try {
          result.response.retrySignal = { providerId: provider, status: null, retryAfterMs: 0 };
        } catch { /* Response is extensible in practice; never fail the request */ }
        return result.response;
      }

      // Client cancelled during the attempt: stop here so the quota refresh and
      // account-lock paths below never run for a request nobody is waiting on.
      if (isAborted(clientSignal)) return abortedResponse();

      // Local per-connection admission refusal (Antigravity concurrency bound or
      // circuit breaker): not an upstream quota error, and never a reason to
      // persist a model/account lock. Break out so the account loop rotates to
      // another connection without running the quota/mark-unavailable path.
      if (result.admission) {
        log.debug("ADMISSION", `${credentials.connectionName}: ${result.admission} — ${result.error}`);
        failedResult = result;
        break;
      }

      // A request-scoped Claude failure (model-level 429, entitlement refusal,
      // transport error) belongs to this request. Rotating accounts or cooling
      // the credential down would evict a healthy connection.
      const claudeError = provider === "claude"
        ? classifyClaudeError(result.status, result.error, result.response?.headers)
        : null;
      if (claudeError?.requestScoped) return result.response;

      // Antigravity 409/429: refresh live quota to get exact resetAt before locking
      let quotaResetMs = null;
      let resetsAtMs = result.resetsAtMs || claudeError?.resetsAtMs;
      if (provider === "antigravity" && !alwaysUnlock && (result.status === 409 || result.status === 429)) {
        quotaResetMs = await handleAntigravityQuotaError(
          credentials.connectionId, result.status, model,
          refreshedCredentials.accessToken, credentials.providerSpecificData
        );
        if (quotaResetMs) resetsAtMs = quotaResetMs;
      }

      // Exhausted Antigravity model is blocked only in RAM cache until upstream resetAt.
      // Do not persist a modelLock_* for this path.
      const failure = provider === "antigravity" && !alwaysUnlock && quotaResetMs
        ? { shouldFallback: true, cooldownMs: 0 }
        : await markAccountUnavailable(
            credentials.connectionId,
            result.status,
            result.error,
            provider,
            model,
            resetsAtMs,
            providerRetryConfig
              ? { maxBackoffMs: providerRetryConfig.maxBackoffMs, retryableStatuses: providerRetryConfig.statuses }
              : {},
          );

      lastFailureCooldownMs = Number.isFinite(failure.cooldownMs) ? failure.cooldownMs : 0;

      if (!failure.shouldFallback) return withRetrySignal(result.response, provider, result.status, 0);

      if (shouldRetrySameKey({
        mode: providerRetryConfig?.mode,
        status: result.status,
        attemptsUsed: keyAttempt,
        tries: providerRetryConfig?.tries,
        cooldownMs: failure.cooldownMs,
        maxBackoffMs: providerRetryConfig?.maxBackoffMs,
        statuses: providerRetryConfig?.statuses,
      })) {
        keyAttempt += 1;
        log.warn("FALLBACK", `↻ KEY:${credentials.connectionName} transient ${result.status}, retry ${keyAttempt}/${providerRetryConfig.tries}`);
        if (failure.cooldownMs > 0 && !(await sleepUnlessAborted(failure.cooldownMs, clientSignal))) {
          return abortedResponse();
        }
        continue;
      }

      failedResult = result;
      break;
    }

    if (failedResult.admission) {
      log.warn("ADMISSION", `⇄ ACC:${credentials.connectionName} ${failedResult.admission} → NEXT ACCOUNT`);
    } else {
      log.warn("FALLBACK", `⇄ ACC:${credentials.connectionName} UNAVAILABLE (${failedResult.status}) → NEXT ACCOUNT`);
    }
    excludeConnectionIds.add(credentials.connectionId);
    lastError = failedResult.error;
    lastStatus = failedResult.status;
    // Forward upstream rate-limit headers on the terminal error response
    // (same convention as the single-model path above).
    lastHeaders = upstreamResponseHeaders(failedResult.response?.headers);
    continue;
  }
}
