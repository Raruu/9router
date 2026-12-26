// OpenRouter reports top_provider.max_completion_tokens as a generic ceiling
// (943718 for a 1M context). The Model Catalog clamps those values when
// OpenRouter data is fetched; the default cap is 131072 and 0 disables it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeOpenRouterModels } from "../../src/lib/modelCatalog/normalize.js";
import {
  DEFAULT_OPENROUTER_MAX_OUTPUT_CAP,
  clampOpenRouterMaxOutput,
  clampOpenRouterModel,
} from "../../src/lib/modelCatalog/openRouterMaxOutput.js";

let tempDir;
const originalDataDir = process.env.DATA_DIR;
const CAPABILITY_SOURCE_KEY = "__9rCatalogSource";
const PRICING_SOURCE_KEY = Symbol.for("9router.modelCatalog.pricingSource");

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-openrouter-cap-"));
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

function openRouterModel(maxOutput, extra = {}) {
  return {
    id: "acme/foo",
    context_length: 1048576,
    top_provider: { max_completion_tokens: maxOutput },
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    ...extra,
  };
}

async function installRuntime() {
  const { installModelCatalogRuntime } = await import("../../src/lib/modelCatalog/runtime.js");
  await installModelCatalogRuntime();
  const { getCapabilitiesForModel } = await import("../../open-sse/providers/capabilities.js");
  return getCapabilitiesForModel;
}

async function seedOpenRouterRule(db, maxOutput) {
  const now = "2026-12-26T00:00:00.000Z";
  db.run(
    `INSERT INTO openRouterModels(pattern, normalizedModel, sourceId, name, data, fetchedAt)
     VALUES(?, ?, ?, ?, ?, ?)`,
    ["*deepseek-v4.1-flash*", "deepseek-v4.1-flash", "deepseek/deepseek-v4.1-flash", "DeepSeek", JSON.stringify({
      capabilities: { contextWindow: 1048576, maxOutput },
    }), now],
  );
}

describe("OpenRouter max-output clamp helper", () => {
  it("defaults to 131072 and treats 0 as disabled", () => {
    expect(DEFAULT_OPENROUTER_MAX_OUTPUT_CAP).toBe(131072);
    expect(clampOpenRouterMaxOutput(943718)).toBe(131072);
    expect(clampOpenRouterMaxOutput(65536)).toBe(65536);
    expect(clampOpenRouterMaxOutput(943718, 0)).toBe(943718);
    expect(clampOpenRouterModel({ id: "x", maxOutputTokens: 943718 }, 65536)).toMatchObject({ maxOutputTokens: 65536 });
  });
});

describe("OpenRouter catalog normalization clamp", () => {
  it("clamps oversized max output and leaves lower or missing values alone", () => {
    const [big] = normalizeOpenRouterModels({ data: [openRouterModel(943718)] });
    expect(big.data.capabilities.maxOutput).toBe(131072);

    const [explicit] = normalizeOpenRouterModels({ data: [openRouterModel(393216)] });
    expect(explicit.data.capabilities.maxOutput).toBe(131072);

    const [small] = normalizeOpenRouterModels({ data: [openRouterModel(65536)] });
    expect(small.data.capabilities.maxOutput).toBe(65536);

    const [missing] = normalizeOpenRouterModels({ data: [openRouterModel(undefined)] });
    expect(missing.data.capabilities).not.toHaveProperty("maxOutput");
  });

  it("honors a custom cap and the disabled value", () => {
    const [custom] = normalizeOpenRouterModels({ data: [openRouterModel(943718)] }, undefined, { maxOutputCap: 65536 });
    expect(custom.data.capabilities.maxOutput).toBe(65536);

    const [disabled] = normalizeOpenRouterModels({ data: [openRouterModel(943718)] }, undefined, { maxOutputCap: 0 });
    expect(disabled.data.capabilities.maxOutput).toBe(943718);
  });
});

