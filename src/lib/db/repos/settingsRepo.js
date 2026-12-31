import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { DEFAULT_MODEL_CATALOG_PRIORITY, MODEL_CATALOG_PRIORITIES } from "../../modelCatalog/validation.js";
import { DEFAULT_OPENROUTER_MAX_OUTPUT_CAP, isValidOpenRouterMaxOutputCap } from "../../modelCatalog/openRouterMaxOutput.js";
import { validateProviderImageHistory } from "../../../../open-sse/config/imageHistory.js";
import { CONSOLE_LOG_LIMITS } from "../../../shared/utils/consoleLogLimits.js";

const DEFAULT_MITM_ROUTER_BASE = "http://localhost:20128";
const DEFAULT_HEADROOM_URL = process.env.HEADROOM_URL || "http://localhost:8787";

export const DEFAULT_SETTINGS = {
  cloudEnabled: false,
  tunnelEnabled: false,
  tunnelUrl: "",
  tunnelProvider: "cloudflare",
  tailscaleEnabled: false,
  tailscaleUrl: "",
  stickyRoundRobinLimit: 3,
  providerStrategies: {},
  quotaVisibility: {},
  comboStrategy: "fallback",
  comboStickyRoundRobinLimit: 1,
  comboStrategies: {},
  // Echo the requested combo name in the response `model` field instead of the
  // upstream member that served it.
  comboNameInResponse: false,
  // Which member's numeric limits (contextWindow/maxOutput) a combo advertises
  // on /v1/models and the model-info modal: "max" = largest member, "min" =
  // smallest. Advertised only — routing/clamping always use the member that
  // actually served the request.
  comboLimitStrategy: "max",
  // Routing (not advertising): when true, a combo floats members whose context
  // window can hold the request (estimate + headroom) above the rest of their
  // capability tier, so a >200K prompt skips a 200K member for a 1M one instead
  // of wasting an upstream 400 on it. Non-fitting members stay as last resort.
  // Off = the pre-existing order, which is also the default.
  comboContextFit: false,
  // Which member thinking levels a combo advertises as capabilities.effort_tiers:
  // "union" (default) = every level any member supports (routing clamps the
  // request to what the serving member accepts); "intersection" = only levels
  // every member supports.
  comboEffortStrategy: "union",
  // Name of a thinking-classifier profile to run when a client sends NO thinking
  // intent at all (no effort value, no thinking/thinkingConfig object). Empty =
  // leave such requests untouched (the pre-existing behavior). A name that is
  // unknown or inactive is ignored (fail-open), same as an explicit tier.
  defaultClassifier: "",
  // What GET /v1/models advertises: "all" | "combos" | "models".
  modelsExposure: "all",
  // Which non-LLM kinds (image/imageToText/video/stt/tts/embedding/systemone)
  // the default GET /v1/models list additionally advertises — one checkbox per
  // kind on the Model List card. Empty by default: the per-kind lists
  // (/v1/models/image, /tts, …) always expose everything, and most clients
  // calling the default list only want chat models. Media combos follow their
  // kind. Legacy boolean `true` (the old single toggle) reads as "all kinds"
  // via normalizeExposeNonLlmKinds; web kinds stay out either way.
  exposeNonLlmModels: [],
  capacityAdapter: {
    vision: { enabled: true, roundRobin: false, models: [] },
    pdf: { enabled: false, roundRobin: false, models: [] },
    audioInput: { enabled: true, roundRobin: false, models: [] },
    videoInput: { enabled: false, roundRobin: false, models: [] },
  },
  requireLogin: true,
  requireApiKey: true,
  tunnelDashboardAccess: true,
  authMode: "password",
  ssoType: "oidc",
  oidcIssuerUrl: "",
  oidcClientId: "",
  oidcClientSecret: "",
  oidcScopes: "openid profile email",
  oidcLoginLabel: "Sign in with OIDC",
  samlEntryPoint: "",
  samlIssuer: "urn:9router:sp",
  samlCert: "",
  samlLoginLabel: "Sign in with SAML SSO",
  samlAttributeEmail: "email",
  samlAttributeName: "name",
  enableObservability: false,
  // When false, /api/usage/request-details replaces stored payloads with
  // { redacted: true } so a shared dashboard cannot read conversations.
  observabilityShowBodies: false,
  observabilityMaxRecords: 20000,
  observabilityRetentionDays: 60,
  observabilityBatchSize: 20,
  observabilityFlushIntervalMs: 5000,
  observabilityMaxJsonSize: 5,
  outboundProxyEnabled: false,
  outboundProxyUrl: "",
  outboundNoProxy: "",
  mitmRouterBaseUrl: DEFAULT_MITM_ROUTER_BASE,
  dnsToolEnabled: {},
  rtkEnabled: true,
  headroomEnabled: false,
  headroomUrl: DEFAULT_HEADROOM_URL,
  headroomCompressUserMessages: false,
  headroomTimeoutMs: 3000,
  cavemanEnabled: false,
  cavemanLevel: "full",
  ponytailEnabled: false,
  ponytailLevel: "full",
  customPromptEnabled: false,
  customPrompt: "",
  customPromptConfig: null,
  // REA allow: replace built-in security-policy paragraphs with REA guidance.
  reaAllowEnabled: false,
  pxpipeEnabled: false,
  pxpipeAutoInstall: true,
  pxpipeMinChars: 25000,
  pxpipeTimeoutMs: 15000,
  // How many console lines the server buffer keeps (and streams to the
  // dashboard). Bounds live in shared/utils/consoleLogLimits.js.
  consoleLogMaxLines: CONSOLE_LOG_LIMITS.default,
  modelCatalogPriority: DEFAULT_MODEL_CATALOG_PRIORITY,
  // Global default for the Model Catalog output clamp: when on, matching rules
  // that leave `clampMaxOutput` on inherit lower a client-sent output cap to
  // the model's explicit Max output. A rule's own true/false overrides it.
  modelCatalogClampMaxOutput: false,
  // Cap applied to OpenRouter-reported max output when OpenRouter models are
  // fetched. 0 disables clamping; values below the cap are left untouched.
  modelCatalogOpenRouterMaxOutputCap: DEFAULT_OPENROUTER_MAX_OUTPUT_CAP,
  // When on, usage/cost resolves pricing through the Model Catalog order
  // (user rules > OpenRouter > hardcoded) and ignores the per-model overrides
  // edited on the Pricing page whenever the catalog resolves a price. Off keeps
  // the historical precedence: a Pricing-page override always wins.
  modelCatalogEnforcePricing: false,
  // Per-provider user header overrides applied at dispatch: { [providerId]: { headers: {..} } }
  providerOverrides: {},
  // Per-provider image history policy: keep all images, only the newest, or
  // drop old images until the request fits a byte budget. Missing = all.
  providerImageHistory: {},
};

