import { setCatalogSource } from "open-sse/providers/capabilities.js";
import { setCatalogPricingSource } from "open-sse/providers/pricing.js";
import { getCatalogLimits, getCatalogModalities } from "open-sse/providers/catalogOverride.js";
import { getAdapter } from "../db/driver.js";
import { parseJson } from "../db/helpers/jsonCol.js";
import { mergeWithDefaults } from "../db/repos/settingsRepo.js";
import { createCatalogResolver } from "./resolution.js";
import { getHardcodedCatalogEntries } from "./catalog.js";
import { resolveProviderId } from "@/shared/constants/providers";
import {
  DEFAULT_OPENROUTER_MAX_OUTPUT_CAP,
  clampOpenRouterMaxOutput,
  clampOpenRouterRuleData,
} from "./openRouterMaxOutput.js";

function loadUserRules(db) {
  return db.all(`SELECT provider, pattern, data FROM userModelCatalog`).map((row) => ({ ...row, data: parseJson(row.data, {}) }));
}

function loadOpenRouterRules(db, maxOutputCap = DEFAULT_OPENROUTER_MAX_OUTPUT_CAP) {
  return db.all(`SELECT pattern, data FROM openRouterModels`).map((row) => ({
    provider: "*",
    ...row,
    data: clampOpenRouterRuleData(parseJson(row.data, {}), maxOutputCap),
  }));
}

function loadCustomModels(db) {
  return db.all(`SELECT value FROM kv WHERE scope = 'customModels'`).map((row) => parseJson(row.value, {}));
}

function modelsDevCapabilities(provider, model) {
  return { ...(getCatalogModalities(provider, model) || {}), ...(getCatalogLimits(provider, model) || {}) };
}

// Provider-reported facts from the live catalog cache. They form an
// automatic base input only: user rules, pinned custom-model references and
// OpenRouter rules still resolve above them, and provider-exact hardcoded
// rows keep short-circuiting capability lookup before this source runs.
function liveCapabilitiesFromModel(model, provider, maxOutputCap = DEFAULT_OPENROUTER_MAX_OUTPUT_CAP) {
  if (!model || typeof model !== "object") return null;
  const caps = {};
  if (model.capabilities && typeof model.capabilities === "object" && !Array.isArray(model.capabilities)) {
    Object.assign(caps, model.capabilities);
  }
  if (typeof model.isVL === "boolean") caps.vision = model.isVL;
  if (typeof model.isReasoning === "boolean") caps.reasoning = model.isReasoning;
  if (Number.isFinite(model.contextLength) && model.contextLength > 0) caps.contextWindow = model.contextLength;
  if (Number.isFinite(model.maxOutputTokens) && model.maxOutputTokens > 0) caps.maxOutput = model.maxOutputTokens;
  if (provider === "openrouter" && Number.isFinite(caps.maxOutput)) {
    caps.maxOutput = clampOpenRouterMaxOutput(caps.maxOutput, maxOutputCap);
  }
  return Object.keys(caps).length ? caps : null;
}

function loadProviderLiveCapabilities(db, maxOutputCap = DEFAULT_OPENROUTER_MAX_OUTPUT_CAP) {
  const providers = new Map();
  let rows = [];
  try {
    rows = db.all(`SELECT key, value FROM kv WHERE scope = 'providerModels'`);
  } catch {
    return providers;
  }
  for (const row of rows) {
    const entry = parseJson(row.value, {});
    // Prefer the raw provider payload so resolver-derived fallback values
    // saved by older catalogs cannot become authoritative or stale.
    const sourceModels = Array.isArray(entry?.rawModels) && entry.rawModels.length
      ? entry.rawModels
      : entry?.models;
    if (!Array.isArray(sourceModels) || sourceModels.length === 0) continue;
    const byModel = new Map();
    for (const model of sourceModels) {
      if (!model?.id) continue;
      const caps = liveCapabilitiesFromModel(model, row.key, maxOutputCap);
      if (caps) byModel.set(String(model.id), caps);
    }
    if (byModel.size > 0) providers.set(row.key, byModel);
  }
  return providers;
}

export async function refreshModelCatalogRuntime() {
  const db = await getAdapter();
  const settings = mergeWithDefaults(parseJson(db.get(`SELECT data FROM settings WHERE id = 1`)?.data, {}));
  const openRouterMaxOutputCap = settings.modelCatalogOpenRouterMaxOutputCap ?? DEFAULT_OPENROUTER_MAX_OUTPUT_CAP;
  const userRules = loadUserRules(db);
  const openRouterRules = loadOpenRouterRules(db, openRouterMaxOutputCap);
  const customModels = loadCustomModels(db);
  const providerLiveCapabilities = loadProviderLiveCapabilities(db, openRouterMaxOutputCap);
  const resolver = createCatalogResolver({
    userRules,
    openRouterRules,
    hardcodedRules: getHardcodedCatalogEntries().map((row) => ({ ...row, data: { capabilities: row.capabilities, pricing: row.pricing } })),
    customModels,
    priority: settings.modelCatalogPriority,
    normalizeProviderId: resolveProviderId,
  });
  const clampGlobal = settings.modelCatalogClampMaxOutput === true;
  const liveFor = (provider, model) => {
    const byModel = providerLiveCapabilities.get(provider);
    if (!byModel) return {};
    const id = String(model || "");
    if (!id) return {};
    return byModel.get(id) || byModel.get(id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id) || {};
  };
  const source = {
    getCapabilities(provider, model, hardcoded) {
      const caps = resolver.getCapabilities(provider, model, {
        ...hardcoded,
        ...modelsDevCapabilities(provider, model),
        ...liveFor(provider, model),
      });
      // Global default for the output clamp (Model Catalog → Clamp output):
      // a rule's explicit true/false wins; only `undefined` (no rule says
      // anything) follows the toggle. Injected only when on so models without
      // a policy don't all grow an extra resolved key.
      if (caps.clampMaxOutput === undefined && clampGlobal) {
        return { ...caps, clampMaxOutput: true };
      }
      return caps;
    },
    getPricing: resolver.getPricing,
    // Read by pricingRepo.getPricingForModel via isCatalogPricingEnforced():
    // when on, the resolved catalog price is authoritative for usage and the
    // Pricing-page override only fills models the catalog cannot price.
    enforcePricing: settings.modelCatalogEnforcePricing === true,
  };
  setCatalogSource(source);
  setCatalogPricingSource(source);
  return source;
}

export const installModelCatalogRuntime = refreshModelCatalogRuntime;
