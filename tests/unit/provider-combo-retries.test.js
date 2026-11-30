import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isRetryableStatus,
  resolveProviderRetries,
  shouldRetrySameKey,
  resolveStatusList,
  RETRYABLE_STATUS,
  MAX_MEMBER_RETRIES,
  MAX_RETRY_WAIT_MS,
  DEFAULT_MEMBER_RETRIES,
  DEFAULT_RETRY_BACKOFF_MS,
  MIN_RETRY_BACKOFF_MS,
  RETRY_MODE_MEMBER,
  RETRY_MODE_PER_KEY,
  RETRY_STATUS_ALL,
  RETRY_STATUS_ONLY,
  RETRY_STATUS_EXCEPT,
} from "../../open-sse/config/retries.js";
import { handleComboChat } from "../../open-sse/services/combo.js";
import { checkFallbackError } from "../../open-sse/services/accountFallback.js";

const authMocks = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  updateProviderConnection: vi.fn(),
}));

vi.mock("@/lib/localDb", async (importOriginal) => ({
  ...(await importOriginal()),
  getProviderConnections: authMocks.getProviderConnections,
  updateProviderConnection: authMocks.updateProviderConnection,
}));
vi.mock("@/lib/network/connectionProxy", () => ({
  pickProxyPoolId: vi.fn(),
  resolveConnectionProxyConfig: vi.fn(),
}));
vi.mock("@/shared/constants/providers.js", () => ({
  FREE_PROVIDERS: {},
  resolveProviderId: (provider) => provider,
}));
vi.mock("@/sse/utils/logger.js", () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() }));

const { markAccountUnavailable } = await import("../../src/sse/services/auth.js");

describe("resolveProviderRetries", () => {
  it("returns tries for an enabled config", () => {
    expect(resolveProviderRetries({ enabled: true, tries: 3 })).toEqual({
      enabled: true,
      tries: 3,
      maxBackoffMs: DEFAULT_RETRY_BACKOFF_MS,
      mode: RETRY_MODE_MEMBER,
      statusMode: RETRY_STATUS_ALL,
      statuses: RETRYABLE_STATUS,
    });
  });

  it("carries an explicit retry mode and defaults unknown values to member", () => {
    expect(resolveProviderRetries({ enabled: true, mode: RETRY_MODE_PER_KEY }).mode).toBe(RETRY_MODE_PER_KEY);
    expect(resolveProviderRetries({ enabled: true, mode: "per_key" }).mode).toBe(RETRY_MODE_MEMBER);
    expect(resolveProviderRetries({ enabled: true, mode: 5 }).mode).toBe(RETRY_MODE_MEMBER);
  });

  it("defaults tries when enabled without a usable count", () => {
    expect(resolveProviderRetries({ enabled: true })).toMatchObject({ tries: DEFAULT_MEMBER_RETRIES });
    expect(resolveProviderRetries({ enabled: true, tries: "many" })).toMatchObject({ tries: DEFAULT_MEMBER_RETRIES });
  });

  it("clamps tries into 1..MAX_MEMBER_RETRIES", () => {
    expect(resolveProviderRetries({ enabled: true, tries: 99 }).tries).toBe(MAX_MEMBER_RETRIES);
    expect(resolveProviderRetries({ enabled: true, tries: 0 }).tries).toBe(1);
    expect(resolveProviderRetries({ enabled: true, tries: -4 }).tries).toBe(1);
    expect(resolveProviderRetries({ enabled: true, tries: 2.7 }).tries).toBe(2);
  });

  it("returns null for missing, disabled, or malformed input", () => {
    expect(resolveProviderRetries(null)).toBeNull();
    expect(resolveProviderRetries(undefined)).toBeNull();
    expect(resolveProviderRetries([])).toBeNull();
    expect(resolveProviderRetries({})).toBeNull();
    expect(resolveProviderRetries({ enabled: false, tries: 3 })).toBeNull();
    expect(resolveProviderRetries({ enabled: "yes", tries: 3 })).toBeNull();
  });

  it("defaults and clamps the configurable retry backoff", () => {
    expect(resolveProviderRetries({ enabled: true }).maxBackoffMs).toBe(DEFAULT_RETRY_BACKOFF_MS);
    expect(resolveProviderRetries({ enabled: true, maxBackoffSeconds: 7.8 }).maxBackoffMs).toBe(7000);
    expect(resolveProviderRetries({ enabled: true, maxBackoffSeconds: 0 }).maxBackoffMs).toBe(MIN_RETRY_BACKOFF_MS);
    expect(resolveProviderRetries({ enabled: true, maxBackoffSeconds: 999 }).maxBackoffMs).toBe(MAX_RETRY_WAIT_MS);
    expect(resolveProviderRetries({ enabled: true, maxBackoffSeconds: "invalid" }).maxBackoffMs).toBe(DEFAULT_RETRY_BACKOFF_MS);
  });
});

