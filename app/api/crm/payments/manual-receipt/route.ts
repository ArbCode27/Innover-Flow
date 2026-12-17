import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  approveCrmPaymentManual,
  intakeCrmReceipt,
  updateCrmPaymentFields,
} from "@/app/api/crm/_lib/crm-payments";
import { persistOutboundMessage } from "@/app/api/crm/_lib/channel-messages";
import { getCrmSettings } from "@/app/api/crm/_lib/crm-settings";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import { readBillingConnections } from "@/app/api/crm/_lib/billing-connections";
import { readQueryError } from "@/app/api/crm/_lib/onu-directory";
import { resolveOrganizationScope } from "@/app/api/crm/_lib/organization-scope";
import {
  conciliateSaePayment,
  SaePaymentSyncError,
} from "@/app/api/crm/_lib/sae-payment-sync";
import { registerWisproPayment } from "@/app/api/crm/_lib/wispro-payment-register";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { resolveBillingSystem } from "@/app/crm/_lib/billing-system";
import { buildPaymentSuccessMessage } from "@/app/crm/_lib/payment-success-message";
import type { PaymentPromiseResult } from "@/lib/payment-promise";
import { readSaePaymentSnapshot } from "@/lib/sae-cuentas";

const bodySchema = z
  .object({
    messageId: z.number().int().positive(),
    conversationId: z.number().int().positive(),
    system: z.enum(["wispro", "sae"]),
    saeAbonadoId: z.string().trim().max(80).optional().default(""),
    nroContrato: z.string().trim().max(80).optional().default(""),
    wisproClientId: z.string().trim().max(80).optional().default(""),
    cedula: z.string().trim().max(40),
    clientName: z.string().trim().max(160),
    amountBs: z.string().trim().max(20).optional().default(""),
    amountUsd: z.string().trim().max(20).optional().default(""),
    bank: z.string().trim().min(1).max(80),
    transactionCode: z.string().trim().min(1).max(80),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    comment: z.string().trim().max(500).optional().default(""),
    approveInCrm: z.boolean().optional().default(true),
    notifyClient: z.boolean().optional().default(false),
  })
  .superRefine((value, ctx) => {
    if (value.system === "sae" && !value.saeAbonadoId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Elige el abonado de SAE" });
    }
    if (value.system === "wispro" && !value.wisproClientId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Elige el cliente de Wispro" });
    }
  });

