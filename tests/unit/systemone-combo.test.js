// /v1/systemone combo routing: a combo name expands to its members and runs
// through the same fallback machinery as image/tts/search combos.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  markAccountUnavailable: vi.fn(),
  clearAccountError: vi.fn(),
  extractApiKey: vi.fn(),
  validateApiKeyWithRules: vi.fn(),
  getSettings: vi.fn(),
  getCustomModels: vi.fn(),
  getModelInfo: vi.fn(),
  getComboModels: vi.fn(),
  getKeyAccessContext: vi.fn(),
  enforceKeyAccess: vi.fn(),
  handleSystemoneCore: vi.fn(),
  saveRequestUsage: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  request: vi.fn(),
  error: vi.fn(),
  maskKey: vi.fn(),
}));

vi.mock("../../src/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  markAccountUnavailable: mocks.markAccountUnavailable,
  clearAccountError: mocks.clearAccountError,
  extractApiKey: mocks.extractApiKey,
  validateApiKeyWithRules: mocks.validateApiKeyWithRules,
}));
vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  getCustomModels: mocks.getCustomModels,
}));
vi.mock("../../src/sse/services/model.js", () => ({
  getModelInfo: mocks.getModelInfo,
  getComboModels: mocks.getComboModels,
}));
vi.mock("../../src/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: mocks.getKeyAccessContext,
  enforceKeyAccess: mocks.enforceKeyAccess,
}));
vi.mock("../../src/sse/utils/logger.js", () => ({
  request: mocks.request,
  debug: mocks.debug,
  warn: mocks.warn,
  error: mocks.error,
  info: mocks.info,
  maskKey: mocks.maskKey,
}));
vi.mock("../../src/sse/services/tokenRefresh.js", () => ({
  updateProviderCredentials: vi.fn(),
  checkAndRefreshToken: async (_provider, credentials) => credentials,
}));
vi.mock("@/lib/usageDb.js", () => ({ saveRequestUsage: mocks.saveRequestUsage }));
vi.mock("open-sse/handlers/systemoneCore.js", () => ({
  handleSystemoneCore: mocks.handleSystemoneCore,
  validateSystemonePayload: vi.fn(() => null),
}));

const { handleSystemone } = await import("../../src/sse/handlers/systemone.js");

const COMBO = "sys-combo";

function systemoneRequest(model = COMBO, headers = {}) {
  return new Request("http://localhost/v1/systemone", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ model, state: "s", questions: { q: { type: "noul" } } }),
  });
}

function okResponse(answers = { q: { noul: 0.9 } }) {
  return {
    success: true,
    usage: { prompt_tokens: 4, completion_tokens: 2 },
    response: new Response(JSON.stringify({ answers }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.extractApiKey.mockReturnValue(null);
  mocks.getSettings.mockResolvedValue({ requireApiKey: false });
  mocks.getCustomModels.mockResolvedValue([]);
  mocks.getKeyAccessContext.mockResolvedValue(null);
  mocks.enforceKeyAccess.mockResolvedValue(null);
  mocks.getComboModels.mockResolvedValue(null);
  mocks.getModelInfo.mockImplementation(async (modelStr) => {
    const [provider, ...rest] = modelStr.split("/");
    return { provider, model: rest.join("/") };
  });
  mocks.getProviderCredentials.mockResolvedValue({
    connectionId: "conn-1",
    connectionName: "test",
    apiKey: "upstream-key",
    providerSpecificData: {},
  });
  mocks.markAccountUnavailable.mockResolvedValue({ shouldFallback: false });
  mocks.handleSystemoneCore.mockResolvedValue(okResponse());
  mocks.saveRequestUsage.mockResolvedValue();
});

describe("/v1/systemone combos", () => {
  it("expands a combo and falls back to the next member on failure", async () => {
    mocks.getComboModels.mockResolvedValue(["oc/first", "oc/second"]);
    mocks.handleSystemoneCore
      .mockResolvedValueOnce({ success: false, status: 502, error: "down", response: new Response("down", { status: 502 }) })
      .mockResolvedValueOnce(okResponse({ q: { noul: 0.8 } }));

    const res = await handleSystemone(systemoneRequest());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answers: { q: { noul: 0.8 } } });
    expect(mocks.getComboModels).toHaveBeenCalledWith(COMBO);
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(2);
    expect(mocks.handleSystemoneCore.mock.calls.map(([arg]) => arg.modelInfo)).toEqual([
      { provider: "oc", model: "first" },
      { provider: "oc", model: "second" },
    ]);
    expect(mocks.saveRequestUsage).toHaveBeenCalledTimes(1);
    expect(mocks.saveRequestUsage.mock.calls[0][0]).toMatchObject({ provider: "oc", model: "second", endpoint: "/v1/systemone" });
  });

  it("returns the last failure when every combo member fails", async () => {
    mocks.getComboModels.mockResolvedValue(["oc/first", "oc/second"]);
    mocks.handleSystemoneCore.mockResolvedValue({
      success: false,
      status: 502,
      error: "upstream down",
      response: new Response(JSON.stringify({ error: "upstream down" }), { status: 502 }),
    });

    const res = await handleSystemone(systemoneRequest());
    expect(res.status).toBe(502);
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(2);
  });

  it("keeps direct model requests on the single-model path", async () => {
    const res = await handleSystemone(systemoneRequest("oc/jev-1.13-free"));
    expect(res.status).toBe(200);
    expect(mocks.getComboModels).toHaveBeenCalledWith("oc/jev-1.13-free");
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(1);
    expect(mocks.handleSystemoneCore.mock.calls[0][0].modelInfo).toEqual({ provider: "oc", model: "jev-1.13-free" });
  });

  it("gates per-key access on the combo name before expansion", async () => {
    mocks.enforceKeyAccess.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "denied" } }), { status: 403 }),
    );

    const res = await handleSystemone(systemoneRequest());
    expect(res.status).toBe(403);
    expect(mocks.getComboModels).not.toHaveBeenCalled();
    expect(mocks.handleSystemoneCore).not.toHaveBeenCalled();
  });
});