describe("resolveStatusList", () => {
  it("parses comma/space lists, dedupes, sorts, and drops junk", () => {
    expect(resolveStatusList("502, 503, 504")).toEqual([502, 503, 504]);
    expect(resolveStatusList("504 502 ,502 ,oops,399,600,abc")).toEqual([502, 504]);
    expect(resolveStatusList([500, 502, 500])).toEqual([500, 502]);
    expect(resolveStatusList("500.5")).toEqual([]);
    expect(resolveStatusList("")).toEqual([]);
    expect(resolveStatusList(null)).toEqual([]);
  });
});

describe("resolveProviderRetries status scope", () => {
  it("defaults to the full transient set for all/unknown modes", () => {
    expect(resolveProviderRetries({ enabled: true }).statuses).toEqual(RETRYABLE_STATUS);
    expect(resolveProviderRetries({ enabled: true, statusMode: "weird" }).statusMode).toBe(RETRY_STATUS_ALL);
  });

  it("replaces the set in only mode", () => {
    const cfg = resolveProviderRetries({ enabled: true, statusMode: RETRY_STATUS_ONLY, statusList: "500, 502" });
    expect(cfg.statusMode).toBe(RETRY_STATUS_ONLY);
    expect(cfg.statuses).toEqual([500, 502]);
  });

  it("falls back to the transient set when only mode has no valid codes", () => {
    expect(resolveProviderRetries({ enabled: true, statusMode: RETRY_STATUS_ONLY, statusList: "nope" }).statuses)
      .toEqual(RETRYABLE_STATUS);
  });

  it("subtracts the list in except mode", () => {
    const cfg = resolveProviderRetries({ enabled: true, statusMode: RETRY_STATUS_EXCEPT, statusList: [429] });
    expect(cfg.statusMode).toBe(RETRY_STATUS_EXCEPT);
    expect(cfg.statuses).toEqual([502, 503, 504]);
  });

  it("keeps the whole transient set when except lists nothing", () => {
    expect(resolveProviderRetries({ enabled: true, statusMode: RETRY_STATUS_EXCEPT, statusList: [] }).statuses)
      .toEqual(RETRYABLE_STATUS);
  });
});

describe("isRetryableStatus", () => {
  it("accepts transient statuses only", () => {
    for (const s of [429, 502, 503, 504]) expect(isRetryableStatus(s)).toBe(true);
    for (const s of [400, 401, 402, 403, 404, 500, null, undefined]) {
      expect(isRetryableStatus(s)).toBe(false);
    }
  });
});

describe("shouldRetrySameKey", () => {
  const base = {
    mode: RETRY_MODE_PER_KEY,
    status: 429,
    attemptsUsed: 0,
    tries: 2,
    cooldownMs: 2000,
    maxBackoffMs: 16000,
  };

  it("retries a transient key while budget and wait allow it", () => {
    expect(shouldRetrySameKey(base)).toBe(true);
    expect(shouldRetrySameKey({ ...base, attemptsUsed: 1 })).toBe(true);
  });

  it("stops once the per-key budget is spent", () => {
    expect(shouldRetrySameKey({ ...base, attemptsUsed: 2 })).toBe(false);
  });

  it("only applies in per-key mode", () => {
    expect(shouldRetrySameKey({ ...base, mode: RETRY_MODE_MEMBER })).toBe(false);
    expect(shouldRetrySameKey({ ...base, mode: undefined })).toBe(false);
  });

  it("skips non-transient statuses and over-cap waits", () => {
    expect(shouldRetrySameKey({ ...base, status: 401 })).toBe(false);
    expect(shouldRetrySameKey({ ...base, status: 500 })).toBe(false);
    expect(shouldRetrySameKey({ ...base, cooldownMs: 16001 })).toBe(false);
    expect(shouldRetrySameKey({ ...base, cooldownMs: undefined })).toBe(false);
  });

  it("honors a narrowed statuses set", () => {
    expect(shouldRetrySameKey({ ...base, statuses: [502, 503] })).toBe(false);
    expect(shouldRetrySameKey({ ...base, status: 502, statuses: [502, 503] })).toBe(true);
    expect(shouldRetrySameKey({ ...base, status: 500, statuses: [502, 500] })).toBe(true);
  });

  it("fails closed on malformed budgets", () => {
    expect(shouldRetrySameKey({ ...base, tries: undefined })).toBe(false);
    expect(shouldRetrySameKey({ ...base, tries: NaN })).toBe(false);
  });
});

