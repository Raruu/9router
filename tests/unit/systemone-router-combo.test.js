// Smart Router with a System One combo as the router model: the combo expands
// to its members (fallback / round-robin) and the first usable route wins.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCombos: vi.fn(),
  getSettings: vi.fn(),
  getModelInfo: vi.fn(),
  getProviderCredentials: vi.fn(),
  checkAndRefreshToken: vi.fn(),
  handleSystemoneCore: vi.fn(),
}));

vi.mock("../../src/sse/services/model.js", () => ({ getModelInfo: mocks.getModelInfo }));
vi.mock("../../src/sse/services/auth.js", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("../../src/sse/services/tokenRefresh.js", () => ({ checkAndRefreshToken: mocks.checkAndRefreshToken }));
vi.mock("@/lib/localDb", () => ({ getCombos: mocks.getCombos, getSettings: mocks.getSettings }));
vi.mock("open-sse/handlers/systemoneCore.js", () => ({ handleSystemoneCore: mocks.handleSystemoneCore }));

const { resolveSmartChoice } = await import("../../src/sse/services/systemoneRouter.js");

const BODY = { messages: [{ role: "user", content: "write a sorting algorithm" }] };
const MODELS = ["openai/gpt-4o", "anthropic/claude-3"];

function okRoute(choice = "anthropic/claude-3", confidence = 0.9) {
  return {
    success: true,
    response: new Response(JSON.stringify({ answers: { route: { choice, confidence } } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCombos.mockResolvedValue([]);
  mocks.getSettings.mockResolvedValue({});
  mocks.getModelInfo.mockImplementation(async (modelStr) => {
    if (!modelStr.includes("/")) return { provider: null, model: modelStr };
    const [provider, ...rest] = modelStr.split("/");
    return { provider, model: rest.join("/") };
  });
  mocks.getProviderCredentials.mockResolvedValue({ connectionId: "conn-1", apiKey: "sk" });
  mocks.checkAndRefreshToken.mockImplementation(async (_provider, credentials) => credentials);
  mocks.handleSystemoneCore.mockResolvedValue(okRoute());
});

describe("resolveSmartChoice with a System One combo", () => {
  it("expands a combo router and falls back to the next member", async () => {
    mocks.getCombos.mockResolvedValue([
      { name: "router-combo", kind: "systemone", models: ["oc/first", "oc/second"] },
    ]);
    mocks.handleSystemoneCore
      .mockResolvedValueOnce({ success: false, status: 502, error: "down" })
      .mockResolvedValueOnce(okRoute("anthropic/claude-3", 0.88));

    const route = await resolveSmartChoice({ body: BODY, models: MODELS, routerModel: "router-combo" });

    expect(route).toEqual({ choice: "anthropic/claude-3", confidence: 0.88, probabilities: null });
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(2);
    expect(mocks.handleSystemoneCore.mock.calls.map(([arg]) => arg.modelInfo)).toEqual([
      { provider: "oc", model: "first" },
      { provider: "oc", model: "second" },
    ]);
    const sent = mocks.handleSystemoneCore.mock.calls[1][0].body;
    expect(sent.questions.route.criteria).toEqual({ "openai/gpt-4o": null, "anthropic/claude-3": null });
    expect(sent.state).toBe("write a sorting algorithm");
  });

  it("returns null when every combo member fails", async () => {
    mocks.getCombos.mockResolvedValue([
      { name: "router-combo", kind: "systemone", models: ["oc/first", "oc/second"] },
    ]);
    mocks.handleSystemoneCore.mockResolvedValue({ success: false, status: 502, error: "down" });

    const route = await resolveSmartChoice({ body: BODY, models: MODELS, routerModel: "router-combo" });

    expect(route).toBeNull();
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(2);
  });

  it("keeps a direct provider/model router on the single-attempt path", async () => {
    const route = await resolveSmartChoice({ body: BODY, models: MODELS, routerModel: "oc/jev-1.13-free" });

    expect(route?.choice).toBe("anthropic/claude-3");
    expect(mocks.getCombos).not.toHaveBeenCalled();
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(1);
    expect(mocks.handleSystemoneCore.mock.calls[0][0].modelInfo).toEqual({ provider: "oc", model: "jev-1.13-free" });
  });

  it("rotates a round-robin combo's members across calls", async () => {
    const comboName = "rr-router-combo";
    mocks.getCombos.mockResolvedValue([
      { name: comboName, kind: "systemone", models: ["oc/a", "oc/b"] },
    ]);
    mocks.getSettings.mockResolvedValue({
      comboStrategies: { [comboName]: { fallbackStrategy: "round-robin" } },
      comboStickyRoundRobinLimit: 1,
    });
    mocks.handleSystemoneCore.mockResolvedValue({ success: false, status: 502, error: "down" });

    await resolveSmartChoice({ body: BODY, models: MODELS, routerModel: comboName });
    const first = mocks.handleSystemoneCore.mock.calls.map(([arg]) => arg.modelInfo.model);
    mocks.handleSystemoneCore.mockClear();
    await resolveSmartChoice({ body: BODY, models: MODELS, routerModel: comboName });
    const second = mocks.handleSystemoneCore.mock.calls.map(([arg]) => arg.modelInfo.model);

    expect(first).toEqual(["a", "b"]);
    expect(second).toEqual(["b", "a"]);
  });

  it("stops at the shared timeout instead of trying every member", async () => {
    mocks.getCombos.mockResolvedValue([
      { name: "slow-router-combo", kind: "systemone", models: ["oc/slow", "oc/next"] },
    ]);
    mocks.handleSystemoneCore.mockImplementation(() => new Promise(() => {}));

    const started = Date.now();
    const route = await resolveSmartChoice({
      body: BODY,
      models: MODELS,
      routerModel: "slow-router-combo",
      timeoutMs: 30,
    });

    expect(route).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(mocks.handleSystemoneCore).toHaveBeenCalledTimes(1);
  });
});
