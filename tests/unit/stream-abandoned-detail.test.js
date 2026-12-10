// A stream that ends without flush() ever running — the client hung up, the
// stall watchdog fired, the upstream reset — used to leave its placeholder
// requestDetail row at "[Streaming in progress...]" with 0/0 tokens and status
// "success", and print nothing after the "▶ POST" line.
//
// onStreamAbandoned is the terminal path for exactly those cases: it reuses the
// same id so the ON CONFLICT upsert rewrites the placeholder in place, marks the
// row "cancelled", and always lands one outcome line in the console.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveRequestDetail: vi.fn(),
  saveRequestUsage: vi.fn(),
  appendRequestLog: vi.fn(),
}));

vi.mock("@/lib/usageDb.js", () => ({
  saveRequestDetail: mocks.saveRequestDetail,
  saveRequestUsage: mocks.saveRequestUsage,
  appendRequestLog: mocks.appendRequestLog,
}));

import { buildOnStreamComplete } from "../../open-sse/handlers/chatCore/streamingHandler.js";
import { formatDoneLine } from "../../open-sse/handlers/chatCore/requestDetail.js";

const makeCtx = (overrides = {}) => ({
  provider: "testprov",
  model: "test-model",
  connectionId: "conn-12345678",
  apiKey: "client-key",
  requestStartTime: Date.now() - 1000,
  body: { messages: [{ role: "user", content: "hi" }] },
  stream: true,
  finalBody: null,
  translatedBody: null,
  clientRawRequest: { endpoint: "/v1/chat/completions" },
  pxpipe: undefined,
  reqTag: "T1",
  log: null,
  ...overrides,
});

describe("interrupted streaming request detail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.saveRequestDetail.mockResolvedValue(undefined);
    mocks.saveRequestUsage.mockResolvedValue(undefined);
  });

  it("finalizes the placeholder row as cancelled with the same streamDetailId", () => {
    const { onStreamAbandoned, streamDetailId } = buildOnStreamComplete(makeCtx());
    onStreamAbandoned("client_aborted");

    expect(mocks.saveRequestDetail).toHaveBeenCalledTimes(1);
    const detail = mocks.saveRequestDetail.mock.calls[0][0];
    expect(detail.id).toBe(streamDetailId);
    expect(detail.status).toBe("cancelled");
    expect(detail.response.content).toContain("interrupted");
    expect(detail.response.content).toContain("client_aborted");
    expect(detail.tokens).toEqual({ prompt_tokens: 0, completion_tokens: 0 });
  });

  it("does not overwrite a normally completed row", () => {
    const { onStreamComplete, onStreamAbandoned } = buildOnStreamComplete(makeCtx());
    onStreamComplete({ content: "done" }, { prompt_tokens: 5, completion_tokens: 7 }, Date.now());
    onStreamAbandoned("client_aborted");

    expect(mocks.saveRequestDetail).toHaveBeenCalledTimes(1);
    expect(mocks.saveRequestDetail.mock.calls[0][0].status).toBe("success");
  });

  it("keeps normal completion intact (success row + usage save)", () => {
    const { onStreamComplete, streamDetailId } = buildOnStreamComplete(makeCtx());
    onStreamComplete({ content: "ok" }, { prompt_tokens: 3, completion_tokens: 4 }, null);

    const detail = mocks.saveRequestDetail.mock.calls[0][0];
    expect(detail.id).toBe(streamDetailId);
    expect(detail.status).toBe("success");
    expect(detail.response.content).toBe("ok");
    expect(mocks.saveRequestUsage).toHaveBeenCalledTimes(1);
  });

  it("abandons once even when disconnect and error both fire", () => {
    const { onStreamAbandoned } = buildOnStreamComplete(makeCtx());
    onStreamAbandoned("stall_timeout");
    onStreamAbandoned("client_aborted");

    expect(mocks.saveRequestDetail).toHaveBeenCalledTimes(1);
    expect(mocks.saveRequestDetail.mock.calls[0][0].providerResponse).toContain("stall_timeout");
  });

  it("reports itself settled so the placeholder insert can be skipped", () => {
    // handleStreamingResponse writes the placeholder AFTER the completion
    // builder exists; without this flag an abandon that wins the race would be
    // overwritten by the placeholder.
    const { isSettled, onStreamAbandoned } = buildOnStreamComplete(makeCtx());
    expect(isSettled()).toBe(false);
    onStreamAbandoned("client_aborted");
    expect(isSettled()).toBe(true);
  });

  it("logs exactly one outcome line, naming the reason", () => {
    const line = vi.fn();
    const { onStreamAbandoned } = buildOnStreamComplete(makeCtx({ log: { line } }));
    onStreamAbandoned("client_aborted");

    expect(line).toHaveBeenCalledTimes(1);
    expect(line.mock.calls[0][1]).toBe("📊");
    expect(line.mock.calls[0][2]).toContain("DONE");
    expect(line.mock.calls[0][2]).toContain("ABORTED (client_aborted)");
    expect(line.mock.calls[0][2]).not.toContain("IN 0");
  });
});

describe("formatDoneLine", () => {
  it("prints token counts for a completed stream", () => {
    const out = formatDoneLine({ usage: { prompt_tokens: 10, completion_tokens: 4 }, latency: { total: 1200 } });
    expect(out).toBe("DONE 1200ms · IN 10 · OUT 4");
  });

  it("names the abort reason instead of fabricating usage", () => {
    const out = formatDoneLine({ usage: null, latency: { total: 900 }, aborted: "stream_error" });
    expect(out).toBe("DONE 900ms · ABORTED (stream_error)");
  });
});
