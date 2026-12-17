import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import { OrganizationScopeError, resolveOrganizationScope } from "@/app/api/crm/_lib/organization-scope";
import {
  deletePaymentPromise,
  disablePaymentPromise,
  listPaymentPromiseRows,
  PaymentPromiseError,
  retryPaymentPromise,
} from "@/app/api/crm/_lib/payment-promises";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { PROMISE_REASON_LABELS } from "@/lib/payment-promise";

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("retry"),
    promise_id: z.string().uuid(),
    agent_id: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("disable"),
    promise_id: z.string().uuid(),
  }),
  z.object({
    action: z.literal("delete"),
    promise_id: z.string().uuid(),
  }),
]);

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
    error instanceof Error ? error.message : "No se pudieron leer las promesas";
  console.error("[SMARTOLT_PROMISES]", message);
  return NextResponse.json({ ok: false, error: message }, { status: 500 });
};

const organizationIdsFor = async (request: NextRequest) => {
  const context = await getCrmAuthContext(request);
  const franchise = request.nextUrl.searchParams.get("franchise");
  const supabase = getSupabaseAdmin();
  const scope = await resolveOrganizationScope(
    supabase,
    context.organizationId,
    franchise,
  );
  return {
    supabase,
    organizationIds: scope.readOrganizationIds,
    agentId: context.agentId,
  };
};

export const GET = async (request: NextRequest) => {
  try {
    const { supabase, organizationIds } = await organizationIdsFor(request);
    const promises = await listPaymentPromiseRows(supabase, organizationIds);
    return NextResponse.json({ ok: true, promises });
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

    const { supabase, organizationIds, agentId } = await organizationIdsFor(request);
    const promiseId = parsed.data.promise_id;

    if (parsed.data.action === "retry") {
      if (parsed.data.agent_id !== agentId) {
        return NextResponse.json(
          { ok: false, error: "El agente no coincide con la sesión" },
          { status: 403 },
        );
      }
      const promise = await retryPaymentPromise(supabase, organizationIds, promiseId);
      const promises = await listPaymentPromiseRows(supabase, organizationIds);
      if (promise.outcome !== "granted") {
        return NextResponse.json(
          {
            ok: false,
            error: promise.reason
              ? PROMISE_REASON_LABELS[promise.reason]
              : "No se pudo reintentar la habilitación",
            reason: promise.reason,
            promise,
            promises,
          },
          { status: 409 },
        );
      }
      return NextResponse.json({ ok: true, promise, promises });
    }

    if (parsed.data.action === "disable") {
      await disablePaymentPromise(supabase, organizationIds, promiseId);
    } else {
      await deletePaymentPromise(supabase, organizationIds, promiseId);
    }

    const promises = await listPaymentPromiseRows(supabase, organizationIds);
    return NextResponse.json({ ok: true, promises });
  } catch (error) {
    return handleError(error);
  }
};
