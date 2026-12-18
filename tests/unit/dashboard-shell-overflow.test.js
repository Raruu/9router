import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// `.lg-stage::before` (globals.css poster light) paints 10% past the app shell.
// `overflow: hidden` hides that but leaves the shell a scroll container —
// programmatically scrollable, so a scrollIntoView on page content scrolls the
// whole shell and shifts the sidebar up off-screen. The shells must clip with
// `overflow: clip` instead (a clip box is not scrollable).
const read = (relativePath) =>
  readFile(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

describe("app shell overflow", () => {
  it.each([
    ["dashboard shell", "../../src/shared/components/layouts/DashboardLayout.js", "h-dvh"],
    ["login shell", "../../src/app/login/page.js", "min-h-dvh"],
  ])("%s clips with overflow-clip instead of being scrollable", async (_label, sourcePath, sizing) => {
    const source = await read(sourcePath);
    const shellClasses = [...source.matchAll(/className="([^"]*)"/g)]
      .map((match) => match[1])
      .filter((classes) => classes.includes("lg-stage") && classes.includes(sizing));

    expect(shellClasses).toHaveLength(1);
    expect(shellClasses[0]).toContain("overflow-clip");
    expect(shellClasses[0]).not.toContain("overflow-hidden");
  });
});
