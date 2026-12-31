import {
  clearOpenRouterModels,
  createUserModelCatalogRule,
  deleteOpenRouterModel,
  deleteUserModelCatalogRule,
  deleteUserModelCatalogRules,
  getOpenRouterModels,
  getSettings,
  getUserModelCatalog,
  replaceOpenRouterModels,
  updateUserModelCatalogRule,
  updateSettings,
} from "@/lib/db/index.js";
import { ModelCatalogConflictError, ModelCatalogNotFoundError } from "@/lib/modelCatalog/repository.js";
import { getHardcodedCatalogEntries } from "@/lib/modelCatalog/catalog.js";
import { normalizeOpenRouterModels } from "@/lib/modelCatalog/normalize.js";
import {
  DEFAULT_OPENROUTER_MAX_OUTPUT_CAP,
  clampOpenRouterRuleData,
  isValidOpenRouterMaxOutputCap,
} from "@/lib/modelCatalog/openRouterMaxOutput.js";
import {
  CONTEXT_WINDOW_PERCENT_MAX,
  CONTEXT_WINDOW_PERCENT_MIN,
  MODEL_CATALOG_PRIORITIES,
  THINKING_FORMATS,
  sanitizeCatalogData,
  sanitizeThinkingLevels,
} from "@/lib/modelCatalog/validation.js";

export const PRIORITIES = MODEL_CATALOG_PRIORITIES;

const BOOLEAN_CAPABILITIES = [
  "vision",
  "pdf",
  "audioInput",
  "videoInput",
  "imageOutput",
  "audioOutput",
  "tools",
  "reasoning",
  "thinkingCanDisable",
  "thinkingEnforce",
  "clampMaxOutput",
];

const PRICING_FIELDS = [
  "input",
  "output",
  "cached",
  "reasoning",
  "cache_creation",
];

export class CatalogBackendError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = "CatalogBackendError";
    this.status = status;
  }
}

function hardcodedEntries() {
  return getHardcodedCatalogEntries();
}

export async function getCatalog() {
  const [settings, users, openrouter] = await Promise.all([
    getSettings(),
    getUserModelCatalog(),
    getOpenRouterModels(),
  ]);
  const openRouterMaxOutputCap = settings.modelCatalogOpenRouterMaxOutputCap ?? DEFAULT_OPENROUTER_MAX_OUTPUT_CAP;
  return {
    priority: settings.modelCatalogPriority,
    clampMaxOutput: settings.modelCatalogClampMaxOutput === true,
    openRouterMaxOutputCap,
    pricingEnforce: settings.modelCatalogEnforcePricing === true,
    userDefined: users.map((row) => ({ source: "user", ...row, ...row.data, pricingPerMillion: true })),
    openrouter: {
      models: openrouter.map((row) => {
        const data = clampOpenRouterRuleData(row.data, openRouterMaxOutputCap);
        return { source: "openrouter", provider: "*", matchType: "glob", ...row, data, ...data, pricingPerMillion: true };
      }),
      count: openrouter.length,
      fetchedAt: openrouter[0]?.fetchedAt || null,
    },
    hardcoded: hardcodedEntries(),
  };
}

function optionalString(value, field, maxLength) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new CatalogBackendError(`${field} must be a string`, 400);
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new CatalogBackendError(`${field} must be between 1 and ${maxLength} characters`, 400);
  }
  return normalized;
}

function optionalNumber(value, field) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new CatalogBackendError(`${field} must be a non-negative number`, 400);
  }
  return number;
}

