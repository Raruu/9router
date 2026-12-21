// Streaming usage must come from the provider, not from a request-body-size
// estimate. OpenAI-compatible providers report usage in a trailing chunk
// (stream_options.include_usage), one chunk after finish_reason; the stream
// layer used to (a) inject a chars/4 estimate on the finish chunk, (b) max-merge
// it over the real trailer, and (c) drop usage-only trailers with an empty
// delta before extracting their tokens. A 1.5 MB base64 screenshot became
// hundreds of thousands of fake input tokens and made clients think their
// context window was full.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/usageDb.js", () => ({
  saveRequestUsage: vi.fn(),
  appendRequestLog: vi.fn(),
  saveRequestDetail: vi.fn(),
  trackPendingRequest: vi.fn(),
}));

import { FORMATS } from "../../open-sse/translator/formats.js";
import { createPassthroughStreamWithLogger } from "../../open-sse/utils/stream.js";
import { canonicalizeUsage, estimateInputTokens, mergeUsage } from "../../open-sse/utils/usageTracking.js";
import { formatDoneLine } from "../../open-sse/handlers/chatCore/requestDetail.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const IMAGE_BASE64 = "A".repeat(2_000_000); // ~1.5 MB image as a data URL

const IMAGE_BODY = {
  model: "deepseek/deepseek-v4.1-flash",
  stream: true,
  stream_options: { include_usage: true },
  messages: [{
    role: "user",
    content: [
      { type: "text", text: "describe this image" },
      { type: "image_url", image_url: { url: `data:image/png;base64,${IMAGE_BASE64}` } },
    ],
  }],
};

const REAL = {
  prompt_tokens: 1105,
  completion_tokens: 12,
  total_tokens: 1117,
  prompt_tokens_details: { cached_tokens: 900 },
};

const BASE = { id: "chatcmpl-usage-test", object: "chat.completion.chunk", created: 1700000000, model: "deepseek/deepseek-v4.1-flash" };
const CONTENT = { ...BASE, choices: [{ index: 0, delta: { role: "assistant", content: "A red square." }, finish_reason: null }] };
const FINISH = { ...BASE, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] };
const USAGE_ONLY = { ...BASE, choices: [], usage: REAL };
const USAGE_EMPTY_DELTA = { ...BASE, choices: [{ index: 0, delta: {}, finish_reason: null }], usage: REAL };

async function drain(stream) {
  const reader = stream.getReader();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function runPassthrough(chunks, { body = IMAGE_BODY, done = true } = {}) {
  const sse = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : "");
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(sse));
      controller.close();
    },
  });
  let recorded = null;
  const out = source.pipeThrough(
    createPassthroughStreamWithLogger("openai", null, body.model, null, body, (_content, usage) => {
      recorded = usage;
    }),
  );
  const text = await drain(out);
  const lines = text.split("\n").filter((line) => line.startsWith("data: "));
  const events = lines.filter((line) => line !== "data: [DONE]").map((line) => JSON.parse(line.slice(6)));
  const usages = events.filter((event) => event.usage).map((event) => event.usage);
  return { text, events, usages, recorded, doneCount: lines.filter((line) => line === "data: [DONE]").length };
}

describe("passthrough usage trailers (include_usage)", () => {
  it("uses the provider's real usage when it arrives after a usage-less finish chunk", async () => {
    const { usages, recorded } = await runPassthrough([CONTENT, FINISH, USAGE_ONLY]);

    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ prompt_tokens: REAL.prompt_tokens, completion_tokens: REAL.completion_tokens });
    expect(usages[0].prompt_tokens_details.cached_tokens).toBe(900);
    expect(usages[0].estimated).toBeUndefined();
    // The recorded/stored usage is the measured one, not a body-size estimate.
    expect(recorded.prompt_tokens).toBe(REAL.prompt_tokens);
    expect(recorded.completion_tokens).toBe(REAL.completion_tokens);
    expect(recorded.cached_tokens).toBe(900);
    expect(recorded.estimated).toBeFalsy();
  });

  it("extracts and forwards a usage-only trailer with an empty delta", async () => {
    const { usages, recorded } = await runPassthrough([CONTENT, FINISH, USAGE_EMPTY_DELTA]);

    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ prompt_tokens: REAL.prompt_tokens, completion_tokens: REAL.completion_tokens });
    expect(usages[0].prompt_tokens_details.cached_tokens).toBe(900);
    expect(recorded.prompt_tokens).toBe(REAL.prompt_tokens);
    expect(recorded.cached_tokens).toBe(900);
    expect(recorded.estimated).toBeFalsy();
  });

  it("emits one estimated usage chunk before [DONE] when no usage ever arrives", async () => {
    const { usages, events, doneCount, text } = await runPassthrough([CONTENT, FINISH]);

    expect(usages).toHaveLength(1);
    expect(usages[0].estimated).toBe(true);
    expect(events.at(-1).choices).toEqual([]);
    expect(events.at(-1).usage.estimated).toBe(true);
    expect(doneCount).toBe(1);
    expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
  });

  it("emits the estimate at end of stream when upstream closes without [DONE]", async () => {
    const { usages, doneCount, text, recorded } = await runPassthrough([CONTENT, FINISH], { done: false });

    expect(usages).toHaveLength(1);
    expect(usages[0].estimated).toBe(true);
    expect(doneCount).toBe(1);
    expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
    expect(recorded.estimated).toBe(true);
  });

  it("does not leak the 2M-token body estimate into the client usage", async () => {
    // Sanity: the naive body estimate is huge, the provider's real count is tiny.
    expect(Math.ceil(JSON.stringify(IMAGE_BODY).length / 4)).toBeGreaterThan(400_000);
    const { usages, text } = await runPassthrough([CONTENT, FINISH, USAGE_ONLY]);

    expect(usages).toHaveLength(1);
    expect(usages[0].prompt_tokens).toBe(REAL.prompt_tokens);
    expect(text).not.toContain('"estimated":true');
  });
});

