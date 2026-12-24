import { PROVIDER_MODELS, PROVIDER_ID_TO_ALIAS, getModelKind, normalizeExposeNonLlmKinds } from "@/shared/constants/models";
import {
  ALIAS_TO_ID,
  AI_PROVIDERS,
  FREE_PROVIDERS,
  getProviderAlias,
  isAnthropicCompatibleProvider,
  isOpenAICompatibleProvider,
} from "@/shared/constants/providers";
import { getProviderConnections, getProviderNodes, getCombos, getCustomModels, getModelAliases, getSettings } from "@/lib/localDb";
import { readProviderCatalogs } from "@/lib/db/repos/connectionsRepo.js";
import { activeCatalogProviders, catalogModelsByProvider, selectCatalogAccount, supportsLiveCatalog } from "@/shared/utils/selectableModels";
import { getDisabledModels } from "@/lib/disabledModelsDb";
import { hasValidCliToken } from "@/lib/auth/cliToken";
import { getKeyAccessContext, filterModelsListForKey } from "@/sse/services/keyAccess.js";
import { resolveKiroModels } from "open-sse/services/kiroModels.js";
import { resolveKimchiModels } from "open-sse/services/kimchiModels.js";
import { resolveQoderModels, routableQoderModels } from "open-sse/services/qoderModels.js";
import { resolveCopilotModels } from "open-sse/services/copilotModels.js";
import { resolveClinepassModels, resolveClineModels } from "open-sse/services/clinepassModels.js";
import { resolveGrokCliModels } from "open-sse/services/grokCliModels.js";
import { resolveCursorModels } from "open-sse/services/cursorModels.js";
import { resolveZedModels } from "open-sse/shared/zedAuth.js";
import { resolveCommandCodeModels } from "open-sse/services/commandcodeModels.js";
import { resolveMiniMaxModels } from "open-sse/services/minimaxModels.js";
import { resolveCodeBuddyModels } from "open-sse/services/codebuddyModels.js";
import { installCodeBuddyMetadataSource } from "open-sse/providers/codebuddyMetadataOverride.js";
import { updateProviderCredentials } from "@/sse/services/tokenRefresh";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { capabilitiesFromServiceKind, getCapabilitiesForModel } from "open-sse/providers/capabilities.js";
import { getThinkingLevels } from "open-sse/providers/thinkingLevels.js";
import { comboCapabilities, comboEffortTiers, mergeMemberCapabilities, withClassifierTiers } from "open-sse/providers/comboCapabilities.js";
import { buildProviderIdByPrefix } from "@/lib/providerPrefixMap";
import { getActiveClassifierNames } from "@/lib/localDb";
import { getAzureDeploymentPool } from "open-sse/providers/azureDeployment.js";

// Qoder shares one live resolver across intl (qoder) and CN (qoder-cn); the
// credentials carry the provider id so qoderModels picks the right region's
// catalog endpoint.
async function resolveQoderLiveModels(conn, provider) {
  const result = await resolveQoderModels({
    provider,
    accessToken: conn.accessToken,
    // PAT (pt-...) connections keep the token in apiKey; without it the live
    // catalog silently fails and /v1/models falls back to the static list.
    apiKey: conn.apiKey,
    refreshToken: conn.refreshToken,
    email: conn.email,
    displayName: conn.displayName,
    providerSpecificData: conn.providerSpecificData || {}
  });
  // Visible + hidden (enable:false) catalog keys — chat routes all of them.
  const models = routableQoderModels(result);
  if (!models.length) return null;
  return { models: models.map((m) => ({ id: m.id, name: m.name })) };
}

// Combo seats and static model rows use UI aliases; the model registry also
// has transport aliases. Capability overrides and catalog limits are keyed by
// provider id.
const ALIAS_TO_PROVIDER_ID = {
  ...Object.fromEntries(
    Object.entries(PROVIDER_ID_TO_ALIAS).map(([id, alias]) => [alias, id])
  ),
  ...ALIAS_TO_ID,
};

function comboSeatCapabilities(seat) {
  const slash = seat.indexOf("/");
  if (slash <= 0) return null;
  const alias = seat.slice(0, slash);
  // Strip a trailing thinking-level override like "(max)" or "(high)" before the
  // capability lookup — it is not part of the model id. Otherwise the lookup
  // misses the provider-scoped catalog entry and falls through to a default.
  const model = seat.slice(slash + 1).replace(/\([^()]+\)\s*$/, "").trim();
  return getCapabilitiesForModel(ALIAS_TO_PROVIDER_ID[alias] || alias, model);
}

const OPENCODE_CACHE_TTL_MS = 5 * 60 * 1000;
const OPENCODE_ERROR_TTL_MS = 30 * 1000;
const OPENCODE_FETCH_TIMEOUT_MS = 4000;
let opencodeModelsCache = { result: null, expiresAt: 0 };
let opencodeModelsInflight = null;

export function resetOpencodeModelsCache() {
  opencodeModelsCache = { result: null, expiresAt: 0 };
  opencodeModelsInflight = null;
}

