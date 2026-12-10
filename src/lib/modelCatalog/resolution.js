import { DEFAULT_MODEL_CATALOG_PRIORITY, normalizeCatalogPriority } from "./validation.js";

export function matchCatalogPattern(pattern, model) {
  const escaped = String(pattern).split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`, "i").test(String(model || ""));
}

function matches(pattern, model) {
  const terminal = String(model || "").split("/").pop();
  return matchCatalogPattern(pattern, model) || matchCatalogPattern(pattern, terminal);
}

function specificity(rule, provider) {
  const exactProvider = rule.provider === String(provider || "").toLowerCase() ? 1 : 0;
  const exactPattern = rule.pattern.includes("*") ? 0 : 1;
  const literalLength = rule.pattern.replaceAll("*", "").length;
  const wildcards = (rule.pattern.match(/\*/g) || []).length;
  return [exactProvider, exactPattern, literalLength, -wildcards];
}

function compareRules(a, b, provider) {
  const aa = specificity(a, provider);
  const bb = specificity(b, provider);
  for (let i = 0; i < aa.length; i++) {
    if (aa[i] !== bb[i]) return aa[i] - bb[i];
  }
  const byProvider = b.provider.localeCompare(a.provider);
  return byProvider || b.pattern.localeCompare(a.pattern);
}

function resolveRules(rules, provider, model, field, global = false) {
  return rules
    .filter((rule) => (global || rule.provider === "*" || rule.provider === String(provider || "").toLowerCase()) && matches(rule.pattern, model))
    .sort((a, b) => compareRules(a, b, provider))
    .reduce((result, rule) => ({ ...result, ...(rule.data?.[field] || {}) }), {});
}

// The context-window keys are mutually exclusive within one rule, but different
// rules may each set one. The most specific matching rule that sets either
// decides which survives: a percent from a specific rule must not be erased by
// an absolute from a broader one, and vice versa. Rules sort least→most
// specific, so the last match that sets a key is the winner. Returns
// "percent" | "absolute" | null.
function windowKeyWinner(rules, provider, model) {
  const normalizedProvider = String(provider || "").toLowerCase();
  const candidates = rules
    .filter((rule) => (rule.provider === "*" || rule.provider === normalizedProvider) && matches(rule.pattern, model))
    .sort((a, b) => compareRules(a, b, provider));
  let winner = null;
  for (const rule of candidates) {
    const caps = rule.data?.capabilities;
    if (!caps) continue;
    // A rule carrying both is impossible through the API (mutually exclusive
    // there); if one arrives through a direct repository write, prefer percent.
    if (caps.contextWindowPercent !== undefined) winner = "percent";
    else if (caps.contextWindow !== undefined) winner = "absolute";
  }
  return winner;
}

function matchingCustomModels(customModels, provider, model, normalizeProviderId) {
  const normalizedProvider = String(normalizeProviderId(provider) || "").toLowerCase();
  const terminal = String(model || "").split("/").pop();
  return customModels.filter((entry) =>
    String(normalizeProviderId(entry.providerAlias) || "").toLowerCase() === normalizedProvider
      && (String(entry.id) === String(model) || String(entry.id) === terminal));
}

// Resolve the source rule a catalog ref points at. Both halves compare
// case-insensitively, matching findUserRuleCaseInsensitive and
// matchCatalogPattern — a case-only difference must not silently unpin a model.
function findReferencedRule(sources, ref) {
  const provider = String(ref.provider || "*").toLowerCase();
  const pattern = String(ref.pattern || "").toLowerCase();
  return sources[ref.source]?.find(
    (candidate) =>
      String(candidate.provider || "*").toLowerCase() === provider
      && String(candidate.pattern || "").toLowerCase() === pattern,
  );
}

function referencedData(customModels, sources, field) {
  return customModels.reduce((out, entry) => {
    const ref = entry.catalogRef;
    if (!ref) {
      // Custom-model metadata only carries capabilities; pricing never comes
      // from that row.
      if (field !== "capabilities") return out;
      const own = entry.capabilities || entry.caps || {};
      // "Add custom model" saves a checkbox per capability, so an unticked box
      // means "not declared", not an explicit false — the same rule the
      // declared-caps reader applies at request time. Only true flips on.
      for (const [key, value] of Object.entries(own)) {
        if (value === true) out[key] = true;
      }
      return out;
    }
    return { ...out, ...(findReferencedRule(sources, ref)?.data?.[field] || {}) };
  }, {});
}

function customMetadata(customModels, sources, provider, model, field, normalizeProviderId) {
  const matched = matchingCustomModels(customModels, provider, model, normalizeProviderId);
  const data = referencedData(matched, sources, field);
  // Suppress the lower-priority chain only when a PIN resolved to real data.
  // A dangling ref (rule deleted, OpenRouter catalog refetched/cleared) or a
  // rule that carries nothing for this field used to set hasReference with an
  // empty payload, which replaced the entire chain — including the hand-written
  // tables — with DEFAULT_CAPABILITIES, erasing vision/reasoning/context.
  const pinned = referencedData(matched.filter((entry) => entry.catalogRef), sources, field);
  return {
    hasReference: Object.keys(pinned).length > 0,
    data,
  };
}

function compactSourceRules(rules) {
  return rules.map((rule) => ({
    ...rule,
    provider: String(rule.provider || "*").toLowerCase(),
    pattern: String(rule.pattern || ""),
  }));
}

// "Provider exact" = a hardcoded row scoped to one provider (the catalog's
// TypeBadge term). Used by the provider-exact-first priority, which re-applies
// these rows over OpenRouter so a gateway's own numbers survive a fetched
// catalog, while OpenRouter still refines the generic hardcoded layer.
function isProviderScoped(rule) {
  return rule.provider !== "*";
}

export function createCatalogResolver({ userRules = [], openRouterRules = [], hardcodedRules = [], customModels = [], priority = DEFAULT_MODEL_CATALOG_PRIORITY, normalizeProviderId = (provider) => provider } = {}) {
  const selectedPriority = normalizeCatalogPriority(priority);
  const normalizedUserRules = compactSourceRules(userRules);
  const normalizedOpenRouterRules = compactSourceRules(openRouterRules);
  const normalizedHardcodedRules = compactSourceRules(hardcodedRules);
  const providerExactRules = normalizedHardcodedRules.filter(isProviderScoped);
  const sources = { user: normalizedUserRules, openrouter: normalizedOpenRouterRules, hardcoded: normalizedHardcodedRules };

  function resolveField(field, provider, model, hardcoded = {}) {
    const custom = customMetadata(customModels, sources, provider, model, field, normalizeProviderId);
    const user = resolveRules(normalizedUserRules, provider, model, field);
    const openrouter = custom.hasReference ? {} : resolveRules(normalizedOpenRouterRules, provider, model, field, true);
    let lower;
    if (selectedPriority === "user-hardcoded-openrouter") {
      lower = { ...openrouter, ...hardcoded };
    } else if (selectedPriority === "user-provider-exact-openrouter-hardcoded") {
      // Provider-exact rows win over OpenRouter; OpenRouter wins over the
      // generic hardcoded layer (canonical exact, ordered globs, models.dev).
      const providerExact = resolveRules(providerExactRules, provider, model, field);
      lower = { ...hardcoded, ...openrouter, ...providerExact };
    } else {
      lower = { ...hardcoded, ...openrouter };
    }
    const result = { ...(custom.hasReference ? {} : lower), ...custom.data, ...user };
    // contextWindowPercent shrinks whatever the lower layers resolve; an
    // absolute window from the same-or-higher-priority source supersedes it.
    // The most specific matching rule that sets either key decides — a percent
    // from a specific rule survives a broader rule's absolute, and vice versa.
    // A custom-model pinned absolute is a base for a user percent (user rules
    // outrank pins), but supersedes a percent that also came from the pin.
    if (field === "capabilities" && result.contextWindowPercent !== undefined) {
      const winner = windowKeyWinner(normalizedUserRules, provider, model);
      const absoluteWins = winner === "absolute"
        || (winner === null && Number.isFinite(custom.data?.contextWindow));
      if (absoluteWins) delete result.contextWindowPercent;
    }
    return result;
  }

  return {
    getCapabilities(provider, model, hardcoded) {
      return resolveField("capabilities", provider, model, hardcoded);
    },
    getPricing(provider, model, hardcoded) {
      return resolveField("pricing", provider, model, hardcoded);
    },
  };
}
