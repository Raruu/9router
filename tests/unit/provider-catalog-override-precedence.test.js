// Live provider catalog facts are an automatic base input. User rules and
// OpenRouter rules must still resolve above them, and provider-exact hardcoded
// rows must keep short-circuiting the resolver before the live source runs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tempDir;
const originalDataDir = process.env.DATA_DIR;
const CAPABILITY_SOURCE_KEY = "__9rCatalogSource";
const PRICING_SOURCE_KEY = "__9rCatalogPricingSource";

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-live-caps-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  delete globalThis[CAPABILITY_SOURCE_KEY];
  delete globalThis[PRICING_SOURCE_KEY];
  vi.resetModules();
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  delete globalThis[CAPABILITY_SOURCE_KEY];
  delete globalThis[PRICING_SOURCE_KEY];
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

const RAW_MODEL = {
  id: "shared-model",
  contextLength: 999999,
  maxOutputTokens: 7777,
  isVL: true,
  isReasoning: true,
};

async function seedLiveCatalog(db, provider = "acme", overrides = {}) {
  const entry = {
    provider,
    // models carries resolver-derived fallback fields in older catalogs; the
    // runtime must trust rawModels when present.
    models: [{ id: RAW_MODEL.id, contextLength: 111111, isVL: false }],
    rawModels: [RAW_MODEL],
    syncedAt: Date.now(),
    ...overrides,
  };
  db.run(`INSERT OR REPLACE INTO kv(scope, key, value) VALUES('providerModels', ?, ?)`, [provider, JSON.stringify(entry)]);
}

async function install() {
  const { installModelCatalogRuntime } = await import("../../src/lib/modelCatalog/runtime.js");
  await installModelCatalogRuntime();
  const { getCapabilitiesForModel } = await import("../../open-sse/providers/capabilities.js");
  return getCapabilitiesForModel;
}

describe("live provider catalog capability precedence", () => {
  it("feeds provider-reported facts through the resolver as a base input", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    await seedLiveCatalog(db);
    const getCapabilitiesForModel = await install();

    // rawModels wins over the enriched fallback fields stored in `models`.
    expect(getCapabilitiesForModel("acme", "shared-model")).toMatchObject({
      contextWindow: 999999,
      maxOutput: 7777,
      vision: true,
      reasoning: true,
    });
  });

  it("lets a user rule override live provider facts", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    await seedLiveCatalog(db);
    const now = "2026-12-24T00:00:00.000Z";
    db.run(
      `INSERT INTO userModelCatalog(provider, pattern, name, data, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?)`,
      ["acme", "shared-model", "Shared", JSON.stringify({ capabilities: { contextWindow: 123456, vision: false } }), now, now],
    );
    const getCapabilitiesForModel = await install();

    const caps = getCapabilitiesForModel("acme", "shared-model");
    expect(caps.contextWindow).toBe(123456);
    expect(caps.vision).toBe(false);
    // Fields the user rule does not mention still come from the live base.
    expect(caps.maxOutput).toBe(7777);
  });

  it("lets an OpenRouter rule override live facts under the default priority", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    await seedLiveCatalog(db);
    db.run(
      `INSERT INTO openRouterModels(pattern, normalizedModel, sourceId, name, data, fetchedAt) VALUES(?, ?, ?, ?, ?, ?)`,
      ["*shared-model*", "shared-model", "acme/shared-model", "Shared", JSON.stringify({
        capabilities: { contextWindow: 222222, vision: false },
      }), "2026-12-24T00:00:00.000Z"],
    );
    const getCapabilitiesForModel = await install();

    const caps = getCapabilitiesForModel("acme", "shared-model");
    expect(caps.contextWindow).toBe(222222);
    expect(caps.vision).toBe(false);
    expect(caps.maxOutput).toBe(7777);
  });

  it("refreshes the resolver from cached rawModels when rules change", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    await seedLiveCatalog(db);
    db.run(
      `INSERT INTO openRouterModels(pattern, normalizedModel, sourceId, name, data, fetchedAt) VALUES(?, ?, ?, ?, ?, ?)`,
      ["*shared-model*", "shared-model", "acme/shared-model", "Shared", JSON.stringify({
        capabilities: { contextWindow: 222222, vision: false },
      }), "2026-12-24T00:00:00.000Z"],
    );
    const getCapabilitiesForModel = await install();
    expect(getCapabilitiesForModel("acme", "shared-model").contextWindow).toBe(222222);

    // Removing the rule must expose the live base immediately; no provider
    // catalog refetch is involved, only the persisted rawModels.
    db.run(`DELETE FROM openRouterModels`);
    const { refreshModelCatalogRuntime } = await import("../../src/lib/modelCatalog/runtime.js");
    await refreshModelCatalogRuntime();
    const caps = getCapabilitiesForModel("acme", "shared-model");
    expect(caps.contextWindow).toBe(999999);
    expect(caps.vision).toBe(true);
  });

  it("does not let live facts replace a provider-exact hardcoded row", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    await seedLiveCatalog(db, "gemini", {
      rawModels: [{ id: "gemini-4-carbon", contextLength: 12345, maxOutputTokens: 678, isVL: false, isReasoning: false }],
    });
    const getCapabilitiesForModel = await install();

    const caps = getCapabilitiesForModel("gemini", "gemini-4-carbon");
    expect(caps.contextWindow).not.toBe(12345);
    expect(caps.vision).toBe(true);
  });
});
