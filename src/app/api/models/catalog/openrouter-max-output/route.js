import { NextResponse } from "next/server";
import { errorResponse, setOpenRouterMaxOutputCap } from "../_backend.js";

export async function PUT(request) {
  try {
    const body = await request.json();
    await setOpenRouterMaxOutputCap(body?.openRouterMaxOutputCap);
    return NextResponse.json({ success: true, openRouterMaxOutputCap: body.openRouterMaxOutputCap });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return NextResponse.json(body, { status });
  }
}
