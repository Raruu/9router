import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const readSource = (relativePath) =>
  readFile(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

describe("Codex settings refresh", () => {
  it("bypasses cached status after applying a selected endpoint", async () => {
    const [routeSource, cardSource] = await Promise.all([
      readSource("../../src/app/api/cli-tools/codex-settings/route.js"),
      readSource("../../src/app/(dashboard)/dashboard/cli-tools/components/CodexToolCard.js"),
    ]);

    // Route Handlers already run on the server; a Server Action directive would reject this export.
    expect(routeSource).not.toContain('"use server";');
    expect(routeSource).toContain('export const dynamic = "force-dynamic";');
    expect(cardSource).toContain('fetch("/api/cli-tools/codex-settings", { cache: "no-store" })');
    expect(cardSource).toContain("setSelectedApiKey(apiKey);");
    expect(cardSource).toContain("setCustomBaseUrl(baseUrl);");
  });

  it("keeps an unmatched active URL in the custom endpoint slot", async () => {
    const selectorSource = await readSource("../../src/app/(dashboard)/dashboard/cli-tools/components/BaseUrlSelect.js");

    // The selector now adopts an unmatched active URL even when it is not one
    // of the listed options (upstream's modal-picker rewrite, v0.6.3).
    expect(selectorSource).toContain("if (!desired || appliedCurrentUrlRef.current === desired) return;");
    expect(selectorSource).toContain("const match = options.find((option) => normalizeUrl(option.url, withV1) === desired);");
    expect(selectorSource).toContain("onChange(match ? match.url : desired);");
  });
});