describe("OpenRouter max-output setting and catalog backend", () => {
  it("defaults to 131072, validates updates, and round-trips through the backend", async () => {
    const { getSettings, updateSettings } = await import("../../src/lib/db/repos/settingsRepo.js");
    expect((await getSettings()).modelCatalogOpenRouterMaxOutputCap).toBe(131072);

    await expect(updateSettings({ modelCatalogOpenRouterMaxOutputCap: -1 })).rejects.toThrow(/OpenRouter max output cap/i);
    await expect(updateSettings({ modelCatalogOpenRouterMaxOutputCap: 1.5 })).rejects.toThrow(/OpenRouter max output cap/i);
    await updateSettings({ modelCatalogOpenRouterMaxOutputCap: 0 });
    expect((await getSettings()).modelCatalogOpenRouterMaxOutputCap).toBe(0);

    const backend = await import("../../src/app/api/models/catalog/_backend.js");
    expect((await backend.getCatalog()).openRouterMaxOutputCap).toBe(0);
    await backend.setOpenRouterMaxOutputCap(65536);
    expect((await backend.getCatalog()).openRouterMaxOutputCap).toBe(65536);
    await expect(backend.setOpenRouterMaxOutputCap(-1)).rejects.toThrow(/non-negative integer/i);
  });

  it("clamps rows when fetching and when listing already stored OpenRouter data", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    const backend = await import("../../src/app/api/models/catalog/_backend.js");
    await backend.setOpenRouterMaxOutputCap(65536);

    await backend.replaceOpenRouter([openRouterModel(943718)], "2026-12-26T00:00:00.000Z");
    expect((await backend.getCatalog()).openrouter.models[0].capabilities.maxOutput).toBe(65536);

    // A row stored before the setting existed is clamped on read too.
    await seedOpenRouterRule(db, 943718);
    expect((await backend.getCatalog()).openrouter.models[0].capabilities.maxOutput).toBe(65536);
  });
});

describe("OpenRouter max-output runtime resolution", () => {
  it("clamps stored OpenRouter rules and refreshes when the setting changes", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    await seedOpenRouterRule(db, 943718);
    const getCapabilitiesForModel = await installRuntime();
    expect(getCapabilitiesForModel("openrouter", "deepseek-v4.1-flash").maxOutput).toBe(131072);

    const { updateSettings } = await import("../../src/lib/db/repos/settingsRepo.js");
    await updateSettings({ modelCatalogOpenRouterMaxOutputCap: 65536 });
    expect(getCapabilitiesForModel("openrouter", "deepseek-v4.1-flash").maxOutput).toBe(65536);
  });

  it("leaves user rules and non-OpenRouter providers untouched", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    const now = "2026-12-26T00:00:00.000Z";
    db.run(
      `INSERT INTO userModelCatalog(provider, pattern, name, data, createdAt, updatedAt) VALUES(?, ?, ?, ?, ?, ?)`,
      ["*", "*deepseek-v4.1-flash*", "User", JSON.stringify({ capabilities: { maxOutput: 943718 } }), now, now],
    );
    db.run(
      `INSERT OR REPLACE INTO kv(scope, key, value) VALUES('providerModels', ?, ?)`,
      ["acme", JSON.stringify({ rawModels: [{ id: "live-model", contextLength: 1048576, maxOutputTokens: 943718 }] })],
    );
    const getCapabilitiesForModel = await installRuntime();
    expect(getCapabilitiesForModel("openrouter", "deepseek-v4.1-flash").maxOutput).toBe(943718);
    expect(getCapabilitiesForModel("acme", "live-model").maxOutput).toBe(943718);
  });

  it("clamps OpenRouter live provider facts and honors the disabled cap", async () => {
    const { getAdapter } = await import("../../src/lib/db/driver.js");
    const db = await getAdapter();
    db.run(
      `INSERT OR REPLACE INTO kv(scope, key, value) VALUES('providerModels', ?, ?)`,
      ["openrouter", JSON.stringify({ rawModels: [{ id: "live-model", contextLength: 1048576, maxOutputTokens: 943718 }] })],
    );
    let getCapabilitiesForModel = await installRuntime();
    expect(getCapabilitiesForModel("openrouter", "live-model").maxOutput).toBe(131072);

    const { updateSettings } = await import("../../src/lib/db/repos/settingsRepo.js");
    await updateSettings({ modelCatalogOpenRouterMaxOutputCap: 0 });
    getCapabilitiesForModel = await installRuntime();
    expect(getCapabilitiesForModel("openrouter", "live-model").maxOutput).toBe(943718);
  });
});

describe("OpenRouter live discovery clamp", () => {
  it("clamps OpenRouter discovery models to the configured cap", async () => {
    const originalFetch = global.fetch;
    global.fetch = vi.fn(async () => new Response(JSON.stringify({
      data: [{
        id: "deepseek/deepseek-v4.1-flash",
        context_length: 1048576,
        top_provider: { max_completion_tokens: 943718 },
        architecture: { input_modalities: ["text"], output_modalities: ["text"] },
      }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    try {
      const { discoverConnectionModels } = await import("../../src/lib/modelCatalog/discovery.js");
      const conn = { provider: "openrouter", apiKey: "test", providerSpecificData: {} };
      const defaultResult = await discoverConnectionModels(conn);
      expect(defaultResult.rawModels[0].maxOutputTokens).toBe(131072);

      const customResult = await discoverConnectionModels(conn, { maxOutputCap: 65536 });
      expect(customResult.rawModels[0].maxOutputTokens).toBe(65536);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