async function readRaw() {
  const db = await getAdapter();
  const row = db.get(`SELECT data FROM settings WHERE id = 1`);
  return row ? parseJson(row.data, {}) : {};
}

export async function getRawSettings() {
  return readRaw();
}

// Merge raw settings with defaults; backward-compat for missing keys
export function mergeWithDefaults(raw) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  for (const [key, defVal] of Object.entries(DEFAULT_SETTINGS)) {
    if (merged[key] === undefined) {
      if (
        key === "outboundProxyEnabled" &&
        typeof merged.outboundProxyUrl === "string" &&
        merged.outboundProxyUrl.trim()
      ) {
        merged[key] = true;
      } else {
        merged[key] = defVal;
      }
    }
  }
  if (merged.capacityAdapter && typeof merged.capacityAdapter === "object") {
    for (const capKey of Object.keys(merged.capacityAdapter)) {
      const entry = merged.capacityAdapter[capKey];
      if (Array.isArray(entry?.models)) {
        entry.models = entry.models.map((m) =>
          m === "oc/mimo-v2.5-free" ? "oc/mimo-v2.6-flash-free" : m
        );
      }
    }
  }
  const config = merged.customPromptConfig;
  if (!Array.isArray(config?.presets)) {
    merged.customPromptConfig = legacyPromptConfig(merged.customPrompt);
  } else {
    merged.customPrompt = config.presets.find(p => p?.name === config.active)?.system ?? "";
  }
  return merged;
}

function legacyPromptConfig(system) {
  if (typeof system !== "string" || !system) return { active: "", presets: [] };
  const name = "Default";
  return { active: name, presets: [{ name, system, pairs: [] }] };
}

export async function getSettings() {
  const raw = await readRaw();
  return mergeWithDefaults(raw);
}

// Atomic read-merge-write inside transaction (prevents losing concurrent updates)
export async function updateSettings(updates) {
  if (Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogPriority")) {
    if (!MODEL_CATALOG_PRIORITIES.includes(updates.modelCatalogPriority)) throw new Error("Invalid model catalog priority");
  }
  if (Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogClampMaxOutput")) {
    if (typeof updates.modelCatalogClampMaxOutput !== "boolean") throw new Error("Invalid model catalog clamp setting");
  }
  if (Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogOpenRouterMaxOutputCap")) {
    if (!isValidOpenRouterMaxOutputCap(updates.modelCatalogOpenRouterMaxOutputCap)) {
      throw new Error("Invalid OpenRouter max output cap");
    }
  }
  if (Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogEnforcePricing")) {
    if (typeof updates.modelCatalogEnforcePricing !== "boolean") throw new Error("Invalid model catalog pricing enforce setting");
  }
  if (Object.prototype.hasOwnProperty.call(updates || {}, "providerImageHistory")) {
    updates = { ...updates, providerImageHistory: validateProviderImageHistory(updates.providerImageHistory) };
  }
  const db = await getAdapter();
  let next;
  db.transaction(function () {
    const row = db.get(`SELECT data FROM settings WHERE id = 1`);
    const current = row ? parseJson(row.data, {}) : {};
    next = { ...current, ...updates };
    // Legacy clients edit only the active preset's system text, never its pairs.
    if (typeof updates.customPrompt === "string" && !updates.customPromptConfig) {
      const config = current.customPromptConfig;
      const active = config?.presets?.find(p => p.name === config.active);
      if (active) active.system = updates.customPrompt;
      else next.customPromptConfig = legacyPromptConfig(updates.customPrompt);
    }
    if (next.customPromptConfig) delete next.customPrompt;
    db.run(
      `INSERT INTO settings(id, data) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
      [stringifyJson(next)],
    );
  });
  // These keys change how the runtime resolver answers, so the installed
  // catalog source must be rebuilt before the next request reads it.
  if (
    Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogPriority")
    || Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogClampMaxOutput")
    || Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogOpenRouterMaxOutputCap")
    || Object.prototype.hasOwnProperty.call(updates || {}, "modelCatalogEnforcePricing")
  ) {
    const { refreshModelCatalogRuntime } = await import("../../modelCatalog/runtime.js");
    await refreshModelCatalogRuntime();
  }
  return mergeWithDefaults(next);
}

export async function isCloudEnabled() {
  const settings = await getSettings();
  return settings.cloudEnabled === true;
}

export async function getCloudUrl() {
  const settings = await getSettings();
  return (
    settings.cloudUrl ||
    process.env.CLOUD_URL ||
    process.env.NEXT_PUBLIC_CLOUD_URL ||
    ""
  );
}

export async function exportSettings() {
  return await readRaw();
}
