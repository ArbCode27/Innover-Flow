import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import {
  OrganizationScopeError,
  resolveOrganizationScope,
} from "@/app/api/crm/_lib/organization-scope";
import {
  disableClientOnuService,
  getClientOnuChatControl,
  grantManualOnuPromise,
  PaymentPromiseError,
} from "@/app/api/crm/_lib/payment-promises";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { PROMISE_REASON_LABELS } from "@/lib/payment-promise";

const bodySchema = z.object({
  action: z.enum(["enable_48h", "disable"]),
  clientId: z.coerce.number().int().positive(),
});

const handleError = (error: unknown) => {
  if (
    error instanceof CrmAuthError ||
    error instanceof PaymentPromiseError ||
    error instanceof OrganizationScopeError
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: error.message,
        reason: error instanceof PaymentPromiseError ? error.reason : undefined,
      },
      { status: error.status },
    );
  }
  const message =
    error instanceof Error ? error.message : "No se pudo actualizar la ONU";
  console.error("[SMARTOLT_ONU_CONTROL]", message);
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
    const control = await getClientOnuChatControl(
      supabase,
      scope.readOrganizationIds,
      clientId,
    );
    return NextResponse.json({ ok: true, control });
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
    const { action, clientId } = parsed.data;

    if (action === "enable_48h") {
      const promise = await grantManualOnuPromise(
        supabase,
        scope.readOrganizationIds,
        clientId,
      );
      const control = await getClientOnuChatControl(
        supabase,
        scope.readOrganizationIds,
        clientId,
      );
      if (promise.outcome !== "granted") {
        return NextResponse.json(
          {
            ok: false,
            error: promise.reason
              ? PROMISE_REASON_LABELS[promise.reason]
              : "No se pudo habilitar la ONU por 48 horas",
            reason: promise.reason,
            promise,
            control,
          },
          { status: 409 },
        );
      }
      return NextResponse.json({ ok: true, promise, control });
    }

    await disableClientOnuService(
      supabase,
      scope.readOrganizationIds,
      clientId,
    );
    const control = await getClientOnuChatControl(
      supabase,
      scope.readOrganizationIds,
      clientId,
    );
    return NextResponse.json({ ok: true, control });
  } catch (error) {
    return handleError(error);
  }
};