export function validateUserEntry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new CatalogBackendError("A model catalog entry is required", 400);
  }
  const provider = optionalString(value.provider, "provider", 100);
  const pattern = optionalString(value.pattern, "pattern", 300);
  const matchType = value.matchType;
  if (!provider || !pattern) throw new CatalogBackendError("provider and pattern are required", 400);
  if (matchType !== "exact" && matchType !== "glob") {
    throw new CatalogBackendError("matchType must be exact or glob", 400);
  }
  if (matchType === "exact" && pattern.includes("*")) {
    throw new CatalogBackendError("Exact patterns cannot contain *", 400);
  }
  if (matchType === "glob" && !pattern.includes("*")) {
    throw new CatalogBackendError("Glob patterns must contain *", 400);
  }

  const capabilities = {};
  for (const field of BOOLEAN_CAPABILITIES) {
    const setting = value.capabilities?.[field];
    if (setting !== null && setting !== undefined && typeof setting !== "boolean") {
      throw new CatalogBackendError(`${field} must be inherit, yes, or no`, 400);
    }
    if (setting !== null && setting !== undefined) capabilities[field] = setting;
  }

  // Thinking overrides: the wire format and, optionally, the explicit level set
  // the picker offers. Both are opt-in and validated against the same list the
  // translator understands, so a typo cannot silently do nothing.
  const thinkingFormat = value.capabilities?.thinkingFormatOverride;
  if (thinkingFormat !== null && thinkingFormat !== undefined) {
    if (!THINKING_FORMATS.includes(thinkingFormat)) {
      throw new CatalogBackendError("thinkingFormatOverride must be a known thinking format", 400);
    }
    capabilities.thinkingFormatOverride = thinkingFormat;
  }
  const rawLevels = value.capabilities?.thinkingLevels;
  if (rawLevels !== null && rawLevels !== undefined) {
    if (!Array.isArray(rawLevels) || rawLevels.some((level) => typeof level !== "string" || !level.trim())) {
      throw new CatalogBackendError("thinkingLevels must be a list of level names", 400);
    }
    const levels = sanitizeThinkingLevels(rawLevels);
    if (levels.length) capabilities.thinkingLevels = levels;
  }

  const pricing = {};
  for (const field of PRICING_FIELDS) {
    const number = optionalNumber(value.pricing?.[field], `pricing.${field}`);
    if (number !== null) pricing[field] = number;
  }

  // Context window: an absolute token count or a share of the inherited size,
  // never both — a rule that sent both would resolve one and silently ignore
  // the other. The percent is validated to the shrink-only range here so the
  // error message names the field instead of the value vanishing in sanitize.
  const contextWindow = optionalNumber(value.contextWindow, "contextWindow");
  const contextWindowPercent = optionalNumber(value.contextWindowPercent, "contextWindowPercent");
  if (contextWindow !== null && contextWindowPercent !== null) {
    throw new CatalogBackendError("contextWindow and contextWindowPercent are mutually exclusive", 400);
  }
  if (contextWindowPercent !== null && (contextWindowPercent < CONTEXT_WINDOW_PERCENT_MIN || contextWindowPercent > CONTEXT_WINDOW_PERCENT_MAX)) {
    throw new CatalogBackendError(`contextWindowPercent must be between ${CONTEXT_WINDOW_PERCENT_MIN} and ${CONTEXT_WINDOW_PERCENT_MAX}`, 400);
  }

  return {
    provider,
    pattern,
    matchType,
    name: optionalString(value.name, "name", 200),
    data: sanitizeCatalogData({
      capabilities: {
        ...capabilities,
        ...(contextWindow !== null ? { contextWindow: Number(value.contextWindow) } : {}),
        ...(contextWindowPercent !== null ? { contextWindowPercent: Number(value.contextWindowPercent) } : {}),
        ...(optionalNumber(value.maxOutput, "maxOutput") !== null ? { maxOutput: Number(value.maxOutput) } : {}),
        // Floor applied at dispatch: a client-sent output cap below this is
        // raised to it (reasoning-heavy models otherwise return empty turns).
        ...(optionalNumber(value.minOutput, "minOutput") !== null ? { minOutput: Number(value.minOutput) } : {}),
      },
      pricing,
    }),
  };
}

export async function saveUserEntry(entry) {
  try {
    return await createUserModelCatalogRule(entry);
  } catch (error) {
    if (error instanceof ModelCatalogConflictError) {
      throw new CatalogBackendError(error.message, 409);
    }
    throw error;
  }
}

