import { NextRequest, NextResponse } from "next/server";
import {
  canManageOrganization,
  CrmAuthError,
  getCrmAuthContext,
} from "../_lib/crm-auth-context";
import { OrganizationScopeError, resolveOrganizationScope } from "../_lib/organization-scope";
import { getSupabaseAdmin } from "../_lib/supabase-admin";
import { billingPlanByCode } from "@/lib/billing/plans";

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    if (!canManageOrganization(context)) {
      throw new OrganizationScopeError("Solo un administrador puede ver las solicitudes de sede");
    }
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    if (!scope.isRoot) {
      throw new OrganizationScopeError("Una franquicia no puede administrar otras franquicias");
    }

    const { data: requests, error } = await supabase
      .from("sede_requests")
      .select("id, name, sae_franchise_name, plan_code, status, rejection_reason, created_at")
      .eq("parent_organization_id", context.organizationId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;

    const ids = (requests || []).map((item) => item.id);
    const paymentsByRequest = new Map<string, { method: string; reference: string; amount_usd: number | string; status: string }>();
    if (ids.length) {
      const { data: payments, error: paymentError } = await supabase
        .from("platform_payments")
        .select("sede_request_id, method, reference, amount_usd, status, created_at")
        .in("sede_request_id", ids)
        .order("created_at", { ascending: false });
      if (paymentError) throw paymentError;
      for (const payment of payments || []) {
        if (!payment.sede_request_id || paymentsByRequest.has(payment.sede_request_id)) continue;
        paymentsByRequest.set(payment.sede_request_id, payment);
      }
    }

    return NextResponse.json({
      ok: true,
      requests: (requests || []).map((item) => {
        const payment = paymentsByRequest.get(item.id);
        const plan = billingPlanByCode(item.plan_code);
        return {
          id: item.id,
          name: item.name,
          saeFranchiseName: item.sae_franchise_name,
          planCode: item.plan_code,
          planName: plan?.name || item.plan_code,
          status: item.status,
          rejectionReason: item.rejection_reason,
          createdAt: item.created_at,
          payment: payment
            ? {
                method: payment.method,
                reference: payment.reference,
                amountUsd: Number(payment.amount_usd),
                status: payment.status,
              }
            : null,
        };
      }),
    });
  } catch (error) {
    const status = error instanceof CrmAuthError || error instanceof OrganizationScopeError
      ? error.status
      : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudieron cargar las solicitudes" },
      { status },
    );
  }
};
