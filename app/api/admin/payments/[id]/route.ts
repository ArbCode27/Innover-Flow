import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { decryptIntegrationSecret } from "@/app/api/crm/_lib/integration-secrets";
import { assignOrganizationPlan } from "@/app/api/crm/_lib/organization-credits";
import { provisionFranchiseOrganization } from "@/app/api/crm/franchises/route";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { requirePlatformAdmin } from "../../_lib/require-platform-admin";

const bodySchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(300).optional(),
});

const storedSecretsSchema = z.object({
  sae: z.object({
    apiToken: z.string().trim().min(4),
    apiConnect: z.string().trim().min(1),
    baseUrl: z.string().trim().url().optional(),
  }),
  login: z.object({
    email: z.string().trim().email(),
    password: z.string().min(6),
  }),
});

const STALE_REVIEW_MS = 2 * 60 * 1000;

type PaymentRecord = {
  id: string;
  organization_id: string;
  sede_request_id: string | null;
  kind: string;
  plan_code: string;
  status: string;
  updated_at: string;
};

const releasePayment = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  paymentId: string,
) => {
  await supabase
    .from("platform_payments")
    .update({
      status: "in_review",
      reviewed_by: null,
      reviewed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", paymentId)
    .eq("status", "processing");
};

export const POST = async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    const context = await requirePlatformAdmin(request);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ ok: false, error: "Pago inválido" }, { status: 400 });
    }
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    if (parsed.data.decision === "rejected" && !parsed.data.reason?.trim()) {
      return NextResponse.json(
        { ok: false, error: "Indica el motivo del rechazo" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const claimed = await supabase
      .from("platform_payments")
      .update({
        status: "processing",
        reviewed_by: context.agentId,
        updated_at: now,
      })
      .eq("id", id)
      .eq("status", "in_review")
      .select("id, organization_id, sede_request_id, kind, plan_code, status, updated_at")
      .maybeSingle();
    if (claimed.error) throw claimed.error;

    let payment = claimed.data as PaymentRecord | null;
    if (!payment) {
      const staleBefore = new Date(Date.now() - STALE_REVIEW_MS).toISOString();
      const reclaimed = await supabase
        .from("platform_payments")
        .update({
          status: "processing",
          reviewed_by: context.agentId,
          updated_at: now,
        })
        .eq("id", id)
        .eq("status", "processing")
        .lt("updated_at", staleBefore)
        .select("id, organization_id, sede_request_id, kind, plan_code, status, updated_at")
        .maybeSingle();
      if (reclaimed.error) throw reclaimed.error;
      payment = reclaimed.data as PaymentRecord | null;
    }
    if (!payment) {
      return NextResponse.json(
        { ok: false, error: "Ese pago ya fue revisado o está en proceso" },
        { status: 409 },
      );
    }

    if (parsed.data.decision === "rejected") {
      const { error } = await supabase
        .from("platform_payments")
        .update({
          status: "rejected",
          rejection_reason: parsed.data.reason?.trim() || null,
          reviewed_by: context.agentId,
          reviewed_at: now,
          updated_at: now,
        })
        .eq("id", payment.id)
        .eq("status", "processing");
      if (error) throw error;

      if (payment.sede_request_id) {
        await supabase
          .from("sede_requests")
          .update({
            status: "rejected",
            rejection_reason: parsed.data.reason?.trim() || null,
            secrets_encrypted: null,
            reviewed_by: context.agentId,
            reviewed_at: now,
            updated_at: now,
          })
          .eq("id", payment.sede_request_id)
          .in("status", ["in_review", "processing", "pending_payment"]);
      }

      return NextResponse.json({ ok: true, status: "rejected" });
    }

    try {
      if (payment.kind === "sede") {
        if (!payment.sede_request_id) {
          throw new Error("El pago de sede no tiene una solicitud asociada");
        }
        const requestClaim = await supabase
          .from("sede_requests")
          .update({ status: "processing", updated_at: now })
          .eq("id", payment.sede_request_id)
          .in("status", ["in_review", "processing", "pending_payment"])
          .select("id, parent_organization_id, name, sae_franchise_name, plan_code, secrets_encrypted, requested_by")
          .maybeSingle();
        if (requestClaim.error) throw requestClaim.error;
        const sede = requestClaim.data;
        if (!sede?.secrets_encrypted) {
          throw new Error("La solicitud ya no tiene las credenciales para crear la sede");
        }

        const secrets = storedSecretsSchema.parse(
          JSON.parse(decryptIntegrationSecret(sede.secrets_encrypted)),
        );
        const created = await provisionFranchiseOrganization({
          parentOrganizationId: sede.parent_organization_id,
          agentId: Number(sede.requested_by || context.agentId),
          name: sede.name,
          saeFranchiseName: sede.sae_franchise_name,
          planCode: sede.plan_code,
          sae: secrets.sae,
          login: secrets.login,
        });

        const approvedAt = new Date().toISOString();
        const { error: requestError } = await supabase
          .from("sede_requests")
          .update({
            status: "approved",
            created_organization_id: created.franchise.id,
            secrets_encrypted: null,
            reviewed_by: context.agentId,
            reviewed_at: approvedAt,
            updated_at: approvedAt,
          })
          .eq("id", sede.id);
        if (requestError) throw requestError;

        const { error: paymentError } = await supabase
          .from("platform_payments")
          .update({
            status: "approved",
            reviewed_by: context.agentId,
            reviewed_at: approvedAt,
            rejection_reason: null,
            updated_at: approvedAt,
          })
          .eq("id", payment.id);
        if (paymentError) throw paymentError;

        return NextResponse.json({
          ok: true,
          status: "approved",
          organizationId: created.franchise.id,
        });
      }

      const { data: subscription, error: subscriptionError } = await supabase
        .from("organization_subscriptions")
        .select("status, plan_code")
        .eq("organization_id", payment.organization_id)
        .maybeSingle<{ status: string; plan_code: string }>();
      if (subscriptionError) throw subscriptionError;
      if (!subscription) {
        throw new Error("La organización no tiene un plan por activar");
      }

      const nextStatus = subscription.status === "pending_payment" ? "active" : subscription.status;
      await assignOrganizationPlan(supabase, {
        organizationId: payment.organization_id,
        planCode: payment.plan_code,
        assignedBy: context.agentId,
        status: nextStatus === "suspended" ? "suspended" : "active",
      });

      const approvedAt = new Date().toISOString();
      const { error: paymentError } = await supabase
        .from("platform_payments")
        .update({
          status: "approved",
          reviewed_by: context.agentId,
          reviewed_at: approvedAt,
          rejection_reason: null,
          updated_at: approvedAt,
        })
        .eq("id", payment.id);
      if (paymentError) throw paymentError;

      return NextResponse.json({
        ok: true,
        status: "approved",
        subscriptionStatus: nextStatus === "suspended" ? "suspended" : "active",
      });
    } catch (error) {
      await releasePayment(supabase, payment.id);
      if (payment.sede_request_id) {
        await supabase
          .from("sede_requests")
          .update({
            status: "in_review",
            updated_at: new Date().toISOString(),
          })
          .eq("id", payment.sede_request_id)
          .eq("status", "processing");
      }
      throw error;
    }
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo revisar el pago" },
      { status },
    );
  }
};
