import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { assignOrganizationPlan } from "@/app/api/crm/_lib/organization-credits";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { requirePlatformAdmin } from "../_lib/require-platform-admin";

const bodySchema = z.object({
  organizationId: z.string().uuid(),
  status: z.enum(["active", "suspended"]).optional(),
  paymentExempt: z.boolean().optional(),
}).refine((value) => value.status !== undefined || value.paymentExempt !== undefined, {
  message: "Indica el estado o la exoneración",
});

export const POST = async (request: NextRequest) => {
  try {
    const context = await requirePlatformAdmin(request);
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: current, error } = await supabase
      .from("organization_subscriptions")
      .select("plan_code, status")
      .eq("organization_id", parsed.data.organizationId)
      .maybeSingle<{ plan_code: string; status: string }>();
    if (error) throw error;

    if (parsed.data.paymentExempt === true) {
      if (!current) {
        await assignOrganizationPlan(supabase, {
          organizationId: parsed.data.organizationId,
          planCode: "profesional",
          assignedBy: context.agentId,
          publicOnly: true,
          status: "active",
        });
      }
      const nextStatus = current?.status === "suspended" ? "suspended" : "active";
      const { error: exemptError } = await supabase
        .from("organization_subscriptions")
        .update({
          payment_exempt: true,
          status: nextStatus,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", parsed.data.organizationId);
      if (exemptError) throw exemptError;
      return NextResponse.json({ ok: true, paymentExempt: true });
    }

    if (parsed.data.paymentExempt === false) {
      if (!current) {
        return NextResponse.json(
          { ok: false, error: "Esta organización no tiene un plan" },
          { status: 404 },
        );
      }
      const { error: exemptError } = await supabase
        .from("organization_subscriptions")
        .update({
          payment_exempt: false,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", parsed.data.organizationId);
      if (exemptError) throw exemptError;
      return NextResponse.json({ ok: true, paymentExempt: false });
    }

    if (!parsed.data.status) {
      return NextResponse.json({ ok: false, error: "Datos inválidos" }, { status: 400 });
    }
    if (!current) {
      return NextResponse.json(
        { ok: false, error: "Esta organización no tiene un plan" },
        { status: 404 },
      );
    }
    if (current.status === "pending_payment" && parsed.data.status === "active") {
      return NextResponse.json(
        { ok: false, error: "Aprueba un pago para activar esta organización" },
        { status: 409 },
      );
    }

    await assignOrganizationPlan(supabase, {
      organizationId: parsed.data.organizationId,
      planCode: current.plan_code,
      assignedBy: context.agentId,
      status: parsed.data.status,
    });

    return NextResponse.json({ ok: true, status: parsed.data.status });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo actualizar la suscripción" },
      { status },
    );
  }
};
