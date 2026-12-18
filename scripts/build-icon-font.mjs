import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import fontverter from "fontverter";
import * as hb from "harfbuzzjs";
import subsetFont from "subset-font";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const SOURCE_FONT = join(ROOT, "node_modules/material-symbols/material-symbols-outlined.woff2");
export const OUTPUT_FONT = join(ROOT, "src/app/fonts/material-symbols-outlined.woff2");
export const SCAN_DIRS = ["src", "open-sse/providers/registry", "open-sse/config"];
const FALLBACK_TEXT = "abcdefghijklmnopqrstuvwxyz_0123456789";
const ICON_CLASS = "material-symbols-outlined";
const QUOTED_TOKEN = /["'`]([a-z][a-z0-9_]*)["'`]/g;

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      files.push(...(await listFiles(path)));
    } else if (/\.(js|jsx|json)$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

// Icon names supplied through icon-labelled lines or rendered as literal JSX
// text inside an icon span. Quoted literals are also collected separately by
// collectIconCandidates, so data maps that don't spell out `icon` (e.g.
// PROFILE_ICON_BY_NAME) are covered too.
function extractHeuristicCandidates(source) {
  const candidates = new Set();

  for (const line of source.split("\n")) {
    if (/\bicon\b/i.test(line)) {
      for (const match of line.matchAll(QUOTED_TOKEN)) candidates.add(match[1]);
    }
  }

  for (const match of source.matchAll(new RegExp(ICON_CLASS, "g"))) {
    const tail = source.slice(match.index, match.index + 320);
    const text = tail.match(/>\s*([a-z][a-z0-9_]*)\s*</);
    if (text) candidates.add(text[1]);
    for (const quoted of tail.matchAll(QUOTED_TOKEN)) candidates.add(quoted[1]);
  }

  return candidates;
}

/**
 * Every icon name referenced by the dashboard sources: all quoted lowercase
 * tokens plus the icon-labelled/JSX-text extraction above. The caller filters
 * this down to names that are real icon ligatures in the source font.
 */
export async function collectIconCandidates(root = ROOT) {
  const candidates = new Set();
  for (const dir of SCAN_DIRS) {
    for (const file of await listFiles(join(root, dir))) {
      const source = await readFile(file, "utf8");
      for (const quoted of source.matchAll(QUOTED_TOKEN)) candidates.add(quoted[1]);
      for (const candidate of extractHeuristicCandidates(source)) candidates.add(candidate);
    }
  }
  return candidates;
}

/** Load the full Material Symbols font and its glyph → codepoint table. */
export async function loadSourceFont() {
  const sourceBuffer = await readFile(SOURCE_FONT);
  const sourceTtf = await fontverter.convert(sourceBuffer, "truetype");
  const sourceFace = new hb.Face(new hb.Blob(sourceTtf));
  const sourceFont = new hb.Font(sourceFace);

  const glyphToCodepoints = new Map();
  for (const codepoint of sourceFace.collectUnicodes()) {
    const glyph = sourceFont.nominalGlyph(codepoint);
    if (glyph === undefined) continue;
    if (!glyphToCodepoints.has(glyph)) glyphToCodepoints.set(glyph, []);
    glyphToCodepoints.get(glyph).push(codepoint);
  }

  return { sourceBuffer, sourceFont, glyphToCodepoints };
}

/**
 * Keep candidates that shape to a single icon glyph. The glyph must be mapped
 * to a Private Use Area codepoint so ordinary words that happen to also be
 * spelled like an icon name can't sneak in.
 */
export function resolveIcons(candidates, { sourceFont, glyphToCodepoints }) {
  const icons = new Map();
  for (const name of [...candidates].sort()) {
    const buffer = new hb.Buffer();
    buffer.addText(name);
    buffer.guessSegmentProperties();
    hb.shape(sourceFont, buffer);
    const glyphs = buffer.getGlyphInfos().map((info) => info.codepoint);
    if (glyphs.length !== 1 || glyphs[0] === 0) continue;
    const codepoints = glyphToCodepoints.get(glyphs[0]) || [];
    if (!codepoints.some((codepoint) => codepoint >= 0xe000)) continue;
    icons.set(name, glyphs[0]);
  }
  return icons;
}

async function main() {
  const { sourceBuffer, sourceFont, glyphToCodepoints } = await loadSourceFont();
  const candidates = await collectIconCandidates(ROOT);
  const icons = resolveIcons(candidates, { sourceFont, glyphToCodepoints });

  const codepoints = new Set();
  for (const glyph of icons.values()) {
    for (const codepoint of glyphToCodepoints.get(glyph) || []) codepoints.add(codepoint);
  }
  const subsetText =
    FALLBACK_TEXT + [...codepoints].sort((a, b) => a - b).map((cp) => String.fromCodePoint(cp)).join("");

  const subsetBuffer = await subsetFont(sourceBuffer, subsetText, {
    targetFormat: "woff2",
    noLayoutClosure: true,
  });

  const subsetTtf = await fontverter.convert(subsetBuffer, "truetype");
  const subsetFontFace = new hb.Face(new hb.Blob(subsetTtf));
  const subsetHarfBuzzFont = new hb.Font(subsetFontFace);
  const missing = [];
  for (const [name, glyph] of icons) {
    const buffer = new hb.Buffer();
    buffer.addText(name);
    buffer.guessSegmentProperties();
    hb.shape(subsetHarfBuzzFont, buffer);
    const glyphs = buffer.getGlyphInfos().map((info) => info.codepoint);
    if (glyphs.length !== 1 || glyphs[0] === 0) missing.push(name);
  }
  if (missing.length) {
    throw new Error(`Subset font lost icon ligatures: ${missing.join(", ")}`);
  }

  await mkdir(join(ROOT, "src/app/fonts"), { recursive: true });
  await writeFile(OUTPUT_FONT, subsetBuffer);
  console.log(
    `Built ${relative(ROOT, OUTPUT_FONT)}: ${icons.size} icons, ${sourceBuffer.length} -> ${subsetBuffer.length} bytes`
  );
}

const isEntryPoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
