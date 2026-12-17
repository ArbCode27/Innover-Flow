import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  approveCrmPaymentManual,
  getCrmPaymentById,
} from "@/app/api/crm/_lib/crm-payments";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { assertCrmPaymentReviewer } from "@/app/api/crm/_lib/payment-review-access";
import {
  conciliateSaePayment,
  SaePaymentSyncError,
} from "@/app/api/crm/_lib/sae-payment-sync";
import { SaeApiError } from "@/app/api/crm/_lib/sae-api";
import { notifyClientPaymentConfirmed } from "@/app/api/crm/_lib/payment-confirmation";
import { readSaePaymentSnapshot } from "@/lib/sae-cuentas";

const bodySchema = z.object({
  action: z.literal("conciliar").default("conciliar"),
  id_cuba: z.string().trim().min(1).max(80).optional(),
  /** When true, marks the CRM payment APROBADO after a successful SAE conciliation. */
  approve: z.boolean().optional().default(true),
});

const withSnapshot = <T extends { receipt_metadata: Record<string, unknown> }>(
  payment: T,
) => ({
  ...payment,
  sae: readSaePaymentSnapshot(payment.receipt_metadata),
});

export const POST = async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Pago inválido" }, { status: 400 });
    }

    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const { context, supabase } = await assertCrmPaymentReviewer(req);
    const payment = await getCrmPaymentById(
      supabase,
      id,
      context.organizationId,
    );
    if (!payment) {
      return NextResponse.json({ error: "Pago no encontrado" }, { status: 404 });
    }

    const conciliation = await conciliateSaePayment(
      supabase,
      payment,
      parsed.data.id_cuba,
    );
    let updated = conciliation.payment;

    if (parsed.data.approve) {
      const approved = await approveCrmPaymentManual(supabase, updated);
      if (approved) updated = approved;
    }

    const confirmation = await notifyClientPaymentConfirmed(supabase, {
      payment: updated,
    });

    return NextResponse.json({
      ok: true,
      newly_conciliado: conciliation.newlyConciliado,
      promise: conciliation.promise,
      client_notified: confirmation.sent,
      client_notice_skipped: confirmation.skipped,
      payment: withSnapshot(updated),
    });
  } catch (error) {
    if (error instanceof CrmAuthError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof SaePaymentSyncError || error instanceof SaeApiError) {
      return NextResponse.json(
        {
          ok: false,
          error: error.message,
          code: error instanceof SaePaymentSyncError ? error.code : undefined,
          payment:
            error instanceof SaePaymentSyncError && error.payment
              ? withSnapshot(error.payment)
              : undefined,
        },
        { status: error.status },
      );
    }
    const message =
      error instanceof Error ? error.message : "No se pudo actualizar el pago";
    console.error("[SAE_PAYMENT_ACTION] failed", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
};