describe("passthrough without include_usage", () => {
  const body = { ...IMAGE_BODY, stream_options: undefined };

  it("keeps the estimate on the finish chunk for compatibility but records real usage", async () => {
    const { usages, recorded } = await runPassthrough([CONTENT, FINISH, USAGE_ONLY], { body });

    // Finish chunk still gets an estimate (clients that never asked for a
    // trailer keep working), but the real trailer is forwarded and becomes the
    // recorded usage — the estimate never enters the accumulator.
    expect(usages).toHaveLength(2);
    expect(usages[0].estimated).toBe(true);
    // The improved estimator no longer counts the base64 payload as tokens.
    expect(usages[0].prompt_tokens).toBeLessThan(10_000);
    expect(usages[1]).toMatchObject({ prompt_tokens: REAL.prompt_tokens, completion_tokens: REAL.completion_tokens });
    expect(recorded.prompt_tokens).toBe(REAL.prompt_tokens);
    expect(recorded.estimated).toBeFalsy();
  });

  it("still records an estimated fallback when the provider sends no usage at all", async () => {
    const { usages, recorded } = await runPassthrough([CONTENT, FINISH], { body });

    expect(usages).toHaveLength(1);
    expect(usages[0].estimated).toBe(true);
    expect(recorded.estimated).toBe(true);
  });
});

describe("estimateInputTokens", () => {
  it("ignores base64 data URIs instead of counting them as text tokens", () => {
    const tokens = estimateInputTokens(IMAGE_BODY);
    expect(tokens).toBeGreaterThan(0);
    expect(tokens).toBeLessThan(5_000);
    expect(Math.ceil(JSON.stringify(IMAGE_BODY).length / 4)).toBeGreaterThan(400_000);
  });

  it("still estimates the text portion", () => {
    const withoutImage = { model: "m", messages: [{ role: "user", content: "x".repeat(4000) }] };
    expect(estimateInputTokens(withoutImage)).toBeGreaterThan(900);
  });
});

describe("mergeUsage estimate precedence", () => {
  const estimate = { prompt_tokens: 500_000, completion_tokens: 2_003, total_tokens: 502_003, estimated: true };

  it("real usage replaces an earlier estimate", () => {
    expect(mergeUsage(estimate, REAL)).toEqual(REAL);
  });

  it("a later estimate never overrides real usage", () => {
    expect(mergeUsage(REAL, estimate)).toEqual(REAL);
  });

  it("output-only real usage does not wipe the estimate's input", () => {
    const merged = mergeUsage(estimate, { prompt_tokens: 0, completion_tokens: 40 });
    expect(merged.prompt_tokens).toBe(500_000);
  });

  it("still max-merges Anthropic's split real usage", () => {
    const start = { prompt_tokens: 100, completion_tokens: 1, cache_read_input_tokens: 200 };
    const delta = { prompt_tokens: 0, completion_tokens: 50 };
    expect(mergeUsage(start, delta)).toEqual({ prompt_tokens: 100, completion_tokens: 50, cache_read_input_tokens: 200 });
  });
});

describe("estimated usage is marked in logs", () => {
  it("canonicalizeUsage keeps the estimated flag", () => {
    const canonical = canonicalizeUsage({ prompt_tokens: 10, completion_tokens: 2, estimated: true });
    expect(canonical.estimated).toBe(true);
    expect(canonical.prompt_tokens).toBe(10);
    expect(canonical.total_tokens).toBe(12);
  });

  it("formatDoneLine appends (estimated)", () => {
    const line = formatDoneLine({
      usage: { prompt_tokens: 10, completion_tokens: 4, estimated: true },
      latency: { total: 1200 },
    });
    expect(line).toContain("IN 10");
    expect(line).toContain("(estimated)");
  });

  it("formatDoneLine leaves measured usage unmarked", () => {
    const line = formatDoneLine({
      usage: { prompt_tokens: 10, completion_tokens: 4 },
      latency: { total: 1200 },
    });
    expect(line).not.toContain("estimated");
  });
});
