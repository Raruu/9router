import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tempDir;
const originalDataDir = process.env.DATA_DIR;

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-image-history-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  vi.resetModules();
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("providerImageHistory settings", () => {
  it("defaults to an empty map and round-trips validated entries", async () => {
    const { getSettings, updateSettings } = await import("../../src/lib/db/repos/settingsRepo.js");
    expect((await getSettings()).providerImageHistory).toEqual({});

    await updateSettings({
      providerImageHistory: {
        acme: { mode: "latest" },
        "openai-compatible-chat-1": { mode: "max-size", maxBytes: 8 * 1024 * 1024 },
      },
    });
    expect((await getSettings()).providerImageHistory).toEqual({
      acme: { mode: "latest" },
      "openai-compatible-chat-1": { mode: "max-size", maxBytes: 8 * 1024 * 1024 },
    });
  });

  it("rejects invalid modes, sizes, and non-object maps", async () => {
    const { updateSettings } = await import("../../src/lib/db/repos/settingsRepo.js");
    await expect(updateSettings({ providerImageHistory: { acme: { mode: "oldest" } } })).rejects.toThrow(/mode/i);
    await expect(updateSettings({ providerImageHistory: { acme: { mode: "max-size", maxBytes: 0 } } })).rejects.toThrow(/max size/i);
    await expect(updateSettings({ providerImageHistory: [] })).rejects.toThrow(/image history/i);
  });
});