describe("combo retry account lock backoff", () => {
  it("caps local exponential backoff but preserves exact provider resets", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T00:00:00.000Z"));
    try {
      authMocks.getProviderConnections.mockResolvedValue([{
        id: "custom-a",
        provider: "custom",
        name: "custom-a",
        backoffLevel: 8,
      }]);
      authMocks.updateProviderConnection.mockClear();

      const local = await markAccountUnavailable(
        "custom-a", 429, "rate limit", "custom", "model-a", null,
        { maxBackoffMs: DEFAULT_RETRY_BACKOFF_MS },
      );
      expect(local.cooldownMs).toBe(DEFAULT_RETRY_BACKOFF_MS);
      expect(authMocks.updateProviderConnection).toHaveBeenLastCalledWith(
        "custom-a",
        expect.objectContaining({
          "modelLock_model-a": "2026-09-11T00:00:16.000Z",
          backoffLevel: 9,
        }),
      );

      const exactReset = Date.now() + 120_000;
      const exact = await markAccountUnavailable(
        "custom-a", 429, "rate limit", "custom", "model-a", exactReset,
        { maxBackoffMs: DEFAULT_RETRY_BACKOFF_MS },
      );
      expect(exact.cooldownMs).toBe(120_000);
      expect(authMocks.updateProviderConnection).toHaveBeenLastCalledWith(
        "custom-a",
        expect.objectContaining({ "modelLock_model-a": "2026-09-11T00:02:00.000Z" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("caps a transient 502 lock to the max backoff", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T00:00:00.000Z"));
    try {
      authMocks.getProviderConnections.mockResolvedValue([{
        id: "custom-a",
        provider: "custom",
        name: "custom-a",
        backoffLevel: 0,
      }]);
      authMocks.updateProviderConnection.mockClear();

      // Connect timeout surfaces as 502. The account lock is the 30s transient
      // default, but the provider's max backoff caps it so the retry can fire.
      const capped = await markAccountUnavailable(
        "custom-a", 502, "fetch connect timeout", "custom", "model-a", null,
        { maxBackoffMs: 5000, retryableStatuses: [429, 502, 503, 504] },
      );
      expect(capped.cooldownMs).toBe(5000);
      expect(authMocks.updateProviderConnection).toHaveBeenLastCalledWith(
        "custom-a",
        expect.objectContaining({ "modelLock_model-a": "2026-09-11T00:00:05.000Z" }),
      );

      // A non-eligible status keeps its full lock even with the same options,
      // so an auth lock is never shortened by combo retries.
      const authLock = await markAccountUnavailable(
        "custom-a", 401, "unauthorized", "custom", "model-a", null,
        { maxBackoffMs: 5000, retryableStatuses: [429, 502, 503, 504] },
      );
      expect(authLock.cooldownMs).toBe(2 * 60 * 1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not persist a cooldown for an always-unlock key but returns the capped backoff", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T00:00:00.000Z"));
    try {
      authMocks.getProviderConnections.mockResolvedValue([{
        id: "custom-a",
        provider: "custom",
        name: "custom-a",
        alwaysUnlock: true,
        backoffLevel: 5,
      }]);
      authMocks.updateProviderConnection.mockClear();

      const result = await markAccountUnavailable(
        "custom-a", 429, "rate limit", "custom", "model-a", null,
        { maxBackoffMs: 4000, retryableStatuses: [429, 502, 503, 504] },
      );

      expect(result).toEqual({ shouldFallback: true, cooldownMs: 4000 });
      expect(authMocks.updateProviderConnection).toHaveBeenCalledTimes(1);
      const patch = authMocks.updateProviderConnection.mock.calls[0][1];
      expect(patch).toMatchObject({
        lastError: "rate limit",
        errorCode: 429,
        lastErrorAt: "2026-09-11T00:00:00.000Z",
      });
      expect(patch).not.toHaveProperty("modelLock_model-a");
      expect(patch).not.toHaveProperty("testStatus");
      expect(patch).not.toHaveProperty("backoffLevel");
      expect(patch).not.toHaveProperty("rateLimitedUntil");
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns the full cooldown for a non-retryable always-unlock failure without writing a lock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T00:00:00.000Z"));
    try {
      authMocks.getProviderConnections.mockResolvedValue([{
        id: "custom-a",
        provider: "custom",
        name: "custom-a",
        alwaysUnlock: true,
        backoffLevel: 0,
      }]);
      authMocks.updateProviderConnection.mockClear();

      const result = await markAccountUnavailable(
        "custom-a", 401, "unauthorized", "custom", "model-a", null,
        { maxBackoffMs: 4000, retryableStatuses: [429, 502, 503, 504] },
      );

      expect(result).toEqual({ shouldFallback: true, cooldownMs: 2 * 60 * 1000 });
      const patch = authMocks.updateProviderConnection.mock.calls[0][1];
      expect(patch).not.toHaveProperty("modelLock_model-a");
      expect(patch).not.toHaveProperty("testStatus");
      expect(patch).not.toHaveProperty("backoffLevel");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not write an exact-reset lock for an always-unlock key", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T00:00:00.000Z"));
    try {
      authMocks.getProviderConnections.mockResolvedValue([{
        id: "custom-a",
        provider: "custom",
        name: "custom-a",
        alwaysUnlock: true,
      }]);
      authMocks.updateProviderConnection.mockClear();

      const result = await markAccountUnavailable(
        "custom-a", 429, "quota", "custom", "model-a", Date.now() + 120_000,
        { maxBackoffMs: 4000 },
      );

      expect(result).toEqual({ shouldFallback: true, cooldownMs: 120_000 });
      expect(authMocks.updateProviderConnection.mock.calls[0][1]).not.toHaveProperty("modelLock_model-a");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the full transient lock when the status is outside the only scope", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-11T00:00:00.000Z"));
    try {
      authMocks.getProviderConnections.mockResolvedValue([{
        id: "custom-a",
        provider: "custom",
        name: "custom-a",
        backoffLevel: 0,
      }]);
      authMocks.updateProviderConnection.mockClear();

      const outside = await markAccountUnavailable(
        "custom-a", 502, "fetch connect timeout", "custom", "model-a", null,
        { maxBackoffMs: 5000, retryableStatuses: [429, 503] },
      );
      expect(outside.cooldownMs).toBe(30 * 1000);
    } finally {
      vi.useRealTimers();
    }
  });
});

const silentLog = { info: () => {}, warn: () => {} };

function captureLog() {
  const lines = [];
  return {
    lines,
    log: {
      info: (tag, message) => lines.push(`info [${tag}] ${message}`),
      warn: (tag, message) => lines.push(`warn [${tag}] ${message}`),
    },
  };
}

function failResponse({ status = 503, signal = null, message = "boom" } = {}) {
  const res = new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
  if (signal) res.retrySignal = signal;
  return res;
}

function okResponse() {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const transientSignal = (over = {}) => ({
  providerId: "p1",
  status: 429,
  retryAfterMs: 0,
  ...over,
});

describe("handleComboChat status scope", () => {
  it("advances without a member retry when the status is excluded", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        return m === "p2/b"
          ? okResponse()
          : failResponse({ signal: transientSignal({ status: 429 }) });
      },
      log: silentLog,
      comboName: "retry-except-429",
      resolveMemberRetries: () => resolveProviderRetries({
        enabled: true,
        tries: 3,
        statusMode: RETRY_STATUS_EXCEPT,
        statusList: [429],
      }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
  });

  it("retries a status named in only mode", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        if (m === "p2/b" || calls.filter((c) => c === "p1/a").length > 1) return okResponse();
        return failResponse({ signal: transientSignal({ status: 502 }) });
      },
      log: silentLog,
      comboName: "retry-only-502",
      resolveMemberRetries: () => resolveProviderRetries({
        enabled: true,
        tries: 1,
        statusMode: RETRY_STATUS_ONLY,
        statusList: [502],
      }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p1/a"]);
  });
});

describe("handleComboChat same-member retries", () => {
  it("advances after one try when no resolver is given", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        return m === "p2/b" ? okResponse() : failResponse({ signal: transientSignal() });
      },
      log: silentLog,
      comboName: "retry-none",
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
  });

  it("retries the same member then succeeds", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        if (m === "p1/a" && calls.filter((c) => c === "p1/a").length < 3) {
          return failResponse({ signal: transientSignal() });
        }
        return okResponse();
      },
      log: silentLog,
      comboName: "retry-success",
      resolveMemberRetries: () => ({ enabled: true, tries: 2 }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p1/a", "p1/a"]);
  });

  it("advances after tries are exhausted", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        return m === "p2/b" ? okResponse() : failResponse({ signal: transientSignal() });
      },
      log: silentLog,
      comboName: "retry-exhaust",
      resolveMemberRetries: () => ({ enabled: true, tries: 2 }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p1/a", "p1/a", "p2/b"]);
  });

  it("advances without a member retry when the provider is in per-key mode", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        return m === "p2/b" ? okResponse() : failResponse({ signal: transientSignal() });
      },
      log: silentLog,
      comboName: "retry-per-key",
      resolveMemberRetries: () => resolveProviderRetries({ enabled: true, tries: 2, mode: RETRY_MODE_PER_KEY }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
  });

  it("uses all 10 retries when each lock is capped at 16 seconds", async () => {
    vi.useFakeTimers();
    try {
      const calls = [];
      const resultPromise = handleComboChat({
        body: {},
        models: ["p1/a", "p2/b"],
        handleSingleModel: async (body, member) => {
          calls.push(member);
          return member === "p2/b"
            ? okResponse()
            : failResponse({ signal: transientSignal({ retryAfterMs: DEFAULT_RETRY_BACKOFF_MS }) });
        },
        log: silentLog,
        comboName: "retry-ten",
        resolveMemberRetries: () => resolveProviderRetries({
          enabled: true,
          tries: 10,
          maxBackoffSeconds: 16,
        }),
      });
      await vi.runAllTimersAsync();
      const result = await resultPromise;

      expect(result.ok).toBe(true);
      expect(calls.filter((member) => member === "p1/a")).toHaveLength(11);
      expect(calls.at(-1)).toBe("p2/b");
    } finally {
      vi.useRealTimers();
    }
  });

  it("advances immediately on a non-transient underlying status", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        // Outer status is 503 (all accounts locked) but the cause is auth.
        return m === "p2/b"
          ? okResponse()
          : failResponse({ status: 503, signal: transientSignal({ status: 401 }) });
      },
      log: silentLog,
      comboName: "retry-fatal",
      resolveMemberRetries: () => ({ enabled: true, tries: 3 }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
  });

  it("advances immediately when the wait exceeds the cap", async () => {    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        return m === "p2/b"
          ? okResponse()
          : failResponse({ signal: transientSignal({ retryAfterMs: MAX_RETRY_WAIT_MS + 1 }) });
      },
      log: silentLog,
      comboName: "retry-long-wait",
      resolveMemberRetries: () => ({ enabled: true, tries: 3 }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
  });

  it("re-reads the signal every attempt", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        if (m === "p2/b") return okResponse();
        // First failure transient, second failure auth-locked.
        return calls.length === 1
          ? failResponse({ signal: transientSignal() })
          : failResponse({ status: 503, signal: transientSignal({ status: 403 }) });
      },
      log: silentLog,
      comboName: "retry-reread",
      resolveMemberRetries: () => ({ enabled: true, tries: 3 }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p1/a", "p2/b"]);
  });

  it("advances when the resolver throws or returns nothing", async () => {
    for (const resolver of [() => { throw new Error("db down"); }, () => null, () => ({ enabled: false, tries: 5 })]) {
      const calls = [];
      const res = await handleComboChat({
        body: {},
        models: ["p1/a", "p2/b"],
        handleSingleModel: async (b, m) => {
          calls.push(m);
          return m === "p2/b" ? okResponse() : failResponse({ signal: transientSignal() });
        },
        log: silentLog,
        comboName: "retry-resolver-fail",
        resolveMemberRetries: resolver,
      });
      expect(res.ok).toBe(true);
      expect(calls).toEqual(["p1/a", "p2/b"]);
    }
  });

  it("never retries thrown exceptions", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        if (m === "p1/a") throw new Error("unexpected");
        return okResponse();
      },
      log: silentLog,
      comboName: "retry-throw",
      resolveMemberRetries: () => ({ enabled: true, tries: 3 }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
  });
});

