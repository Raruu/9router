// Custom OpenAI-compatible Responses providers report rate limits as a terminal
// error event inside an HTTP 200 SSE stream. Those events must stay errors (not
// assistant content) and the combo must apply providerRetries to them.
import { describe, expect, it, vi } from "vitest";
import { initState, translateResponse } from "../../open-sse/translator/index.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { createSSEStream } from "../../open-sse/utils/stream.js";
import {
  inspectSSELine,
  peekStreamForContent,
} from "../../open-sse/services/emptyFailover.js";
import { handleComboChat } from "../../open-sse/services/combo.js";
import {
  classifyStreamErrorStatus,
  normalizeStreamError,
} from "../../open-sse/translator/concerns/streamError.js";

vi.mock("@/lib/usageDb.js", () => ({
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
  appendRequestLog: vi.fn(async () => {}),
  trackPendingRequest: vi.fn(),
}));

const enc = new TextEncoder();
const dec = new TextDecoder();

function streamOf(frames) {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i >= frames.length) { controller.close(); return; }
      controller.enqueue(enc.encode(frames[i]));
      i += 1;
    },
  });
}

const errorFrame = (error = { code: "rate_limit_exceeded", message: "Your requests to gpt-6.1-sol have exceeded token rate limit." }) =>
  `data: ${JSON.stringify({ error })}\n\n`;

const successFrames = [
  `data: {"id":"x","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}\n\n`,
  `data: {"id":"x","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n`,
  "data: [DONE]\n\n",
];

