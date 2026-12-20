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

// The grid stretches each card wrapper to the tallest card in the row. If the
// anchor inside it does not fill that height, the Card keeps its content height
// while the absolutely-positioned toggle sits at the wrapper's bottom edge —
// rendering outside the card border on shorter cards. The anchor must be full
// height so the card and the toggle share the same box.
describe("provider card link fills the grid row", () => {
  const cases = [
    ["providers ProviderCard", "../../src/app/(dashboard)/dashboard/providers/page.js", "function ProviderCard(", "ProviderCard.propTypes"],
    ["providers ApiKeyProviderCard", "../../src/app/(dashboard)/dashboard/providers/page.js", "function ApiKeyProviderCard(", "ApiKeyProviderCard.propTypes"],
    ["media-providers MediaProviderCard", "../../src/app/(dashboard)/dashboard/media-providers/[kind]/page.js", "function MediaProviderCard(", "function ComboList("],
    ["media-providers/web ProviderCard", "../../src/app/(dashboard)/dashboard/media-providers/web/page.js", "function ProviderCard(", "function ComboList("],
  ];

  it.each(cases)("%s anchors the card with h-full", async (_label, sourcePath, startMarker, endMarker) => {
    const source = await read(sourcePath);
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const card = source.slice(start, end);

    const linkTag = card.match(/<Link\b[^>]*>/);
    expect(linkTag).not.toBeNull();
    expect(linkTag[0]).toContain("block");
    expect(linkTag[0]).toContain("h-full");
  });
});
