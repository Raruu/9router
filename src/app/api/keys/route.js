import { NextResponse } from "next/server";
import { getApiKeys, createApiKey } from "@/lib/localDb";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import { validateKeyMetaInput } from "@/shared/utils/keyLimits.js";
import { API_KEY_NAME_MAX_LENGTH } from "@/shared/constants/apiKeys.js";

export const dynamic = "force-dynamic";

// GET /api/keys - List API keys
export async function GET() {
  try {
    const keys = await getApiKeys();
    return NextResponse.json({ keys });
  } catch (error) {
    console.log("Error fetching keys:", error);
    return NextResponse.json({ error: "Failed to fetch keys" }, { status: 500 });
  }
}

// POST /api/keys - Create new API key
export async function POST(request) {
  try {
    const body = await request.json();
    const { name, limitType, tokenLimit, requestLimit, allowedModels } = body;

    if (!name) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }
    if (typeof name !== "string" || name.trim().length > API_KEY_NAME_MAX_LENGTH) {
      return NextResponse.json({ error: `Name must be ${API_KEY_NAME_MAX_LENGTH} characters or fewer` }, { status: 400 });
    }

    const meta = validateKeyMetaInput(body);
    if (!meta.ok) return NextResponse.json({ error: meta.error }, { status: 400 });

    // Always get machineId from server
    const machineId = await getConsistentMachineId();
    const apiKey = await createApiKey(name.trim(), machineId, {
      limitType,
      tokenLimit,
      requestLimit,
      allowedModels,
      note: meta.value.note,
      expiresAt: meta.value.expiresAt,
    });

    return NextResponse.json({
      key: apiKey.key,
      name: apiKey.name,
      note: apiKey.note,
      id: apiKey.id,
      machineId: apiKey.machineId,
      limitType: apiKey.limitType,
      tokenLimit: apiKey.tokenLimit,
      usedTokens: apiKey.usedTokens,
      requestLimit: apiKey.requestLimit,
      usedRequests: apiKey.usedRequests,
      allowedModels: apiKey.allowedModels,
      expiresAt: apiKey.expiresAt,
      createdAt: apiKey.createdAt,
    }, { status: 201 });
  } catch (error) {
    console.log("Error creating key:", error);
    return NextResponse.json({ error: "Failed to create key" }, { status: 500 });
  }
}
