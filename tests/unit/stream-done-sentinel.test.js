import { describe, expect, it } from "vitest";

import { FORMATS } from "../../open-sse/translator/formats.js";
import { createSSETransformStreamWithLogger } from "../../open-sse/utils/stream.js";
import { createStreamController, pipeWithDisconnect } from "../../open-sse/utils/streamHandler.js";

// #4356: a /v1/chat/completions streaming response closed after the final chunk
// without the `data: [DONE]` terminal frame. Strict OpenAI clients read that as
// a truncated stream — Cline's AI SDK raised "Response stream ended without a
// finish reason" and failed the whole run.
//
// The sentinel was only emitted for the Responses passthrough shape, so every
// other target got a bare close.
//
// Argument order matters: createSSETransformStreamWithLogger(targetFormat,
// sourceFormat) is (provider format, CLIENT format) — `sourceFormat` is what the
// client speaks and what the output is formatted into, so the sentinel is scoped
// by it.

async function runSse(clientFormat, upstreamFormat, provider, input) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(input));
      controller.close();
    },
  });
  const output = stream.pipeThrough(
    createSSETransformStreamWithLogger(upstreamFormat, clientFormat, provider, null, null, "m"),
  );
  const reader = output.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

const DONE = "data: [DONE]\n\n";
const countDone = (s) => (s.match(/data: \[DONE\]/g) || []).length;

const GEMINI_SSE =
  'data: {"candidates":[{"content":{"parts":[{"text":"TEST"}],"role":"model"},"index":0}],"modelVersion":"gemini-3.8-flash","usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2,"totalTokenCount":7}}\n\n';

const OPENAI_SSE =
  'data: {"id":"1","object":"chat.completion.chunk","model":"gpt-4o","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":null}]}\n\n' +
  'data: {"id":"1","object":"chat.completion.chunk","model":"gpt-4o","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
  'data: [DONE]\n\n';

const OLLAMA_NDJSON =
  JSON.stringify({ model: "gpt-oss:120b", message: { role: "assistant", content: "hi" }, done: true, done_reason: "stop", prompt_eval_count: 5, eval_count: 2 }) + "\n";

describe("streaming terminates with [DONE] for OpenAI clients (#4356)", () => {
  it("emits [DONE] for a Gemini upstream → chat completions client", async () => {
    const out = await runSse(FORMATS.OPENAI, FORMATS.GEMINI, "gemini", GEMINI_SSE);
    expect(out).toContain(DONE);
  });

  it("emits [DONE] for an Ollama upstream → chat completions client", async () => {
    const out = await runSse(FORMATS.OPENAI, FORMATS.OLLAMA, "ollama", OLLAMA_NDJSON);
    expect(out).toContain(DONE);
  });

  it("emits exactly one [DONE] when the upstream also sent one", async () => {
    // The #4356 shape: an OpenAI-to-OpenAI stream consumed the upstream sentinel
    // and sent nothing back, so a strict reader saw a truncated stream.
    const out = await runSse(FORMATS.OPENAI, FORMATS.OPENAI, "codebuddy-intl", OPENAI_SSE);
    expect(countDone(out)).toBe(1);
  });

  it("terminates at the upstream sentinel without waiting for EOF", async () => {
    // The live shape behind the missing DONE line: a keep-alive gateway streams
    // the answer, sends its own `[DONE]`, and leaves the body open. 9Router used
    // to consume that sentinel, send nothing back and wait for an EOF that never
    // came — the client saw a truncated stream and hung up.
    let completed = null;
    const encoder = new TextEncoder();
    const upstream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(OPENAI_SSE));
        // never closed on purpose
      },
    });
    const output = upstream.pipeThrough(
      createSSETransformStreamWithLogger(
        FORMATS.OPENAI, FORMATS.OPENAI, "codebuddy-intl", null, null, "m", null, null,
        (content, usage) => { completed = { content, usage }; },
      ),
    );
    const reader = output.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.includes(DONE)) break;
    }
    await reader.cancel().catch(() => {});
    expect(countDone(text)).toBe(1);
    expect(completed).not.toBeNull();
  });

  it("closes the response at the sentinel instead of draining the upstream", async () => {
    // A keep-alive gateway sends its [DONE] and leaves the body open. Once the
    // client's terminal frame is out, the response must end and the upstream
    // fetch must be cancelled — not held open until the client gives up.
    const encoder = new TextEncoder();
    let upstreamCancelled = false;
    const upstreamBody = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(OPENAI_SSE));
        // never closed on purpose
      },
      cancel() {
        upstreamCancelled = true;
      },
    });
    const providerResponse = new Response(upstreamBody, {
      headers: { "content-type": "text/event-stream" },
    });
    const controller = createStreamController({ provider: "codebuddy-intl", model: "m" });
    const transform = createSSETransformStreamWithLogger(FORMATS.OPENAI, FORMATS.OPENAI, "codebuddy-intl", null, null, "m");
    const body = pipeWithDisconnect(providerResponse, transform, controller, null, 30000, 0);

    const reader = body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let closed = false;
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) { closed = true; break; }
      text += decoder.decode(value, { stream: true });
    }

    expect(closed).toBe(true);
    expect(countDone(text)).toBe(1);
    // Cancelling the transform's readable propagates to the upstream body over a
    // few microtasks through the two pipeThrough stages.
    for (let i = 0; i < 20 && !upstreamCancelled; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(upstreamCancelled).toBe(true);
  });

  it("emits exactly one [DONE] when the upstream sent none", async () => {
    expect(countDone(await runSse(FORMATS.OPENAI, FORMATS.GEMINI, "gemini", GEMINI_SSE))).toBe(1);
  });

  it("emits [DONE] for a Claude upstream → chat completions client", async () => {
    const claudeSSE =
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}\n\n' +
      'event: message_stop\ndata: {"type":"message_stop"}\n\n';
    const out = await runSse(FORMATS.OPENAI, FORMATS.CLAUDE, "anthropic", claudeSSE);
    expect(out).toContain(DONE);
  });

  it("emits [DONE] for the Responses client too", async () => {
    const out = await runSse(FORMATS.OPENAI_RESPONSES, FORMATS.OPENAI, "openai", OPENAI_SSE);
    expect(out).toContain(DONE);
  });

  it("does NOT send the OpenAI sentinel to a Gemini-family client", async () => {
    // Gemini/Antigravity/Vertex reject `data: [DONE]` with a 400 syntax error,
    // so the sentinel is scoped to OpenAI-family clients only.
    for (const client of [FORMATS.GEMINI, FORMATS.ANTIGRAVITY, FORMATS.GEMINI_CLI, FORMATS.VERTEX]) {
      const out = await runSse(client, FORMATS.OPENAI, "gemini", OPENAI_SSE);
      expect(out, client).not.toContain(DONE);
    }
  });

  it("does NOT send the OpenAI sentinel to a Claude client", async () => {
    const out = await runSse(FORMATS.CLAUDE, FORMATS.OPENAI, "anthropic", OPENAI_SSE);
    expect(out).not.toContain(DONE);
  });
});