export async function updateUserEntry(originalIdentity, entry) {
  const provider = optionalString(originalIdentity?.provider, "originalIdentity.provider", 100);
  const pattern = optionalString(originalIdentity?.pattern, "originalIdentity.pattern", 512);
  if (!provider || !pattern) {
    throw new CatalogBackendError("Original provider and pattern are required", 400);
  }
  try {
    return await updateUserModelCatalogRule({ provider, pattern }, entry);
  } catch (error) {
    if (error instanceof ModelCatalogConflictError) {
      throw new CatalogBackendError(error.message, 409);
    }
    if (error instanceof ModelCatalogNotFoundError) {
      throw new CatalogBackendError(error.message, 404);
    }
    throw error;
  }
}

export async function deleteUserEntry(identity) {
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) {
    throw new CatalogBackendError("Entry identity is required", 400);
  }
  const provider = optionalString(identity.provider, "provider", 100);
  const pattern = optionalString(identity.pattern, "pattern", 300);
  if (!provider || !pattern) {
    throw new CatalogBackendError("provider and pattern are required", 400);
  }
  return await deleteUserModelCatalogRule(provider, pattern);
}

export const CLEAR_SCOPES = ["all", "glob", "exact"];

// Bulk clear. `scope` selects by pattern shape ("exact" = no wildcard),
// `includeBound` decides whether rules a custom model is pinned to are eligible
// — when they are, those models return to Automatic.
export async function clearUserEntries({ scope = "all", includeBound = false } = {}) {
  if (!CLEAR_SCOPES.includes(scope)) {
    throw new CatalogBackendError(`scope must be one of ${CLEAR_SCOPES.join(", ")}`, 400);
  }
  return await deleteUserModelCatalogRules({ scope, includeBound: includeBound === true });
}

export async function setPriority(priority) {
  if (!PRIORITIES.includes(priority)) {
    throw new CatalogBackendError("Invalid catalog priority", 400);
  }
  return await updateSettings({ modelCatalogPriority: priority });
}

export async function setClampMaxOutput(value) {
  if (typeof value !== "boolean") {
    throw new CatalogBackendError("clampMaxOutput must be a boolean", 400);
  }
  return await updateSettings({ modelCatalogClampMaxOutput: value });
}

export async function setOpenRouterMaxOutputCap(value) {
  if (!isValidOpenRouterMaxOutputCap(value)) {
    throw new CatalogBackendError("openRouterMaxOutputCap must be a non-negative integer", 400);
  }
  return await updateSettings({ modelCatalogOpenRouterMaxOutputCap: value });
}

export async function setEnforcePricing(value) {
  if (typeof value !== "boolean") {
    throw new CatalogBackendError("pricingEnforce must be a boolean", 400);
  }
  return await updateSettings({ modelCatalogEnforcePricing: value });
}

export function validateOpenRouterResponse(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.data)) {
    throw new CatalogBackendError("OpenRouter returned an invalid model catalog", 502);
  }
  if (payload.data.some((model) => !model || typeof model !== "object" || typeof model.id !== "string" || !model.id.trim())) {
    throw new CatalogBackendError("OpenRouter returned an incomplete model catalog", 502);
  }
  return payload.data;
}

export async function replaceOpenRouter(models, fetchedAt) {
  const settings = await getSettings();
  const rows = normalizeOpenRouterModels({ data: models }, fetchedAt, {
    maxOutputCap: settings.modelCatalogOpenRouterMaxOutputCap ?? DEFAULT_OPENROUTER_MAX_OUTPUT_CAP,
  });
  await replaceOpenRouterModels(rows);
  return { count: rows.length };
}

export async function clearOpenRouter() {
  return await clearOpenRouterModels();
}

export async function deleteOpenRouterEntry(identity) {
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) {
    throw new CatalogBackendError("Entry identity is required", 400);
  }
  const pattern = optionalString(identity.pattern, "pattern", 300);
  if (!pattern) throw new CatalogBackendError("pattern is required", 400);
  return await deleteOpenRouterModel(pattern);
}

export function errorResponse(error) {
  const status = error instanceof CatalogBackendError ? error.status : 500;
  const message = error instanceof Error ? error.message : "Model catalog operation failed";
  return { status, body: { error: message } };
}
