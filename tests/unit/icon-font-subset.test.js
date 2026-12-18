import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import fontverter from "fontverter";
import * as hb from "harfbuzzjs";
import {
  OUTPUT_FONT,
  collectIconCandidates,
  loadSourceFont,
  resolveIcons,
} from "../../scripts/build-icon-font.mjs";

/**
 * The dashboard ships a subset of Material Symbols (globals.css). If source
 * references an icon that isn't in that subset, the browser falls back to the
 * raw ligature text ("VIEW_LIST" instead of an icon). This test makes that
 * fail here instead of in the UI.
 */
describe("Material Symbols subset font", () => {
  it("covers every icon name referenced by the dashboard sources", async () => {
    const source = await loadSourceFont();
    const candidates = await collectIconCandidates();
    const icons = resolveIcons(candidates, source);

    const subsetTtf = await fontverter.convert(await readFile(OUTPUT_FONT), "truetype");
    const subsetFace = new hb.Face(new hb.Blob(subsetTtf));
    const subsetFont = new hb.Font(subsetFace);

    const missing = [];
    for (const name of icons.keys()) {
      const buffer = new hb.Buffer();
      buffer.addText(name);
      buffer.guessSegmentProperties();
      hb.shape(subsetFont, buffer);
      const glyphs = buffer.getGlyphInfos().map((info) => info.codepoint);
      if (glyphs.length !== 1 || glyphs[0] === 0) missing.push(name);
    }

    expect(
      missing,
      `Missing Material Symbols icons in src/app/fonts/material-symbols-outlined.woff2: ${missing.join(", ")}. Run \`npm run icons:subset\` to rebuild it.`
    ).toEqual([]);
  });
});
