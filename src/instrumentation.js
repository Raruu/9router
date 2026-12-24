export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initConsoleLogCapture, applyConsoleLogMaxLines } = await import("@/lib/consoleLogBuffer");
    initConsoleLogCapture();

    // Server-only composite snapshot. Runtime modules keep sync seams and never
    // import SQLite/node APIs into browser bundles.
    const { installModelCatalogRuntime } = await import("@/lib/modelCatalog/runtime.js");
    await installModelCatalogRuntime();

    // Persisted console-log retention (settings.consoleLogMaxLines)
    await applyConsoleLogMaxLines();

    // Reset persisted exponential 429 backoff once per process. Keep active
    // model locks intact so restart never bypasses a real cooldown.
    const startupState = globalThis[Symbol.for("9router.startupState")] ||= {};
    if (!startupState.providerRetryBackoffReset) {
      const { resetProviderRetryBackoffOnStartup } = await import("@/lib/db/repos/connectionsRepo.js");
      await resetProviderRetryBackoffOnStartup();
      startupState.providerRetryBackoffReset = true;
    }

    // Server-only: the caps a user declared for a custom model live in the
    // database; handed to capabilities.js the same way.
    const { installCustomCapsSource } = await import("open-sse/providers/customCapsOverride.js");
    await installCustomCapsSource();

    // Server-only: live CodeBuddy model metadata from /v3/config overlays the
    // static capabilities/levels tables; warm it in the background so chat
    // requests (which never hit /v1/models) see current limits too.
    const { installCodeBuddyMetadataSource } =
      await import("open-sse/providers/codebuddyMetadataOverride.js");
    installCodeBuddyMetadataSource();

    const { startModelCatalogSync, startProviderModelSync } = await import("@/lib/modelCatalog/sync.js");
    startModelCatalogSync();
    startProviderModelSync();
  }
}
