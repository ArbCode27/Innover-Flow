import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  approveCrmPaymentManual,
  getCrmPaymentById,
  listCrmPayments,
} from "@/app/api/crm/_lib/crm-payments";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { assertCrmPaymentReviewer } from "@/app/api/crm/_lib/payment-review-access";
import {
  conciliateSaePaymentsBatch,
  SaePaymentSyncError,
} from "@/app/api/crm/_lib/sae-payment-sync";
import { notifyClientPaymentConfirmed } from "@/app/api/crm/_lib/payment-confirmation";
import { canConciliateSaePayment, readSaePaymentSnapshot } from "@/lib/sae-cuentas";

const bodySchema = z
  .object({
    payment_ids: z.array(z.string().uuid()).max(100).optional(),
    /** Conciliate all eligible payments for this document (digits). */
    cedula: z.string().trim().min(5).max(30).optional(),
    id_cuba: z.string().trim().min(1).max(80).optional(),
    id_cuba_by_payment: z.record(z.string().uuid(), z.string().trim().min(1)).optional(),
    approve: z.boolean().optional().default(true),
  })
  .superRefine((value, ctx) => {
    if (!value.payment_ids?.length && !value.cedula) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Indica pagos o una cédula",
        path: ["payment_ids"],
      });
    }
  });

const withSnapshot = <T extends { receipt_metadata: Record<string, unknown> }>(
  payment: T,
) => ({
  ...payment,
  sae: readSaePaymentSnapshot(payment.receipt_metadata),
});

const digitsOnly = (value: string) => value.replace(/\D/g, "");

export const POST = async (req: NextRequest) => {
  try {
    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const { context, supabase } = await assertCrmPaymentReviewer(req);

    const payments = [];
    const seen = new Set<string>();

    if (parsed.data.payment_ids?.length) {
      for (const id of parsed.data.payment_ids) {
        const payment = await getCrmPaymentById(
          supabase,
          id,
          context.organizationId,
        );
        if (!payment || seen.has(payment.id)) continue;
        seen.add(payment.id);
        payments.push(payment);
      }
    }

    if (parsed.data.cedula) {
      const cedula = digitsOnly(parsed.data.cedula);
      const listed = await listCrmPayments(
        supabase,
        {
          q: cedula,
          status: undefined,
          limit: 100,
          offset: 0,
        },
        context.organizationId,
      );
      for (const payment of listed.payments) {
        if (seen.has(payment.id)) continue;
        if (digitsOnly(String(payment.cedula || "")) !== cedula) continue;
        if (payment.status === "RECHAZADO" || payment.status === "DUPLICADO") {
          continue;
        }
        if (payment.status === "APROBADO") {
          const snap = readSaePaymentSnapshot(payment.receipt_metadata);
          if (snap.conciliadoAt) continue;
        }
        seen.add(payment.id);
        payments.push(payment);
      }
    }

    const eligible = payments.filter((payment) =>
      canConciliateSaePayment(readSaePaymentSnapshot(payment.receipt_metadata)),
    );

    const batch = await conciliateSaePaymentsBatch(supabase, eligible, {
      idCuba: parsed.data.id_cuba,
      idCubaByPayment: parsed.data.id_cuba_by_payment,
    });

    const ok = [];
    for (const item of batch.ok) {
      let payment = item.payment;
      if (parsed.data.approve) {
        const approved = await approveCrmPaymentManual(supabase, payment);
        if (approved) payment = approved;
      }
      const confirmation = await notifyClientPaymentConfirmed(supabase, {
        payment,
      });
      ok.push({
        id: item.id,
        newly_conciliado: item.newlyConciliado,
        promise: item.promise,
        client_notified: confirmation.sent,
        client_notice_skipped: confirmation.skipped,
        payment: withSnapshot(payment),
      });
    }

    return NextResponse.json({
      ok: true,
      total: eligible.length,
      succeeded: ok.length,
      failed: batch.failed.length,
      results: {
        ok,
        failed: batch.failed.map((item) => ({
          id: item.id,
          error: item.error,
          code: item.code,
          payment: item.payment ? withSnapshot(item.payment) : undefined,
        })),
      },
    });
  } catch (error) {
    if (error instanceof CrmAuthError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof SaePaymentSyncError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    const message =
      error instanceof Error ? error.message : "No se pudo conciliar en lote";
    console.error("[SAE_PAYMENT_BATCH] failed", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
};