async function fetchOpencodeLiveModels() {
  const now = Date.now();
  if (opencodeModelsCache.expiresAt > now) {
    return opencodeModelsCache.result;
  }
  if (opencodeModelsInflight) return opencodeModelsInflight;

  opencodeModelsInflight = (async () => {
    try {
      const res = await fetch("https://opencode.ai/zen/v1/models", {
        headers: { "x-opencode-client": "desktop" },
        cache: "no-store",
        signal: AbortSignal.timeout(OPENCODE_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        opencodeModelsCache = { result: opencodeModelsCache.result, expiresAt: Date.now() + OPENCODE_ERROR_TTL_MS };
        return opencodeModelsCache.result;
      }
      const data = await res.json();
      const raw = Array.isArray(data?.models) ? data.models : Array.isArray(data?.data) ? data.data : [];
      const KNOWN_FREE = new Set(["big-pickle"]);
      const DEAD = new Set(["deepseek-v4-flash-free"]);
      const models = raw
        .filter((m) => {
          const id = m?.id || m?.name;
          if (typeof id !== "string") return false;
          return id.endsWith("-free") || KNOWN_FREE.has(id);
        })
        .filter((m) => !DEAD.has(m?.id || m?.name))
        .map((m) => {
          const id = m.id || m.name;
          const caps = {};
          if (m.limit?.context) caps.contextWindow = m.limit.context;
          if (m.limit?.output) caps.maxOutput = m.limit.output;
          if (m.capabilities?.reasoning?.supported) caps.reasoning = true;
          if (m.capabilities?.tools?.supported) caps.tools = true;
          return { id, name: m.name || id, capabilities: Object.keys(caps).length ? caps : undefined };
        });
      const result = models.length ? { models } : null;
      opencodeModelsCache = { result, expiresAt: Date.now() + OPENCODE_CACHE_TTL_MS };
      return result;
    } catch {
      opencodeModelsCache = { result: opencodeModelsCache.result, expiresAt: Date.now() + OPENCODE_ERROR_TTL_MS };
      return opencodeModelsCache.result;
    } finally {
      opencodeModelsInflight = null;
    }
  })();

  return opencodeModelsInflight;
}

// Per-provider live model resolvers. Each receives a connection record and
// returns { models: [{ id, name? }, ...] } | null on failure.
// Adding a provider here makes /v1/models prefer the live catalog for it.
const codeBuddyLiveResolver = (providerId) => async (conn) => {
  installCodeBuddyMetadataSource();
  const result = await resolveCodeBuddyModels(conn, providerId, {
    log: console,
    onCredentialsRefreshed: async (refreshed) => {
      await updateProviderCredentials(conn.id, {
        ...refreshed,
        existingProviderSpecificData: conn.providerSpecificData || {},
      });
    },
  });
  return result?.models?.length ? { models: result.models } : null;
};

const LIVE_MODEL_RESOLVERS = {
  "codebuddy-cn": codeBuddyLiveResolver("codebuddy-cn"),
  "codebuddy-intl": codeBuddyLiveResolver("codebuddy-intl"),
  minimax: (conn) => resolveMiniMaxModels(conn),
  opencode: () => fetchOpencodeLiveModels(),
  kiro: async (conn) => {
    const result = await resolveKiroModels({
      accessToken: conn.accessToken,
      refreshToken: conn.refreshToken,
      providerSpecificData: conn.providerSpecificData || {}
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  qoder: async (conn) => resolveQoderLiveModels(conn, "qoder"),
  "qoder-cn": async (conn) => resolveQoderLiveModels(conn, "qoder-cn"),
  kimchi: async (conn) => {
    const result = await resolveKimchiModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
      providerSpecificData: conn.providerSpecificData || {}
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  github: async (conn) => {
    const result = await resolveCopilotModels({
      accessToken: conn.accessToken,
      refreshToken: conn.refreshToken,
      providerSpecificData: conn.providerSpecificData || {}
    }, {
      log: console,
      onCredentialsRefreshed: async (refreshed) => {
        await updateProviderCredentials(conn.id, {
          copilotToken: refreshed.copilotToken,
          copilotTokenExpiresAt: refreshed.copilotTokenExpiresAt,
          existingProviderSpecificData: conn.providerSpecificData || {},
        });
      },
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  clinepass: async (conn) => {
    const result = await resolveClinepassModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  cline: async (conn) => {
    const result = await resolveClineModels({
      accessToken: conn.accessToken,
      apiKey: conn.apiKey,
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  "grok-cli": async (conn) => {
    const proxy = await resolveConnectionProxyConfig(conn.providerSpecificData || {});
    const result = await resolveGrokCliModels({
      ...conn,
      connectionId: conn.id,
    }, {
      log: console,
      proxyOptions: {
        connectionProxyEnabled: proxy.connectionProxyEnabled === true,
        connectionProxyUrl: proxy.connectionProxyUrl || "",
        connectionNoProxy: proxy.connectionNoProxy || "",
        vercelRelayUrl: proxy.vercelRelayUrl || "",
        strictProxy: proxy.strictProxy === true,
      },
      onCredentialsRefreshed: async (refreshed) => {
        await updateProviderCredentials(conn.id, {
          ...refreshed,
          existingProviderSpecificData: conn.providerSpecificData || {},
        });
      },
    });
    return result?.models?.length ? { models: result.models } : null;
  },
  cursor: async (conn) => {
    const result = await resolveCursorModels({
      accessToken: conn.accessToken,
      providerSpecificData: conn.providerSpecificData || {},
    }, { log: console });
    return result?.models?.length ? { models: result.models } : null;
  },
  zed: async (conn) => {
    const result = await resolveZedModels({
      accessToken: conn.accessToken,
      providerSpecificData: conn.providerSpecificData || {},
    });
    if (!result?.models?.length) return null;
    return {
      models: result.models
        .filter((m) => !m.isDisabled)
        .map((m) => ({
          id: m.id,
          name: m.name,
          capabilities: m.supportsTools ? { tools: true } : undefined,
        })),
    };
  },
  // CommandCode's catalog is public and account-independent, so no per-connection
  // credentials are needed — the connection only has to exist and be active.
  commandcode: async () => {
    const result = await resolveCommandCodeModels();
    if (!result?.models?.length) return null;
    return { models: result.models.map(({ id, name }) => ({ id, name })) };
  },
};

const parseOpenAIStyleModels = (data) => {
  if (Array.isArray(data)) return data;
  return data?.data || data?.models || data?.results || [];
};

// Header sent by fetchCompatibleModelIds to detect cross-instance /models fetches
// and break recursive loops between 9router instances connected to each other.
const INTERNAL_MODELS_FETCH_HEADER = "x-9r-internal-models-fetch";

// LLM kind sentinel — combos/models with no explicit kind default to LLM
const LLM_KIND = "llm";

// `modelsExposure` setting → which sources GET /v1/models draws from. Applies to
// the default LLM list only; /v1/models/{kind} always advertises everything, so
// a client narrowing the chat catalog does not lose its tts/image/embedding ids.
export const MODELS_EXPOSURE = {
  all: { combos: true, models: true },
  combos: { combos: true, models: false },
  models: { combos: false, models: true },
};

// Map per-model `type` field (in PROVIDER_MODELS) to service kind.
// Models without `type` are treated as LLM.
const MODEL_TYPE_TO_KIND = {
  image: "image",
  tts: "tts",
  embedding: "embedding",
  stt: "stt",
  imageToText: "imageToText",
  video: "video",
  // Decision models (e.g. oc/jev-1.13-free) only speak /v1/systemone. Listing
  // them as LLMs makes clients pick them for chat, where the upstream rejects
  // the protocol with 400 ModelProtocolUnsupported.
  systemone: "systemone",
};

function modelKind(model) {
  const k = model?.kind || model?.type;
  if (!k) return LLM_KIND;
  return MODEL_TYPE_TO_KIND[k] || LLM_KIND;
}

// For dynamic/unknown model IDs (compatible providers, alias map, custom models)
// fall back to provider-level kind matching when per-model type is unavailable.
function inferKindFromUnknownModelId(modelId) {
  const lower = String(modelId).toLowerCase();
  if (/embed/.test(lower)) return "embedding";
  if (/tts|speech|audio|voice/.test(lower)) return "tts";
  if (/image|imagen|dall-?e|flux|sdxl|sd-|stable-diffusion/.test(lower)) return "image";
  return LLM_KIND;
}

async function fetchCompatibleModelIds(connection) {
  if (!connection?.apiKey) return [];

  const baseUrl = typeof connection?.providerSpecificData?.baseUrl === "string"
    ? connection.providerSpecificData.baseUrl.trim().replace(/\/$/, "")
    : "";

  if (!baseUrl) return [];

  let url = `${baseUrl}/models`;
  const headers = {
    "Content-Type": "application/json",
  };

  if (isOpenAICompatibleProvider(connection.provider)) {
    headers.Authorization = `Bearer ${connection.apiKey}`;
  } else if (isAnthropicCompatibleProvider(connection.provider)) {
    if (url.endsWith("/messages/models")) {
      url = url.slice(0, -9);
    } else if (url.endsWith("/messages")) {
      url = `${url.slice(0, -9)}/models`;
    }
    headers["x-api-key"] = connection.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers.Authorization = `Bearer ${connection.apiKey}`;
  } else {
    return [];
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(url, {
      method: "GET",
      headers: { ...headers, [INTERNAL_MODELS_FETCH_HEADER]: "1" },
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) return [];

    const data = await response.json();
    const rawModels = parseOpenAIStyleModels(data);

    return Array.from(
      new Set(
        rawModels
          .map((model) => model?.id || model?.name || model?.model)
          .filter((modelId) => typeof modelId === "string" && modelId.trim() !== "")
      )
    );
  } catch {
    return [];
  }
}

// Provider matches kindFilter when its serviceKinds intersect the requested kinds.
// LLM is the default kind for providers missing serviceKinds.
function providerMatchesKinds(providerId, kindFilter) {
  const provider = AI_PROVIDERS[providerId];
  const kinds = Array.isArray(provider?.serviceKinds) && provider.serviceKinds.length > 0
    ? provider.serviceKinds
    : [LLM_KIND];
  return kindFilter.some((k) => kinds.includes(k));
}

// Combo matches kindFilter when its `kind` field is in the list.
// Combos with no kind are treated as LLM.
function comboMatchesKinds(combo, kindFilter) {
  const kind = combo?.kind || LLM_KIND;
  return kindFilter.includes(kind);
}

// Combo members are stored as the model picker's `{prefix}/{model}` strings,
// where the prefix may be a connection's custom prefix, the provider's static
// alias, or the raw provider id. Capabilities are keyed by provider id, so map
// every prefix a member could carry back to one — see @/lib/providerPrefixMap.

// Combo capability merging lives in open-sse/providers/comboCapabilities.js so
// the dashboard's model-detail endpoint can reuse it without pulling this
// route's provider connections and live-catalog resolvers along with it.
// Re-exported because tests/unit/combo-capabilities-merge.test.js imports it
// from here.
export { mergeMemberCapabilities };

/**
 * Build OpenAI-format models list filtered by service kinds.
 * @param {string[]} kindFilter - List of service kinds to include (e.g. ["llm"], ["webSearch","webFetch"]).
 * @param {object} [options]
 * @param {boolean} [options.skipDynamicFetch] - Skip upstream /models fetches.
 * @param {"all"|"combos"|"models"} [options.exposure] - Which entries to advertise.
 * @param {"max"|"min"} [options.comboLimitStrategy] - Which member's numeric limits a combo advertises.
 * @param {"union"|"intersection"} [options.comboEffortStrategy] - Which member thinking levels a combo advertises as capabilities.effort_tiers.
 */
/**
 * Advertise Thinking Effort Classifier tiers on a direct (non-combo) model.
 * Returns the capabilities object to emit: the original when nothing changes,
 * else a clone carrying `effort_tiers` = [real levels…, classifier names…].
 * Never mutates the shared capabilities object (it is a module-level cache).
 */
function withDirectClassifierTiers(caps, providerId, modelId, classifierNames) {
  if (!caps?.reasoning || !classifierNames?.length) return caps;
  const levels = getThinkingLevels(providerId, modelId, caps) || [];
  const tiers = withClassifierTiers(levels, classifierNames);
  if (!tiers) return caps;
  return { ...caps, effort_tiers: tiers };
}

export async function buildModelsList(kindFilter, options = {}) {
  // When this header is present, the /v1/models request came from another
  // 9router instance's fetchCompatibleModelIds — skip dynamic fetch to break
  // cross-instance recursive loops.
  const skipDynamicFetch = options.skipDynamicFetch === true;
  // Gate each source before it runs rather than filtering the result, so
  // combos-only also skips the live-catalog and compatible-provider fetches
  // instead of paying for models it would throw away.
  const exposure = MODELS_EXPOSURE[options.exposure] || MODELS_EXPOSURE.all;
  let connections = [];
  try {
    connections = await getProviderConnections();
    connections = connections.filter(c => c.isActive !== false);
  } catch (e) {
    console.log("Could not fetch providers, returning all models");
  }

  // Provider nodes are fetched UNFILTERED: a custom node's connections can all
  // be deactivated while its models and catalog pins remain, and a combo member
  // pointing at that node must still resolve to its id (otherwise the member
  // falls back to provider-agnostic rules and advertises the wrong levels).
  let providerNodes = [];
  try {
    providerNodes = await getProviderNodes();
  } catch (e) {
    console.log("Could not fetch provider nodes");
  }

  let combos = [];
  try {
    combos = await getCombos();
  } catch (e) {
    console.log("Could not fetch combos");
  }

  let customModels = [];
  try {
    customModels = await getCustomModels();
  } catch (e) {
    console.log("Could not fetch custom models");
  }

  let modelAliases = {};
  try {
    modelAliases = await getModelAliases();
  } catch (e) {
    console.log("Could not fetch model aliases");
  }

  let disabledByAlias = {};
  try {
    disabledByAlias = await getDisabledModels();
  } catch (e) {
    console.log("Could not fetch disabled models");
  }
  const isProviderDisabled = (alias) =>
    Array.isArray(disabledByAlias[alias]) && disabledByAlias[alias].includes("*");
  const isDisabled = (alias, modelId) =>
    Array.isArray(disabledByAlias[alias]) &&
    (disabledByAlias[alias].includes("*") || disabledByAlias[alias].includes(modelId));

  let savedModels = {};
  try {
    const catalogs = await readProviderCatalogs(activeCatalogProviders(connections));
    for (const entry of catalogs.values()) {
      if (entry.routable?.length) {
        const visible = new Set(entry.models.map((m) => m.id));
        for (const id of entry.routable) {
          if (!visible.has(id)) entry.models.push({ id });
        }
      }
    }
    savedModels = catalogModelsByProvider(catalogs);
  } catch (error) {
    console.warn("[models] Failed to load saved catalogs", error.name);
  }

  // Thinking Effort Classifier profile names — appended to every reasoning
  // model's `capabilities.effort_tiers` so a client can select one by sending
  // the name as its effort value. Empty when no classifier is active.
  let classifierNames = [];
  try {
    classifierNames = await getActiveClassifierNames();
  } catch (e) {
    console.log("Could not fetch thinking classifiers");
  }

  const activeConnectionByProvider = new Map();
  for (const conn of connections) {
    if (!activeConnectionByProvider.has(conn.provider)) {
      activeConnectionByProvider.set(conn.provider, conn);
    }
  }

  // Include no-auth free providers (e.g. opencode) so their models are exposed in /v1/models
  for (const [id, provider] of Object.entries(FREE_PROVIDERS || {})) {
    if (provider?.noAuth && !activeConnectionByProvider.has(id)) {
      activeConnectionByProvider.set(id, {
        id: "noauth",
        provider: id,
        isActive: true,
      });
    }
  }

  const models = [];
  // Only LLM combos are nestable targets: a web combo answers a different kind
  // of request and has no member limits to inherit.
  const comboByName = new Map();
  for (const combo of combos) {
    if (typeof combo?.name !== "string") continue;
    if ((combo.kind || LLM_KIND) !== LLM_KIND) continue;
    if (!comboByName.has(combo.name)) comboByName.set(combo.name, combo);
  }
  const capabilityContext = {
    providerIdByPrefix: buildProviderIdByPrefix(connections, providerNodes),
    modelAliases,
    comboByName,
    comboLimitStrategy: options.comboLimitStrategy,
    comboEffortStrategy: options.comboEffortStrategy,
  };

  // Combos first (filtered by kind). Web combos expose `kind` so AI knows search vs fetch.
  for (const combo of exposure.combos ? combos : []) {
    if (!comboMatchesKinds(combo, kindFilter)) continue;
    const entry = {
      id: combo.name,
      object: "model",
      owned_by: "combo",
    };
    if (combo.kind === "webSearch" || combo.kind === "webFetch") {
      entry.kind = combo.kind;
    } else if ((combo.kind || LLM_KIND) !== LLM_KIND) {
      // Media combos (image/tts/…) advertise their kind so a merged list can
      // tell them apart from chat combos.
      entry.kind = combo.kind;
    } else if ((combo.kind || LLM_KIND) === LLM_KIND) {
      // Inherit from the members: without this a combo is an id with no limits,
      // so clients guess its window from the name and guess high.
      const caps = comboCapabilities(combo, capabilityContext);
      if (caps) {
        entry.capabilities = caps;
        if (caps.reasoning) {
          const effortTiers = withClassifierTiers(comboEffortTiers(combo, capabilityContext), classifierNames);
          if (effortTiers) caps.effort_tiers = effortTiers;
        }
        if (Number.isFinite(caps.contextWindow)) {
          entry.context_length = caps.contextWindow;
          entry.max_input_tokens = caps.contextWindow;
        }
        if (Number.isFinite(caps.maxOutput)) {
          entry.max_completion_tokens = caps.maxOutput;
          entry.max_output_tokens = caps.maxOutput;
        }
      }
    }
    models.push(entry);
  }

  if (!exposure.models) {
    // Combos-only: nothing else to add, and the live-catalog / compatible-provider
    // fetches below are skipped entirely rather than run and discarded.
  } else if (connections.length === 0) {
    // DB unavailable -> return static models, filtered by per-model kind
    for (const [alias, providerModels] of Object.entries(PROVIDER_MODELS)) {
      const providerId = ALIAS_TO_PROVIDER_ID[alias] || alias;
      if (!providerMatchesKinds(providerId, kindFilter)) continue;
      for (const model of providerModels) {
        if (!kindFilter.includes(modelKind(model))) continue;
        if (isDisabled(alias, model.id) || isDisabled(providerId, model.id)) continue;
        const entry = {
          id: `${alias}/${model.id}`,
          object: "model",
          owned_by: alias,
        };
        const caps = withDirectClassifierTiers(getCapabilitiesForModel(providerId, model.id), providerId, model.id, classifierNames);
        entry.capabilities = caps;
        if (Number.isFinite(caps.contextWindow)) {
          entry.context_length = caps.contextWindow;
          entry.max_input_tokens = caps.contextWindow;
        }
        if (Number.isFinite(caps.maxOutput)) {
          entry.max_completion_tokens = caps.maxOutput;
          entry.max_output_tokens = caps.maxOutput;
        }
        models.push(entry);
      }
    }

    for (const customModel of customModels) {
      if (!customModel?.id) continue;
      // Custom models carry their service kind as `type` (LLM when absent).
      // The pass's kindFilter decides which ones belong here.
      const customKind = customModel.type || LLM_KIND;
      if (!kindFilter.includes(customKind)) continue;
      const providerAlias = customModel.providerAlias;
      if (!providerAlias) continue;

      const modelId = String(customModel.id).trim();
      if (!modelId) continue;

      const providerId = capabilityContext.providerIdByPrefix.get(providerAlias) || providerAlias;
      const caps = withDirectClassifierTiers(getCapabilitiesForModel(providerId, modelId), providerId, modelId, classifierNames);
      const entry = {
        id: `${providerAlias}/${modelId}`,
        object: "model",
        owned_by: providerAlias,
        capabilities: caps,
      };
      if (customKind !== LLM_KIND) entry.kind = customKind;
      if (Number.isFinite(caps.contextWindow)) {
        entry.context_length = caps.contextWindow;
        entry.max_input_tokens = caps.contextWindow;
      }
      if (Number.isFinite(caps.maxOutput)) {
        entry.max_completion_tokens = caps.maxOutput;
        entry.max_output_tokens = caps.maxOutput;
      }
      models.push(entry);
    }
  } else {
    // A provider's static/registry models gate the loop by serviceKinds, but a
    // chat provider can still carry a custom media model (e.g. a custom stt id
    // on glm), so such providers must be visited in the matching kind pass too.
    const customKindsByProvider = new Map();
    for (const m of customModels) {
      const alias = m?.providerAlias;
      if (!alias) continue;
      const kind = m.type || LLM_KIND;
      if (!customKindsByProvider.has(alias)) customKindsByProvider.set(alias, new Set());
      customKindsByProvider.get(alias).add(kind);
    }
    const hasCustomKind = (providerId, staticAlias, outputAlias) =>
      [providerId, staticAlias, outputAlias].some((alias) => {
        const kinds = customKindsByProvider.get(alias);
        return kinds && [...kinds].some((kind) => kindFilter.includes(kind));
      });

    for (const [providerId, conn] of activeConnectionByProvider.entries()) {
      const staticAlias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
      const outputAlias = (
        conn?.providerSpecificData?.prefix
        || getProviderAlias(providerId)
        || staticAlias
      ).trim();
      if (!providerMatchesKinds(providerId, kindFilter) && !hasCustomKind(providerId, staticAlias, outputAlias)) continue;
      // Skip providers disabled via the "*" wildcard sentinel before running
      // any live catalog fetch (including noAuth providers such as opencode).
      if (isProviderDisabled(outputAlias) || isProviderDisabled(staticAlias) || isProviderDisabled(providerId)) {
        continue;
      }
      const providerModels = PROVIDER_MODELS[staticAlias] || [];
      let enabledModels = conn?.providerSpecificData?.enabledModels;
      if (providerId === "azure") {
        const pooledModels = connections.filter((connection) => connection.provider === providerId)
          .flatMap((connection) => getAzureDeploymentPool(connection.providerSpecificData));
        enabledModels = [...(Array.isArray(enabledModels) ? enabledModels : []), ...pooledModels];
      }
      const hasExplicitEnabledModels =
        Array.isArray(enabledModels) && enabledModels.length > 0;
      const isCompatibleProvider =
        isOpenAICompatibleProvider(providerId) || isAnthropicCompatibleProvider(providerId);
      const catalogProvider = isCompatibleProvider ? outputAlias : providerId;

      // Build kind lookup for static models so we can filter even when only IDs
      // are exposed. Ids may repeat across kinds (gemini-2.5-pro is both an LLM
      // and an STT entry), so a plain last-wins Map would resolve the chat id as
      // STT. Keep the LLM entry when the pass wants LLM, else the first match.
      const staticModelKindById = new Map();
      const staticModelKindSets = new Map();
      for (const m of providerModels) {
        const kind = modelKind(m);
        if (!staticModelKindById.has(m.id)) staticModelKindById.set(m.id, kind);
        if (!staticModelKindSets.has(m.id)) staticModelKindSets.set(m.id, new Set());
        staticModelKindSets.get(m.id).add(kind);
        if (kind === LLM_KIND) staticModelKindById.set(m.id, kind);
      }
      const resolveStaticKind = (modelId) => {
        const kinds = staticModelKindSets.get(modelId);
        if (!kinds) return staticModelKindById.get(modelId);
        for (const k of kindFilter) if (kinds.has(k)) return k;
        return staticModelKindById.get(modelId);
      };
      let liveModelKindById = new Map();
      let liveById = new Map();

      let rawModelIds = hasExplicitEnabledModels
        ? Array.from(
            new Set(
              enabledModels.filter(
                (modelId) => typeof modelId === "string" && modelId.trim() !== "",
              ),
            ),
          )
        : providerModels.map((model) => model.id);

      if (isCompatibleProvider && rawModelIds.length === 0 && !skipDynamicFetch) {
        const account = selectCatalogAccount(connections.filter((c) =>
          c.provider === providerId && c.apiKey && c.providerSpecificData?.baseUrl
        ));
        rawModelIds = await fetchCompatibleModelIds(account);
      }

      // Config-driven live catalog override (e.g. Kiro returns dynamic
      // -thinking/-agentic variants per account). On failure, fall back to
      // whatever rawModelIds already holds.
      // The scheduler owns initial discovery and retries for active accounts.
      const scheduled = globalThis.__routerModelSync && supportsLiveCatalog(conn);
      const liveResolver = scheduled ? null : LIVE_MODEL_RESOLVERS[providerId];
      const saved = savedModels[providerId];
      if ((saved?.length || liveResolver) && !hasExplicitEnabledModels) {
        try {
          const live = saved?.length ? { models: saved } : await liveResolver(conn);
          if (live?.models?.length) {
            rawModelIds = live.models.map((m) => m.id);
            liveModelKindById = new Map(
              live.models
                .filter((m) => m?.id)
                .map((m) => {
                  // Live catalogs often omit `type`. Keep a known non-LLM
                  // static classification (e.g. oc/jev-1.13-free is
                  // systemone-only) instead of treating every live id as chat.
                  const staticKind = staticModelKindById.get(m.id);
                  return [m.id, staticKind && staticKind !== LLM_KIND ? staticKind : modelKind(m)];
                })
            );
            liveById = new Map(live.models.map((m) => [m.id, m]));
          }
        } catch (err) {
          console.log(`Live model fetch failed for ${providerId}: ${err?.message || err}`);
        }
      }

      const modelIds = rawModelIds
        .map((modelId) => {
          if (modelId.startsWith(`${outputAlias}/`)) {
            return modelId.slice(outputAlias.length + 1);
          }
          if (modelId.startsWith(`${staticAlias}/`)) {
            return modelId.slice(staticAlias.length + 1);
          }
          if (modelId.startsWith(`${providerId}/`)) {
            return modelId.slice(providerId.length + 1);
          }
          return modelId;
        })
        .filter((modelId) => typeof modelId === "string" && modelId.trim() !== "");

      const customModelKindById = new Map();
      const customModelIds = customModels
        .filter((m) => {
          if (!m?.id) return false;
          const kind = getModelKind(m) || LLM_KIND;
          // imageToText custom models are vision-capable chat models: expose them
          // both in the default LLM list and in /v1/models/image-to-text.
          if (!kindFilter.includes(kind) && !(kind === "imageToText" && kindFilter.includes(LLM_KIND))) return false;
          const alias = m.providerAlias;
          return alias === staticAlias || alias === outputAlias || alias === providerId;
        })
        .map((m) => {
          const modelId = String(m.id).trim();
          if (modelId) customModelKindById.set(modelId, getModelKind(m) || LLM_KIND);
          return modelId;
        })
        .filter((modelId) => modelId !== "");

      const aliasModelIds = Object.values(modelAliases || {})
        .filter((fullModel) => {
          if (typeof fullModel !== "string" || !fullModel.includes("/")) return false;
          return (
            fullModel.startsWith(`${outputAlias}/`) ||
            fullModel.startsWith(`${staticAlias}/`) ||
            fullModel.startsWith(`${providerId}/`)
          );
        })
        .map((fullModel) => {
          if (fullModel.startsWith(`${outputAlias}/`)) {
            return fullModel.slice(outputAlias.length + 1);
          }
          if (fullModel.startsWith(`${staticAlias}/`)) {
            return fullModel.slice(staticAlias.length + 1);
          }
          if (fullModel.startsWith(`${providerId}/`)) {
            return fullModel.slice(providerId.length + 1);
          }
          return fullModel;
        })
        .filter((modelId) => typeof modelId === "string" && modelId.trim() !== "");

      const mergedModelIds = Array.from(new Set([...modelIds, ...customModelIds, ...aliasModelIds]));

      for (const modelId of mergedModelIds) {
        // Resolve kind: prefer custom/live metadata, then static, then ID heuristics.
        const customKind = customModelKindById.get(modelId);
        const liveKind = liveModelKindById.get(modelId);
        const kind = customKind || liveKind || resolveStaticKind(modelId) || inferKindFromUnknownModelId(modelId);
        // imageToText custom models stay in the LLM list (vision-capable chat models)
        const allowAsLlm = kind === "imageToText" && kindFilter.includes(LLM_KIND);
        if (!kindFilter.includes(kind) && !allowAsLlm) continue;
        if (isDisabled(outputAlias, modelId) || isDisabled(staticAlias, modelId) || isDisabled(providerId, modelId)) continue;

        const model = {
          id: `${outputAlias}/${modelId}`,
          object: "model",
          owned_by: outputAlias,
        };
        // Media entries advertise their kind so a merged /v1/models list can be
        // told apart from chat ids (the LLM kind stays implicit).
        if (kind !== LLM_KIND) model.kind = kind;
        // Live-catalog resolvers (kiro/qoder/github/clinepass) mostly only return
        // { id, name } — no per-model capability data. Fall back to the same
        // pattern-matched capabilities the dashboard uses (useModelCaps.js) so
        // dynamically-discovered LLM models still surface vision/reasoning/search/tools.
        const liveModel = liveById.get(modelId);
        const liveCaps = Array.isArray(liveModel?.capabilities) ? null : liveModel?.capabilities;
        const serviceCaps = capabilitiesFromServiceKind(customKind || liveKind);
        let staticCaps = null;
        if (kind === LLM_KIND) {
          staticCaps = getCapabilitiesForModel(providerId, modelId, catalogProvider);
        }
        // The catalog resolver is authoritative: live provider facts are fed
        // into its base layer (see modelCatalog/runtime.js), so user and
        // OpenRouter rules still win. Never overlay raw live fields here.
        const rawCaps = serviceCaps || staticCaps || (kind !== LLM_KIND ? liveCaps : null);
        const caps = withDirectClassifierTiers(rawCaps, providerId, modelId, classifierNames);
        if (caps) model.capabilities = caps;
        // Token limits under the snake_case names the OpenAI/OpenRouter
        // convention uses. `capabilities.contextWindow` is camelCase and nested,
        // so clients matching context_length find nothing, fall back to guessing
        // the window from the model name, and guess high — a 372k model read as
        // 1.05M never reaches its compaction threshold and hard-fails upstream.
        // Emitted at top level because not every client recurses into nested
        // objects; the camelCase `capabilities` block stays for compatibility.
        // `max_input_tokens` / `max_output_tokens` are plain synonyms of
        // `context_length` / `max_completion_tokens` for clients that only look
        // for the more explicit token names.
        if (kind === LLM_KIND || allowAsLlm) {
          let contextWindow = model.capabilities?.contextWindow;
          let maxOutput = model.capabilities?.maxOutput;
          // Live-catalog and service-kind capabilities are usually partial
          // (often just { tools: true }), so fill the gaps from the static
          // table rather than emitting null and leaving clients to guess.
          if (!Number.isFinite(contextWindow) || !Number.isFinite(maxOutput)) {
            if (!staticCaps) staticCaps = getCapabilitiesForModel(providerId, modelId, catalogProvider);
            if (!Number.isFinite(contextWindow)) contextWindow = staticCaps.contextWindow;
            if (!Number.isFinite(maxOutput)) maxOutput = staticCaps.maxOutput;
          }
          if (Number.isFinite(contextWindow)) {
            model.context_length = contextWindow;
            model.max_input_tokens = contextWindow;
          }
          if (Number.isFinite(maxOutput)) {
            model.max_completion_tokens = maxOutput;
            model.max_output_tokens = maxOutput;
          }
          // Selectable reasoning levels (the set the dashboard picker shows) so clients
          // can build their effort selector from the gateway instead of keeping a
          // per-model table. Omitted when the model has no reasoning.
          const thinkingLevels = getThinkingLevels(providerId, modelId, staticCaps);
          if (Array.isArray(thinkingLevels) && thinkingLevels.length > 0) model.thinking_levels = thinkingLevels;
        }
        models.push(model);
      }

      // Web search/fetch — provider IS the model, expose as {alias}/search and/or {alias}/fetch with explicit kind
      const providerInfo = AI_PROVIDERS[providerId];
      if (kindFilter.includes("webSearch") && providerInfo?.searchConfig) {
        models.push({
          id: `${outputAlias}/search`,
          object: "model",
          kind: "webSearch",
          owned_by: outputAlias,
        });
      }
      if (kindFilter.includes("webFetch") && providerInfo?.fetchConfig) {
        models.push({
          id: `${outputAlias}/fetch`,
          object: "model",
          kind: "webFetch",
          owned_by: outputAlias,
        });
      }
    }
  }

  const dedupedModels = [];
  const seenModelIds = new Set();
  for (const model of models) {
    if (!model?.id || seenModelIds.has(model.id)) continue;
    seenModelIds.add(model.id);
    dedupedModels.push(model);
  }

  return dedupedModels;
}

/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

// The CLI's own model pickers read this endpoint and partition on
// `owned_by === "combo"`, most of them discarding the combos — so a
// combos-only setting would leave every CLI Tools picker empty. A valid CLI
// token already unlocks /api/settings and every provider route, so exempting it
// from a display filter grants nothing new.
// comboLimitStrategy is NOT exempted: CLI clients are exactly the ones that
// size prompts from context_length, so the setting applies to them too.
async function resolveCatalogOptions(request) {
  let settings = {};
  try {
    settings = await getSettings();
  } catch {
    settings = {};
  }
  try {
    if (await hasValidCliToken(request)) {
      // CLI pickers list chat targets only — never widen them with media ids.
      return { exposure: "all", comboLimitStrategy: settings.comboLimitStrategy, comboEffortStrategy: settings.comboEffortStrategy, exposeNonLlmKinds: [] };
    }
  } catch {
    // Token check failed (no machine-id file yet) — fall through to the setting.
  }
  return {
    exposure: settings.modelsExposure,
    comboLimitStrategy: settings.comboLimitStrategy,
    comboEffortStrategy: settings.comboEffortStrategy,
    exposeNonLlmKinds: normalizeExposeNonLlmKinds(settings.exposeNonLlmModels),
  };
}

/**
 * GET /v1/models - OpenAI compatible models list (LLM/chat models by default).
 * With the `exposeNonLlmModels` setting (a list of kinds), those non-LLM models
 * and their combos are appended too; /v1/models/{kind} always lists everything
 * regardless.
 */
export async function GET(request) {
  try {
    // Detect cross-instance recursive /models fetch (another 9router fetching our /models)
    const skipDynamicFetch = request?.headers?.get(INTERNAL_MODELS_FETCH_HEADER) === "1";
    const { exposure, comboLimitStrategy, comboEffortStrategy, exposeNonLlmKinds } = await resolveCatalogOptions(request);
    const listOptions = { skipDynamicFetch, exposure, comboLimitStrategy, comboEffortStrategy };
    const llmModels = await buildModelsList([LLM_KIND], listOptions);
    let data = llmModels;
    if (exposeNonLlmKinds.length > 0) {
      // Second pass for the checked kinds, merged by id with the LLM entry
      // winning: ids like gemini-2.5-pro exist in several kinds, and the chat
      // entry is the one a default-list client expects to resolve.
      const nonLlmModels = await buildModelsList(exposeNonLlmKinds, listOptions);
      const seen = new Set(llmModels.map((entry) => entry.id));
      data = [...llmModels, ...nonLlmModels.filter((entry) => !seen.has(entry.id))];
    }
    // Both per-key filters apply: the fork's allowedModels patterns, then the
    // upstream access allow-list (resolved combos/models).
    const { filterModelsForKey } = await import("@/sse/services/auth.js");
    data = await filterModelsForKey(request, data);
    data = await filterModelsListForKey(await getKeyAccessContext(request), data);
    return Response.json({ object: "list", data }, {
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  } catch (error) {
    console.log("Error fetching models:", error);
    return Response.json(
      { error: { message: error.message, type: "server_error" } },
      { status: 500 }
    );
  }
}
