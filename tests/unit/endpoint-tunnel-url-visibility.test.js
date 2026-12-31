import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../../src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js", import.meta.url),
  "utf-8"
);

describe("Endpoint tunnel URL visibility", () => {
  it("derives one display URL and renders it through a shared row", () => {
    expect(source).toContain("const tunnelBaseUrl = tunnelPublicUrl || tunnelUrl;");
    expect(source).toContain('const tunnelEndpointUrl = tunnelBaseUrl ? `${tunnelBaseUrl}/v1` : "";');
    expect(source).toContain('aria-label="Tunnel endpoint URL"');
    expect(source).toContain('aria-label="Copy Tunnel endpoint URL"');
    expect(source).toContain('copy(tunnelEndpointUrl, "tunnel_url")');
  });

  it("keeps the URL row visible while the tunnel is checking or reconnecting", () => {
    const checkingBranch = source.match(
      /tunnelEnabled && !tunnelLoading && !tunnelReachable \? \(([\s\S]*?)\) : tunnelLoading \?/
    )?.[1];
    expect(checkingBranch).toBeDefined();
    expect(checkingBranch).toContain("renderTunnelUrl()");
    expect(checkingBranch).toContain("Tunnel checking...");
    expect(checkingBranch).toContain("Tunnel reconnecting...");
  });

  it("keeps the URL row visible during loading, errors, and initial checking", () => {
    const loadingBranch = source.match(/\) : tunnelLoading \? \(([\s\S]*?)\) : tunnelStatus\?\.type === "error" \?/)?.[1];
    const errorBranch = source.match(/\) : tunnelStatus\?\.type === "error" \? \(([\s\S]*?)\) : tunnelChecking \?/)?.[1];
    const initialCheckingBranch = source.match(/\) : tunnelChecking \? \(([\s\S]*?)\) : \(/)?.[1];
    expect(loadingBranch).toContain("renderTunnelUrl()");
    expect(errorBranch).toContain("renderTunnelUrl()");
    expect(initialCheckingBranch).toContain("renderTunnelUrl()");
  });
});
