import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  canManageOrganization,
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";
import {
  assignOrganizationPlan,
  readOrganizationCreditUsage,
} from "../../_lib/organization-credits";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";

const updateSchema = z.object({
  overagePolicy: z.enum(["pause", "bill"]),
});

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const usage = await readOrganizationCreditUsage(
      getSupabaseAdmin(),
      context.organizationId,
    );
    return NextResponse.json({ ok: true, usage });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudo cargar el consumo" },
      { status },
    );
  }
};

export const PATCH = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    if (!canManageOrganization(context)) {
      return NextResponse.json(
        { error: "Solo un administrador puede cambiar la política de créditos" },
        { status: 403 },
      );
    }
    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: current, error: readError } = await supabase
      .from("organization_subscriptions")
      .select("plan_code")
      .eq("organization_id", context.organizationId)
      .maybeSingle<{ plan_code: string }>();
    if (readError) throw readError;
    if (!current?.plan_code) {
      return NextResponse.json(
        { error: "Esta organización no tiene un plan asignado" },
        { status: 409 },
      );
    }

    await assignOrganizationPlan(supabase, {
      organizationId: context.organizationId,
      planCode: current.plan_code,
      assignedBy: context.agentId,
    });
    const { error } = await supabase
      .from("organization_subscriptions")
      .update({
        overage_policy: parsed.data.overagePolicy,
        updated_at: new Date().toISOString(),
      })
      .eq("organization_id", context.organizationId);
    if (error) throw error;

    const usage = await readOrganizationCreditUsage(supabase, context.organizationId);
    return NextResponse.json({ ok: true, usage });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudo actualizar el plan" },
      { status },
    );
  }
};