describe("handleComboChat member advancement on a request-scoped 4xx", () => {
  it("advances past a member whose upstream rejected the request", async () => {
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        return m === "p2/b" ? okResponse() : failResponse({ status: 400, message: "invalid request" });
      },
      log: silentLog,
      comboName: "combo-4xx-advance",
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
  });

  it("surfaces the upstream 4xx when every member fails with it", async () => {
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async () => failResponse({ status: 400, message: "invalid request" }),
      log: silentLog,
      comboName: "combo-4xx-all-fail",
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: { message: "invalid request" } });
  });
});

describe("handleComboChat same-member wait lines", () => {
  it("marks the retry line with the attempt count and a humanized wait", async () => {
    const { lines, log } = captureLog();
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        if (m === "p2/b" || calls.filter((c) => c === "p1/a").length > 1) return okResponse();
        return failResponse({ signal: transientSignal({ retryAfterMs: 2000 }) });
      },
      log,
      comboName: "retry-line",
      resolveMemberRetries: () => ({ enabled: true, tries: 3, maxBackoffMs: 16_000 }),
    });
    expect(res.ok).toBe(true);
    expect(lines).toContain("info [COMBO] ↻ Model p1/a transient 429, retry 1/3 after 2s");
  });

  it("keeps sub-second waits in milliseconds", async () => {
    const { lines, log } = captureLog();
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        if (m === "p2/b" || calls.filter((c) => c === "p1/a").length > 1) return okResponse();
        return failResponse({ signal: transientSignal({ retryAfterMs: 250 }) });
      },
      log,
      comboName: "retry-line-ms",
      resolveMemberRetries: () => ({ enabled: true, tries: 1, maxBackoffMs: 1000 }),
    });
    expect(res.ok).toBe(true);
    expect(lines).toContain("info [COMBO] ↻ Model p1/a transient 429, retry 1/1 after 250ms");
  });

  it("marks the cooldown-before-next line", async () => {
    vi.useFakeTimers();
    try {
      const { lines, log } = captureLog();
      const calls = [];
      const resultPromise = handleComboChat({
        body: {},
        models: ["p1/a", "p2/b"],
        handleSingleModel: async (b, m) => {
          calls.push(m);
          // 503 + wait over the per-provider cap: no retry, but the short
          // transient cooldown still fires before advancing.
          return m === "p2/b"
            ? okResponse()
            : failResponse({
                status: 503,
                message: "request not allowed",
                signal: transientSignal({ status: 503, retryAfterMs: 60_000 }),
              });
        },
        log,
        comboName: "retry-line-cooldown",
        resolveMemberRetries: () => ({ enabled: true, tries: 2, maxBackoffMs: 1000 }),
      });
      await vi.runAllTimersAsync();
      const res = await resultPromise;
      expect(res.ok).toBe(true);
      expect(calls).toEqual(["p1/a", "p2/b"]);
      expect(lines).toContain("info [COMBO] ↻ Model p1/a transient 503, waiting 5s before next");
    } finally {
      vi.useRealTimers();
    }
  });

  it("logs a skipped retry when the 502 lock outlasts the max backoff", async () => {
    const { lines, log } = captureLog();
    const calls = [];
    const res = await handleComboChat({
      body: {},
      models: ["p1/a", "p2/b"],
      handleSingleModel: async (b, m) => {
        calls.push(m);
        return m === "p2/b"
          ? okResponse()
          : failResponse({ status: 503, signal: transientSignal({ status: 502, retryAfterMs: 30_000 }) });
      },
      log,
      comboName: "retry-skip-log",
      resolveMemberRetries: () => resolveProviderRetries({ enabled: true, tries: 2, maxBackoffSeconds: 5 }),
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["p1/a", "p2/b"]);
    expect(lines).toContain("warn [COMBO] ↻ Model p1/a transient 502, retry skipped (wait 30s > max backoff 5s) → next");
  });
});

