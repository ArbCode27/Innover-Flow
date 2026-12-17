import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import { resolveOrganizationScope } from "@/app/api/crm/_lib/organization-scope";
import {
  linkClientOnu,
  listClientOnus,
  PaymentPromiseError,
  queueClientOnuAction,
  unlinkClientOnu,
} from "@/app/api/crm/_lib/payment-promises";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";

const bodySchema = z.object({
  action: z.enum(["link", "unlink", "enable", "disable"]),
  clientId: z.coerce.number().int().positive(),
  onuExternalId: z.string().trim().min(1).max(120),
});

const handleError = (error: unknown) => {
  if (error instanceof CrmAuthError || error instanceof PaymentPromiseError) {
    return NextResponse.json(
      {
        ok: false,
        error: error.message,
        reason: error instanceof PaymentPromiseError ? error.reason : undefined,
      },
      { status: error.status },
    );
  }
  const message = error instanceof Error ? error.message : "No se pudo actualizar la ONU";
  console.error("[SMARTOLT_ONUS]", message);
  return NextResponse.json({ ok: false, error: message }, { status: 500 });
};

export const GET = async (request: NextRequest) => {
  try {
    const clientId = Number(request.nextUrl.searchParams.get("clientId"));
    if (!Number.isInteger(clientId) || clientId <= 0) {
      return NextResponse.json({ ok: false, error: "Cliente inválido" }, { status: 400 });
    }
    const context = await getCrmAuthContext(request);
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const onus = await listClientOnus(supabase, scope.readOrganizationIds, clientId);
    return NextResponse.json({ ok: true, onus });
  } catch (error) {
    return handleError(error);
  }
};

export const POST = async (request: NextRequest) => {
  try {
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    const context = await getCrmAuthContext(request);
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const { action, clientId, onuExternalId } = parsed.data;

    if (action === "link") {
      const onu = await linkClientOnu(
        supabase,
        scope.readOrganizationIds,
        clientId,
        onuExternalId,
      );
      return NextResponse.json({ ok: true, onu });
    }

    if (action === "unlink") {
      await unlinkClientOnu(
        supabase,
        scope.readOrganizationIds,
        clientId,
        onuExternalId,
      );
      return NextResponse.json({ ok: true });
    }

    const queued = await queueClientOnuAction(
      supabase,
      scope.readOrganizationIds,
      clientId,
      onuExternalId,
      action,
    );
    return NextResponse.json({ ok: true, ...queued });
  } catch (error) {
    return handleError(error);
  }
};
