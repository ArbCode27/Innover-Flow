import { NextRequest, NextResponse } from "next/server";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { requirePlatformAdmin } from "../_lib/require-platform-admin";

export const GET = async (request: NextRequest) => {
  try {
    const context = await requirePlatformAdmin(request);
    return NextResponse.json({ ok: true, agentId: context.agentId });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Sin acceso" },
      { status },
    );
  }
};