describe("provider combo retries after restart", () => {
  const providerId = "openai-compatible-chat-restart-test";
  const model = "glm-5.3-flash";
  let tempDir;
  let originalDataDir;

  beforeEach(() => {
    originalDataDir = process.env.DATA_DIR;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-provider-retries-restart-"));
    process.env.DATA_DIR = tempDir;
    delete global._dbAdapter;
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    try { global._dbAdapter?.instance?.close?.(); } catch {}
    delete global._dbAdapter;
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (originalDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalDataDir;
  });

  it("resets persisted backoff on boot so an enabled custom provider retries again", async () => {
    const db = await import("../../src/lib/db/index.js");
    const connection = await db.createProviderConnection({
      provider: providerId,
      authType: "apikey",
      name: "Restart test",
      apiKey: "test-key",
    });
    const activeLock = new Date(Date.now() + 60_000).toISOString();
    const expiredLock = new Date(Date.now() - 60_000).toISOString();
    await db.updateProviderConnection(connection.id, {
      backoffLevel: 6,
      [`modelLock_${model}`]: activeLock,
      modelLock_expired: expiredLock,
      lastError: "rate limited",
    });
    await db.updateSettings({
      providerRetries: { [providerId]: { enabled: true, tries: 2, maxBackoffSeconds: 12 } },
    });

    // Real restart: close the adapter, discard every loaded DB module, then
    // reopen the same SQLite file and run the awaited startup cleanup.
    global._dbAdapter.instance.close();
    delete global._dbAdapter;
    vi.resetModules();

    const { resetProviderRetryBackoffOnStartup, getProviderConnectionById } = await import(
      "../../src/lib/db/repos/connectionsRepo.js"
    );
    await resetProviderRetryBackoffOnStartup();

    const restarted = await getProviderConnectionById(connection.id);
    expect(restarted.backoffLevel).toBe(0);
    expect(restarted[`modelLock_${model}`]).toBe(activeLock);
    expect(restarted.modelLock_expired).toBeUndefined();
    expect(restarted.lastError).toBe("rate limited");

    const { getSettings } = await import("../../src/lib/db/repos/settingsRepo.js");
    const settings = await getSettings();
    const resolveMemberRetries = (id) => resolveProviderRetries(settings.providerRetries?.[id]);
    expect(resolveMemberRetries(providerId)).toEqual({
      enabled: true,
      tries: 2,
      maxBackoffMs: 12_000,
      mode: RETRY_MODE_MEMBER,
      statusMode: RETRY_STATUS_ALL,
      statuses: RETRYABLE_STATUS,
    });

    // Once the pre-restart lock expires, the next 429 starts at level 1 (2s),
    // not the persisted level 7 (64s). Combo retries cap later local backoff at
    // the configured default while preserving genuine long reset timestamps.
    const next429 = checkFallbackError(429, "openai_error", restarted.backoffLevel);
    expect(next429.cooldownMs).toBeLessThanOrEqual(resolveMemberRetries(providerId).maxBackoffMs);

    vi.useFakeTimers();
    const calls = [];
    const resultPromise = handleComboChat({
      body: {},
      models: [`seek-ai/${model}`, "p2/fallback"],
      handleSingleModel: async (body, member) => {
        calls.push(member);
        if (member === "p2/fallback" || calls.length > 1) return okResponse();
        return failResponse({
          signal: transientSignal({
            providerId,
            retryAfterMs: next429.cooldownMs,
          }),
        });
      },
      log: silentLog,
      comboName: "restart-retry",
      resolveMemberRetries,
    });
    await vi.runAllTimersAsync();
    const result = await resultPromise;

    expect(result.ok).toBe(true);
    expect(calls).toEqual([`seek-ai/${model}`, `seek-ai/${model}`]);
  });
});
