import { describe, expect, it } from "vitest";
import { applyImageHistoryPolicy } from "../../open-sse/translator/concerns/imageHistory.js";
import { resolveProviderImageHistory, validateProviderImageHistory } from "../../open-sse/config/imageHistory.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

const IMG = (n, ch = "A") => ({ type: "image_url", image_url: { url: `data:image/png;base64,${ch.repeat(n)}` } });
const TEXT = (text) => ({ type: "text", text });

function openAIBody() {
  return {
    messages: [
      { role: "user", content: [TEXT("one"), IMG(100, "A")] },
      { role: "assistant", content: "ok" },
      { role: "user", content: [TEXT("two"), IMG(200, "B")] },
      { role: "assistant", content: "ok" },
      { role: "user", content: [TEXT("three"), IMG(300, "C")] },
    ],
  };
}

function imagesIn(body) {
  const out = [];
  for (const m of body.messages || []) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) if (b?.type === "image_url" || b?.type === "image" || b?.type === "input_image") out.push(b);
  }
  return out;
}

describe("provider image history policy resolution", () => {
  it("defaults to all and falls back on invalid values", () => {
    expect(resolveProviderImageHistory(null)).toEqual({ mode: "all" });
    expect(resolveProviderImageHistory({ mode: "bogus" })).toEqual({ mode: "all" });
    expect(resolveProviderImageHistory({ mode: "latest" })).toEqual({ mode: "latest" });
    expect(resolveProviderImageHistory({ mode: "max-size", maxBytes: 0 })).toEqual({ mode: "max-size", maxBytes: 10 * 1024 * 1024 });
  });

  it("validates the whole settings map", () => {
    expect(validateProviderImageHistory({ p1: { mode: "latest" }, p2: { mode: "max-size", maxBytes: 1024 } })).toEqual({
      p1: { mode: "latest" },
      p2: { mode: "max-size", maxBytes: 1024 },
    });
    expect(() => validateProviderImageHistory({ p1: { mode: "nope" } })).toThrow(/mode/i);
    expect(() => validateProviderImageHistory({ p1: { mode: "max-size", maxBytes: 0 } })).toThrow(/max size/i);
  });
});

describe("image history policy", () => {
  it("all is a no-op and keeps the original body", () => {
    const body = openAIBody();
    const result = applyImageHistoryPolicy(body, FORMATS.OPENAI, { mode: "all" });
    expect(result.changed).toBe(false);
    expect(result.body).toBe(body);
    expect(imagesIn(body)).toHaveLength(3);
  });

  it("latest keeps only the newest image and leaves older placeholders", () => {
    const body = openAIBody();
    const result = applyImageHistoryPolicy(body, FORMATS.OPENAI, { mode: "latest" });
    expect(result.changed).toBe(true);
    expect(result.dropped).toBe(2);
    expect(imagesIn(result.body)).toHaveLength(1);
    expect(imagesIn(result.body)[0].image_url.url).toContain("C".repeat(10));
    expect(imagesIn(body)).toHaveLength(3); // source body untouched
    expect(result.body.messages[0].content.some((b) => /Previous image omitted/.test(b.text || ""))).toBe(true);
  });

  it("max-size drops oldest images until the body fits, never the newest", () => {
    const body = openAIBody();
    const full = Buffer.byteLength(JSON.stringify(body));
    const target = full - 150;
    const result = applyImageHistoryPolicy(body, FORMATS.OPENAI, { mode: "max-size", maxBytes: target });
    expect(result.changed).toBe(true);
    expect(result.dropped).toBeGreaterThanOrEqual(1);
    expect(imagesIn(result.body).length).toBeGreaterThanOrEqual(1);
    expect(Buffer.byteLength(JSON.stringify(result.body))).toBeLessThanOrEqual(target);
    expect(imagesIn(result.body)[imagesIn(result.body).length - 1].image_url.url).toContain("C".repeat(10));
  });

  it("max-size keeps the newest even when it alone exceeds the limit", () => {
    const body = openAIBody();
    const result = applyImageHistoryPolicy(body, FORMATS.OPENAI, { mode: "max-size", maxBytes: 1 });
    expect(imagesIn(result.body)).toHaveLength(1);
    expect(result.exceeded).toBe(true);
    expect(result.body.messages.at(-1).content.some((b) => b.type === "image_url")).toBe(true);
  });

  it("handles Claude image blocks and images nested in tool_result", () => {
    const body = {
      messages: [{
        role: "user",
        content: [
          { type: "text", text: "look" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(50) } },
          { type: "tool_result", tool_use_id: "t1", content: [
            { type: "text", text: "result" },
            { type: "image", source: { type: "base64", media_type: "image/png", data: "B".repeat(50) } },
          ] },
        ],
      }, {
        role: "user",
        content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "C".repeat(50) } }],
      }],
    };
    const result = applyImageHistoryPolicy(body, FORMATS.CLAUDE, { mode: "latest" });
    expect(result.dropped).toBe(2);
    const remaining = [];
    for (const m of result.body.messages) {
      for (const b of m.content) {
        if (b.type === "image") remaining.push(b);
        if (b.type === "tool_result") for (const c of b.content) if (c.type === "image") remaining.push(c);
      }
    }
    expect(remaining).toHaveLength(1);
    expect(remaining[0].source.data).toContain("C".repeat(10));
  });

  it("handles Responses input_image blocks and Gemini parts", () => {
    const responses = {
      input: [
        { role: "user", content: [{ type: "input_text", text: "a" }, { type: "input_image", image_url: "data:image/png;base64,1" }] },
        { role: "user", content: [{ type: "input_image", image_url: "data:image/png;base64,2" }] },
      ],
    };
    const r = applyImageHistoryPolicy(responses, FORMATS.OPENAI_RESPONSES, { mode: "latest" });
    expect(r.dropped).toBe(1);
    expect(r.body.input[1].content.some((b) => b.type === "input_image")).toBe(true);
    expect(r.body.input[0].content.some((b) => b.type === "input_image")).toBe(false);

    const gemini = {
      contents: [
        { role: "user", parts: [{ text: "a" }, { inlineData: { mimeType: "image/png", data: "1" } }] },
        { role: "user", parts: [{ inlineData: { mimeType: "image/png", data: "2" } }] },
      ],
    };
    const g = applyImageHistoryPolicy(gemini, FORMATS.GEMINI, { mode: "latest" });
    expect(g.dropped).toBe(1);
    expect(g.body.contents[1].parts.some((p) => p.inlineData)).toBe(true);
    expect(g.body.contents[0].parts.some((p) => p.inlineData)).toBe(false);
  });
});
