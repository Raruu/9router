import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { makeKv } from "../helpers/kvStore.js";

const pricingKv = makeKv("pricing");
const CACHE_TTL_MS = 5000;

let cache = { value: null, expiresAt: 0 };

export function invalidatePricingCache() {
  cache = { value: null, expiresAt: 0 };
}

async function getUserPricing() {
  return await pricingKv.getAll();
}

// User overrides only, without the built-in tables merged in. Lets a caller tell
// "the user set this rate" apart from "this is our estimate".
export async function getUserPricingTables() {
  return await getUserPricing();
}

export async function getPricing() {
  const now = Date.now();
  if (cache.value && cache.expiresAt > now) return cache.value;

  const userPricing = await getUserPricing();
  const { PROVIDER_PRICING } = await import("open-sse/providers/pricing.js");
  const merged = {};

  for (const [provider, models] of Object.entries(PROVIDER_PRICING)) {
    merged[provider] = { ...models };
    if (userPricing[provider]) {
      for (const [model, pricing] of Object.entries(userPricing[provider])) {
        merged[provider][model] = merged[provider][model]
          ? { ...merged[provider][model], ...pricing }
          : pricing;
      }
    }
  }

  for (const [provider, models] of Object.entries(userPricing)) {
    if (!merged[provider]) {
      merged[provider] = { ...models };
    } else {
      for (const [model, pricing] of Object.entries(models)) {
        if (!merged[provider][model]) merged[provider][model] = pricing;
      }
    }
  }

  cache = { value: merged, expiresAt: now + CACHE_TTL_MS };
  return merged;
}

export async function getPricingForModel(provider, model) {
  if (!model) return null;
  const userPricing = await getUserPricing();
  const { getPricingForModel: resolveConst, PROVIDER_PRICING, isFreeModel, isCatalogPricingEnforced } = await import("open-sse/providers/pricing.js");
  const catalogPricing = resolveConst(provider, model);
  const override = provider && userPricing[provider]?.[model];

  if (!override) {
    // A hand-written gateway price and a free namespace stay authoritative;
    // next comes the list price synced daily from models.dev, so a price change
    // upstream needs no code change; the static tables remain the fallback.
    if (provider && PROVIDER_PRICING[provider]?.[model]) return PROVIDER_PRICING[provider][model];
    if (!isFreeModel(model)) {
      const { getCatalogPricing } = await import("open-sse/providers/catalogOverride.js");
      const synced = getCatalogPricing(provider, model);
      if (synced) return synced;
    }
    return resolveConst(provider, model);
  }

  // Model Catalog → "Enforce catalog pricing": the Resolution order governs
  // usage whenever it resolves a price, so a Pricing-page override no longer
  // wins. An override still applies when the catalog cannot price the model at
  // all — dropping it there would report $0 for the only rate the user set.
  if (catalogPricing && isCatalogPricingEnforced()) return catalogPricing;
  return { ...(catalogPricing || {}), ...override };
}

// Atomic merge inside transaction (per-provider read-modify-write)
export async function updatePricing(pricingData) {
  const db = await getAdapter();
  db.transaction(() => {
    for (const [provider, models] of Object.entries(pricingData)) {
      const row = db.get(`SELECT value FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
      const current = row ? (parseJson(row.value, {}) || {}) : {};
      const merged = { ...current };
      for (const [model, pricing] of Object.entries(models)) {
        merged[model] = pricing;
      }
      db.run(
        `INSERT INTO kv(scope, key, value) VALUES('pricing', ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
        [provider, stringifyJson(merged)]
      );
    }
  });
  invalidatePricingCache();
  return await getUserPricing();
}

export async function resetPricing(provider, model) {
  if (!provider) return await getUserPricing();
  const db = await getAdapter();
  db.transaction(() => {
    if (!model) {
      db.run(`DELETE FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
      return;
    }
    const row = db.get(`SELECT value FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
    const current = row ? (parseJson(row.value, {}) || {}) : {};
    delete current[model];
    if (Object.keys(current).length === 0) {
      db.run(`DELETE FROM kv WHERE scope = 'pricing' AND key = ?`, [provider]);
    } else {
      db.run(
        `INSERT INTO kv(scope, key, value) VALUES('pricing', ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
        [provider, stringifyJson(current)]
      );
    }
  });
  invalidatePricingCache();
  return await getUserPricing();
}

export async function resetAllPricing() {
  await pricingKv.clear();
  invalidatePricingCache();
  return {};
}