const LOG = { line: vi.fn(), errorLine: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

describe("Responses stream error classification", () => {
  it("maps the upstream token-rate-limit message to 429", () => {
    expect(classifyStreamErrorStatus({
      code: "rate_limit_exceeded",
      message: "Your requests to gpt-6.1-sol for gpt-6.1-sol in eastus2 have exceeded token rate limit.",
    })).toBe(429);
  });

  it("keeps numeric status and maps overloaded/server failures to 503", () => {
    expect(classifyStreamErrorStatus({ status: 429, message: "x" })).toBe(429);
    expect(classifyStreamErrorStatus({ code: "server_error", message: "x" })).toBe(503);
    expect(classifyStreamErrorStatus({ code: "model_not_found", message: "x" })).toBe(404);
    // Azure-style generic type must not mask a rate-limit message.
    expect(classifyStreamErrorStatus({ type: "invalid_request_error", message: "exceeded token rate limit" })).toBe(429);
  });

  it("normalizes a message and preserves retry-after", () => {
    expect(normalizeStreamError({ message: "slow down", code: "rate_limit_exceeded", retryAfterMs: 1200 }))
      .toMatchObject({ message: "slow down", code: "rate_limit_exceeded", status: 429, retryAfterMs: 1200 });
  });
});

describe("Responses error events → client stream error", () => {
  it("never turns response.failed into assistant content", () => {
    const state = initState(FORMATS.OPENAI);
    const out = translateResponse(
      FORMATS.OPENAI_RESPONSES,
      FORMATS.OPENAI,
      { type: "response.failed", response: { status: "failed", error: { code: "rate_limit_exceeded", message: "exceeded token rate limit" } } },
      state,
    );
    expect(out).toEqual([{ error: {
      message: "exceeded token rate limit",
      type: "upstream_error",
      code: "rate_limit_exceeded",
    } }]);
    expect(state.error).toMatchObject({ status: 429, code: "rate_limit_exceeded" });
  });

  it("emits a client error frame over the streaming pipeline, not [Error] text", async () => {
    const stream = createSSEStream({
      mode: "translate",
      targetFormat: FORMATS.OPENAI_RESPONSES,
      sourceFormat: FORMATS.OPENAI,
      provider: "agent-router-test",
      model: "gpt-6.1-sol",
      body: {},
      onStreamComplete: vi.fn(),
    });
    const frames = [
      "event: response.failed\ndata: " + JSON.stringify({
        type: "response.failed",
        response: { status: "failed", error: { code: "rate_limit_exceeded", message: "exceeded token rate limit" } },
      }) + "\n\n",
    ];
    const text = await new Response(streamOf(frames).pipeThrough(stream)).text();
    expect(text).toContain('"error"');
    expect(text).toContain("rate_limit_exceeded");
    expect(text).toContain("data: [DONE]");
    expect(text).not.toContain("[Error]");
  });

  it("peek classifies the error frame and exposes 429 + retryAfter", async () => {
    const p = await peekStreamForContent(streamOf([
      errorFrame({ code: "rate_limit_exceeded", message: "exceeded token rate limit", retryAfterMs: 25 }),
    ]));
    expect(p.outcome).toBe("error");
    expect(p.status).toBe(429);
    expect(p.retryAfterMs).toBe(25);
    expect(p.error.message).toContain("exceeded token rate limit");
  });

  it("inspectSSELine recognizes OpenAI and Responses error frames", () => {
    expect(inspectSSELine(errorFrame().trim()).error).toMatchObject({ status: 429 });
    expect(inspectSSELine(
      `data: ${JSON.stringify({ type: "response.failed", response: { error: { code: "server_error", message: "boom" } } })}`,
    ).error).toMatchObject({ status: 503, message: "boom" });
  });
});

describe("combo same-member retry for 200 Responses stream errors", () => {
  const cfg = {
    enabled: true,
    tries: 1,
    maxBackoffMs: 16000,
    mode: "member",
    statuses: [429, 502, 503, 504],
  };

  function errorResponse(error) {
    const res = new Response(streamOf([errorFrame(error)]), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
    res.retrySignal = { providerId: "agent-router-node", status: null, retryAfterMs: 0 };
    return res;
  }

  function successResponse() {
    return new Response(streamOf(successFrames), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }

  async function run({ responses, retries = cfg }) {
    let calls = 0;
    const res = await handleComboChat({
      body: { messages: [{ role: "user", content: "hi" }] },
      models: ["agent-router/gpt-6.1-sol"],
      handleSingleModel: async () => {
        const response = responses[Math.min(calls, responses.length - 1)];
        calls += 1;
        return response();
      },
      log: LOG,
      comboName: "gpt-6.1-sol",
      comboStrategy: "fallback",
      resolveMemberRetries: (providerId) => (providerId === "agent-router-node" ? retries : null),
    });
    return { res, calls, text: await res.text() };
  }

  it("retries the same member on a rate-limit stream error", async () => {
    const first = errorResponse({ code: "rate_limit_exceeded", message: "exceeded token rate limit", retryAfterMs: 1 });
    const { calls, text } = await run({ responses: [() => first, successResponse] });
    expect(calls).toBe(2);
    expect(text).toContain("ok");
    expect(text).not.toContain("rate limit");
  });

  it("does not retry when the status is outside the configured set", async () => {
    const first = errorResponse({ code: "rate_limit_exceeded", message: "exceeded token rate limit", retryAfterMs: 1 });
    const { calls, text } = await run({
      responses: [() => first, successResponse],
      retries: { ...cfg, statuses: [503] },
    });
    expect(calls).toBe(1);
    expect(text).toContain("rate_limit_exceeded");
  });

  it("skips a retry whose server retry-after outlasts max backoff", async () => {
    const first = errorResponse({ code: "rate_limit_exceeded", message: "wait long", retryAfterMs: 60_000 });
    const { calls, text } = await run({ responses: [() => first, successResponse] });
    expect(calls).toBe(1);
    expect(text).toContain("wait long");
  });

  it("returns the error after the retry budget is exhausted", async () => {
    const first = errorResponse({ code: "rate_limit_exceeded", message: "first", retryAfterMs: 1 });
    const second = errorResponse({ code: "rate_limit_exceeded", message: "second", retryAfterMs: 1 });
    const { calls, text } = await run({ responses: [() => first, () => second] });
    expect(calls).toBe(2);
    expect(text).toContain("second");
  });
});
