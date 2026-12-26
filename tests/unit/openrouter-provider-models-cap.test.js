import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  connection: null,
  settings: { modelCatalogOpenRouterMaxOutputCap: 65536 },
}));

vi.mock("@/lib/localDb", () => ({
  getSettings: async () => state.settings,
}));
vi.mock("@/models", () => ({
  getProviderConnectionById: async (id) => (id === state.connection?.id ? state.connection : null),
}));
vi.mock("@/lib/modelCatalog/sync", () => ({
  getProviderCatalog: async () => ({
    models: [{ id: "deepseek-v4.1-flash", name: "DeepSeek", maxOutputTokens: 943718 }],
    syncedAt: 1,
  }),
}));

const { GET } = await import("../../src/app/api/providers/[id]/models/route.js");

beforeEach(() => {
  state.connection = {
    id: "or-conn-1",
    provider: "openrouter",
    isActive: true,
    apiKey: "test",
    providerSpecificData: {},
  };
  state.settings = { modelCatalogOpenRouterMaxOutputCap: 65536 };
  globalThis.__routerModelSync = true;
});

afterEach(() => {
  delete globalThis.__routerModelSync;
});

describe("OpenRouter provider models route", () => {
  it("clamps cached provider models to the configured OpenRouter cap", async () => {
    const res = await GET(new Request("http://localhost/api/providers/or-conn-1/models"), {
      params: Promise.resolve({ id: "or-conn-1" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.models[0].maxOutputTokens).toBe(65536);
  });
});