const parseMoney = (value: string) => {
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export const POST = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const cedula = input.cedula.replace(/\D/g, "");
    const amountBs = parseMoney(input.amountBs);
    const amountUsd = parseMoney(input.amountUsd);
    const amount = amountUsd ?? amountBs;
    if (!cedula || !amount) {
      return NextResponse.json(
        { ok: false, error: "Indica la cédula del abonado y un monto válido" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const { data: conversation, error: conversationError } = await supabase
      .from("conversations")
      .select("id, organization_id, client_id")
      .eq("id", input.conversationId)
      .in("organization_id", scope.readOrganizationIds)
      .maybeSingle<{ id: number; organization_id: string; client_id: number | null }>();
    if (conversationError) throw conversationError;
    if (!conversation) {
      return NextResponse.json(
        { ok: false, error: "La conversación no existe" },
        { status: 404 },
      );
    }

    const { data: message, error: messageError } = await supabase
      .from("messages")
      .select("id, conversation_id, media_url, type, media_type")
      .eq("id", input.messageId)
      .in("organization_id", scope.readOrganizationIds)
      .maybeSingle<{
        id: number;
        conversation_id: number;
        media_url: string | null;
        type: string;
        media_type: string | null;
      }>();
    if (messageError) throw messageError;
    if (!message || message.conversation_id !== conversation.id || message.type !== "in") {
      return NextResponse.json(
        { ok: false, error: "El comprobante no pertenece a esta conversación" },
        { status: 400 },
      );
    }

    const { data: organization } = await supabase
      .from("organizations")
      .select("parent_organization_id")
      .eq("id", conversation.organization_id)
      .maybeSingle<{ parent_organization_id: string | null }>();
    const connections = await readBillingConnections(supabase, [
      context.organizationId,
      conversation.organization_id,
      organization?.parent_organization_id,
    ]);
    const linkedClient = conversation.client_id
      ? (
          await supabase
            .from("clients")
            .select("id, cedula, wispro_id, sae_abonado_id")
            .eq("id", conversation.client_id)
            .eq("organization_id", conversation.organization_id)
            .maybeSingle<{
              id: number;
              cedula: string | null;
              wispro_id: string | null;
              sae_abonado_id: string | null;
            }>()
        ).data
      : null;
    const expectedSystem = resolveBillingSystem({
      wisproId: linkedClient?.wispro_id,
      saeAbonadoId: linkedClient?.sae_abonado_id,
      connections,
      preference: input.system,
    });
    if (expectedSystem !== input.system) {
      return NextResponse.json(
        { ok: false, error: "El sistema de facturación no coincide con el vínculo del cliente" },
        { status: 409 },
      );
    }

    if (linkedClient) {
      const patch =
        input.system === "sae"
          ? {
              sae_abonado_id: input.saeAbonadoId,
              ...(linkedClient.cedula?.trim() ? {} : { cedula }),
            }
          : {
              wispro_id: input.wisproClientId,
              ...(linkedClient.cedula?.trim() ? {} : { cedula }),
            };
      if (
        input.system === "wispro" &&
        linkedClient.wispro_id &&
        linkedClient.wispro_id !== input.wisproClientId
      ) {
        return NextResponse.json(
          { ok: false, error: "El cliente ya está vinculado a otro registro de Wispro" },
          { status: 409 },
        );
      }
      const { error: clientError } = await supabase
        .from("clients")
        .update(patch)
        .eq("id", linkedClient.id)
        .eq("organization_id", conversation.organization_id);
      if (clientError) throw clientError;
    }

    const intake = await intakeCrmReceipt(supabase, {
      organizationId: conversation.organization_id,
      clientId: conversation.client_id,
      conversationId: conversation.id,
      messageId: message.id,
      submittedByAgentId: context.agentId,
      clientName: input.clientName,
      cedula,
      wisproClientId: input.system === "wispro" ? input.wisproClientId : null,
      phoneId: null,
      receiptMediaUrl: message.media_url,
      source: "advisor",
      receiptMetadata: {
        requested_manually: true,
        billing_system: input.system,
        sae_abonado_id: input.system === "sae" ? input.saeAbonadoId : null,
        sae_id_contrato: input.system === "sae" ? input.nroContrato || null : null,
        amount_bs: amountBs,
        amount_usd: amountUsd,
      },
    });
    if (!intake.ok || !intake.payment) {
      return NextResponse.json(
        { ok: false, error: "No se pudo guardar el comprobante" },
        { status: 500 },
      );
    }
    if (intake.payment.status === "APROBADO" || intake.payment.status === "RECHAZADO") {
      return NextResponse.json(
        { ok: false, error: "Este comprobante ya fue procesado" },
        { status: 409 },
      );
    }

    const withFields = await updateCrmPaymentFields(supabase, {
      id: intake.payment.id,
      organizationId: conversation.organization_id,
      clientName: input.clientName,
      cedula,
      amount,
      bank: input.bank,
      transactionCode: input.transactionCode,
      paymentDate: input.paymentDate,
      comment: input.comment,
      status: "EN_PROCESO",
    });
    if (!withFields) {
      return NextResponse.json(
        { ok: false, error: "No se pudo actualizar el pago" },
        { status: 500 },
      );
    }
    const current = withFields;
    const metadata = {
      ...(current.receipt_metadata || {}),
      billing_system: input.system,
      sae_abonado_id: input.system === "sae" ? input.saeAbonadoId : null,
      sae_id_contrato: input.system === "sae" ? input.nroContrato || null : null,
      amount_bs: amountBs,
      amount_usd: amountUsd,
    };
    const { data: stamped, error: stampError } = await supabase
      .from("crm_payments")
      .update({ receipt_metadata: metadata, amount_raw: amountBs ? String(amountBs) : current.amount_raw })
      .eq("id", current.id)
      .select("*")
      .maybeSingle();
    if (stampError) throw stampError;

    let payment = (stamped || current) as typeof current;
    if (input.system === "wispro" && input.wisproClientId) {
      payment = { ...payment, wispro_client_id: input.wisproClientId };
    }
    let saeWarning: string | null = null;
    let newlyConciliado = false;
    let promise: PaymentPromiseResult | null = null;
    if (input.system === "wispro") {
      const credentialOrg = connections.wisproOrganizationId;
      if (!credentialOrg) {
        return NextResponse.json(
          { ok: false, error: "Wispro no está conectado" },
          { status: 409 },
        );
      }
      payment = await registerWisproPayment(supabase, payment, credentialOrg, {
        approve: input.approveInCrm,
      });
    } else if (input.approveInCrm) {
      // SAE: approve CRM only after a successful /pagos/conciliados call.
      try {
        const conciliation = await conciliateSaePayment(supabase, payment);
        payment = conciliation.payment;
        newlyConciliado = conciliation.newlyConciliado;
        promise = conciliation.promise;
        const snapshot = readSaePaymentSnapshot(payment.receipt_metadata);
        if (!snapshot.conciliadoAt) {
          saeWarning =
            snapshot.error ||
            "El pago quedó en el CRM, pero SAE no lo concilió.";
        } else {
          const approved = await approveCrmPaymentManual(supabase, payment);
          if (approved) payment = approved;
        }
      } catch (error) {
        saeWarning =
          error instanceof SaePaymentSyncError
            ? error.message
            : "El pago quedó en el CRM, pero SAE no lo concilió.";
        if (error instanceof SaePaymentSyncError && error.payment) {
          payment = error.payment;
        }
      }
    }

    if (input.notifyClient && input.approveInCrm) {
      const settings = await getCrmSettings(supabase, conversation.organization_id);
      const text = buildPaymentSuccessMessage({
        template: settings.payment_success_message,
        paymentDate: payment.payment_date,
      });
      const saved = await persistOutboundMessage(supabase, {
        organizationId: conversation.organization_id,
        conversationId: conversation.id,
        content: text,
        senderType: "bot",
        sentBy: "Bot IA",
        metadata: {
          crm_payment_id: payment.id,
          payment_loaded_notice: true,
        },
      });
      const notifiedAt = new Date().toISOString();
      await supabase
        .from("crm_payments")
        .update({
          receipt_metadata: {
            ...(payment.receipt_metadata || {}),
            payment_loaded_notified_at: notifiedAt,
            payment_loaded_notified_message_id: saved.id,
          },
        })
        .eq("id", payment.id);
    }

    const { data: currentMessage } = await supabase
      .from("messages")
      .select("metadata")
      .eq("id", message.id)
      .maybeSingle<{ metadata: Record<string, unknown> | null }>();

    await supabase
      .from("messages")
      .update({
        metadata: {
          ...(currentMessage?.metadata || {}),
          payment_receipt_requested: true,
          payment_receipt_requested_at: new Date().toISOString(),
          payment_receipt_requested_by: context.agentId,
          crm_payment_id: payment.id,
        },
      })
      .eq("id", message.id);

    return NextResponse.json({
      ok: true,
      payment,
      saeWarning,
      newly_conciliado: input.system === "sae" ? newlyConciliado : undefined,
      promise: input.system === "sae" ? promise : null,
    });
  } catch (error) {
    if (error instanceof CrmAuthError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    const message = readQueryError(error, "No se pudo registrar el pago");
    console.error("[MANUAL_RECEIPT]", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
};
