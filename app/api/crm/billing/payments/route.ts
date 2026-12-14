import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  canManageOrganization,
  canViewOrganizationMetrics,
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";
import {
  createPlatformPayment,
  PlatformBillingError,
  platformReceiptSchema,
} from "../../_lib/platform-billing";
import { isBillingPlanCode } from "@/lib/billing/plans";

const bodySchema = platformReceiptSchema.extend({
  planCode: z.string().trim().refine(isBillingPlanCode, "Elige un plan válido").optional(),
});

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    if (!canViewOrganizationMetrics(context)) {
      return NextResponse.json(
        { error: "No tienes acceso al estado de pago del plan" },
        { status: 403 },
      );
    }
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("platform_payments")
      .select("id, plan_code, amount_usd, method, reference, note, status, rejection_reason, created_at, kind")
      .eq("organization_id", context.organizationId)
      .eq("kind", "subscription")
      .order("created_at", { ascending: false })
      .limit(8);
    if (error) throw error;

    return NextResponse.json({
      ok: true,
      payments: (data || []).map((item) => ({
        id: item.id,
        planCode: item.plan_code,
        amountUsd: Number(item.amount_usd),
        method: item.method,
        reference: item.reference,
        note: item.note,
        status: item.status,
        rejectionReason: item.rejection_reason,
        createdAt: item.created_at,
      })),
    });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudieron cargar los pagos" },
      { status },
    );
  }
};

export const POST = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    if (!canManageOrganization(context)) {
      return NextResponse.json(
        { error: "Solo un administrador puede registrar el pago del plan" },
        { status: 403 },
      );
    }
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: subscription, error } = await supabase
      .from("organization_subscriptions")
      .select("plan_code, status")
      .eq("organization_id", context.organizationId)
      .maybeSingle<{ plan_code: string; status: string }>();
    if (error) throw error;
    if (!subscription) {
      return NextResponse.json(
        { error: "Esta organización no tiene un plan por pagar" },
        { status: 409 },
      );
    }

    const { data: openPayment, error: openError } = await supabase
      .from("platform_payments")
      .select("id")
      .eq("organization_id", context.organizationId)
      .eq("kind", "subscription")
      .eq("status", "in_review")
      .maybeSingle();
    if (openError) throw openError;
    if (openPayment) {
      return NextResponse.json(
        { error: "Ya hay un pago de este plan en revisión" },
        { status: 409 },
      );
    }

    const planCode = parsed.data.planCode || subscription.plan_code;
    const payment = await createPlatformPayment(supabase, {
      organizationId: context.organizationId,
      kind: "subscription",
      planCode,
      method: parsed.data.method,
      reference: parsed.data.reference,
      note: parsed.data.note,
      submittedBy: context.agentId,
    });

    return NextResponse.json({ ok: true, payment }, { status: 201 });
  } catch (error) {
    const status = error instanceof PlatformBillingError
      ? error.status
      : error instanceof CrmAuthError
        ? error.status
        : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudo registrar el pago" },
      { status },
    );
  }
};
