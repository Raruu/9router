import { NextResponse } from "next/server";
import { getProviderConnectionById } from "@/models";
import { getSettings } from "@/lib/localDb";
import { isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";
import { supportsLiveCatalog } from "@/shared/utils/selectableModels";
import { withModelCapabilities, discoverConnectionModels, supportsProviderModelsListing } from "@/lib/modelCatalog/discovery";
import { getProviderCatalog } from "@/lib/modelCatalog/sync";
import { DEFAULT_OPENROUTER_MAX_OUTPUT_CAP, clampOpenRouterModel } from "@/lib/modelCatalog/openRouterMaxOutput.js";

/**
 * GET /api/providers/[id]/models - Get models list from provider
 */
export { supportsProviderModelsListing };

async function listModels({ params }, forceRefresh) {
  try {
    const { id } = await params;
    const connection = await getProviderConnectionById(id);

    if (!connection) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    const isOpenRouter = connection.provider === "openrouter";
    const openRouterMaxOutputCap = isOpenRouter
      ? ((await getSettings()).modelCatalogOpenRouterMaxOutputCap ?? DEFAULT_OPENROUTER_MAX_OUTPUT_CAP)
      : undefined;

    if (connection.isActive === false || (forceRefresh && !supportsLiveCatalog(connection))) {
      return NextResponse.json({ error: "No active catalog for this account" }, { status: 400 });
    }

    if (isOpenAICompatibleProvider(connection.provider)) {
      const baseUrl = connection.providerSpecificData?.baseUrl;
      if (!baseUrl) {
        return NextResponse.json({ error: "No base URL configured for OpenAI compatible provider" }, { status: 400 });
      }
      const url = `${baseUrl.replace(/\/$/, "")}/models`;
      const response = await fetch(url, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${connection.apiKey}`,
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.log(`Error fetching models from ${connection.provider}:`, errorText);
        return NextResponse.json(
          { error: `Failed to fetch models: ${response.status}` },
          { status: response.status }
        );
      }

      const data = await response.json();
      const models = data.data || data.models || [];

      return NextResponse.json({
        provider: connection.provider,
        connectionId: connection.id,
        models: withModelCapabilities(connection.provider, models)
      });
    }

    if (isAnthropicCompatibleProvider(connection.provider)) {
      let baseUrl = connection.providerSpecificData?.baseUrl;
      if (!baseUrl) {
        return NextResponse.json({ error: "No base URL configured for Anthropic compatible provider" }, { status: 400 });
      }

      baseUrl = baseUrl.replace(/\/$/, "");
      if (baseUrl.endsWith("/messages")) {
        baseUrl = baseUrl.slice(0, -9);
      }

      const url = `${baseUrl}/models`;
      const response = await fetch(url, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": connection.apiKey,
          "anthropic-version": "2023-06-01",
          "Authorization": `Bearer ${connection.apiKey}`
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.log(`Error fetching models from ${connection.provider}:`, errorText);
        return NextResponse.json(
          { error: `Failed to fetch models: ${response.status}` },
          { status: response.status }
        );
      }

      const data = await response.json();
      const models = data.data || data.models || [];

      return NextResponse.json({
        provider: connection.provider,
        connectionId: connection.id,
        models: withModelCapabilities(connection.provider, models)
      });
    }

    // The background scheduler owns the shared six-hour cache in the running
    // server. Where it is not active (unit tests, edge runtimes), keep the
    // on-demand discovery path so callers still get the provider's live list
    // and its failure warnings.
    const scheduled = globalThis.__routerModelSync && supportsLiveCatalog(connection);
    const result = scheduled
      ? await getProviderCatalog(connection.provider, forceRefresh)
      : await discoverConnectionModels(connection, isOpenRouter ? { maxOutputCap: openRouterMaxOutputCap } : {});
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status || 502 });
    const { provider } = connection;
    const prefix = ["nous", "qoder", "qoder-cn"].includes(provider);
    const models = prefix ? result.models.map((model) => ({ ...model, id: `${provider}/${model.id}` })) : result.models;
    return NextResponse.json({
      provider, connectionId: id,
      models: isOpenRouter ? models.map((model) => clampOpenRouterModel(model, openRouterMaxOutputCap)) : models,
      syncedAt: result.syncedAt,
      unsaved: result.unsaved,
      warning: result.warning,
    });
  } catch (error) {
    console.warn("Failed to fetch provider models", error.name);
    return NextResponse.json({ error: "Failed to fetch provider models" }, { status: 500 });
  }
}

export function GET(request, context) {
  return listModels(context, false);
}

export function POST(request, context) {
  return listModels(context, true);
}
