import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// ApiKeyProviderCard (API-key, free-tier, web-cookie and custom-compatible cards)
// must render exactly ONE provider switch, outside the <Link>: an inner toggle
// nested in the anchor plus upstream's outer toggle rendered two switches on
// every card with connections, and a <button> inside an <a> is invalid HTML.
const read = (relativePath) =>
  readFile(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

describe("API-key provider card switch", () => {
  it("renders one toggle outside the link", async () => {
    const source = await read("../../src/app/(dashboard)/dashboard/providers/page.js");
    const start = source.indexOf("function ApiKeyProviderCard(");
    const end = source.indexOf("ApiKeyProviderCard.propTypes", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const card = source.slice(start, end);

    expect(card.match(/<Toggle\b/g) || []).toHaveLength(1);
    expect(card.indexOf("<Toggle")).toBeGreaterThan(card.lastIndexOf("</Link>"));
    expect(card).not.toContain("onChange={() => {}}");
  });
});
