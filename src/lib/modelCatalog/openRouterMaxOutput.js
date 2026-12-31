// OpenRouter's /api/v1/models reports top_provider.max_completion_tokens as a
// generic ceiling (often 90% of the context window, e.g. 943718 for a 1M
// context). The Model Catalog can clamp those values when OpenRouter data is
// fetched so clients do not advertise an unrealistic output budget.
export const DEFAULT_OPENROUTER_MAX_OUTPUT_CAP = 131072;

export function isValidOpenRouterMaxOutputCap(value) {
  return Number.isInteger(value) && value >= 0;
}

export function clampOpenRouterMaxOutput(value, cap = DEFAULT_OPENROUTER_MAX_OUTPUT_CAP) {
  if (!Number.isFinite(value) || value <= 0) return value;
  if (!Number.isFinite(cap) || cap <= 0) return value;
  return Math.min(value, cap);
}

export function clampOpenRouterCapabilities(capabilities, cap = DEFAULT_OPENROUTER_MAX_OUTPUT_CAP) {
  if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) return capabilities;
  if (!Number.isFinite(capabilities.maxOutput)) return capabilities;
  const maxOutput = clampOpenRouterMaxOutput(capabilities.maxOutput, cap);
  if (maxOutput === capabilities.maxOutput) return capabilities;
  return { ...capabilities, maxOutput };
}

export function clampOpenRouterRuleData(data, cap = DEFAULT_OPENROUTER_MAX_OUTPUT_CAP) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const capabilities = clampOpenRouterCapabilities(data.capabilities, cap);
  if (capabilities === data.capabilities) return data;
  return { ...data, capabilities };
}

export function clampOpenRouterModel(model, cap = DEFAULT_OPENROUTER_MAX_OUTPUT_CAP) {
  if (!model || typeof model !== "object" || Array.isArray(model)) return model;
  if (!Number.isFinite(model.maxOutputTokens)) return model;
  const maxOutputTokens = clampOpenRouterMaxOutput(model.maxOutputTokens, cap);
  if (maxOutputTokens === model.maxOutputTokens) return model;
  return { ...model, maxOutputTokens };
}
