import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { decryptIntegrationSecret } from "@/app/api/crm/_lib/integration-secrets";
import { sendOrganizationReadyEmail } from "@/app/api/crm/_lib/platform-mail";
import { createPlatformPayment } from "@/app/api/crm/_lib/platform-billing";
import { provisionOrganizationAccount } from "@/app/api/crm/_lib/provision-organization";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { requirePlatformAdmin } from "../../_lib/require-platform-admin";

const bodySchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(300).optional(),
});

type ApplicationRow = {
  id: string;
  status: string;
  organization_name: string;
  legal_name: string | null;
  tax_id: string | null;
  phone: string | null;
  company_email: string | null;
  address: string | null;
  owner_name: string;
  owner_email: string;
  password_ciphertext: string | null;
  plan_code: string;
  payment_method_code: string;
  payment_reference: string;
  payment_note: string | null;
  receipt_path: string;
};

const loginUrlFor = (request: NextRequest) => {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const origin = configured || request.nextUrl.origin;
  return `${origin.replace(/\/$/, "")}/crm`;
};

export const POST = async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    const context = await requirePlatformAdmin(request);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ ok: false, error: "Solicitud inválida" }, { status: 400 });
    }
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    if (parsed.data.decision === "rejected" && !parsed.data.reason?.trim()) {
      return NextResponse.json({ ok: false, error: "Indica el motivo del rechazo" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const claimed = await supabase
      .from("organization_applications")
      .update({ status: "processing", updated_at: now })
      .eq("id", id)
      .eq("status", "submitted")
      .select("id, status, organization_name, legal_name, tax_id, phone, company_email, address, owner_name, owner_email, password_ciphertext, plan_code, payment_method_code, payment_reference, payment_note, receipt_path")
      .maybeSingle();
    if (claimed.error) throw claimed.error;
    const application = claimed.data as ApplicationRow | null;
    if (!application) {
      return NextResponse.json(
        { ok: false, error: "Esa solicitud ya fue revisada" },
        { status: 409 },
      );
    }

    if (parsed.data.decision === "rejected") {
      const { error } = await supabase
        .from("organization_applications")
        .update({
          status: "rejected",
          rejection_reason: parsed.data.reason?.trim() || null,
          password_ciphertext: null,
          reviewed_by: context.agentId,
          reviewed_at: now,
          updated_at: now,
        })
        .eq("id", application.id);
      if (error) throw error;
      return NextResponse.json({ ok: true, status: "rejected" });
    }

    if (!application.password_ciphertext) {
      await supabase
        .from("organization_applications")
        .update({ status: "submitted", updated_at: new Date().toISOString() })
        .eq("id", application.id)
        .eq("status", "processing");
      return NextResponse.json(
        { ok: false, error: "La solicitud ya no tiene la contraseña para crear el acceso" },
        { status: 409 },
      );
    }

    const password = decryptIntegrationSecret(application.password_ciphertext);
    let created: Awaited<ReturnType<typeof provisionOrganizationAccount>>;
    try {
      created = await provisionOrganizationAccount(supabase, {
      organizationName: application.organization_name,
      legalName: application.legal_name,
      taxId: application.tax_id,
      phone: application.phone,
      companyEmail: application.company_email,
      address: application.address,
      ownerName: application.owner_name,
      email: application.owner_email,
      password,
      planCode: application.plan_code,
    });
    } catch (error) {
      await supabase
        .from("organization_applications")
        .update({ status: "submitted", updated_at: new Date().toISOString() })
        .eq("id", application.id)
        .eq("status", "processing");
      throw error;
    }

    let paymentId: string | null = null;
    let paymentError: string | null = null;
    try {
      const payment = await createPlatformPayment(supabase, {
        organizationId: created.organization.id,
        kind: "subscription",
        planCode: application.plan_code,
        method: application.payment_method_code,
        reference: application.payment_reference,
        note: application.payment_note,
        receiptPath: application.receipt_path,
        submittedBy: created.agentId,
        reviewedBy: context.agentId,
        status: "approved",
      });
      paymentId = payment.id;
    } catch (error) {
      paymentError = error instanceof Error ? error.message : "No se registró el pago";
      console.error("[REGISTER_APPROVAL] payment_record_failed", error);
    }

    const mail = await sendOrganizationReadyEmail({
      to: application.owner_email,
      organizationName: application.organization_name,
      loginUrl: loginUrlFor(request),
    });
    const approvedAt = new Date().toISOString();
    const { error: finishError } = await supabase
      .from("organization_applications")
      .update({
        status: "approved",
        password_ciphertext: null,
        created_organization_id: created.organization.id,
        platform_payment_id: paymentId,
        reviewed_by: context.agentId,
        reviewed_at: approvedAt,
        email_sent_at: mail.sent ? approvedAt : null,
        email_error: [paymentError, mail.error].filter(Boolean).join(" ") || null,
        updated_at: approvedAt,
      })
      .eq("id", application.id);
    if (finishError) throw finishError;

    return NextResponse.json({
      ok: true,
      status: "approved",
      organizationId: created.organization.id,
      emailSent: mail.sent,
      emailError: mail.error,
    });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo revisar la solicitud" },
      { status },
    );
  }
};
