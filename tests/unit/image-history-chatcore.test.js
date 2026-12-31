// End-to-end wiring: a provider's imageHistoryPolicy must reach the executor
// after the source-format body is processed and before translation.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { executeMock } = vi.hoisted(() => ({ executeMock: vi.fn() }));

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: () => ({ noAuth: true, execute: executeMock }),
}));
vi.mock("../../open-sse/utils/requestLogger.js", () => ({
  createRequestLogger: async () => ({
    logClientRawRequest: vi.fn(),
    logRawRequest: vi.fn(),
    logTargetRequest: vi.fn(),
    logProviderResponse: vi.fn(),
    logConvertedResponse: vi.fn(),
    logError: vi.fn(),
  }),
}));
vi.mock("../../open-sse/utils/stream.js", () => ({
  COLORS: { red: "", reset: "" },
  createPassthroughStreamWithLogger: vi.fn(() => new TransformStream()),
}));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
}));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");

const PROVIDER = "openai-compatible-chat-nusagate";
const MODEL = "deepseek-v4.1-flash";

function bodyWithImages() {
  return {
    model: `${PROVIDER}/${MODEL}`,
    stream: false,
    messages: [
      { role: "user", content: [{ type: "text", text: "first" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
      { role: "assistant", content: "ok" },
      { role: "user", content: [{ type: "text", text: "second" }, { type: "image_url", image_url: { url: "data:image/png;base64,BBBB" } }] },
    ],
  };
}

beforeEach(() => {
  executeMock.mockReset();
  executeMock.mockResolvedValue({
    response: new Response(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }),
    url: `https://api.nusagate.com/v1/chat/completions`,
    headers: {},
  });
});

async function run(policy) {
  const body = bodyWithImages();
  await handleChatCore({
    body,
    modelInfo: { provider: PROVIDER, model: MODEL },
    credentials: {
      apiKey: "sk-test",
      providerSpecificData: { baseUrl: "https://api.nusagate.com/v1" },
    },
    clientRawRequest: { headers: {} },
    connectionId: "conn-test",
    sourceFormatOverride: "openai",
    imageHistoryPolicy: policy,
  });
  expect(executeMock).toHaveBeenCalledTimes(1);
  return { sent: executeMock.mock.calls[0][0].body, source: body };
}

function imageCount(body) {
  let n = 0;
  for (const msg of body.messages || []) {
    if (!Array.isArray(msg.content)) continue;
    for (const block of msg.content) if (block?.type === "image_url") n++;
  }
  return n;
}

describe("handleChatCore imageHistoryPolicy", () => {
  it("keeps all images by default", async () => {
    const { sent } = await run(undefined);
    expect(imageCount(sent)).toBe(2);
  });

  it("keeps only the newest image for a latest policy", async () => {
    const { sent, source } = await run({ mode: "latest" });
    expect(imageCount(sent)).toBe(1);
    expect(JSON.stringify(sent)).toContain("BBBB");
    expect(JSON.stringify(source)).toContain("AAAA"); // caller's body untouched
  });

  it("drops oldest images to fit a max-size budget", async () => {
    const body = bodyWithImages();
    const full = Buffer.byteLength(JSON.stringify(body));
    const { sent } = await run({ mode: "max-size", maxBytes: full - 100 });
    expect(imageCount(sent)).toBe(1);
    expect(JSON.stringify(sent)).toContain("BBBB");
  });
});
